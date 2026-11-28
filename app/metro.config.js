const path = require('node:path');
const { getDefaultConfig } = require('expo/metro-config');

const config = getDefaultConfig(__dirname);
// The client and database seed read the same static content.
config.watchFolders = [
  ...config.watchFolders,
  path.resolve(__dirname, '../server/prisma/seed-data'),
];

module.exports = config;
