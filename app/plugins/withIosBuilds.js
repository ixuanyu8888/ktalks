const fs = require('node:fs/promises');
const path = require('node:path');
const { IOSConfig, withDangerousMod, withEntitlementsPlist, withInfoPlist, withXcodeProject } = require('expo/config-plugins');
const { dev, release, team } = require('../ios-builds.json');

module.exports = function withIosBuilds(config) {
  // This project schedules local notifications. Personal Team signing does not
  // provision the APNs entitlement for remote push.
  config = withEntitlementsPlist(config, (mod) => {
    delete mod.modResults['aps-environment'];
    return mod;
  });

  config = withInfoPlist(config, (mod) => {
    const info = mod.modResults;
    info.CFBundleDisplayName = '$(KTALK_DISPLAY_NAME)';
    info.CFBundleVersion = '$(CURRENT_PROJECT_VERSION)';
    info.CFBundleURLTypes = [{
      CFBundleURLSchemes: ['$(KTALK_URL_SCHEME)', '$(PRODUCT_BUNDLE_IDENTIFIER)', '$(KTALK_EXPO_SCHEME)'],
    }];
    return mod;
  });

  config = withDangerousMod(config, ['ios', async (mod) => {
    const { projectRoot, platformProjectRoot } = mod.modRequest;
    const name = IOSConfig.XcodeUtils.getProjectName(projectRoot);
    const iconSet = path.join(platformProjectRoot, name, 'Images.xcassets', 'DevAppIcon.appiconset');
    await fs.mkdir(iconSet, { recursive: true });
    await fs.copyFile(path.join(projectRoot, 'assets/icon-dev.png'), path.join(iconSet, 'Icon.png'));
    await fs.writeFile(path.join(iconSet, 'Contents.json'), JSON.stringify({
      images: [{ filename: 'Icon.png', idiom: 'universal', platform: 'ios', size: '1024x1024' }],
      info: { author: 'xcode', version: 1 },
    }, null, 2) + '\n');
    return mod;
  }]);

  return withXcodeProject(config, (mod) => {
    for (const [configuration, variant, icon, scheme, expoScheme] of [
      ['Debug', dev, 'DevAppIcon', 'ktalk', 'exp+ktalk'],
      ['Release', release, 'AppIcon', 'ktalk-release', 'exp+ktalk-release'],
    ]) {
      const { buildSettings } = IOSConfig.Target.getXCBuildConfigurationFromPbxproj(mod.modResults, {
        buildConfiguration: configuration,
      });
      Object.assign(buildSettings, {
        ASSETCATALOG_COMPILER_APPICON_NAME: icon,
        CODE_SIGN_STYLE: 'Automatic',
        DEVELOPMENT_TEAM: team,
        PRODUCT_BUNDLE_IDENTIFIER: variant.bundleId,
        KTALK_DISPLAY_NAME: JSON.stringify(variant.name),
        KTALK_URL_SCHEME: scheme,
        KTALK_EXPO_SCHEME: JSON.stringify(expoScheme),
        CURRENT_PROJECT_VERSION: 1,
        CODE_SIGN_ENTITLEMENTS: mod.modRequest.projectName + '/' + mod.modRequest.projectName + '.entitlements',
      });
    }
    return mod;
  });
};
