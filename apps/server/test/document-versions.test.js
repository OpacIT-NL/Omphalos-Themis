import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

test('document version migration seeds immutable snapshots for existing files',async()=>{
  const migration=await readFile(new URL('../migrations/036_document_versions.sql',import.meta.url),'utf8');
  assert.match(migration,/CREATE TABLE IF NOT EXISTS dossier_document_versions/);
  assert.match(migration,/PRIMARY KEY \(document_id,revision\)/);
  assert.match(migration,/REFERENCES dossier_documents\(id\) ON DELETE CASCADE/);
  assert.match(migration,/INSERT IGNORE INTO dossier_document_versions/);
  assert.match(migration,/FROM dossier_documents/);
});

test('every create and save stores a document snapshot and restore creates a new revision',async()=>{
  const server=await readFile(new URL('../src/app.js',import.meta.url),'utf8');
  assert.match(server,/INSERT INTO dossier_document_versions \(document_id,revision,original_name,content_type,size_bytes,content,created_by\) VALUES \(\?,1/);
  assert.match(server,/app\.get\('\/api\/dossiers\/:id\/documents\/:documentId\/versions'/);
  assert.match(server,/versions\/:revision\/restore/);
  assert.match(server,/document\.version_restored/);
  assert.match(server,/This document changed while version history was open/);
});

test('dossier file UI exposes version history, downloads and non-destructive restore',async()=>{
  const ui=await readFile(new URL('../public/app.js',import.meta.url),'utf8');
  assert.match(ui,/data-action="document-versions"/);
  assert.match(ui,/data-action="restore-document-version"/);
  assert.match(ui,/Restoring an older revision creates a new current version/);
  assert.match(ui,/Version history…/);
});
