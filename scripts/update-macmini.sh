#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."

option="${1:-}"
case "$option" in
  ''|--check|--rollback) ;;
  *) printf '%s\n' '用法：npm run deploy:server -- [--check | --rollback]' >&2; exit 1 ;;
esac
[[ $# -le 1 ]] || exit 1
api_url="$(node -p "require('./app/ios-builds.json').apiUrl")"
commit="$(git rev-parse HEAD)"
remote=(ssh -o BatchMode=yes -o ConnectTimeout=8 -o StrictHostKeyChecking=yes macmini)
health() { curl -fsS --max-time 12 "$api_url/health" | node scripts/check-health.cjs; }

if [[ "$option" != --rollback ]]; then
  [[ -z "$(git status --porcelain)" ]] || {
    printf '%s\n' '请使用干净的 Git 提交部署。' >&2
    exit 1
  }
  git diff --check HEAD
  npm --prefix server run typecheck
  npm --prefix server test
fi

printf '检查 Mac mini SSH、启动项和 HTTPS 状态，当前代码 %s。\n' "$commit"
check_action=check
[[ "$option" != --rollback ]] || check_action=check-rollback
if ! "${remote[@]}" /bin/bash -s -- "$check_action" "$commit" "$api_url" < scripts/macmini-release.sh; then
  printf '%s\n' 'Mac mini SSH 或远端预检失败。请核对 macmini 别名、主机指纹和 Tailscale 连接。' >&2
  exit 1
fi
if [[ "$option" != --rollback ]]; then health; fi
[[ "$option" != --check ]] || exit 0

if [[ "$option" == --rollback ]]; then
  "${remote[@]}" /bin/bash -s -- rollback "$commit" "$api_url" < scripts/macmini-release.sh
else
  stage="$(git archive "$commit" server | "${remote[@]}" '
    set -e
    umask 077
    mkdir -p "$HOME/ktalk-migration/releases"
    stage="$(mktemp -d "$HOME/ktalk-migration/releases/incoming.XXXXXXXX")"
    tar -xf - -C "$stage"
    printf "%s\n" "${stage##*/}"
  ')"
  [[ "$stage" =~ ^incoming\.[a-zA-Z0-9]+$ ]] || { printf '%s\n' 'Mac mini 暂存路径无效。' >&2; exit 1; }
  "${remote[@]}" /bin/bash -s -- deploy "$commit" "$api_url" "$stage" < scripts/macmini-release.sh
fi
if ! health; then
  printf '%s\n' 'Mac mini 内外健康检查已完成，但开发机的最终 HTTPS 复核失败。请核查 Tailscale 和启动项当前版本。' >&2
  exit 1
fi
