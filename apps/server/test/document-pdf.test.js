import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { pdfConvertibleExtensions, pdfDocumentName } from '../src/document-pdf.js';

test('PDF conversion accepts office formats and creates a safe PDF name',()=>{
  for(const extension of ['doc','docx','odt','rtf','xls','xlsx','ods','csv','ppt','pptx','odp'])assert.ok(pdfConvertibleExtensions.has(extension));
  assert.deepEqual(pdfDocumentName('Quarterly report.docx'),{inputName:'Quarterly report.docx',outputName:'Quarterly report.pdf'});
  assert.deepEqual(pdfDocumentName('../../unsafe name.xlsx'),{inputName:'unsafe name.xlsx',outputName:'unsafe name.pdf'});
  assert.throws(()=>pdfDocumentName('malware.exe'),/Word, spreadsheet and presentation/);
});

test('server conversion uses a shell-free configured process and stores a versioned PDF',async()=>{
  const[module,server,config]=await Promise.all([
    readFile(new URL('../src/document-pdf.js',import.meta.url),'utf8'),
    readFile(new URL('../src/app.js',import.meta.url),'utf8'),
    readFile(new URL('../src/config.js',import.meta.url),'utf8')
  ]);
  assert.match(module,/spawn\(executable,args,\{shell:false/);
  assert.match(module,/--headless/);
  assert.match(module,/--convert-to','pdf'/);
  assert.match(module,/finally\{await rm\(root,\{recursive:true,force:true\}\)/);
  assert.match(server,/documents\/:documentId\/convert-to-pdf/);
  assert.match(server,/document\.converted_to_pdf/);
  assert.match(server,/INSERT INTO dossier_document_versions/);
  assert.match(config,/DOCUMENT_PDF_CONVERTER_PATH/);
});

test('file preview and context menu expose Convert to PDF only for supported documents',async()=>{
  const ui=await readFile(new URL('../public/app.js',import.meta.url),'utf8');
  assert.match(ui,/data-action="convert-document-pdf"/);
  assert.match(ui,/Convert to PDF/);
  assert.match(ui,/\['word','sheet','slide'\]\.includes/);
});
