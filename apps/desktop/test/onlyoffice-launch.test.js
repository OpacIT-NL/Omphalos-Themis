import assert from 'node:assert/strict';
import test from 'node:test';
import { onlyOfficeArguments, onlyOfficeCommandPrefix } from '../src/onlyoffice-launch.js';

test('native ONLYOFFICE launch contains only the requested document argument', () => {
  const prefix = onlyOfficeCommandPrefix({
    executable: '/opt/onlyoffice/desktopeditors/DesktopEditors',
    hostLaunch: false,
    platform: 'xcb'
  });
  assert.deepEqual(onlyOfficeArguments(prefix, '/tmp/domino-onlyoffice/document.docx'), [
    '--edit=/tmp/domino-onlyoffice/document.docx'
  ]);
});

test('Flatpak host launch passes Qt platform through the environment', () => {
  const prefix = onlyOfficeCommandPrefix({
    executable: '/opt/onlyoffice/desktopeditors/DesktopEditors',
    hostLaunch: true,
    platform: 'xcb',
    libraryPath: '/opt/onlyoffice/desktopeditors'
  });
  const args = onlyOfficeArguments(prefix, '/var/lib/domino/document.docx');
  assert.deepEqual(args, [
    '--host',
    '--env=LD_LIBRARY_PATH=/opt/onlyoffice/desktopeditors',
    '--env=QT_QPA_PLATFORM=xcb',
    '/opt/onlyoffice/desktopeditors/DesktopEditors',
    '--edit=/var/lib/domino/document.docx'
  ]);
  assert.equal(args.includes('--platform'), false);
  assert.equal(args.includes('xcb'), false);
});
