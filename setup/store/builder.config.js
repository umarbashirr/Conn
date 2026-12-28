'use strict';
/* The Microsoft Store package: `npx electron-builder --config
   setup/store/builder.config.js --win appx`, on Windows only, after
   setup/store/conn-cli.csproj is built into dist/store. The Store signs it, so it
   opens with no "unknown publisher" warning.

   The three names come from Partner Center (Product identity) once "Conn" is
   reserved there. Without them the package is for testing: it can be signed
   with a certificate made on the spot, and the Store would refuse it. */
const { build } = require('../../package.json');

module.exports = {
  ...build,
  // The Windows 11 kit: the default one is from 2018 and refuses a manifest
  // with what extensions.xml uses.
  toolsets: { winCodeSign: '1.1.0' },
  win: {
    ...build.win,
    target: [{ target: 'appx', arch: ['x64'] }],
    extraFiles: [{ from: 'dist/store/conn-cli.exe', to: 'bin/conn-cli.exe' }],
  },
  appx: {
    identityName: process.env.CONN_STORE_IDENTITY || 'Conn.Test',
    publisher: process.env.CONN_STORE_PUBLISHER || 'CN=Conn Test',
    publisherDisplayName: process.env.CONN_STORE_PUBLISHER_NAME || 'Conn Test',
    applicationId: 'Conn',
    displayName: 'Conn',
    backgroundColor: 'transparent',
    languages: ['en-US'],
    minVersion: '10.0.19041.0',
    maxVersionTested: '10.0.26100.0',
    artifactName: 'conn-${version}-${arch}.appx',
    customManifestPath: 'setup/store/appxmanifest.xml',
    customExtensionsPath: 'setup/store/extensions.xml',
  },
};
