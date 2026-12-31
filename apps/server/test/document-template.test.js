import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import JSZip from 'jszip';
import { fillOfficeTemplate } from '../src/document-template.js';

const officeParts={docx:'word/document.xml',xlsx:'xl/worksheets/sheet1.xml',pptx:'ppt/slides/slide1.xml'};

for(const[extension,part]of Object.entries(officeParts))test(`fills and XML-escapes variables in ${extension.toUpperCase()} templates`,async()=>{
  const zip=new JSZip();
  zip.file(part,'<root><text>{{ dossier.reference }}</text><value>{{client.name}}</value><untouched>{{unknown}}</untouched></root>');
  const input=await zip.generateAsync({type:'nodebuffer'}),output=await fillOfficeTemplate(input,extension,{'dossier.reference':'2026.12.0001','client.name':'A & B <Partners>'});
  const result=await JSZip.loadAsync(output),xml=await result.file(part).async('string');
  assert.match(xml,/2026\.12\.0001/);
  assert.match(xml,/A &amp; B &lt;Partners&gt;/);
  assert.match(xml,/\{\{unknown\}\}/);
});

test('rejects unsupported template packages',async()=>{
  await assert.rejects(fillOfficeTemplate(Buffer.from('invalid'),'odt',{}),/DOCX, XLSX and PPTX/);
});

test('fills a Word placeholder even when OnlyOffice splits it across formatted text runs',async()=>{
  const zip=new JSZip();
  zip.file('word/document.xml','<w:document xmlns:w="urn:test"><w:p><w:r><w:t>Client: {{client.</w:t></w:r><w:r><w:rPr/><w:t>name}}</w:t></w:r></w:p></w:document>');
  const output=await fillOfficeTemplate(await zip.generateAsync({type:'nodebuffer'}),'docx',{'client.name':'Van der Wal & Co'});
  const result=await JSZip.loadAsync(output),xml=await result.file('word/document.xml').async('string');
  assert.match(xml,/Client: Van der Wal &amp; Co/);
  assert.doesNotMatch(xml,/client\./);
  assert.match(xml,/<w:r><w:rPr\/><w:t><\/w:t><\/w:r>/);
});

test('Themis exposes variable editing, guided document creation and the OnlyOffice plugin package',async()=>{
  const[server,ui,migration,pluginConfig,pluginScript]=await Promise.all([
    readFile(new URL('../src/app.js',import.meta.url),'utf8'),readFile(new URL('../public/app.js',import.meta.url),'utf8'),
    readFile(new URL('../migrations/037_document_template_variables.sql',import.meta.url),'utf8'),
    readFile(new URL('../public/onlyoffice-plugin/config.json',import.meta.url),'utf8'),readFile(new URL('../public/onlyoffice-plugin/plugin.js',import.meta.url),'utf8')
  ]);
  assert.match(migration,/CREATE TABLE IF NOT EXISTS document_template_variables/);
  assert.match(server,/document-templates\/:id\/variables/);
  assert.match(server,/onlyoffice-plugin\/download/);
  assert.match(server,/fillOfficeTemplate\(template\.content,template\.extension,resolved\.values\)/);
  assert.match(ui,/manage-template-variables/);
  assert.match(ui,/wireDocumentTemplatePicker/);
  assert.match(ui,/Download OnlyOffice plugin/);
  assert.equal(JSON.parse(pluginConfig).name,'Themis Template Variables');
  assert.match(pluginScript,/executeMethod\('PasteText'/);
});
