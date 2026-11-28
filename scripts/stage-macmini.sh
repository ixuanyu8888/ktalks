#!/bin/bash
set -euo pipefail
umask 077

project_dir="$(cd "$(dirname "$0")/.." && pwd)"
local_stage="$(mktemp -d "${TMPDIR:-/tmp}/ktalk-macmini.XXXXXXXX")"
trap 'rm -f "$local_stage/ktalk.dump"; rmdir "$local_stage"' EXIT

cd "$project_dir/server"
node - "$local_stage/ktalk.dump" <<'NODE'
const { spawnSync } = require('node:child_process');
const dotenv = require('dotenv');
const loaded = dotenv.config({ path: '.env' });
if (loaded.error) throw loaded.error;
const database = new URL(loaded.parsed.DATABASE_URL);
const options = {
  host: database.hostname,
  port: database.port || '5432',
  user: decodeURIComponent(database.username),
  database: decodeURIComponent(database.pathname.slice(1)),
  sslmode: database.searchParams.get('sslmode'),
};
const env = { ...process.env };
for (const [key, value] of Object.entries(options)) {
  if (value) env['PG' + key.toUpperCase()] = value;
}
env.PGPASSWORD = decodeURIComponent(database.password);
const result = spawnSync('pg_dump', [
  '--no-password', '--format=custom', '--no-owner', '--no-acl',
  '--file', process.argv[2],
], { env, stdio: 'inherit' });
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
NODE
pg_restore --list "$local_stage/ktalk.dump" >/dev/null

remote_stage="$(ssh -o BatchMode=yes macmini 'umask 077; mkdir -p "$HOME/ktalk-migration" && chmod 700 "$HOME/ktalk-migration" && mktemp -d "$HOME/ktalk-migration/stage.XXXXXXXX"')"
if [[ ! "$remote_stage" =~ ^/[a-zA-Z0-9_./-]+/ktalk-migration/stage\.[a-zA-Z0-9]+$ ]]; then
  printf '%s\n' 'Mac mini 返回了意外的迁移目录，已停止。' >&2
  exit 1
fi

tar -czf - --exclude=node_modules --exclude=.DS_Store -C "$project_dir" server |
  ssh -o BatchMode=yes macmini "umask 077; tar -xzf - -C '$remote_stage' && chmod 600 '$remote_stage/server/.env'"
ssh -o BatchMode=yes macmini "umask 077; cat > '$remote_stage/ktalk.dump.tmp' && mv '$remote_stage/ktalk.dump.tmp' '$remote_stage/ktalk.dump'" < "$local_stage/ktalk.dump"

printf 'KTALK_STAGE=%s\n' "$remote_stage"
