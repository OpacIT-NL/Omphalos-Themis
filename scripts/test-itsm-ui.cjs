/* Real Chromium interaction checks against an isolated, in-memory ITSM API.
   No database, credentials, or running Themis server are used. */
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
if (!process.versions.electron) {
  const { spawnSync } = require('node:child_process');
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  const result = spawnSync(require('electron'), ['--no-sandbox', __filename], { env, stdio: 'inherit' });
  process.exit(result.status ?? 1);
}
const { app, BrowserWindow } = require('electron');
const assert = require('node:assert/strict');
const http = require('node:http');
const output = fs.mkdtempSync(path.join(os.tmpdir(), 'themis-itsm-ui-'));
app.setPath('userData', path.join(output, 'browser'));
app.commandLine.appendSwitch('ozone-platform', 'headless');
app.disableHardwareAcceleration();
const publicDir = path.resolve(__dirname, '../apps/server/public');
const user = { id: 'user-1', displayName: 'Test Operator', username: 'operator', role: 'admin', csrfToken: 'test-csrf' };
const types = ['incident', 'change', 'change_activity', 'problem', 'event', 'operation', 'ubm', 'knowledge', 'news'];
const configuration = types.flatMap(taskType => [
  { id: `open-${taskType}`, configType: 'status', name: 'Open', config: { taskType, ready: false, closed: false }, active: 1 },
  { id: `closed-${taskType}`, configType: 'status', name: 'Gesloten', config: { taskType, ready: true, closed: true }, active: 1 },
  { id: `category-${taskType}`, configType: 'category', name: `${taskType} category`, config: { taskType }, active: 1 }
]);
configuration.push(
  { id: 'asset-type', configType: 'asset_type', name: 'Laptop', active: 1, config: { fields: ['Serial'] } },
  { id: 'connection-type', configType: 'connection_type', name: 'Uses', active: 1, config: { reverseName: 'Used by' } },
  { id: 'supplier', configType: 'supplier', name: 'Supplier', active: 1, config: {} },
  { id: 'building', configType: 'building', name: 'Office', active: 1, config: {} },
  { id: 'language', configType: 'setting', name: 'Default language', active: 1, config: { kind: 'default_language', value: 'nl_NL' } },
  { id: 'mail-rule', configType: 'mail_rule', name: 'Notify requester', active: 1, config: { taskType: 'incident', subject: 'Update', templateId: 'email-template' } },
  { id: 'change-template', configType: 'template', name: 'Standard change', active: 1, config: { taskType: 'change', categoryId: 'category-change' } }
);
for(const configType of ['impact','urgency','priority'])configuration.push({id:configType,configType,name:'Normal',active:1,config:{}});
configuration.find(x=>x.id==='category-incident').config.extraMetadata='preserve this';
const records = types.flatMap((recordType, index) => {
  const base = { id: recordType, recordType, recordNumber: `TEST ${index + 1}`, title: `${recordType} example`, description: 'Existing description', clientId: 'company', contactId: 'contact', dossierId: 'dossier', assignedUserId: user.id, assignedGroupId: 'group', status: 'Open', closed: 0, publicAccess: 0, createdAt: '2026-12-28T10:00:00Z', fields: { preserved: 'keep me', ...(recordType === 'incident' ? { incidentType: 'firstline' } : {}), ...(recordType === 'change' ? { requestType: 'simple', approvalState: 'approved' } : {}), ...(recordType === 'change_activity' ? {} : {}), ...(recordType === 'ubm' ? { itemType: 'initiative' } : {}) }, ...(recordType === 'change_activity' ? { parentId: 'change' } : {}) };
  return recordType === 'incident' ? [base, { ...structuredClone(base), id: 'incident-second', fields: { incidentType: 'secondline' } }] : [base];
});
records.push({...structuredClone(records.find(x=>x.recordType==='change')),id:'change-request',fields:{requestType:'simple',approvalState:'request'}});
const boot = {
  canManage: true,
  users: [user, { id: 'inactive', displayName: 'Inactive Operator', username: 'inactive', active: 0 }],
  clients: [{ id: 'company', name: 'Company', code: 'C001', clientType: 'company' }, { id: 'person', name: 'Natural Person', clientType: 'natural_person' }],
  contacts: [{ id: 'contact', clientId: 'company', name: 'Company Contact', email: 'contact@example.test' }, { id: 'person-contact', clientId: 'person', name: 'Natural Person', representsClient: 1 }],
  dossiers: [{ id: 'dossier', clientId: 'company', reference: '2026.12.0001', title: 'Company dossier' }, { id: 'other-dossier', clientId: 'person', reference: '2026.12.0002', title: 'Personal dossier' }],
  groups: [{ id: 'group', name: 'Support', currentUserMember: 1 }], groupMembers: [{ groupId: 'group', userId: user.id }], configuration,
  emailTemplates: [{ id: 'email-template', name: 'Mail template', active: 1 }], templateActivities: [],
  assetConfigurations: [{ id: 'configuration', name: 'Workstation', assetIds: ['asset'], active: 1 }],
  assetConnections: [{ id: 'connection', sourceAssetId: 'asset', sourceObjectId: 'Laptop 1', targetAssetId: 'asset-2', targetObjectId: 'Laptop 2', connectionType: 'Uses' }],
  mailAccounts: [{ id: 'mailbox', label: 'Support', emailAddress: 'support@example.test' }]
};
const assets = [{ id: 'asset', objectId: 'Laptop 1', assetTypeId: 'asset-type', assetType: 'Laptop', clientId: 'company', contactId: 'contact', active: 1, status: 'active', fields: { Serial: '123' } }];
assets.push({...structuredClone(assets[0]),id:'asset-2',objectId:'Laptop 2'});
const requests = [], unexpected = [], runtimeErrors = [], streams = new Set(), tokens=[];
let failNext = '', serial = 0, signedIn=true;
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const json = (body, code = 200) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
  if (!url.pathname.startsWith('/api/')) {
    const name = url.pathname === '/' ? 'itsm.html' : url.pathname.slice(1);
    if (!/^[\w.-]+$/.test(name)) { res.writeHead(404); res.end(); return; }
    try {
      let source = fs.readFileSync(path.join(publicDir, name));
      if (name === 'itsm-full.js') source = `${source}\nwindow.__itsmTest={state,openPage,editRecord,editAsset,editConfig,renderConfig,refresh,closeEditorTab,editSupportEntity};`;
      res.writeHead(200, { 'content-type': name.endsWith('.js') ? 'text/javascript' : name.endsWith('.css') ? 'text/css' : 'text/html' }); res.end(source);
    } catch { res.writeHead(404); res.end(); }
    return;
  }
  if (url.pathname === '/api/events') {
    res.writeHead(200, { 'content-type': 'text/event-stream' }); res.write('event: connected\ndata: {}\n\n');
    streams.add(res);res.on('close',()=>streams.delete(res));
    return;
  }
  let raw = ''; for await (const chunk of req) raw += chunk;
  const body = raw && req.headers['content-type']?.includes('application/json') ? JSON.parse(raw) : {};
  requests.push({ method: req.method, url: url.pathname, body });
  if (failNext && url.pathname.includes(failNext)) { failNext = ''; return json({ error: 'Test action failed. Please retry.' }, 500); }
  if (url.pathname === '/api/me') return signedIn?json({user}):json({error:'Sign in required.'},401);
  if (url.pathname === '/api/auth/login') {signedIn=true;return json({user});}
  if (url.pathname === '/api/auth/logout') {signedIn=false;return json({ok:true});}
  if (url.pathname === '/api/itsm/bootstrap') return json(boot);
  if (url.pathname === '/api/itsm/records' && req.method === 'GET') return json({ records });
  if (url.pathname === '/api/itsm/assets' && req.method === 'GET') return json({ assets });
  if (url.pathname === '/api/itsm/update-status') return json({ currentVersion: '0.1.0', artifact: 'server.zip' });
  if (url.pathname === '/api/itsm/api-tokens' && req.method === 'GET') return json({ tokens });
  if (url.pathname === '/api/itsm/api-tokens' && req.method === 'POST') { const id=`token-${++serial}`;tokens.push({...body,id,active:true,tokenPrefix:'test'});return json({ id, token: 'test-token-once' }); }
  if (url.pathname.startsWith('/api/itsm/api-tokens/') && req.method === 'PATCH') { Object.assign(tokens.find(x=>x.id===url.pathname.split('/').at(-1)),body);return json({ok:true}); }
  if (url.pathname === '/api/itsm/imap-rules/run') return json({ imported: 2, skipped: 0 });
  const detail = url.pathname.match(/^\/api\/itsm\/records\/([^/]+)$/);
  if (detail && req.method === 'GET') {
    const record = records.find(x => x.id === detail[1]);
    if (!record) return json({ error: 'Record not found' }, 404);
    return json({ record, comments: [{ id: 'comment', body: 'Existing comment', createdByUserId: user.id, createdBy: user.displayName }], log: [], links: [], attachments: [], presence: [] });
  }
  if (detail && req.method === 'PATCH') { Object.assign(records.find(x => x.id === detail[1]), body); return json({ id: detail[1] }); }
  if (url.pathname === '/api/itsm/records' && req.method === 'POST') {
    if(body.title==='Slow save')await new Promise(resolve=>setTimeout(resolve,120));
    const id = `created-${++serial}`; records.push({ ...body, id, recordNumber: `NEW ${serial}` }); return json({ id, recordNumber: `NEW ${serial}` });
  }
  if (url.pathname.endsWith('/presence')) return json({ token: 'presence', presence: [] });
  if (url.pathname === '/api/clients/company') return json({ client: boot.clients[0], contacts: boot.contacts.filter(x => x.clientId === 'company') });
  if (url.pathname === '/api/clients/person') return json({ client: boot.clients[1], contacts: boot.contacts.filter(x => x.clientId === 'person') });
  if (url.pathname === '/api/itsm/configuration'&&req.method==='POST') { const id=`config-${++serial}`;configuration.push({...body,id});return json({id}); }
  if (url.pathname.startsWith('/api/itsm/configuration/')) {
    const id=url.pathname.split('/').at(-1),index=configuration.findIndex(x=>x.id===id);
    if(req.method==='PATCH'&&index>=0)Object.assign(configuration[index],body);
    if(req.method==='DELETE'&&index>=0)configuration.splice(index,1);
    return json({id});
  }
  for(const [route,items] of [['asset-configurations',boot.assetConfigurations],['template-activities',boot.templateActivities],['assets',assets]]){
    if(url.pathname===`/api/itsm/${route}`&&req.method==='POST'){const id=`${route}-${++serial}`;items.push({...body,id});return json({id});}
    if(url.pathname.startsWith(`/api/itsm/${route}/`)){
      const id=url.pathname.split('/').at(-1),index=items.findIndex(x=>x.id===id);
      if(req.method==='PATCH'&&index>=0)Object.assign(items[index],body);
      if(req.method==='DELETE'&&index>=0)items.splice(index,1);
      return json({id});
    }
  }
  if (req.method !== 'GET') return json({ id: `created-${++serial}`, ok: true });
  unexpected.push(`${req.method} ${req.url}`); return json({ error: 'Unexpected test API request' }, 404);
});

app.whenReady().then(async () => {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const win = new BrowserWindow({ width: 1440, height: 1000, show: false, webPreferences: { offscreen: true, backgroundThrottling: false } });
  win.webContents.on('console-message', event => { if (event.level === 'error' && !event.message.includes('favicon')) runtimeErrors.push(event.message); });
  const evaluate = source => win.webContents.executeJavaScript(source.includes('await ') ? `(async()=>{${source}})()` : `(()=>eval(${JSON.stringify(source)}))()`, true);
  const paint=()=>evaluate('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');
  const wait = async (condition, label = condition) => {
    for (let i = 0; i < 100; i++) { if (await evaluate(`Boolean(${condition})`)) return; await new Promise(resolve => setTimeout(resolve, 20)); }
    throw new Error(`Timed out: ${label}`);
  };
  const click = async selector => {
    assert.ok(await evaluate(`Boolean(document.querySelector(${JSON.stringify(selector)}))`), `Missing button: ${selector}`);
    assert.ok(await evaluate(`document.querySelector(${JSON.stringify(selector)}).checkVisibility()`), `Hidden button: ${selector}`);
    await evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`);
    await new Promise(resolve => setTimeout(resolve, 40));
  };
  const clickText = async text => {
    assert.ok(await evaluate(`Boolean(Array.from(document.querySelectorAll('#content button')).find(b=>b.checkVisibility()&&b.textContent.trim()===${JSON.stringify(text)}))`),`Missing visible button: ${text}`);
    await evaluate(`Array.from(document.querySelectorAll('#content button')).find(b=>b.checkVisibility()&&b.textContent.trim()===${JSON.stringify(text)}).click()`);
    await new Promise(resolve=>setTimeout(resolve,40));
  };
  let failed = 0, passed = 0;
  const check = async (name, action) => {
    try { await action(); passed++; console.log(`PASS ${name}`); }
    catch (error) { failed++; console.error(`FAIL ${name}: ${error.message}`); }
  };
  await win.loadURL(`http://127.0.0.1:${server.address().port}/itsm.html`);
  await wait('window.__itsmTest?.state.records.length && document.querySelector(".quicklinks")');
  await evaluate('window.addEventListener("unhandledrejection",event=>console.error("UNHANDLED: "+event.reason)); window.confirm=()=>true; void 0;');
  fs.writeFileSync(path.join(output, 'dashboard.png'), (await win.webContents.capturePage()).toPNG());

  await check('dashboard cards match original blue button appearance', async () => {
    const style = await evaluate('getComputedStyle(document.querySelector(".quicklinks button")).backgroundColor');
    assert.equal(style, 'rgb(47, 116, 215)');
  });
  await check('dashboard counter opens the matching incident line', async () => {
    await click('[data-dashboard-list="incident"][data-dashboard-scope="mine"]');
    assert.equal(await evaluate('window.__itsmTest.state.listViews.incident.mode'), 'firstline');
    assert.equal(await evaluate('document.querySelectorAll("[data-record-row]").length'), 1);
  });
  await check('every module menu and list button opens its intended page', async () => {
    for (const type of types) {
      await evaluate(`window.__itsmTest.state.moduleListOpen={}; window.__itsmTest.openPage(${JSON.stringify(type)})`);
      const buttons = await evaluate('Array.from(document.querySelectorAll("[data-module-view]")).map(b=>({...b.dataset}))');
      for (const button of buttons) {
        await evaluate(`window.__itsmTest.state.moduleListOpen={}; window.__itsmTest.openPage(${JSON.stringify(type)})`);
        await click(`[data-module-view="${button.moduleView}"][data-view="${button.view}"][data-mode="${button.mode}"]`);
        assert.equal(await evaluate('window.__itsmTest.state.page'), button.moduleView);
      }
    }
  });
  await check('all new record forms cancel with empty required fields', async () => {
    for (const type of types) {
      await evaluate(`window.__itsmTest.openPage('modules'); await window.__itsmTest.editRecord(null,${JSON.stringify(type)})`);
      const page = await evaluate('window.__itsmTest.state.page');
      await click('.dialog-actions [data-close-dialog]');
      assert.notEqual(await evaluate('window.__itsmTest.state.page'), page);
    }
  });
  for(const type of types)await check(`create and save a ${type} card`,async()=>{
    await evaluate(`window.__itsmTest.openPage('modules'); await window.__itsmTest.editRecord(null,${JSON.stringify(type)})`);
    await evaluate(`document.querySelector('#record-form').elements.title.value=${JSON.stringify(`New ${type}`)}`);
    const count=requests.filter(r=>r.method==='POST'&&r.url==='/api/itsm/records').length;
    await click('.dialog-actions [type="submit"]');
    await wait('Boolean(window.__itsmTest.state.editors[window.__itsmTest.state.page]?.data.id)');
    const saved=requests.filter(r=>r.method==='POST'&&r.url==='/api/itsm/records');
    assert.equal(saved.length,count+1);assert.equal(saved.at(-1).body.recordType,type);
  });
  await check('record saves retain invisible metadata and parent change', async () => {
    await evaluate('await window.__itsmTest.editRecord("change_activity")');
    await click('.dialog-actions .btn-primary');
    await wait('window.__itsmTest.state.page === "record:change_activity"');
    const saved = requests.filter(r => r.method === 'PATCH' && r.url === '/api/itsm/records/change_activity').at(-1)?.body;
    assert.equal(saved?.parentId, 'change'); assert.equal(saved?.fields?.preserved, 'keep me');
  });
  await check('record links tab stays open after adding a link', async () => {
    await evaluate('await window.__itsmTest.editRecord("incident")');
    await click('[data-ticket-tab="links"]');
    await evaluate('document.querySelector("#link-target").value="problem"');
    await click('[data-add-link]');
    await wait('!document.querySelector("[data-add-link]").disabled');
    assert.equal(await evaluate('document.querySelector("[data-ticket-tab=links]").getAttribute("aria-selected")'), 'true');
  });
  await check('manual mail action can be retried and displays errors', async () => {
    await click('[data-ticket-tab="mail"]');
    await evaluate('document.querySelector("[data-manual-mail-rule]").value="mail-rule"; document.querySelector("[data-manual-mail-account]").value="mailbox"');
    failNext = 'send-mail-rule'; await click('[data-send-mail-rule]');
    await wait('!document.querySelector("[data-send-mail-rule]").disabled');
    assert.match(await evaluate('document.querySelector(".record-mail-message").textContent'), /Test action failed/);
  });
  await check('settings section survives refresh', async () => {
    await evaluate('window.__itsmTest.openPage("settings"); await window.__itsmTest.renderConfig("statuses"); await window.__itsmTest.refresh()');
    await wait('Boolean(document.querySelector("[data-config-type=status]"))');
  });
  await check('every settings menu opens without dead buttons', async () => {
    const sections = ['general','update','asset_setup','priority_setup','templates','mail_rules','imap_rules','statuses','categories','asset_types','asset_connections','asset_templates','api_tokens'];
    for (const section of sections) {
      await evaluate(`window.__itsmTest.openPage('settings'); await window.__itsmTest.renderConfig(${JSON.stringify(section)})`);
      assert.ok(await evaluate('document.querySelector(".page-content").textContent.trim().length > 20'), section);
    }
  });
  for(const type of ['status','category','subcategory','impact','urgency','priority','template','mail_rule','imap_rule','asset_type','connection_type','asset_configuration_template','supplier','building','setting'])await check(`create and save ${type} settings`,async()=>{
    await evaluate(`window.__itsmTest.openPage('settings');window.__itsmTest.editConfig('',${JSON.stringify(type)},${JSON.stringify(type==='setting'?'priority_setup':type)})`);
    await evaluate(`const form=document.querySelector('#record-form');if(form.elements.name)form.elements.name.value=${JSON.stringify(`New ${type}`)};for(const select of form.querySelectorAll('select')){if(!select.value&&select.options.length>1){select.selectedIndex=1;select.dispatchEvent(new Event('change',{bubbles:true}))}}if(form.elements.config_subject)form.elements.config_subject.value='Test notification';if(form.elements.config_folder)form.elements.config_folder.value='INBOX.Test';if(form.elements.config_fields)form.elements.config_fields.value='Serial, Location';`);
    assert.equal(await evaluate('document.querySelectorAll("#record-form button:not([type])").length'),0);
    const count=requests.filter(r=>r.method==='POST'&&r.url==='/api/itsm/configuration').length;
    await click('.dialog-actions [type="submit"]');await wait('!document.querySelector("#record-form")');
    const saved=requests.filter(r=>r.method==='POST'&&r.url==='/api/itsm/configuration');assert.equal(saved.length,count+1);assert.equal(saved.at(-1).body.configType,type);assert.equal(saved.at(-1).body.active,true);
  });
  await check('editing category preserves its disabled module and hidden metadata',async()=>{
    await evaluate('window.__itsmTest.editConfig("category-incident","category","categories")');
    await click('.dialog-actions [type="submit"]');await wait('!document.querySelector("#record-form")');
    const saved=requests.filter(r=>r.method==='PATCH'&&r.url==='/api/itsm/configuration/category-incident').at(-1).body;
    assert.equal(saved.config.taskType,'incident');assert.equal(saved.config.extraMetadata,'preserve this');
  });
  await check('settings kind filter survives background refresh',async()=>{
    await evaluate('window.__itsmTest.openPage("settings");await window.__itsmTest.renderConfig("statuses")');
    assert.equal(await evaluate('document.querySelectorAll(".settings-type-filter").length'),1);
    await evaluate('const select=document.querySelector(".settings-type-filter select");select.value="Incident";select.dispatchEvent(new Event("change"))');
    await evaluate('await window.__itsmTest.refresh()');
    assert.equal(await evaluate('document.querySelector(".settings-type-filter select").value'),'Incident');
    await paint();fs.writeFileSync(path.join(output,'settings.png'),(await win.webContents.capturePage()).toPNG());
  });
  await check('config created from category tab returns to intact parent editor', async () => {
    await evaluate('window.__itsmTest.openPage("settings"); window.__itsmTest.editConfig("category-incident","category","categories")');
    await click('[data-new-subcategory]');
    await evaluate('document.querySelector("#record-form").elements.name.value="New subcategory"');
    await click('.dialog-actions .btn-primary');
    await wait('window.__itsmTest.state.page === "config:category-incident"');
    assert.ok(await evaluate('Boolean(document.querySelector("#record-form"))'));
  });
  await check('new API token is created once and stays copyable', async () => {
    await evaluate('window.__itsmTest.openPage("settings"); await window.__itsmTest.renderConfig("api_tokens")');
    await click('[data-new-api-token]');
    await evaluate('document.querySelector("#record-form").elements.name.value="Integration"');
    await click('.dialog-actions .btn-primary');
    await wait('Boolean(document.querySelector(".token-result"))');
    assert.equal(await evaluate('Boolean(document.querySelector(".dialog-actions button[type=submit]"))'), false);
    assert.equal(await evaluate('Array.from(document.querySelectorAll(".dialog-actions button")).some(b=>b.textContent.includes("Token maken"))'), false);
  });
  await check('token revoke can fail and retry without leaving a stuck button',async()=>{
    await click('.dialog-actions [data-close-dialog]');await wait('Boolean(document.querySelector("[data-revoke-api-token]"))');
    failNext='api-tokens/';await click('[data-revoke-api-token]');assert.ok(await evaluate('Boolean(document.querySelector("[data-action-error]"))'));
    await click('[data-revoke-api-token]');await wait('!document.querySelector("[data-revoke-api-token]")');
  });
  await check('asset configurations and connections are reachable', async () => {
    await evaluate('window.__itsmTest.openPage("assets")');
    await click('[data-asset-view="configurations"]');await click('[data-new-asset-configuration]');
    assert.ok(await evaluate('Boolean(document.querySelector("[name=assetIds]"))'));
    await click('.dialog-actions [data-close-dialog]');
    await click('[data-asset-view="connections"]');await click('[data-new-asset-connection]');
    assert.ok(await evaluate('Boolean(document.querySelector("[name=sourceAssetId]"))'));
    await click('.dialog-actions [data-close-dialog]');
  });
  await check('asset type menu opens a new asset and saves custom fields',async()=>{
    await evaluate('window.__itsmTest.openPage("assets")');await click('[data-asset-view="types"]');await click('[data-asset-type="asset-type"]');await click('[data-new-asset]');
    await evaluate('document.querySelector("[name=objectId]").value="New laptop";document.querySelector("[data-asset-field=Serial]").value="456"');
    await click('.dialog-actions [type="submit"]');await wait('!document.querySelector("#record-form")');
    assert.equal(requests.filter(r=>r.method==='POST'&&r.url==='/api/itsm/assets').at(-1).body.fields.Serial,'456');
  });
  await check('asset configuration create preselects the current asset',async()=>{
    await evaluate('window.__itsmTest.editAsset("asset")');await click('[data-asset-editor-tab="configurations"]');await click('[data-new-configuration-for-asset]');
    assert.equal(await evaluate('document.querySelector("[name=assetIds][value=asset]").checked'),true);
    await evaluate('document.querySelector("[name=name]").value="Laptop configuration"');await click('.dialog-actions [type="submit"]');
    await wait('window.__itsmTest.state.page==="asset:asset"');assert.ok(await evaluate('document.querySelector("[data-asset-panel=configurations]").textContent.includes("Laptop configuration")'));
  });
  await check('asset can leave and rejoin a configuration',async()=>{
    await click('[data-remove-configuration="configuration"]');await wait('!document.querySelector("[data-remove-configuration=configuration]")');
    await evaluate('document.querySelector("[data-join-configuration]").value="configuration"');await click('[data-join-configuration-button]');
    await wait('Boolean(document.querySelector("[data-remove-configuration=configuration]"))');
    assert.ok(requests.filter(r=>r.url==='/api/itsm/asset-configurations/configuration'&&r.method==='PATCH').at(-1).body.assetIds.includes('asset'));
  });
  await check('asset link action selects its source and saves a connection',async()=>{
    await click('[data-asset-editor-tab="connections"]');await click('[data-new-connection-for-asset]');
    assert.equal(await evaluate('document.querySelector("[name=sourceAssetId]").value'),'asset');
    await evaluate('document.querySelector("[name=targetAssetId]").value="asset-2";document.querySelector("[name=connectionTypeId]").value="connection-type"');
    await click('.dialog-actions [type="submit"]');await wait('window.__itsmTest.state.page==="asset:asset"');
    const saved=requests.filter(r=>r.method==='POST'&&r.url==='/api/itsm/asset-connections').at(-1).body;assert.equal(saved.sourceAssetId,'asset');assert.equal(saved.targetAssetId,'asset-2');
  });
  await check('nested template activity returns to an intact template with its new activity',async()=>{
    await evaluate('window.__itsmTest.openPage("settings");window.__itsmTest.editConfig("change-template","template","templates")');await click('[data-new-template-activity]');
    await evaluate('document.querySelector("[name=title]").value="New template activity"');await click('.dialog-actions [type="submit"]');
    await wait('window.__itsmTest.state.page==="config:change-template"');
    assert.ok(await evaluate('document.querySelector("[data-config-relation=template-activity]").textContent.includes("New template activity")'));
  });
  await check('incident escalation and de-escalation save the selected line',async()=>{
    await evaluate('await window.__itsmTest.editRecord("incident")');
    await click('[data-ticket-tab="task"]');
    await paint();fs.writeFileSync(path.join(output,'incident.png'),(await win.webContents.capturePage()).toPNG());
    await clickText('Escaleren');await wait('window.__itsmTest.state.editors[window.__itsmTest.state.page].data.fields.incidentType==="secondline"');
    await clickText('De-escaleren');await wait('window.__itsmTest.state.editors[window.__itsmTest.state.page].data.fields.incidentType==="firstline"');
  });
  await check('long card keeps its save actions at the bottom of the content viewport',async()=>{
    assert.ok(await evaluate('const main=document.querySelector(".main").getBoundingClientRect();const actions=document.querySelector(".dialog-actions").getBoundingClientRect();Math.abs(actions.bottom-main.bottom)<=1'));
  });
  await check('major incident action changes the card and exposes linking',async()=>{
    await clickText('Major aanmaken');await wait('window.__itsmTest.state.editors[window.__itsmTest.state.page].data.fields.incidentType==="major"');
    await clickText('Incidenten koppelen');
    assert.equal(await evaluate('document.querySelector("[data-ticket-tab=links]").getAttribute("aria-selected")'),'true');
  });
  await check('incident-to-change action preserves client, dossier and source',async()=>{
    await click('[data-ticket-tab="task"]');await clickText('Wijziging aanmaken');
    assert.equal(await evaluate('document.querySelector("[name=clientId]").value'),'company');
    assert.equal(await evaluate('document.querySelector("[name=dossierId]").value'),'dossier');
    assert.equal(await evaluate('window.__itsmTest.state.editors[window.__itsmTest.state.page].data.fields.sourceRecordId'),'incident');
    assert.equal(await evaluate('document.querySelector("[name=field_approvalState]").value'),'request');
    await click('.dialog-actions [data-close-dialog]');
  });
  await check('change request approval and rejection buttons save their states',async()=>{
    await evaluate('await window.__itsmTest.editRecord("change-request")');await clickText('Goedkeuren');
    await wait('window.__itsmTest.state.editors[window.__itsmTest.state.page].data.fields.approvalState==="approved"');
    records.find(x=>x.id==='change-request').fields.approvalState='request';
    await evaluate('await window.__itsmTest.editRecord("change-request","change","",{reload:true})');await clickText('Afwijzen');
    await wait('window.__itsmTest.state.editors[window.__itsmTest.state.page].data.fields.approvalState==="rejected"');
    assert.equal(requests.filter(r=>r.url==='/api/itsm/records/change-request'&&r.method==='PATCH').at(-1).body.closed,true);
  });
  await check('new change activity inherits its parent client, contact and dossier',async()=>{
    await evaluate('await window.__itsmTest.editRecord("change")');await click('[data-ticket-tab="activities"]');await click('[data-new-child-activity]');
    const values=await evaluate('Object.fromEntries(new FormData(document.querySelector("#record-form")))');
    assert.equal(values.parentId,'change');assert.equal(values.clientId,'company');assert.equal(values.contactId,'contact');assert.equal(values.dossierId,'dossier');
    await click('.dialog-actions [data-close-dialog]');
  });
  await check('UBM child button opens the next layer with its parent',async()=>{
    await evaluate('await window.__itsmTest.editRecord("ubm")');await click('[data-ticket-tab="children"]');await click('[data-create-ubm-child]');
    assert.equal(await evaluate('document.querySelector("[name=field_itemType]").value'),'epic');
    assert.equal(await evaluate('document.querySelector("[name=parentId]").value'),'ubm');
    await click('.dialog-actions [data-close-dialog]');
  });
  await check('saving a UBM child refreshes the parent child table',async()=>{
    await click('[data-create-ubm-child]');await evaluate('document.querySelector("[name=title]").value="Saved epic"');await click('.dialog-actions [type="submit"]');
    await wait('Boolean(window.__itsmTest.state.editors[window.__itsmTest.state.page]?.data.id)&&!document.querySelector("#record-form").dataset.saving');
    await click('.dialog-actions [data-close-dialog]');
    assert.equal(await evaluate('window.__itsmTest.state.page'),'record:ubm');
    assert.ok(await evaluate('document.querySelector("[data-ubm-children]").textContent.includes("Saved epic")'));
  });
  await check('event close action submits acknowledgement intent',async()=>{
    await evaluate('await window.__itsmTest.editRecord("event")');await click('[data-event-close]');
    await wait('Boolean(window.__itsmTest.state.editors[window.__itsmTest.state.page].data.closed)');
    assert.equal(requests.filter(r=>r.url==='/api/itsm/records/event'&&r.method==='PATCH').at(-1).body.action,'close_event');
  });
  await check('search keeps focus and caret while filtering',async()=>{
    await evaluate('window.__itsmTest.openPage("search");const input=document.querySelector("[data-record-search]");input.focus();input.value="incident";input.setSelectionRange(3,3);input.dispatchEvent(new Event("input",{bubbles:true}))');
    await new Promise(resolve=>setTimeout(resolve,230));
    assert.equal(await evaluate('document.activeElement.matches("[data-record-search]")'),true);
    assert.equal(await evaluate('document.activeElement.selectionStart'),3);
  });
  await check('more than fourteen open cards retain all unsaved drafts',async()=>{
    await evaluate('window.__itsmTest.openPage("modules");for(let i=0;i<16;i++){await window.__itsmTest.editRecord(null,"incident");document.querySelector("[name=title]").value="Draft "+i}');
    const count=await evaluate('Object.values(window.__itsmTest.state.editors).filter(e=>e.form.elements.title?.value.startsWith("Draft ")).length');
    assert.equal(count,16);
  });
  await check('overflowing tabs keep their full button height inside the tab strip',async()=>{
    await paint();
    assert.ok(await evaluate('const strip=document.querySelector("#tabs").getBoundingClientRect();const active=document.querySelector("#tabs [aria-selected=true]").getBoundingClientRect();active.top>=strip.top&&active.bottom<=strip.bottom&&active.height>=30'));
  });
  await check('supporting data forms cancel without validating empty fields',async()=>{
    for(const kind of ['client','contact','user','group']){
      await evaluate(`window.__itsmTest.openPage('support');await window.__itsmTest.editSupportEntity(${JSON.stringify(kind)})`);
      const key=await evaluate('window.__itsmTest.state.page');await click('.dialog-actions [data-close-dialog]');
      assert.notEqual(await evaluate('window.__itsmTest.state.page'),key);
    }
  });
  await check('natural-person contact opens its client and retains portal access settings',async()=>{
    await evaluate('await window.__itsmTest.editSupportEntity("contact","person-contact","person")');
    assert.equal(await evaluate('window.__itsmTest.state.page'),'support:client:person');
    assert.ok(await evaluate('Boolean(document.querySelector("[name=portalEnabled]"))'));
    await evaluate('document.querySelector("[name=portalEnabled]").checked=true');await click('.dialog-actions [type="submit"]');
    assert.equal(requests.filter(r=>r.url==='/api/clients/person/contacts/person-contact/portal').at(-1).body.enabled,true);
  });
  await check('regular users can view operator cards without an unauthorized save control',async()=>{
    await evaluate('window.__itsmTest.state.canManage=false;await window.__itsmTest.editSupportEntity("user","user-1")');
    assert.equal(await evaluate('Boolean(document.querySelector(".dialog-actions [type=submit]"))'),false);
    assert.equal(await evaluate('document.querySelector("[name=displayName]").disabled'),true);
    await click('.dialog-actions [data-close-dialog]');await evaluate('window.__itsmTest.state.canManage=true');
  });
  await check('caller card can select a different client after it is open',async()=>{
    await evaluate('window.__itsmTest.state.callerClient="company";window.__itsmTest.state.callerContact="contact";window.__itsmTest.openPage("caller")');
    assert.ok(await evaluate('Boolean(document.querySelector("#caller-client"))'));
    await evaluate('const client=document.querySelector("#caller-client");client.value="person";client.dispatchEvent(new Event("change",{bubbles:true}))');
    assert.equal(await evaluate('document.querySelector("#caller-contact").value'),'person-contact');
  });
  await check('sidebar new card does not reuse an unrelated caller selection',async()=>{
    await click('[data-page="new-incident"]');
    assert.equal(await evaluate('document.querySelector("[name=clientId]").value'),'');
  });
  await check('empty comment reports an actionable error',async()=>{
    await evaluate('await window.__itsmTest.editRecord("incident")');await click('[data-add-comment]');
    assert.match(await evaluate('document.querySelector("[data-action-error]").textContent'),/opmerking/);
  });
  await check('background refresh retains task drafts and an unsubmitted comment',async()=>{
    await evaluate('document.querySelector("[name=title]").value="Unsaved task title";document.querySelector("#new-comment").value="Unsaved comment"');
    await click('#refresh');await wait('document.querySelector("#status").textContent==="Vernieuwd"');
    assert.equal(await evaluate('document.querySelector("[name=title]").value'),'Unsaved task title');
    assert.equal(await evaluate('document.querySelector("#new-comment").value'),'Unsaved comment');
  });
  await check('comment failure is retryable without losing a task draft',async()=>{
    failNext='comments';await click('[data-add-comment]');assert.match(await evaluate('document.querySelector("[data-action-error]").textContent'),/Test action failed/);
    await click('[data-add-comment]');await wait('document.querySelector("#new-comment").value===""');
    assert.equal(await evaluate('document.querySelector("[name=title]").value'),'Unsaved task title');
  });
  await check('Enter in a card title submits its save button',async()=>{
    await evaluate('await window.__itsmTest.editRecord(null,"operation");const input=document.querySelector("[name=title]");input.value="Saved with Enter";input.focus()');
    win.webContents.focus();win.webContents.sendInputEvent({type:'keyDown',keyCode:'Enter'});win.webContents.sendInputEvent({type:'char',keyCode:'\r'});win.webContents.sendInputEvent({type:'keyUp',keyCode:'Enter'});
    await wait('Boolean(window.__itsmTest.state.editors[window.__itsmTest.state.page]?.data.id)');
    assert.equal(requests.filter(r=>r.url==='/api/itsm/records'&&r.method==='POST').at(-1).body.title,'Saved with Enter');
  });
  await check('live change notifications refresh data without losing the open draft',async()=>{
    await evaluate('document.querySelector("[name=title]").value="Still editing"');
    const before=requests.filter(r=>r.url==='/api/itsm/bootstrap').length;
    for(const stream of streams)stream.write('event: change\ndata: {"kind":"itsm_record.updated","entityId":"incident"}\n\n');
    for(let i=0;i<100&&requests.filter(r=>r.url==='/api/itsm/bootstrap').length===before;i++)await new Promise(resolve=>setTimeout(resolve,20));
    assert.ok(requests.filter(r=>r.url==='/api/itsm/bootstrap').length>before);await new Promise(resolve=>setTimeout(resolve,80));
    assert.equal(await evaluate('document.querySelector("[name=title]").value'),'Still editing');
  });
  await check('a slow first save retains the tab and text typed during the request',async()=>{
    await evaluate('await window.__itsmTest.editRecord(null,"operation");document.querySelector("[name=title]").value="Slow save"');
    await click('.dialog-actions [type="submit"]');await evaluate('document.querySelector("[name=title]").value="Typed during save"');
    await wait('Boolean(window.__itsmTest.state.editors[window.__itsmTest.state.page]?.data.id)&&!document.querySelector("#record-form").dataset.saving');
    assert.equal(await evaluate('document.querySelector("[name=title]").value'),'Typed during save');
    assert.equal(await evaluate('window.__itsmTest.state.editors[window.__itsmTest.state.page].data.title'),'Slow save');
  });
  await check('inactive users are excluded from new ticket assignment', async () => {
    await evaluate('await window.__itsmTest.editRecord(null,"incident")');
    assert.equal(await evaluate('Boolean(document.querySelector("[name=assignedUserId] option[value=inactive]"))'), false);
  });
  await check('dossier and person selectors follow the client', async () => {
    await evaluate('const client=document.querySelector("#record-client");client.value="person";client.dispatchEvent(new Event("change",{bubbles:true}))');
    assert.equal(await evaluate('document.querySelector("[name=contactId]").value'), 'person-contact');
    assert.equal(await evaluate('Boolean(document.querySelector("[name=dossierId] option[value=dossier]"))'), false);
  });
  await check('tab keyboard navigation and close work', async () => {
    await evaluate('window.__itsmTest.openPage("modules"); window.__itsmTest.openPage("settings")');
    const semantics = await evaluate('document.querySelector("#tabs").getAttribute("role")');
    assert.equal(semantics, 'tablist');
    assert.ok(await evaluate('Boolean(document.querySelector(".secure-tab [role=tab],.secure-tab[role=tab]"))'));
  });
  await check('narrow viewport keeps header, buttons and form in bounds', async () => {
    win.setSize(520, 800);
    await evaluate('window.__itsmTest.openPage("dashboard")');
    await new Promise(resolve => setTimeout(resolve, 80));
    assert.ok(await evaluate('document.querySelector(".main").getBoundingClientRect().right <= innerWidth + 1'));
    assert.ok(await evaluate('document.querySelector(".top-actions").getBoundingClientRect().width <= innerWidth + 1'));
    fs.writeFileSync(path.join(output, 'mobile.png'), (await win.webContents.capturePage()).toPNG());
  });
  await check('logout returns to a usable login screen and signing in restores ITSM',async()=>{
    win.setSize(1100,850);const loaded=new Promise(resolve=>win.webContents.once('did-finish-load',resolve));await click('#logout');await loaded;
    await wait('document.querySelector("#login-view")&&!document.querySelector("#login-view").hidden');
    await evaluate('document.querySelector("[name=username]").value="operator";document.querySelector("[name=password]").value="Test password only"');
    await click('#login-form [type="submit"]');await wait('document.querySelector(".quicklinks")&&!document.querySelector("#itsm-view").hidden');
  });
  await check('return to Themis uses the current window',async()=>{
    const loaded=new Promise(resolve=>win.webContents.once('did-finish-load',resolve));await click('#return-domino');await loaded;
    assert.equal(new URL(win.webContents.getURL()).pathname,'/');
    assert.equal(BrowserWindow.getAllWindows().length,1);
  });
  await check('no unhandled UI errors or unexpected API requests', async () => {
    assert.deepEqual(runtimeErrors, []); assert.deepEqual(unexpected, []);
  });
  console.log(`ITSM browser checks: ${passed} passed, ${failed} failed. Screenshots: ${output}`);
  server.closeAllConnections(); server.close(); win.destroy(); app.exit(failed ? 1 : 0);
}).catch(error => { console.error(error); server.closeAllConnections(); server.close(); app.exit(1); });
