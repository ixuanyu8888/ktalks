const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const [action, location, ...args] = process.argv.slice(2);
const recordPath = path.join(location, 'release.json');
const save = (value) => fs.writeFileSync(recordPath, JSON.stringify(value, null, 2) + '\n');

if (action === 'device') {
  const { result } = JSON.parse(fs.readFileSync(location, 'utf8'));
  const devices = (result?.devices ?? []).filter((d) =>
    d.connectionProperties?.pairingState === 'paired' &&
    d.connectionProperties?.tunnelState === 'connected'
  );
  const requested = process.env.KTALK_IOS_DEVICE;
  const matches = devices.filter((d) => requested
    ? d.identifier === requested || d.hardwareProperties?.udid === requested
    : d.hardwareProperties?.productType === 'iPhone14,5'
  );
  if (matches.length > 1) throw new Error('检测到多台 iPhone 13，请设置 KTALK_IOS_DEVICE。');
  if (matches.length === 1) console.log(matches[0].hardwareProperties?.udid ?? matches[0].identifier);
} else if (action === 'record') {
  const [version, buildNumber, commit, team, bundleId, device] = args;
  const profilePath = path.join(location, 'profile.json');
  let signing = null;
  if (fs.existsSync(profilePath)) {
    const profile = JSON.parse(fs.readFileSync(profilePath, 'utf8'));
    if (!profile.ProvisionedDevices?.length || (device && !profile.ProvisionedDevices.includes(device)) ||
        profile.TeamIdentifier?.[0] !== team || profile.Entitlements?.['application-identifier'] !== `${team}.${bundleId}` ||
        !(Date.parse(profile.ExpirationDate) > Date.now())) {
      throw new Error('设备安装描述文件的团队、App 标识、设备或到期时间不符合当前构建。');
    }
    signing = { profile: profile.Name, team, type: 'Apple Development', expiresAt: profile.ExpirationDate };
  }
  save({
    version, buildNumber, commit, bundleId, builtAt: new Date().toISOString(),
    changes: process.env.KTALK_RELEASE_NOTES || execFileSync('git', ['show', '-s', '--format=%B', commit], { encoding: 'utf8' }).trim(),
    backendCompatibility: process.env.KTALK_BACKEND_COMPATIBILITY || (process.env.KTALK_HEALTH_CHECKED === '1'
      ? 'API、PostgreSQL 和 Redis 健康。业务兼容性须经设备验收。'
      : '仅检查构建，未运行远程健康和业务验证。'),
    checks: '客户端 TypeScript、ESLint，服务端 TypeScript、单测，iOS Release 编译与产物检查',
    signing, installation: signing ? 'pending' : 'verification-only',
  });
  console.log(fs.readFileSync(recordPath, 'utf8').trim());
} else if (action === 'installed') {
  save({ ...JSON.parse(fs.readFileSync(recordPath, 'utf8')), installation: 'installed', installedAt: new Date().toISOString() });
} else {
  throw new Error('未知 iOS 结果操作');
}
