import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

test('all public entry points use Themis branding and the required login title',async()=>{
  const[index,itsm,portal]=await Promise.all([
    readFile(new URL('../public/index.html',import.meta.url),'utf8'),
    readFile(new URL('../public/itsm.html',import.meta.url),'utf8'),
    readFile(new URL('../public/portal.html',import.meta.url),'utf8')
  ]);
  assert.match(index,/<title>Themis<\/title>/);
  assert.match(index,/<h1>OpacIT Omphalos Themis<\/h1>/);
  assert.match(index,/<strong>Themis<\/strong>/);
  assert.doesNotMatch(index,/DOMINO WORKSPACE|<strong>Domino<\/strong>/);
  assert.match(itsm,/<title>Themis ITSM<\/title>/);
  assert.match(itsm,/<h1>OpacIT Omphalos Themis<\/h1>/);
  assert.match(portal,/<title>Themis Selfservice<\/title>/);
  assert.match(portal,/<h1>OpacIT Omphalos Themis<\/h1>/);
  assert.match(portal,/<strong>Themis<\/strong>/);
});

test('desktop and release packages are visibly named Themis while compatibility identifiers remain stable',async()=>{
  const[desktopText,main,packager]=await Promise.all([
    readFile(new URL('../../desktop/package.json',import.meta.url),'utf8'),
    readFile(new URL('../../desktop/src/main.js',import.meta.url),'utf8'),
    readFile(new URL('../../../scripts/package-server.mjs',import.meta.url),'utf8')
  ]),desktop=JSON.parse(desktopText);
  assert.equal(desktop.build.productName,'Themis');
  assert.equal(desktop.build.artifactName,'Themis-${version}-${arch}.${ext}');
  assert.equal(desktop.build.appId,'nl.domino.desktop');
  assert.match(main,/app\.setName\('Themis'\)/);
  assert.match(main,/app\.setPath\('userData', path\.join\(app\.getPath\('appData'\), 'Domino'\)\)/);
  assert.match(packager,/`Themis-server-\$\{version\}`/);
});
