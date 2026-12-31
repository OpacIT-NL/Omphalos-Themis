import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import test from 'node:test';

test('ITSM parity migration retains the original relational workflows', async () => {
  const sql = await fs.readFile(new URL('../migrations/021_itsm_feature_parity.sql', import.meta.url), 'utf8');
  for (const table of [
    'itsm_template_activities',
    'itsm_asset_configurations',
    'itsm_asset_configuration_assets',
    'itsm_asset_connections',
    'itsm_form_presence',
    'itsm_api_tokens',
    'itsm_imap_imports'
  ]) assert.match(sql, new RegExp(`CREATE TABLE IF NOT EXISTS ${table}`));
  assert.match(sql, /itsm_portal_enabled/);
  assert.match(sql, /itsm_portal_password_hash/);
});

test('ITSM server exposes parity routes with instance scoping', async () => {
  const source = await fs.readFile(new URL('../src/app.js', import.meta.url), 'utf8');
  for (const route of [
    '/api/itsm/records/:id/presence',
    '/api/itsm/records/:id/links',
    '/api/itsm/template-activities',
    '/api/itsm/asset-configurations',
    '/api/itsm/asset-connections',
    '/api/itsm/api-tokens',
    '/api/itsm/profile/password',
    '/api/itsm/records/:id/comments/:commentId',
    '/api/itsm/records/:id/send-mail-rule',
    '/api/itsm/users/:id/groups',
    '/api/itsm/groups/:id/members',
    '/api/itsm/update-status',
    '/api/itsm/v1'
  ]) assert.match(source, new RegExp(route.replaceAll('/', '\\/').replaceAll(':', '\\:')));
  assert.match(source, /asset_configuration_template/);
  assert.match(source, /validateAssetConfigurationTemplate/);
  assert.match(source, /timingSafeEqual/);
  assert.match(source, /request\.user\.instanceId/);
});
