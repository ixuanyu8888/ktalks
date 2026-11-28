const fs = require('node:fs/promises');
const plist = require('@expo/plist').default;
const { IOSConfig, withEntitlementsPlist, withXcodeProject } = require('expo/config-plugins');

function previewEntitlementsPath(releasePath) {
  return releasePath.replace(/\.entitlements$/, '.debug.entitlements');
}

module.exports = function withPreviewSigning(config) {
  config = withEntitlementsPlist(config, async (config) => {
    const { modResults, modRequest } = config;
    if (!modRequest.introspect) {
      const releasePath = IOSConfig.Entitlements.getEntitlementsPath(modRequest.projectRoot);
      const debugEntitlements = { ...modResults };
      delete debugEntitlements['aps-environment'];
      await fs.writeFile(previewEntitlementsPath(releasePath), plist.build(debugEntitlements));
    }
    return config;
  });

  return withXcodeProject(config, (config) => {
    const project = config.modResults;
    const release = IOSConfig.Target.getXCBuildConfigurationFromPbxproj(project);
    const debug = IOSConfig.Target.getXCBuildConfigurationFromPbxproj(project, { buildConfiguration: 'Debug' });
    debug.buildSettings.CODE_SIGN_ENTITLEMENTS = previewEntitlementsPath(release.buildSettings.CODE_SIGN_ENTITLEMENTS);
    return config;
  });
};
