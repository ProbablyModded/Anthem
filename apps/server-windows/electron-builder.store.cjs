// Store package configuration. The package identity values come from Partner Center after the app name is reserved.
const build = require('./package.json').build;
const identityName = process.env.ANTHEM_SERVER_IDENTITY_NAME;
const publisher = process.env.ANTHEM_STORE_PUBLISHER;
const publisherDisplayName = process.env.ANTHEM_STORE_PUBLISHER_DISPLAY_NAME;
const required = {
  ANTHEM_SERVER_IDENTITY_NAME: identityName,
  ANTHEM_STORE_PUBLISHER: publisher,
  ANTHEM_STORE_PUBLISHER_DISPLAY_NAME: publisherDisplayName,
};
const missing = Object.entries(required).filter(([, value]) => !value).map(([name]) => name);
if (missing.length) {
  throw new Error(`Set the Partner Center values before building: ${missing.join(', ')}`);
}
if (process.platform !== 'win32') {
  throw new Error('Microsoft Store AppX packages must be built on Windows.');
}

module.exports = {
  ...build,
  electronVersion: require('electron/package.json').version,
  win: {
    ...build.win,
    target: ['appx'],
  },
  appx: {
    identityName,
    publisher,
    publisherDisplayName,
    applicationId: 'AnthemServer',
    displayName: 'Anthem Server',
    backgroundColor: '#0b1020',
    languages: ['en-US'],
    showNameOnTiles: true,
    addAutoLaunchExtension: true,
  },
};
