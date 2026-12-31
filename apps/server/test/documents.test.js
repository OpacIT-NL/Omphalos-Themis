import test from 'node:test';
import assert from 'node:assert/strict';
import JSZip from 'jszip';
import { createBlankDocument, documentTypes } from '../src/documents.js';

const requiredParts = {
  docx: ['[Content_Types].xml', '_rels/.rels', 'word/document.xml'],
  xlsx: ['[Content_Types].xml', '_rels/.rels', 'xl/workbook.xml', 'xl/worksheets/sheet1.xml'],
  pptx: ['[Content_Types].xml', '_rels/.rels', 'ppt/presentation.xml', 'ppt/slides/slide1.xml']
};

for (const [type, parts] of Object.entries(requiredParts)) {
  test(`creates a structurally complete blank ${type.toUpperCase()} package`, async () => {
    const document = await createBlankDocument(type);
    assert.equal(document.contentType, documentTypes[type]);
    const archive = await JSZip.loadAsync(document.content);
    for (const part of parts) assert.ok(archive.file(part), `missing ${part}`);
  });
}

test('rejects unsupported blank document formats', async () => {
  await assert.rejects(createBlankDocument('exe'), /DOCX, XLSX or PPTX/);
});
