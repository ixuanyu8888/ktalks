#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
root="$PWD"
mode="${1:?需要指定 dev 或 release}"
shift
option="${1:-}"
fail() { printf '%s\n' "$*" >&2; exit 1; }
[[ $# -le 1 ]] || fail '每次只能选择一个构建选项。'

for cmd in node npm xcodebuild xcrun; do
  command -v "$cmd" >/dev/null || fail "缺少 $cmd，请先完成 MacBook Air 开发环境配置。"
done
[[ -x app/node_modules/.bin/expo ]] || fail '客户端依赖缺失，请先安装 app 的锁定依赖。'
read_setting() { node -p "require('./app/ios-builds.json').$1"; }
api_url="$(read_setting apiUrl)"
team="$(read_setting team)"
bundle_id="$(read_setting "$mode.bundleId")"
export EXPO_NO_DOTENV=1

if [[ "$mode" == dev ]]; then
  [[ -z "$option" || "$option" == --install ]] || fail '用法：npm run dev:ios -- [--install]'
  export EXPO_PUBLIC_KTALK_DEV_API_URL="${KTALK_DEV_API_URL:-$api_url}"
  node -e '
    const u = new URL(process.argv[1]);
    if (!["http:", "https:"].includes(u.protocol) || u.username || u.password ||
        u.pathname !== "/" || u.search || u.hash) throw new Error("Dev API 地址必须是 HTTP(S) 根地址");
  ' "$EXPO_PUBLIC_KTALK_DEV_API_URL"
  metro_port="${KTALK_METRO_PORT:-8081}"
  [[ "$metro_port" =~ ^[1-9][0-9]{0,4}$ && "$metro_port" -le 65535 ]] || fail 'Metro 端口必须是 1 到 65535。'
  metro_args=(--dev-client --lan --port "$metro_port" --scheme 'exp+ktalk')
  printf 'Dev 业务 API %s。Metro 地址会由 Expo 单独打印。\n' "$EXPO_PUBLIC_KTALK_DEV_API_URL"
  if [[ -z "$option" ]]; then
    cd app
    exec ./node_modules/.bin/expo start "${metro_args[@]}"
  fi
  configuration=Debug
else
  [[ "$mode" == release ]] || fail "未知构建模式 $mode"
  case "$option" in
    ''|--build-only|--verify-build|--reinstall) ;;
    *) fail '用法：npm run release:ios -- [--build-only | --verify-build | --reinstall]' ;;
  esac
  configuration=Release
  unset EXPO_PUBLIC_KTALK_DEV_API_URL EXPO_PUBLIC_API_URL
fi

mkdir -p .ktalk
lock="$root/.ktalk/ios.lock"
mkdir "$lock" 2>/dev/null || fail "已有 iOS 构建在运行。若上次异常退出且没有构建进程，可移除空目录 ${lock}。"
trap 'rmdir "$lock"' EXIT
state="$root/.ktalk"
device=''
resolve_device() {
  if xcrun devicectl list devices --timeout 15 --json-output "$state/devices.json" >"$state/devices.log" 2>&1; then
    device="$(node scripts/ios-result.cjs device "$state/devices.json")"
  else
    cat "$state/devices.log" >&2
  fi
}

if [[ "$mode" == release ]]; then
  commit="$(git rev-parse HEAD)"
  if [[ "$option" == --reinstall ]]; then
    [[ -s "$state/latest-release" ]] || fail '没有已记录的 Release 可续签。'
    previous="$(cat "$state/latest-release")"
    node -e '
      const r = require(process.argv[1]);
      if (!r.signing || r.commit !== process.argv[2]) {
        console.error("请在上次签名构建的对应提交重新签名。");
        process.exit(1);
      }
    ' "$previous" "$commit"
    build_number="$(node -p 'require(process.argv[1]).buildNumber' "$previous")"
  fi
  [[ -z "$(git status --porcelain)" ]] || fail 'Release 需要从干净的提交构建。请先核对并提交本次验收过的改动。'
  git diff --check HEAD
  if [[ "$option" != --verify-build ]]; then
    health_json="$(curl -fsS --max-time 12 "$api_url/health")" &&
      node scripts/check-health.cjs <<<"$health_json" ||
      fail "Mac mini 远程健康检查失败，请检查本机到 $api_url 的 Tailscale 连接。"
  fi
  npm --prefix app run typecheck
  npm --prefix app run lint
  npm --prefix app run test --if-present
  npm --prefix server run typecheck
  npm --prefix server test
fi

command -v pod >/dev/null || fail '缺少 CocoaPods。'
if [[ "$option" != --build-only && "$option" != --verify-build ]]; then
  resolve_device
  if [[ "$mode" == dev && -z "$device" ]]; then
    fail 'Xcode 未找到已配对且可用的 iPhone 13。请确认手机解锁，并检查开发者模式。'
  fi
fi
if [[ -d app/ios ]]; then
  [[ -s app/ios/app.xcodeproj/project.pbxproj && -s app/ios/Podfile ]] ||
    fail '现有 iOS 工程结构不完整，请先检查并备份原生工程。'
fi
if [[ -d app/ios && ! -f "$state/ios-native-before-ktalk.tgz" ]]; then
  tar -czf "$state/ios-native-before-ktalk.tmp" --exclude=Pods --exclude=build \
    --exclude=xcuserdata -C app ios
  mv "$state/ios-native-before-ktalk.tmp" "$state/ios-native-before-ktalk.tgz"
fi
(
  cd app
  ./node_modules/.bin/expo prebuild --platform ios --no-install --no-clean
  cd ios
  pod install
)
if [[ "$mode" == release && "$option" != --verify-build ]]; then
  if [[ -z "${build_number:-}" ]]; then
    last=0
    [[ ! -f "$state/release-build-number" ]] || last="$(cat "$state/release-build-number")"
    build_number="${KTALK_IOS_BUILD_NUMBER:-$((last + 1))}"
    [[ "$build_number" =~ ^[1-9][0-9]{0,3}$ && "$build_number" -gt "$last" ]] ||
      fail 'Release Build Number 必须是递增的 1 到 9999 整数。'
  fi
else
  build_number=1
fi

signed=1
destination='generic/platform=iOS'
signing_args=(-allowProvisioningUpdates "DEVELOPMENT_TEAM=$team" 'CODE_SIGN_STYLE=Automatic')
if [[ "$option" == --verify-build ]]; then
  signed=0
  signing_args=(CODE_SIGNING_ALLOWED=NO)
elif [[ -n "$device" ]]; then
  destination="platform=iOS,id=$device"
  signing_args+=(-allowProvisioningDeviceRegistration)
fi
result_dir="$(mktemp -d "$state/$configuration.XXXXXXXX")"
derived="$state/DerivedData-$configuration-$signed"
app_path="$derived/Build/Products/$configuration-iphoneos/app.app"
printf '构建 %s，Bundle ID %s，Build Number %s。\n' "$configuration" "$bundle_id" "$build_number"
xcodebuild -workspace "$root/app/ios/app.xcworkspace" -scheme app -configuration "$configuration" \
  -destination "$destination" -derivedDataPath "$derived" -resultBundlePath "$result_dir/result.xcresult" \
  "${signing_args[@]}" "CURRENT_PROJECT_VERSION=$build_number" build 2>&1 | tee "$result_dir/xcodebuild.log"

if [[ "$mode" == release ]]; then
  ditto "$app_path" "$result_dir/app.app"
  app_path="$result_dir/app.app"
  [[ -s "$app_path/main.jsbundle" && -s "$app_path/Assets.car" ]] ||
    fail 'Release 缺少内置 JavaScript 或资源目录。'
  [[ -n "$(find "$app_path" -path '*/assets/*' -type f -print -quit)" ]] ||
    fail 'Release 缺少 Metro 打包的静态资源。'
  bundle_executable="$app_path/$(/usr/libexec/PlistBuddy -c 'Print :CFBundleExecutable' "$app_path/Info.plist")"
  if LC_ALL=C grep -aq 'ExpoDevLauncherReactDelegateHandler' "$bundle_executable"; then
    fail 'Release 二进制仍包含 Expo Development Launcher。'
  fi
  LC_ALL=C grep -aqF "$api_url" "$app_path/main.jsbundle" || fail 'Release 未内置默认远程 API 地址。'
fi
[[ "$(/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$app_path/Info.plist")" == "$bundle_id" ]] ||
  fail '产物 Bundle ID 与构建配置不一致。'
if [[ "$signed" == 1 ]]; then
  codesign --verify --deep --strict "$app_path"
  security cms -D -i "$app_path/embedded.mobileprovision" -o "$result_dir/profile.plist"
  plutil -convert json -o "$result_dir/profile.json" "$result_dir/profile.plist"
fi

if [[ "$mode" == release ]]; then
  version="$(/usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' "$app_path/Info.plist")"
  KTALK_HEALTH_CHECKED="$signed" node scripts/ios-result.cjs record "$result_dir" "$version" "$build_number" "$commit" "$team" "$bundle_id" "$device"
  if [[ "$signed" == 1 ]]; then
    printf '%s\n' "$build_number" >"$state/release-build-number"
    printf '%s\n' "$result_dir/release.json" >"$state/latest-release"
  fi
fi
printf '构建产物 %s\n' "$app_path"
if [[ "$option" == --build-only || "$option" == --verify-build ]]; then
  printf '本次仅构建，未安装。\n'
  exit 0
fi
if [[ -z "$device" ]]; then
  fail '已保留签名产物。当前未检测到可安装的 iPhone 13，尚未安装。'
fi
xcrun devicectl device install app --device "$device" "$app_path"
if [[ "$mode" == release ]]; then
  node scripts/ios-result.cjs installed "$result_dir"
  printf 'Release 已覆盖安装。发布记录 %s/release.json\n' "$result_dir"
else
  xcrun devicectl device process launch --device "$device" "$bundle_id"
  rmdir "$lock"
  trap - EXIT
  cd app
  exec ./node_modules/.bin/expo start "${metro_args[@]}"
fi
