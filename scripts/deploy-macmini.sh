#!/bin/bash
set -euo pipefail

stage="${1:-}"
stage="${stage#KTALK_STAGE=}"
if [[ ! "$stage" =~ ^/[a-zA-Z0-9_./-]+/ktalk-migration/stage\.[a-zA-Z0-9]+$ ]]; then
  printf '%s\n' '请传入复制完成时打印的 KTALK_STAGE=...。' >&2
  exit 1
fi

project_dir="$(cd "$(dirname "$0")/.." && pwd)"
ssh -o BatchMode=yes macmini "test -s '$stage/ktalk.dump' && umask 077 && cat > '$stage/server/src/index.ts.tmp' && mv '$stage/server/src/index.ts.tmp' '$stage/server/src/index.ts'" < "$project_dir/server/src/index.ts"

ssh -o BatchMode=yes macmini "/bin/bash -s -- '$stage'" <<'REMOTE'
set -euo pipefail
umask 077
export PATH="/usr/local/bin:/opt/homebrew/bin:/opt/homebrew/opt/postgresql@16/bin:$PATH"
stage="$1"
cd "$stage/server"

label=com.ktalk.preview
domain="gui/$(id -u)"
agent="$HOME/Library/LaunchAgents/$label.plist"
api_port=13000
https_port=8443

if [[ -e "$agent" ]] && [[ "$(plutil -extract WorkingDirectory raw "$agent")" != "$PWD" ]]; then
  printf '%s\n' '已有另一个部署由开聊口语启动项管理，已停止。' >&2
  exit 1
fi
if [[ ! -e "$agent" ]] && lsof -nP -iTCP:"$api_port" -sTCP:LISTEN >/dev/null; then
  printf '%s\n' "端口 $api_port 已被占用，已停止。" >&2
  exit 1
fi
launchctl print "$domain" >/dev/null

brew services start postgresql@16
brew services start redis
for attempt in {1..30}; do
  if pg_isready -h 127.0.0.1 -q && [[ "$(redis-cli -h 127.0.0.1 ping)" == PONG ]]; then
    break
  fi
  sleep 1
done
pg_isready -h 127.0.0.1 -q
[[ "$(redis-cli -h 127.0.0.1 ping)" == PONG ]]

if [[ ! -s .mini-db-password ]]; then
  /usr/bin/openssl rand -hex 32 > .mini-db-password
fi
db_suffix="$(printf '%s' "${stage##*.}" | tr '[:upper:]' '[:lower:]')"
db_name="ktalk_mini_$db_suffix"
export KTALK_DB_NAME="$db_name"
export KTALK_DB_PASSWORD="$(cat .mini-db-password)"
psql -X -q --no-password -h 127.0.0.1 -d postgres -v ON_ERROR_STOP=1 <<'SQL'
\getenv role KTALK_DB_NAME
\getenv password KTALK_DB_PASSWORD
SELECT format('CREATE ROLE %I LOGIN PASSWORD %L', :'role', :'password')
WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = :'role') \gexec
SELECT format('CREATE DATABASE %I OWNER %I', :'role', :'role')
WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = :'role') \gexec
SQL

export PGHOST=127.0.0.1 PGDATABASE="$db_name" PGUSER="$db_name" PGPASSWORD="$KTALK_DB_PASSWORD"
if [[ "$(psql -XAt --no-password -c "SELECT to_regclass('public._prisma_migrations') IS NOT NULL")" != t ]]; then
  pg_restore --no-password --no-owner --no-acl --single-transaction --dbname="$db_name" "$stage/ktalk.dump"
fi
psql -X --no-password -v ON_ERROR_STOP=1 -c '
SELECT (SELECT count(*) FROM "User") AS users,
       (SELECT count(*) FROM "Message") AS messages,
       (SELECT count(*) FROM "UserChunk") AS learning_entries;'

node - "$api_port" <<'NODE'
const fs = require('node:fs');
const { KTALK_DB_NAME, KTALK_DB_PASSWORD } = process.env;
const env = fs.readFileSync('.env', 'utf8')
  .replace(/^[ \t]*(?:export[ \t]+)?(?:DATABASE_URL|REDIS_URL|PORT|KTALK_HOST)[ \t]*=.*(?:\r?\n|$)/gm, '')
  .trimEnd();
const replacement = [
  env,
  `DATABASE_URL="postgresql://${KTALK_DB_NAME}:${KTALK_DB_PASSWORD}@127.0.0.1:5432/${KTALK_DB_NAME}?schema=public&connection_limit=1"`,
  'REDIS_URL="redis://127.0.0.1:6379"',
  `PORT=${process.argv[2]}`,
  'KTALK_HOST=127.0.0.1',
  '',
].join('\n');
fs.writeFileSync('.env.tmp', replacement, { mode: 0o600 });
fs.renameSync('.env.tmp', '.env');
NODE
unset KTALK_DB_NAME KTALK_DB_PASSWORD PGPASSWORD PGUSER PGDATABASE PGHOST

if [[ ! -e "$agent" ]]; then
  npm ci --no-audit --no-fund
  npm run db:generate
  npm run db:deploy
  mkdir -p "$HOME/Library/LaunchAgents"
  cat > "$agent.tmp" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$label</string>
  <key>ProgramArguments</key>
  <array><string>/usr/local/bin/node</string><string>--import</string><string>tsx</string><string>src/index.ts</string></array>
  <key>WorkingDirectory</key><string>$PWD</string>
  <key>KeepAlive</key><true/>
  <key>StandardOutPath</key><string>$stage/server.out.log</string>
  <key>StandardErrorPath</key><string>$stage/server.err.log</string>
</dict>
</plist>
PLIST
  plutil -lint "$agent.tmp"
  mv "$agent.tmp" "$agent"
fi
if ! launchctl print "$domain/$label" >/dev/null 2>&1; then
  launchctl bootstrap "$domain" "$agent"
fi

healthy=false
for attempt in {1..25}; do
  if curl -fsS --max-time 3 "http://127.0.0.1:$api_port/health" 2>/dev/null |
    node -e 'const h=JSON.parse(require("node:fs").readFileSync(0,"utf8") || "{}"); process.exit(h.ok && h.database && h.redis ? 0 : 1)'; then
    healthy=true
    break
  fi
  sleep 1
done
if [[ "$healthy" != true ]]; then
  printf '服务健康检查未通过，日志位于 %s/server.err.log\n' "$stage" >&2
  exit 1
fi
printf '%s\n' 'API、PostgreSQL 和 Redis 健康检查通过。'

tailnet_host="$(tailscale status --json | node -e '
  const s = JSON.parse(require("node:fs").readFileSync(0, "utf8"));
  if (!s.Self?.DNSName) process.exit(1);
  console.log(s.Self.DNSName.replace(/\.$/, ""));
')"
serve_target="http://127.0.0.1:$api_port"
tailscale serve status --json | node -e '
  const config = JSON.parse(require("node:fs").readFileSync(0, "utf8") || "{}");
  const [, , host, port, target] = process.argv;
  const handlers = Object.values(config?.Web?.[`${host}:${port}`]?.Handlers ?? {});
  if (handlers.some((handler) => handler.Proxy !== target)) {
    console.error(`Tailscale HTTPS 端口 ${port} 已用于其他服务，已停止。`);
    process.exit(1);
  }
' "$tailnet_host" "$https_port" "$serve_target"
tailscale serve --bg --https="$https_port" "$serve_target"
printf 'KTALK_API_URL=https://%s:%s\n' "$tailnet_host" "$https_port"
tailscale serve status
REMOTE
