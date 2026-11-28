#!/bin/bash
# Runs on Mac mini through the existing SSH alias.
set -euo pipefail
umask 077
export PATH="/usr/local/bin:/opt/homebrew/bin:/opt/homebrew/opt/postgresql@16/bin:$PATH"

action="${1:?}"
commit="${2:?}"
api_url="${3:?}"
[[ "$commit" =~ ^[a-f0-9]{40}$ ]]
[[ "$api_url" =~ ^https://[a-zA-Z0-9.-]+\.ts\.net:8443$ ]]
label=com.ktalk.preview
domain="gui/$(id -u)"
agent="$HOME/Library/LaunchAgents/$label.plist"
releases="$HOME/ktalk-migration/releases"
fail() { printf '%s\n' "$*" >&2; exit 1; }
read_path() { plutil -extract WorkingDirectory raw "$1"; }
healthy() {
  curl -fsS --max-time 5 "$1/health" | node -e '
    const h = JSON.parse(require("node:fs").readFileSync(0, "utf8"));
    if (h.ok !== true || h.database !== true || h.redis !== true) process.exit(1);
  '
}
health_wait() {
  for attempt in {1..15}; do
    if healthy 'http://127.0.0.1:13000' && healthy "$api_url"; then return 0; fi
    sleep 2
  done
  return 1
}

[[ -f "$agent" ]] || fail "找不到现有启动项 $label。"
active="$(read_path "$agent")"
case "$active" in
  "$HOME"/ktalk-migration/stage.*/server|"$releases"/rev.*/server) ;;
  *) fail "启动项工作目录不属于开聊口语已知部署，停止。";;
esac
[[ -f "$active/.env" && -f "$active/src/index.ts" ]] || fail '当前部署缺少 .env 或入口。'
if [[ "$action" == check-rollback ]]; then
  [[ -f "$releases/previous.plist" ]] || fail '没有已保留的上一部署启动项。'
  launchctl print "$domain" >/dev/null
  exit 0
fi
if [[ "$action" != rollback ]]; then
  launchctl print "$domain/$label" >/dev/null
  healthy 'http://127.0.0.1:13000'
  healthy "$api_url"
fi
if [[ "$action" == check ]]; then
  printf '当前启动项 %s，目录 %s，内部及 HTTPS 的 API、PostgreSQL 和 Redis 正常。\n' "$label" "$active"
  exit 0
fi

mkdir -p "$releases"
lock="$releases/.deploy.lock"
mkdir "$lock" 2>/dev/null || fail "已有部署在运行，请检查 ${lock}。"
trap 'rmdir "$lock"' EXIT
[[ "$(read_path "$agent")" == "$active" ]] || fail '当前部署已经改变，请重新执行预检。'
incoming="${4:-}"
candidate="$releases/rev.$commit.${incoming#incoming.}"
switch_launch_agent() {
  local plist="$1"
  if launchctl print "$domain/$label" >/dev/null 2>&1; then
    launchctl bootout "$domain/$label" || return 1
  fi
  cp "$plist" "$agent.ktalk-next" &&
    mv "$agent.ktalk-next" "$agent" &&
    launchctl bootstrap "$domain" "$agent" &&
    health_wait
}

if [[ "$action" == rollback ]]; then
  [[ -f "$releases/previous.plist" ]] || fail '没有可回滚的启动项。'
  prior="$(read_path "$releases/previous.plist")"
  [[ -f "$prior/.env" && -f "$prior/src/index.ts" ]] || fail '上一部署缺少文件。'
  if [[ "$active" == "$prior" ]]; then
    printf '%s\n' '已运行上一版本。'
    exit 0
  fi
  desired="$releases/previous.plist"
else
  [[ "$action" == deploy && "$incoming" =~ ^incoming\.[a-zA-Z0-9]+$ ]] || fail '未知远端发布操作。'
  mv "$releases/$incoming" "$candidate"
  [[ -f "$candidate/server/package-lock.json" ]] || fail '版本产物缺少服务端锁定文件。'
  cp "$active/.env" "$candidate/server/.env"
  chmod 600 "$candidate/server/.env"
  mkdir -p "$active/static/audio" "$candidate/server/static"
  audio_dir="$(cd "$active/static/audio" && pwd -P)"
  ln -s "$audio_dir" "$candidate/server/static/audio"
  (
    cd "$candidate/server"
    npm ci --no-audit --no-fund
    npm run db:generate
    npm run typecheck
    npm test
    cmp -s "$active/prisma/schema.prisma" prisma/schema.prisma &&
      diff -rq "$active/prisma/migrations" prisma/migrations ||
      fail '检测到数据库结构或迁移变化。请制定兼容和备份方案后单独执行数据库更新。'
    ./node_modules/.bin/prisma migrate status
  )
  printf '%s\n' "$commit" >"$candidate/commit"
  desired="$candidate/agent.plist"
  cp "$agent" "$desired"
  plutil -replace WorkingDirectory -string "$candidate/server" "$desired"
  plutil -replace StandardOutPath -string "$candidate/server.out.log" "$desired"
  plutil -replace StandardErrorPath -string "$candidate/server.err.log" "$desired"
  plutil -lint "$desired"
fi

restore="$releases/restore.$(date +%s).$$.plist"
cp "$agent" "$restore"
switched=0
restore_on_exit() {
  local status=$?
  trap - EXIT
  if [[ "$switched" == 1 && "$status" != 0 ]]; then
    printf '%s\n' '发布未完成，恢复启动项。' >&2
    switch_launch_agent "$restore" || printf '自动回滚失败，请从 %s 恢复启动项。\n' "$restore" >&2
  fi
  rmdir "$lock"
  exit "$status"
}
trap restore_on_exit EXIT
switched=1
if ! switch_launch_agent "$desired"; then
  fail '新进程或健康检查失败。'
fi
if [[ "$action" == deploy ]]; then
  cp "$restore" "$releases/previous.plist.tmp"
  mv "$releases/previous.plist.tmp" "$releases/previous.plist"
fi
switched=0
printf 'Mac mini %s 完成，当前目录 %s，内部及 HTTPS 健康检查均通过。\n' "$action" "$(read_path "$agent")"
