const state = { user: null, csrf: null, view: 'home', adminTab: 'users', dossierTab: 'overview', activeDossierId: null, activeClientId: null, activeMessage: null, activeDocumentFolderId: null, dossierDocumentFolders: [], dossierNotes: [], dossierTasks: [], dossierBudget: null, dossierCommercial: null, clientCommercial: null, dossierCalendarEntries: [], dossierParties: [], dossierMailFolders: [], calendarEntries: [], calendarShares: [], calendarMonth: '', selectedDossierDocumentId: '', selectedDossierMessageId: '', activeDossierMessage: null, dossierMailFolder: '', documentSearch: '', documentCategoryFilter: '', selectedMailAccountId: '', selectedMailFolder: '', draggedMessageId: null, refreshPromise: null, collapsedMailFolders: new Set(), users: [], instanceMembers: [], workerUsers: [], clients: [], dossiers: [], messages: [], mailboxes: [], accounts: [], categories: [], timeTypes: [], customFields: [], documentTemplates: [], activeTemplateVariables: [], activeTemplateVariableTemplateId: '', emailTemplates: [], dossierStatuses: [], dossierTransitions: [], dossierPartyRoles: [], reportCatalog: null, savedReports: null, reportDefinition: null, reportResult: null, selectedSavedReportId: '', categoryAssignments: { email:{}, document:{}, dossier:{}, client:{} } };
let eventStream = null;
const alertedCalendarEntries = new Set();
const $ = selector => document.querySelector(selector);
const h = value => String(value ?? '').replace(/[&<>"']/g, character => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' })[character]);
const asDate = value => new Date(typeof value === 'string' && /^\d{4}-\d{2}-\d{2} \d{2}:/.test(value) ? `${value.replace(' ', 'T')}Z` : value);
const date = value => value ? new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: String(value).includes(':') ? 'short' : undefined }).format(asDate(value)) : '—';
const dateInput = value => value ? String(value).slice(0, 10) : '';
const sender = list => list?.map(item => item.name || item.address).filter(Boolean).join(', ') || 'Unknown sender';
const addressValues = list => list?.map(item => item.address).filter(Boolean).join(', ') || '';
const prefixedSubject = (prefix, value) => new RegExp(`^${prefix}:`, 'i').test(String(value || '').trim()) ? String(value || '').trim() : `${prefix}: ${String(value || '').trim() || '(no subject)'}`;

async function api(url, options = {}) {
  const multipart = options.body instanceof FormData;
  const headers = { ...(options.body && !multipart ? { 'content-type': 'application/json' } : {}), ...(state.csrf ? { 'x-csrf-token': state.csrf } : {}), ...options.headers };
  const response = await fetch(url, { ...options, headers, body: options.body && !multipart && typeof options.body !== 'string' ? JSON.stringify(options.body) : options.body });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error || `Request failed (${response.status})`);
  return result;
}

function setStatus(message) { $('#status').textContent = message; }
function heading(title, subtitle, action = '') { return `<div class="page-head"><div><h1>${h(title)}</h1><p>${h(subtitle)}</p></div><div class="toolbar">${action}</div></div>`; }
function empty(message) { return `<div class="empty">${h(message)}</div>`; }

async function loadCore() {
  const [clients, dossiers, mailboxes, categories, timeTypes, customFields, workerUsers, documentTemplates, emailTemplates, emailCategories, documentCategories, dossierCategories, clientCategories, lifecycle, partyRoles] = await Promise.all([
    api('/api/clients'), api('/api/dossiers'), api('/api/mailboxes'), api('/api/categories'), api('/api/time-registration-types'), api('/api/dossier-custom-fields'), api('/api/user-directory'),
    api('/api/document-templates'), api('/api/email-templates'),
    api('/api/category-assignments?entityType=email'), api('/api/category-assignments?entityType=document'),
    api('/api/category-assignments?entityType=dossier'), api('/api/category-assignments?entityType=client'), api('/api/dossier-lifecycle'), api('/api/dossier-party-roles')
  ]);
  Object.assign(state, clients, dossiers, mailboxes, categories, timeTypes, customFields, workerUsers, documentTemplates, emailTemplates, lifecycle, partyRoles);
  const selectedAccount = state.mailboxes.find(item => item.id === state.selectedMailAccountId) || state.mailboxes[0];
  if (selectedAccount) {
    state.selectedMailAccountId = selectedAccount.id;
    const selectedFolder = selectedAccount.folders.find(item => item.path === state.selectedMailFolder && item.selectable) || selectedAccount.folders.find(item => String(item.specialUse || '').toLowerCase() === '\\inbox') || selectedAccount.folders.find(item => item.selectable);
    state.selectedMailFolder = selectedFolder?.path || '';
  } else { state.selectedMailAccountId = ''; state.selectedMailFolder = ''; state.activeMessage = null; }
  await loadMailMessages();
  state.categoryAssignments = {
    email: indexAssignments(emailCategories.assignments), document: indexAssignments(documentCategories.assignments),
    dossier: indexAssignments(dossierCategories.assignments), client: indexAssignments(clientCategories.assignments)
  };
  if (state.user.role === 'admin') {
    const [users, accounts, members] = await Promise.all([api('/api/users'), api('/api/mail-accounts'), api('/api/instance-members')]);
    Object.assign(state, users, accounts); state.instanceMembers = members.members;
  }
}

async function loadMailMessages() {
  const query = new URLSearchParams({ limit: '250' });
  if (state.selectedMailAccountId) query.set('accountId', state.selectedMailAccountId);
  if (state.selectedMailFolder) query.set('mailbox', state.selectedMailFolder);
  const { messages } = await api(`/api/messages?${query}`);
  state.messages = messages;
  if (state.activeMessage && !messages.some(item => item.id === state.activeMessage.id)) state.activeMessage = null;
}

function indexAssignments(rows) {
  const index = {};
  for (const row of rows) (index[row.entityId] ||= []).push(row.categoryId);
  return index;
}

function categoryBadges(type, id) {
  const selected = new Set(state.categoryAssignments[type]?.[id] || []);
  return state.categories.filter(item => item.entityType === type && selected.has(item.id)).map(item => `<span class="category category-${h(item.color)}">${h(item.name)}</span>`).join('');
}

function categoryEditor(type, id) {
  return `<div class="category-list">${categoryBadges(type, id)}<button class="category-edit" data-action="manage-categories" data-type="${h(type)}" data-id="${h(id)}">Edit</button></div>`;
}

function dossierStatus(statusKey) {
  return state.dossierStatuses.find(item => item.statusKey === statusKey) || { statusKey, name:statusKey || 'Unknown', color:'gray', lifecyclePhase:'active', closed:false, archived:false };
}

function dossierStatusBadge(statusKey) {
  const status = dossierStatus(statusKey);
  return `<span class="lifecycle-badge lifecycle-${h(status.color)}">${h(status.name)}</span>`;
}

function dossierTransitionTargets(statusKey) {
  const source = state.dossierStatuses.find(item => item.statusKey === statusKey);
  if (!source) return [];
  return state.dossierTransitions.filter(item => item.fromStatusId === source.id).map(transition => {
    const target = state.dossierStatuses.find(item => item.id === transition.toStatusId && item.active);
    return target ? { ...target, requiresNote:Boolean(transition.requiresNote) } : null;
  }).filter(Boolean);
}

function documentFolderTrail(folders, folderId) {
  const byId = new Map(folders.map(folder => [folder.id, folder])), trail = [], seen = new Set();
  let current = folderId ? byId.get(folderId) : null;
  while (current && !seen.has(current.id)) { seen.add(current.id); trail.unshift(current); current = current.parentId ? byId.get(current.parentId) : null; }
  return trail;
}

function documentFolderLabel(folders, folderId) {
  const names = documentFolderTrail(folders, folderId).map(folder => folder.name);
  return names.length ? names.join(' / ') : 'Dossier files';
}

function documentFolderOptions(folders, selected = '') {
  const nested = folders.map(folder => ({ value:folder.id, label:documentFolderLabel(folders, folder.id) })).sort((left, right) => left.label.localeCompare(right.label));
  return [{ value:'', label:'Dossier files (root)' }, ...nested];
}

function applyDocumentFilters() {
  const browser = $('#dossier-document-browser');
  if (!browser) return;
  const search = state.documentSearch.trim().toLocaleLowerCase(), categoryId = state.documentCategoryFilter;
  const filtering = Boolean(search || categoryId), currentFolderId = state.activeDocumentFolderId || '';
  let visibleFiles = 0;
  browser.querySelectorAll('[data-document-item]').forEach(item => {
    const categories = String(item.dataset.categories || '').split(' ').filter(Boolean);
    const matchesFolder = String(item.dataset.folderId || '') === currentFolderId;
    const matchesSearch = !search || String(item.dataset.search || '').includes(search);
    const matchesCategory = !categoryId || categories.includes(categoryId);
    item.hidden = !(filtering ? matchesSearch && matchesCategory : matchesFolder);
    if (!item.hidden) visibleFiles += 1;
  });
  const emptyRow = browser.querySelector('[data-document-empty]');
  if (emptyRow) { emptyRow.hidden = Boolean(visibleFiles); emptyRow.textContent = filtering ? 'No files match this name or category.' : 'This folder contains no files.'; }
  const result = $('#document-filter-result');
  if (result) result.textContent = filtering ? `${visibleFiles} matching file${visibleFiles === 1 ? '' : 's'} across all folders` : `${visibleFiles} file${visibleFiles === 1 ? '' : 's'}`;
}

async function uploadDossierFiles(fileList) {
  const files = Array.from(fileList || []).filter(file => file?.name);
  if (!files.length) throw new Error('Drop one or more files to upload.');
  const dossierId = state.activeDossierId, folderId = state.activeDocumentFolderId || '';
  if (!dossierId || state.view !== 'dossier') throw new Error('Open a dossier before adding files.');
  let completed = 0;
  try {
    for (const file of files) {
      setStatus(`Uploading ${file.name} (${completed + 1} of ${files.length})…`);
      const body = new FormData(); body.append('file', file);
      const query = folderId ? `?folderId=${encodeURIComponent(folderId)}` : '';
      await api(`/api/dossiers/${encodeURIComponent(dossierId)}/documents${query}`, { method:'POST', body });
      completed += 1;
    }
  } finally {
    if (completed) {
      await loadCore();
      if (state.view === 'dossier' && state.activeDossierId === dossierId) await renderDossierTabbed();
    }
  }
  setStatus(`${completed} file${completed === 1 ? '' : 's'} uploaded to ${documentFolderLabel(state.dossierDocumentFolders, folderId)}`);
}

function workerOptions(currentId = '', currentName = '') {
  const workers = [...state.workerUsers];
  if (currentId && !workers.some(worker => worker.id === currentId)) workers.push({ id: currentId, displayName: `${currentName || 'Unavailable user'} (inactive)` });
  return [{ value:'', label:'No worker' }, ...workers.map(worker => ({ value:worker.id, label:worker.displayName }))];
}

const activeCustomFields = () => state.customFields.filter(item => item.active);
function customFieldControls(values = {}) {
  const controls = activeCustomFields().map(item => {
    const name = `custom_${item.id}`, value = values[item.id] ?? '';
    let control;
    if (item.fieldType === 'boolean') {
      const options = item.required ? [{ value:'',label:'Choose…' },{ value:'true',label:'Yes' },{ value:'false',label:'No' }] : [{ value:'',label:'Not set' },{ value:'true',label:'Yes' },{ value:'false',label:'No' }];
      control = field({ name,label:item.name,value,required:Boolean(item.required),options });
    } else control = field({ name,label:item.name,type:item.fieldType === 'text' ? 'text' : item.fieldType,value,required:Boolean(item.required),step:item.fieldType === 'number' ? 'any' : undefined });
    return `<div>${control}${item.description ? `<small class="muted">${h(item.description)}</small>` : ''}</div>`;
  }).join('');
  return controls ? `<div class="page-head section-head"><div><h3>Custom fields</h3><p>Dossier-specific metadata</p></div></div><div class="two-col">${controls}</div>` : '';
}
function dossierFormPayload(data) {
  const customFields = {};
  for (const [key, value] of Object.entries(data)) {
    if (!key.startsWith('custom_')) continue;
    customFields[key.slice(7)] = value;
    delete data[key];
  }
  return { ...data, private:data.private === true || data.private === 'true', portalAccess:data.portalAccess === true || data.portalAccess === 'true', customFields };
}
function customFieldDisplay(item) {
  if (item.value == null || item.value === '') return '—';
  if (item.fieldType === 'boolean') return item.value === 'true' ? 'Yes' : 'No';
  if (item.fieldType === 'date') return date(item.value);
  return item.value;
}

function renderHome() {
  $('#content').innerHTML = heading('Welcome back', `${state.user.displayName} · Your Themis workspace`) + `
    <div class="cards">
      <article class="card"><span class="muted">Active dossiers</span><p class="metric">${state.dossiers.filter(item => !dossierStatus(item.status).closed).length}</p></article>
      <article class="card gold"><span class="muted">Archived messages</span><p class="metric">${state.messages.length}</p></article>
      <article class="card"><span class="muted">CRM clients</span><p class="metric">${state.clients.length}</p></article>
    </div>
    <div class="page-head section-head"><div><h2>Recent dossiers</h2><p>Case files updated most recently</p></div></div>
    ${dossierTable(state.dossiers.slice(0, 8))}`;
}

function dossierTable(items) {
  if (!items.length) return empty('No dossiers yet. Create the first dossier to begin organizing work.');
  return `<div class="table-wrap"><table><thead><tr><th>Reference</th><th>Title</th><th>Client</th><th>Workers</th><th>Visibility</th><th>Categories</th><th>Status</th><th>Time</th><th>Mail</th><th>Files</th></tr></thead><tbody>${items.map(item => `<tr class="${item.parentDossierId?'sub-dossier-row':''}"><td><button class="link-button" data-action="open-dossier" data-id="${h(item.id)}">${item.parentDossierId?'<span class="sub-dossier-branch">↳</span> ':''}${h(item.reference)}</button></td><td><button class="link-button" data-action="open-dossier" data-id="${h(item.id)}">${h(item.title)}</button>${item.parentDossierId?`<div class="muted">Sub-dossier of ${h(item.parentReference)}</div>`:''}</td><td>${item.clientId ? `<button class="link-button" data-action="open-client" data-id="${h(item.clientId)}">${h(item.clientName)}</button>` : '—'}</td><td>${h(item.primaryWorkerName || '—')}${item.secondaryWorkerName ? `<div class="muted">Secondary: ${h(item.secondaryWorkerName)}</div>` : ''}</td><td><span class="pill">${item.private ? 'Private' : 'Shared'}</span></td><td>${categoryEditor('dossier', item.id)}</td><td>${dossierStatusBadge(item.status)}</td><td>${h(formatDuration(item.timeSeconds))}<div class="muted">${h(formatDuration(item.billableSeconds))} billable</div></td><td>${h(item.messageCount)}</td><td>${h(item.documentCount)}</td></tr>`).join('')}</tbody></table></div>`;
}

function renderDossiers() {
  $('#content').innerHTML = heading('Dossiers', 'Case files connect clients, correspondence and work.', '<button class="primary" data-action="new-dossier">New dossier</button>') + dossierTable(state.dossiers);
}


const dossierTabs = [
  { id:'overview', label:'Overview', icon:'▤' },
  { id:'notes', label:'Notes', icon:'✎' },
  { id:'tasks', label:'Tasks', icon:'☑' },
  { id:'schedule', label:'Schedule', icon:'□' },
  { id:'time', label:'Time registration', icon:'◷' },
  { id:'budget', label:'Budget', icon:'€' },
  { id:'commercial', label:'Commercial', icon:'¤' },
  { id:'files', label:'Files', icon:'▧' },
  { id:'mail', label:'Archived mail', icon:'✉' }
];

function dossierTabNavigation() {
  return `<nav class="settings-tabs dossier-tabs" role="tablist" aria-label="Dossier sections">${dossierTabs.map(tab => `<button type="button" role="tab" aria-selected="${state.dossierTab === tab.id}" class="${state.dossierTab === tab.id ? 'active' : ''}" data-action="dossier-tab" data-type="${h(tab.id)}"><span aria-hidden="true">${tab.icon}</span>${h(tab.label)}</button>`).join('')}</nav>`;
}

function dossierFolderButtons(folders, currentFolderId) {
  const children = new Map();
  for (const folder of folders) {
    const parent = folder.parentId || '';
    if (!children.has(parent)) children.set(parent, []);
    children.get(parent).push(folder);
  }
  for (const items of children.values()) items.sort((left, right) => left.name.localeCompare(right.name));
  const branch = (parentId = '', depth = 0, seen = new Set()) => (children.get(parentId) || []).map(folder => {
    if (seen.has(folder.id) || depth > 20) return '';
    const nextSeen = new Set(seen); nextSeen.add(folder.id);
    return `<button class="dossier-tree-item ${currentFolderId === folder.id ? 'active' : ''}" style="--tree-depth:${depth}" data-action="open-document-folder" data-id="${h(folder.id)}"><span aria-hidden="true">▰</span><span>${h(folder.name)}</span><small>${h(folder.documentCount || 0)}</small></button>${branch(folder.id, depth + 1, nextSeen)}`;
  }).join('');
  return `<button class="dossier-tree-item ${currentFolderId ? '' : 'active'}" style="--tree-depth:0" data-action="open-document-folder" data-id=""><span aria-hidden="true">▰</span><span>Dossier files</span></button>${branch()}`;
}

function documentKind(item) {
  const extension = String(item.name || '').split('.').pop().toLocaleLowerCase();
  if (['doc','docx','odt','rtf'].includes(extension)) return { icon:'W', label:'Word document', className:'word' };
  if (['xls','xlsx','ods','csv'].includes(extension)) return { icon:'X', label:'Spreadsheet', className:'sheet' };
  if (['ppt','pptx','odp'].includes(extension)) return { icon:'P', label:'Presentation', className:'slide' };
  if (item.contentType === 'application/pdf' || extension === 'pdf') return { icon:'PDF', label:'PDF document', className:'pdf' };
  if (String(item.contentType || '').startsWith('image/')) return { icon:'IMG', label:'Image', className:'image' };
  if (String(item.contentType || '').startsWith('text/')) return { icon:'TXT', label:'Text file', className:'text' };
  return { icon:'FILE', label:'File', className:'file' };
}

function dossierDocumentPreview(dossierId, item) {
  if (!item) return `<div class="reading-placeholder"><span>▧</span><h2>Select a file</h2><p>File details and available preview will appear here.</p></div>`;
  const kind = documentKind(item), url = `/api/dossiers/${encodeURIComponent(dossierId)}/documents/${encodeURIComponent(item.id)}`;
  const canConvertPdf=['word','sheet','slide'].includes(kind.className);
  let preview = `<div class="office-preview-placeholder"><span class="document-type-icon ${kind.className}">${h(kind.icon)}</span><h3>${h(kind.label)}</h3><p>Open this file in ONLYOFFICE Desktop Editors to view or edit its contents.</p></div>`;
  if (kind.className === 'image') preview = `<div class="document-inline-preview"><img src="${url}?preview=true" alt="Preview of ${h(item.name)}"></div>`;
  else if (kind.className === 'pdf' || kind.className === 'text') preview = `<iframe class="document-inline-frame" src="${url}?preview=true" title="Preview of ${h(item.name)}"></iframe>`;
  return `<article class="dossier-file-reading" data-document-id="${h(item.id)}" data-document-name="${h(item.name)}" data-dossier-id="${h(dossierId)}" data-folder-id="${h(item.folderId || '')}"><header><div class="document-preview-title"><span class="document-type-icon ${kind.className}">${h(kind.icon)}</span><div><p class="eyebrow">${h(kind.label)}</p><h2>${h(item.name)}</h2></div></div><div class="toolbar"><button class="primary" data-action="edit-document" data-id="${h(item.id)}" data-type="${h(dossierId)}" data-name="${h(item.name)}">Open / edit</button>${canConvertPdf?`<button data-action="convert-document-pdf" data-id="${h(item.id)}" data-type="${h(dossierId)}" data-name="${h(item.name)}">Convert to PDF</button>`:''}<button data-action="document-versions" data-id="${h(item.id)}" data-type="${h(dossierId)}" data-name="${h(item.name)}">Versions</button><button data-action="manage-categories" data-type="document" data-id="${h(item.id)}">Categories</button><button data-action="move-document" data-id="${h(item.id)}" data-name="${h(item.name)}" data-folder-id="${h(item.folderId || '')}">Move</button></div></header><dl><div><dt>Location</dt><dd>${h(documentFolderLabel(state.dossierDocumentFolders, item.folderId))}</dd></div><div><dt>Size</dt><dd>${h(formatBytes(item.size))}</dd></div><div><dt>Revision</dt><dd>${h(item.revision)}</dd></div><div><dt>Modified</dt><dd>${h(date(item.modifiedAt || item.createdAt))}</dd></div><div><dt>Modified by</dt><dd>${h(item.modifiedBy || item.uploadedBy || '—')}</dd></div></dl><div class="document-preview-categories">${categoryEditor('document', item.id)}</div>${preview}</article>`;
}

function dossierMailKey(message) {
  return `${encodeURIComponent(message.accountId || message.accountLabel || '')}|${encodeURIComponent(message.mailbox || '')}`;
}

function dossierMailTree(messages) {
  const accounts = new Map();
  for (const message of messages) {
    const accountKey = message.accountId || message.accountLabel || 'mail';
    if (!accounts.has(accountKey)) accounts.set(accountKey, { label:message.accountLabel || 'Mailbox', folders:new Map() });
    const folders = accounts.get(accountKey).folders, mailbox = message.mailbox || 'Archived';
    folders.set(mailbox, (folders.get(mailbox) || 0) + 1);
  }
  const accountSections = [...accounts.entries()].map(([accountId, account]) => `<section class="dossier-mail-account"><strong>${h(account.label)}</strong>${[...account.folders.entries()].sort(([left], [right]) => left.localeCompare(right)).map(([mailbox, count]) => {
    const key = dossierMailKey({ accountId, accountLabel:account.label, mailbox });
    return `<button class="dossier-tree-item ${state.dossierMailFolder === key ? 'active' : ''}" style="--tree-depth:0" data-action="select-dossier-mail-folder" data-type="${h(key)}"><span aria-hidden="true">✉</span><span>${h(mailbox)}</span><small>${h(count)}</small></button>`;
  }).join('')}</section>`).join('');
  return `<button class="dossier-tree-item ${state.dossierMailFolder ? '' : 'active'}" style="--tree-depth:0" data-action="select-dossier-mail-folder" data-type=""><span aria-hidden="true">✉</span><span>All archived mail</span><small>${h(messages.length)}</small></button>${accountSections}`;
}

function dossierMessageReading(message) {
  if (!message) return `<div class="reading-placeholder"><span>✉</span><h2>Select an archived message</h2><p>The message will open here without leaving the dossier.</p></div>`;
  const messageBody = message.htmlBody ? `<div class="reading-html">${message.htmlBody}</div>` : `<div class="reading-body">${h(message.textBody || '(This message has no readable body.)')}</div>`;
  return `<article class="reading-message dossier-reading-message" data-dossier-mail-message="true" data-id="${h(message.id)}" data-account-id="${h(message.accountId)}" data-mailbox="${h(message.mailbox)}" data-subject="${h(message.subject || '(no subject)')}"><header><div><p class="eyebrow">${h(message.accountLabel)} · ${h(message.mailbox || 'Archived')}</p><h2>${h(message.subject || '(no subject)')}</h2></div><div class="toolbar"><button data-action="manage-categories" data-type="email" data-id="${h(message.id)}">Categories</button><button data-action="open-dossier-message" data-id="${h(message.id)}">Open in Mail</button></div></header><dl><div><dt>From</dt><dd>${h(sender(message.sender))}</dd></div><div><dt>To</dt><dd>${h(sender(message.recipients))}</dd></div>${message.cc?.length ? `<div><dt>Cc</dt><dd>${h(sender(message.cc))}</dd></div>` : ''}<div><dt>Date</dt><dd>${h(date(message.receivedAt || message.sentAt))}</dd></div></dl>${messageBody}</article>`;
}

async function renderDossierTabbed() {
  const id = state.activeDossierId;
  if (!id) return navigate('dossiers');
  $('#content').innerHTML = heading('Opening dossier…', 'Loading case information');
  try {
    const [{ dossier, documents, documentFolders, customFields, portalComments, statusHistory, parties, mailFolders }, { messages }, time, { notes }, { tasks }, budgetData, commercialData, { entries:calendarEntries }] = await Promise.all([
      api(`/api/dossiers/${encodeURIComponent(id)}`),
      api(`/api/dossiers/${encodeURIComponent(id)}/messages`),
      api(`/api/dossiers/${encodeURIComponent(id)}/time-entries`),
      api(`/api/dossiers/${encodeURIComponent(id)}/notes`),
      api(`/api/dossiers/${encodeURIComponent(id)}/tasks`),
      api(`/api/dossiers/${encodeURIComponent(id)}/budget`),
      api(`/api/dossiers/${encodeURIComponent(id)}/commercial`),
      api(`/api/dossiers/${encodeURIComponent(id)}/calendar`)
    ]);
    if (state.view !== 'dossier' || state.activeDossierId !== id) return;
    if (!dossierTabs.some(tab => tab.id === state.dossierTab)) state.dossierTab = 'overview';
    state.dossierDocumentFolders = documentFolders;
    state.dossierNotes = notes;
    state.dossierTasks = tasks;
    state.dossierBudget = budgetData;
    state.dossierCommercial = commercialData;
    state.dossierCalendarEntries = calendarEntries;
    state.dossierParties = parties;
    state.dossierMailFolders = mailFolders;
    if (state.activeDocumentFolderId && !documentFolders.some(folder => folder.id === state.activeDocumentFolderId)) state.activeDocumentFolderId = null;
    if (state.selectedDossierDocumentId && !documents.some(item => item.id === state.selectedDossierDocumentId)) state.selectedDossierDocumentId = '';
    if (state.selectedDossierMessageId && !messages.some(item => item.id === state.selectedDossierMessageId)) { state.selectedDossierMessageId = ''; state.activeDossierMessage = null; }

    const customMetadata = customFields.length ? `<div class="page-head section-head"><div><h2>Custom fields</h2><p>Dossier-specific metadata</p></div></div><dl class="dossier-summary">${customFields.map(item => `<div><dt>${h(item.name)}</dt><dd>${h(customFieldDisplay(item))}</dd>${item.description ? `<small class="muted">${h(item.description)}</small>` : ''}</div>`).join('')}</dl>` : '';
    const childDossiers=state.dossiers.filter(item=>item.parentDossierId===id);
    const hierarchy=dossier.parentDossierId?`<div class="page-head section-head"><div><h2>Parent dossier</h2><p>This dossier is part of a larger case.</p></div></div>${dossier.parentTitle?`<button class="link-button dossier-parent-link" data-action="open-dossier" data-id="${h(dossier.parentDossierId)}">${h(dossier.parentReference)} — ${h(dossier.parentTitle)}</button>`:`<p class="muted">The parent dossier is private and is not available to you.</p>`}`:`<div class="page-head section-head"><div><h2>Sub-dossiers</h2><p>${childDossiers.length} of 99 sub-dossiers created</p></div><button data-action="new-sub-dossier" data-id="${h(id)}">New sub-dossier</button></div>${childDossiers.length?dossierTable(childDossiers):empty('No sub-dossiers have been created.')}`;
    const partyRows=parties.map(item=>`<tr><td class="subject">${h(item.name)}${item.jobTitle?`<div class="muted">${h(item.jobTitle)}</div>`:''}</td><td><button class="link-button" data-action="open-client" data-id="${h(item.clientId)}">${h(item.clientName)}</button></td><td><span class="category category-${h(item.roleColor)}">${h(item.roleName)}</span>${item.roleActive?'':' <span class="muted">Disabled role</span>'}</td><td>${item.email?`<a href="mailto:${h(item.email)}">${h(item.email)}</a>`:'—'}${item.phone||item.mobile?`<div class="muted">${h(item.phone||item.mobile)}</div>`:''}</td><td>${h(item.notes||'—')}</td><td><button data-action="edit-dossier-party" data-id="${h(item.id)}">Edit</button> <button class="danger" data-action="remove-dossier-party" data-id="${h(item.id)}" data-name="${h(item.name)}">Remove</button></td></tr>`).join('');
    const partySection=`<div class="page-head section-head"><div><h2>People and other parties</h2><p>Contacts involved in this dossier, independent of the client and assigned workers.</p></div><button data-action="add-dossier-party">Link person</button></div>${partyRows?`<div class="table-wrap"><table><thead><tr><th>Person</th><th>Organization</th><th>Role</th><th>Contact</th><th>Notes</th><th></th></tr></thead><tbody>${partyRows}</tbody></table></div>`:empty('No additional people are linked to this dossier.')}`;
    const lifecycleHistory = `<div class="page-head section-head"><div><h2>Lifecycle history</h2><p>An immutable record of every status change.</p></div></div><div class="lifecycle-history">${statusHistory.length ? statusHistory.map(entry => `<article><span class="lifecycle-marker lifecycle-${h(dossierStatus(entry.toStatusKey).color)}" aria-hidden="true"></span><div class="lifecycle-entry"><strong>${entry.fromStatusKey ? `${h(dossierStatus(entry.fromStatusKey).name)} → ` : ''}${h(dossierStatus(entry.toStatusKey).name)}</strong><p class="lifecycle-meta">${h(entry.changedBy)} · ${h(date(entry.changedAt))}</p>${entry.note ? `<div class="lifecycle-note">${h(entry.note)}</div>` : ''}</div></article>`).join('') : empty('No lifecycle changes have been recorded.')}</div>`;
    const overviewPanel = `<section class="dossier-panel" role="tabpanel"><dl class="dossier-summary"><div><dt>Client</dt><dd>${dossier.clientId ? `<button class="link-button" data-action="open-client" data-id="${h(dossier.clientId)}">${h(dossier.clientName)}</button>` : 'No client'}</dd></div><div><dt>Primary worker</dt><dd>${h(dossier.primaryWorkerName || 'None')}</dd></div><div><dt>Secondary worker</dt><dd>${h(dossier.secondaryWorkerName || 'None')}</dd></div><div><dt>Visibility</dt><dd><span class="pill">${dossier.private ? 'Private — workers only' : 'Shared'}</span></dd></div><div><dt>Portal</dt><dd><span class="pill">${dossier.portalAccess ? 'Shared with client' : 'Not shared'}</span></dd></div><div><dt>Categories</dt><dd><span class="category-list">${categoryBadges('dossier', id) || 'None'}</span></dd></div><div><dt>Status</dt><dd>${dossierStatusBadge(dossier.status)} <span class="muted">${h(dossierStatus(dossier.status).lifecyclePhase)}</span></dd></div><div><dt>Opened</dt><dd>${h(date(dossier.openedAt))}</dd></div>${dossier.closedAt ? `<div><dt>Closed</dt><dd>${h(date(dossier.closedAt))}</dd></div>` : ''}<div><dt>Updated</dt><dd>${h(date(dossier.updatedAt))}</dd></div></dl>${dossier.description ? `<div class="description">${h(dossier.description)}</div>` : ''}${customMetadata}${partySection}${lifecycleHistory}${hierarchy}<div class="page-head section-head"><div><h2>Client portal conversation</h2><p>Messages visible to contacts through self service</p></div></div><form id="portal-comment-form" class="toolbar"><input name="body" placeholder="Write a reply to the client" required><button class="primary">Send reply</button></form><div class="record-section">${portalComments.length ? portalComments.map(comment => `<article class="description"><strong>${h(comment.createdBy)}</strong>${comment.fromPortal ? ' <span class="pill">Client</span>' : ''}<div class="muted">${h(date(comment.createdAt))}</div><p>${h(comment.body)}</p></article>`).join('') : empty('No portal messages yet.')}</div></section>`;

    const noteCards = notes.map(note => `<article class="dossier-note-card"><header><div><h3>${h(note.title)}</h3><p>${h(note.updatedBy)} · ${h(date(note.updatedAt))}${note.createdAt !== note.updatedAt ? ' · edited' : ''}</p></div><div class="toolbar"><button data-action="edit-dossier-note" data-id="${h(note.id)}">Edit</button><button class="danger" data-action="delete-dossier-note" data-id="${h(note.id)}">Delete</button></div></header><div class="dossier-note-body">${h(note.body)}</div></article>`).join('');
    const notesPanel = `<section class="dossier-panel" role="tabpanel"><div class="settings-panel-head"><div><h2>Internal notes</h2><p>Notes are visible only to users who can access this dossier.</p></div><button class="primary" data-action="new-dossier-note">New note</button></div><div class="dossier-notes">${noteCards || empty('No internal notes have been added to this dossier.')}</div></section>`;
    const openTasks=tasks.filter(item=>!item.completed),completedTasks=tasks.filter(item=>item.completed),today=new Date().toISOString().slice(0,10);
    const taskItem=item=>`<article class="dossier-task ${item.completed?'completed':''} ${!item.completed&&item.dueOn&&String(item.dueOn).slice(0,10)<today?'overdue':''}"><button class="task-check" data-action="toggle-dossier-task" data-id="${h(item.id)}" data-completed="${item.completed?'false':'true'}" aria-label="${item.completed?'Reopen':'Complete'} ${h(item.title)}"><span aria-hidden="true">${item.completed?'✓':''}</span></button><div class="task-copy"><div class="task-title"><strong>${h(item.title)}</strong><span class="task-priority priority-${h(item.priority)}">${h(item.priority)}</span></div>${item.description?`<p>${h(item.description)}</p>`:''}<div class="task-meta">${item.assignedToName?`<span>Assigned to ${h(item.assignedToName)}</span>`:'<span>Unassigned</span>'}${item.dueOn?`<span>Due ${h(date(item.dueOn))}</span>`:''}${item.completedAt?`<span>Completed by ${h(item.completedBy||'Unknown')} · ${h(date(item.completedAt))}</span>`:''}</div></div><div class="toolbar"><button data-action="edit-dossier-task" data-id="${h(item.id)}">Edit</button><button class="danger" data-action="delete-dossier-task" data-id="${h(item.id)}" data-name="${h(item.title)}">Delete</button></div></article>`;
    const tasksPanel=`<section class="dossier-panel" role="tabpanel"><div class="settings-panel-head"><div><h2>Task checklist</h2><p>${openTasks.length} open · ${completedTasks.length} completed</p></div><button class="primary" data-action="new-dossier-task">New task</button></div><div class="dossier-tasks"><h3>Open tasks</h3>${openTasks.length?openTasks.map(taskItem).join(''):empty('No open tasks.')} ${completedTasks.length?`<details class="completed-tasks"><summary>Completed tasks (${completedTasks.length})</summary>${completedTasks.map(taskItem).join('')}</details>`:''}</div></section>`;
    const schedulePanel = `<section class="dossier-panel" role="tabpanel"><div class="settings-panel-head"><div><h2>Appointments and reminders</h2><p>Items created here also appear in the owner's calendar.</p></div><div class="toolbar"><button data-action="open-calendar">Open calendar</button><button class="primary" data-action="new-calendar-entry" data-dossier-id="${h(id)}">New item</button></div></div>${calendarAgenda(calendarEntries,{showDossier:false})}</section>`;

    const timeRows = time.entries.length ? `<div class="table-wrap"><table><thead><tr><th>Started</th><th>User</th><th>Type</th><th>Billable</th><th>Description</th><th>Duration</th><th></th></tr></thead><tbody>${time.entries.map(item => `<tr><td>${h(date(item.startedAt))}</td><td>${h(item.userName)}</td><td>${h(item.registrationType || 'Unspecified')}</td><td>${item.billable ? '<span class="billable">Yes</span>' : '<span class="muted">No</span>'}</td><td>${h(item.description || '—')}</td><td>${item.active ? `<span class="running" data-running-since="${h(item.startedAt)}">${h(runningDuration(item.startedAt))}</span>` : h(formatDuration(item.durationSeconds))}</td><td>${item.active && (item.userId === state.user.id || state.user.role === 'admin') ? `<button data-action="stop-time" data-id="${h(item.id)}">Stop</button>` : ''}</td></tr>`).join('')}</tbody></table></div>` : empty('No time has been registered for this dossier.');
    const timePanel = `<section class="dossier-panel" role="tabpanel"><div class="settings-panel-head"><div><h2>Time registration</h2><p>${h(formatDuration(time.totalSeconds))} completed · ${h(formatDuration(time.billableSeconds))} billable</p></div><div class="toolbar"><button data-action="add-time">Add manually</button><button class="primary" data-action="start-time">Start timer</button></div></div>${timeRows}</section>`;

    const {budget,lines:budgetLines,summary:budgetSummary}=budgetData,currency=budget.currency||'EUR',financialOver=budgetSummary.remainingAmount<0,timeOver=budgetSummary.remainingTimeMinutes<0;
    const budgetLineRows=budgetLines.map(line=>`<tr><td>${h(line.category||'—')}</td><td class="subject">${h(line.description)}${line.notes?`<div class="muted">${h(line.notes)}</div>`:''}</td><td>${h(formatMoney(line.budgetedAmount,currency))}</td><td>${h(formatMoney(line.actualAmount,currency))}</td><td>${h(formatMoney(line.budgetedAmount-line.actualAmount,currency))}</td><td><button data-action="edit-budget-line" data-id="${h(line.id)}">Edit</button> <button class="danger" data-action="delete-budget-line" data-id="${h(line.id)}" data-name="${h(line.description)}">Delete</button></td></tr>`).join('');
    const financialWidth=Math.min(100,Math.max(0,budgetSummary.financialUsagePercent)),timeWidth=Math.min(100,Math.max(0,budgetSummary.timeUsagePercent));
    const budgetPanel=`<section class="dossier-panel" role="tabpanel"><div class="settings-panel-head"><div><h2>Dossier budget</h2><p>Financial budget, planned hours and actual costs from billable time.</p></div><div class="toolbar"><button data-action="edit-dossier-budget">${budget.configured?'Edit budget':'Set budget'}</button><button class="primary" data-action="new-budget-line">Add cost line</button></div></div>
      <div class="budget-cards"><article><span>Total budget</span><strong>${h(formatMoney(budget.totalAmount,currency))}</strong></article><article><span>Actual cost</span><strong>${h(formatMoney(budgetSummary.actualTotal,currency))}</strong><small>${h(formatMoney(budgetSummary.billableTimeCost,currency))} time · ${h(formatMoney(budgetSummary.lineActualTotal,currency))} other</small></article><article class="${financialOver?'over-budget':''}"><span>${financialOver?'Over budget':'Remaining'}</span><strong>${h(formatMoney(Math.abs(budgetSummary.remainingAmount),currency))}</strong></article><article class="${timeOver?'over-budget':''}"><span>Billable time</span><strong>${h(formatDuration(budgetSummary.billableSeconds))}</strong><small>${budget.timeBudgetMinutes?`${timeOver?'Over by':'Remaining'} ${h(Math.abs(budgetSummary.remainingTimeMinutes/60).toFixed(1))}h`:'No time budget set'}</small></article></div>
      <div class="budget-progress-grid"><div><header><strong>Financial usage</strong><span>${h(budgetSummary.financialUsagePercent)}%</span></header><div class="budget-progress ${financialOver?'over-budget':''}"><i style="width:${financialWidth}%"></i></div></div><div><header><strong>Time usage</strong><span>${h(budgetSummary.timeUsagePercent)}%</span></header><div class="budget-progress ${timeOver?'over-budget':''}"><i style="width:${timeWidth}%"></i></div></div></div>
      <dl class="dossier-summary budget-details"><div><dt>Currency</dt><dd>${h(currency)}</dd></div><div><dt>Planned hours</dt><dd>${h((budget.timeBudgetMinutes/60).toFixed(1))}h</dd></div><div><dt>Hourly rate</dt><dd>${h(formatMoney(budget.hourlyRate,currency))}</dd></div><div><dt>Allocated cost lines</dt><dd>${h(formatMoney(budgetSummary.lineBudgetTotal,currency))}</dd></div></dl>${budget.notes?`<div class="description">${h(budget.notes)}</div>`:''}
      <div class="page-head section-head"><div><h2>Cost lines</h2><p>Planned and actual non-time costs for this dossier.</p></div></div>${budgetLineRows?`<div class="table-wrap"><table><thead><tr><th>Category</th><th>Description</th><th>Budgeted</th><th>Actual</th><th>Variance</th><th></th></tr></thead><tbody>${budgetLineRows}</tbody><tfoot><tr><th colspan="2">Totals</th><th>${h(formatMoney(budgetSummary.lineBudgetTotal,currency))}</th><th>${h(formatMoney(budgetSummary.lineActualTotal,currency))}</th><th>${h(formatMoney(budgetSummary.lineBudgetTotal-budgetSummary.lineActualTotal,currency))}</th><th></th></tr></tfoot></table></div>`:empty('No cost lines have been added.')}</section>`;

    const fileCategories = state.categories.filter(category => category.entityType === 'document');
    if (state.documentCategoryFilter && !fileCategories.some(category => category.id === state.documentCategoryFilter)) state.documentCategoryFilter = '';
    const categoryFilterOptions = `<option value="">All file categories</option>${fileCategories.map(category => `<option value="${h(category.id)}" ${category.id === state.documentCategoryFilter ? 'selected' : ''}>${h(category.name)}</option>`).join('')}`;
    const selectedDocument = documents.find(item => item.id === state.selectedDossierDocumentId);
    const documentItems = documents.map(item => {
      const categoryIds = state.categoryAssignments.document[item.id] || [], categoryNames = state.categories.filter(category => category.entityType === 'document' && categoryIds.includes(category.id)).map(category => category.name);
      const searchTerms = [item.name, ...categoryNames, documentFolderLabel(documentFolders, item.folderId)].join(' ').toLocaleLowerCase(), kind = documentKind(item);
      return `<button class="dossier-list-item dossier-document-item ${item.id === state.selectedDossierDocumentId ? 'active' : ''}" data-document-item data-action="select-dossier-document" data-id="${h(item.id)}" data-document-id="${h(item.id)}" data-document-name="${h(item.name)}" data-dossier-id="${h(id)}" data-folder-id="${h(item.folderId || '')}" data-categories="${h(categoryIds.join(' '))}" data-search="${h(searchTerms)}"><span class="document-type-icon ${kind.className}">${h(kind.icon)}</span><span class="dossier-list-copy"><strong>${h(item.name)}</strong><small>${h(formatBytes(item.size))} · ${h(date(item.modifiedAt || item.createdAt))}</small><span class="category-list">${categoryBadges('document', item.id)}</span></span></button>`;
    }).join('');
    const filesPanel = `<section class="dossier-panel dossier-browser-panel" role="tabpanel"><div class="settings-panel-head"><div><h2>Files</h2><p>Browse dossier folders and preview or edit documents.</p></div><div class="toolbar"><button data-action="new-document-folder">New folder</button><button data-action="create-document">New document</button><button class="primary" data-action="upload-documents">Upload files</button></div></div><div class="document-dropzone dossier-dropzone" data-document-dropzone tabindex="0"><span aria-hidden="true">⇧</span><div><strong>Drop files here</strong><small>They will be added to ${h(documentFolderLabel(documentFolders, state.activeDocumentFolderId))}</small></div><button type="button" data-action="upload-documents">Choose files</button></div><div class="document-search"><input id="document-search" type="search" value="${h(state.documentSearch)}" placeholder="Search files or category names" aria-label="Search files by name or category"><select id="document-category-filter" aria-label="Filter files by category">${categoryFilterOptions}</select><span id="document-filter-result" class="muted"></span></div><div id="dossier-document-browser" class="dossier-browser"><aside class="dossier-browser-tree"><header>Folders</header>${dossierFolderButtons(documentFolders, state.activeDocumentFolderId)}</aside><section class="dossier-browser-list"><header><strong>${h(documentFolderLabel(documentFolders, state.activeDocumentFolderId))}</strong><span>${h(documents.length)}</span></header>${documentItems}<p class="dossier-list-empty" data-document-empty>No files in this folder.</p></section><section class="dossier-browser-reading">${dossierDocumentPreview(id, selectedDocument)}</section></div></section>`;

    const filteredMessages = state.dossierMailFolder ? messages.filter(message => dossierMailKey(message) === state.dossierMailFolder) : messages;
    const messageItems = filteredMessages.map(item => `<button class="dossier-list-item dossier-message-item ${item.id === state.selectedDossierMessageId ? 'active' : ''}" data-dossier-mail-message="true" data-action="preview-dossier-message" data-id="${h(item.id)}" data-account-id="${h(item.accountId)}" data-mailbox="${h(item.mailbox)}" data-subject="${h(item.subject || '(no subject)')}"><span class="dossier-list-copy"><span class="dossier-list-line"><strong>${h(sender(item.sender))}</strong><time>${h(date(item.receivedAt || item.sentAt))}</time></span><b>${h(item.subject || '(no subject)')}</b><small>${h((item.textBody || '').replace(/\s+/g, ' ').slice(0, 150))}</small><span class="category-list">${categoryBadges('email', item.id)}</span></span></button>`).join('');
    const linkedMailFolders = mailFolders.length ? `<div class="category-list">${mailFolders.map(folder => `<span class="pill" title="${h(folder.folderPath)}">${h(folder.accountLabel)} · ${h(folder.folderPath)}</span>`).join('')}</div>` : '<p class="muted">No IMAP folder has been created for this dossier.</p>';
    const mailPanel = `<section class="dossier-panel dossier-browser-panel" role="tabpanel"><div class="settings-panel-head"><div><h2>Archived mail</h2><p>Messages linked to this dossier, grouped by source mailbox and folder.</p>${linkedMailFolders}</div><div class="toolbar"><button data-action="create-dossier-email-folder" data-id="${h(id)}">Create email folder</button><button class="primary" data-action="send-dossier-email" data-id="${h(id)}">Send dossier email</button></div></div><div class="dossier-browser dossier-mail-browser"><aside class="dossier-browser-tree"><header>Mail folders</header>${dossierMailTree(messages)}</aside><section class="dossier-browser-list"><header><strong>${state.dossierMailFolder ? 'Archived folder' : 'All archived mail'}</strong><span>${h(filteredMessages.length)}</span></header>${messageItems || '<p class="dossier-list-empty">No archived messages in this folder.</p>'}</section><section class="dossier-browser-reading">${dossierMessageReading(state.activeDossierMessage)}</section></div></section>`;

    const commercialPanel=`<section class="dossier-panel" role="tabpanel">${commercialWorkspace(commercialData,{clientId:dossier.clientId,dossierId:id})}</section>`;
    const panels = { overview:overviewPanel, notes:notesPanel, tasks:tasksPanel, schedule:schedulePanel, time:timePanel, budget:budgetPanel, commercial:commercialPanel, files:filesPanel, mail:mailPanel };
    const actions = `<button data-action="back-dossiers">Back</button><button class="primary" data-action="change-dossier-status" data-id="${h(id)}">Change status</button><button data-action="edit-dossier" data-id="${h(id)}">Edit</button><button data-action="manage-categories" data-type="dossier" data-id="${h(id)}">Categories</button>`;
    $('#content').innerHTML = heading(`${dossier.reference} — ${dossier.title}`, 'Dossier workspace', actions) + dossierTabNavigation() + panels[state.dossierTab];
    const portalForm = $('#portal-comment-form');
    if (portalForm) portalForm.addEventListener('submit', async event => { event.preventDefault(); const form = event.currentTarget; try { await api(`/api/dossiers/${encodeURIComponent(id)}/portal-comments`, { method:'POST', body:{ body:form.elements.body.value } }); await renderDossierTabbed(); } catch (error) { setStatus(error.message); } });
    if (state.dossierTab === 'files') applyDocumentFilters();
  } catch (error) {
    $('#content').innerHTML = heading('Unable to open dossier', error.message, '<button data-action="back-dossiers">Back to dossiers</button>');
  }
}

function formatBytes(value) {
  const bytes = Number(value) || 0;
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KiB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MiB`;
}

function formatDuration(value) {
  const seconds = Math.max(0, Number(value) || 0), hours = Math.floor(seconds / 3600), minutes = Math.floor((seconds % 3600) / 60);
  if (hours) return `${hours}h ${minutes}m`;
  if (minutes) return `${minutes}m`;
  return `${Math.floor(seconds)}s`;
}
function formatMoney(value,currency='EUR') {
  try { return new Intl.NumberFormat(undefined,{style:'currency',currency:String(currency||'EUR').toUpperCase()}).format(Number(value)||0); }
  catch { return `${String(currency||'EUR').toUpperCase()} ${(Number(value)||0).toFixed(2)}`; }
}

function runningDuration(startedAt) { return formatDuration((Date.now() - asDate(startedAt).getTime()) / 1000); }
function localDateTime() { const now = new Date(); return new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 16); }
function dateTimeInput(value) { if (!value) return ''; const parsed = asDate(value); return new Date(parsed.getTime() - parsed.getTimezoneOffset() * 60000).toISOString().slice(0, 16); }
function localDayKey(value) { const parsed = value instanceof Date ? value : asDate(value); return `${parsed.getFullYear()}-${String(parsed.getMonth() + 1).padStart(2, '0')}-${String(parsed.getDate()).padStart(2, '0')}`; }
function calendarEntryPayload(data) {
  const startsAt = new Date(data.startsAt), endsAt = data.endsAt ? new Date(data.endsAt) : null;
  if (Number.isNaN(startsAt.valueOf()) || (endsAt && Number.isNaN(endsAt.valueOf()))) throw new Error('Use valid start and end dates.');
  return { ...data, startsAt:startsAt.toISOString(), endsAt:endsAt?.toISOString() || null, allDay:data.allDay === 'true', reminderMinutes:data.reminderMinutes === '' ? null : Number(data.reminderMinutes), dossierId:data.dossierId || null };
}
function calendarEntryFields(entry = {}, dossierId = '', suggestedDate = '') {
  const now = new Date(); now.setMinutes(0, 0, 0); now.setHours(now.getHours() + 1);
  if (suggestedDate) { const [year,month,day] = suggestedDate.split('-').map(Number); now.setFullYear(year, month - 1, day); now.setHours(9, 0, 0, 0); }
  const end = new Date(now.getTime() + 3600000);
  const dossierOptions = [{ value:'',label:'No dossier' }, ...state.dossiers.map(item => ({ value:item.id,label:`${item.reference} — ${item.title}` }))];
  return `<div class="two-col">${field({ name:'entryType',label:'Type',value:entry.entryType || 'appointment',options:[{value:'appointment',label:'Appointment'},{value:'reminder',label:'Reminder'}] })}${field({ name:'dossierId',label:'Dossier',value:entry.dossierId || dossierId,required:false,options:dossierOptions })}</div>` +
    field({ name:'title',label:'Title',value:entry.title || '' }) +
    `<div class="two-col">${field({ name:'startsAt',label:'Starts',type:'datetime-local',value:entry.startsAt ? dateTimeInput(entry.startsAt) : dateTimeInput(now) })}${field({ name:'endsAt',label:'Ends (optional for reminders)',type:'datetime-local',value:entry.endsAt ? dateTimeInput(entry.endsAt) : dateTimeInput(end),required:false })}${field({ name:'allDay',label:'Display',value:String(Boolean(entry.allDay)),options:[{value:'false',label:'Timed'},{value:'true',label:'All day'}] })}${field({ name:'reminderMinutes',label:'Alert before',value:entry.reminderMinutes ?? '15',required:false,options:[{value:'',label:'No alert'},{value:'0',label:'At start time'},{value:'5',label:'5 minutes'},{value:'15',label:'15 minutes'},{value:'30',label:'30 minutes'},{value:'60',label:'1 hour'},{value:'1440',label:'1 day'}] })}</div>` +
    field({ name:'location',label:'Location',value:entry.location || '',required:false }) + field({ name:'description',label:'Description',type:'textarea',value:entry.description || '',required:false });
}
function calendarAgenda(entries, { showDossier = true } = {}) {
  if (!entries.length) return empty('No appointments or reminders to show.');
  return `<div class="calendar-agenda">${entries.map(item => `<article class="calendar-agenda-item ${item.entryType === 'reminder' ? 'reminder' : ''} ${item.completedAt ? 'completed' : ''}"><time>${h(item.allDay ? new Intl.DateTimeFormat(undefined,{dateStyle:'medium'}).format(asDate(item.startsAt)) : date(item.startsAt))}</time><div><h3>${h(item.title)}</h3><p>${h(item.entryType === 'reminder' ? 'Reminder' : 'Appointment')} · ${h(item.ownerName)}${item.location ? ` · ${h(item.location)}` : ''}</p>${showDossier && item.dossierId ? `<button class="link-button" data-action="open-dossier" data-id="${h(item.dossierId)}">${h(item.dossierReference)} — ${h(item.dossierTitle)}</button>` : ''}${item.description ? `<div class="calendar-description">${h(item.description)}</div>` : ''}</div><div class="toolbar">${item.entryType === 'reminder' && item.canEdit ? `<button data-action="complete-calendar-entry" data-id="${h(item.id)}" data-completed="${item.completedAt ? 'false' : 'true'}">${item.completedAt ? 'Reopen' : 'Complete'}</button>` : ''}${item.canEdit ? `<button data-action="edit-calendar-entry" data-id="${h(item.id)}">Edit</button><button class="danger" data-action="delete-calendar-entry" data-id="${h(item.id)}">Delete</button>` : '<span class="pill">View only</span>'}</div></article>`).join('')}</div>`;
}

async function renderCalendar() {
  $('#content').innerHTML = heading('Calendar', 'Loading appointments and reminders…');
  try {
    const today = new Date();
    if (!state.calendarMonth) state.calendarMonth = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-01`;
    const [year,month] = state.calendarMonth.split('-').map(Number), first = new Date(year, month - 1, 1), next = new Date(year, month, 1);
    const [{ entries }, { shares }] = await Promise.all([api(`/api/calendar?from=${encodeURIComponent(first.toISOString())}&to=${encodeURIComponent(next.toISOString())}`), api('/api/calendar/shares')]);
    if (state.view !== 'calendar') return;
    state.calendarEntries = entries; state.calendarShares = shares;
    const byDay = new Map();
    for (const item of entries) { const key = localDayKey(item.startsAt); if (!byDay.has(key)) byDay.set(key, []); byDay.get(key).push(item); }
    const gridStart = new Date(first); gridStart.setDate(gridStart.getDate() - ((gridStart.getDay() + 6) % 7));
    const days = Array.from({ length:42 }, (_, index) => { const day = new Date(gridStart); day.setDate(gridStart.getDate() + index); return day; });
    const monthName = new Intl.DateTimeFormat(undefined,{month:'long',year:'numeric'}).format(first), todayKey = localDayKey(today);
    const cells = days.map(day => { const key = localDayKey(day), items = byDay.get(key) || [], outside = day.getMonth() !== first.getMonth(); return `<section class="calendar-day ${outside ? 'outside' : ''} ${key === todayKey ? 'today' : ''}"><header><span>${day.getDate()}</span><button aria-label="Add item on ${h(key)}" data-action="new-calendar-entry" data-date="${h(key)}">+</button></header><div>${items.slice(0,4).map(item => `<div class="calendar-chip ${item.entryType === 'reminder' ? 'reminder' : ''} ${item.completedAt ? 'completed' : ''}" title="${h(item.title)}"><span>${item.allDay ? 'All day' : new Intl.DateTimeFormat(undefined,{hour:'2-digit',minute:'2-digit'}).format(asDate(item.startsAt))}</span>${h(item.title)}</div>`).join('')}${items.length > 4 ? `<small>+${items.length - 4} more</small>` : ''}</div></section>`; }).join('');
    const sharedCount = shares.length;
    const alertButton = typeof Notification !== 'undefined' && Notification.permission !== 'granted' ? '<button data-action="enable-calendar-alerts">Enable alerts</button>' : '';
    $('#content').innerHTML = heading('Calendar', 'Your appointments, reminders, and calendars shared with you.', `${alertButton}<button data-action="share-calendar">Share calendar${sharedCount ? ` (${sharedCount})` : ''}</button><button class="primary" data-action="new-calendar-entry">New item</button>`) + `<div class="calendar-toolbar"><button data-action="calendar-previous">‹</button><button data-action="calendar-today">Today</button><button data-action="calendar-next">›</button><h2>${h(monthName)}</h2></div><div class="calendar-weekdays">${['Mon','Tue','Wed','Thu','Fri','Sat','Sun'].map(label => `<span>${label}</span>`).join('')}</div><div class="calendar-grid">${cells}</div><div class="page-head section-head"><div><h2>Month agenda</h2><p>${entries.length} item${entries.length === 1 ? '' : 's'} in ${h(monthName)}</p></div></div>${calendarAgenda(entries)}`;
  } catch (error) {
    if (state.view === 'calendar') $('#content').innerHTML = heading('Unable to load calendar', error.message);
  }
}

async function checkCalendarAlerts() {
  if (!state.user || typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
  const now = new Date(), from = new Date(now.getTime() - 86400000), to = new Date(now.getTime() + 2 * 86400000);
  try {
    const { entries } = await api(`/api/calendar?from=${encodeURIComponent(from.toISOString())}&to=${encodeURIComponent(to.toISOString())}`);
    for (const item of entries) {
      if (item.completedAt || item.reminderMinutes == null || alertedCalendarEntries.has(item.id)) continue;
      const startsAt = asDate(item.startsAt), alertAt = new Date(startsAt.getTime() - Number(item.reminderMinutes) * 60000);
      if (now < alertAt || now > new Date(startsAt.getTime() + 5 * 60000)) continue;
      const notification = new Notification(item.title, { body:`${item.entryType === 'reminder' ? 'Reminder' : 'Appointment'}${item.dossierReference ? ` · ${item.dossierReference}` : ''}${item.location ? ` · ${item.location}` : ''}`, tag:`domino-calendar-${item.id}` });
      notification.onclick = () => { window.focus(); navigate('calendar'); notification.close(); };
      alertedCalendarEntries.add(item.id);
    }
  } catch { /* The live refresh/status flow reports connection failures. */ }
}

async function renderTime() {
  $('#content').innerHTML = heading('My time', 'Loading your time registrations across all dossiers…');
  try {
    const report = await api('/api/time-report');
    if (state.view !== 'time') return;
    const dossierRows = report.dossiers.length ? `<div class="table-wrap"><table><thead><tr><th>Dossier</th><th>Entries</th><th>Total</th><th>Billable</th><th>Latest entry</th></tr></thead><tbody>${report.dossiers.map(item => `<tr><td><button class="link-button" data-action="open-dossier" data-id="${h(item.id)}">${h(item.reference)} — ${h(item.title)}</button></td><td>${h(item.entryCount)}</td><td>${h(formatDuration(item.totalSeconds))}</td><td>${h(formatDuration(item.billableSeconds))}</td><td>${h(date(item.lastEntryAt))}</td></tr>`).join('')}</tbody></table></div>` : empty('You have not registered time on a dossier yet.');
    const entryRows = report.entries.length ? `<div class="table-wrap"><table><thead><tr><th>Started</th><th>Dossier</th><th>Type</th><th>Billable</th><th>Description</th><th>Duration</th><th></th></tr></thead><tbody>${report.entries.map(item => `<tr><td>${h(date(item.startedAt))}</td><td><button class="link-button" data-action="open-dossier" data-id="${h(item.dossierId)}">${h(item.reference)} — ${h(item.title)}</button></td><td>${h(item.registrationType || 'Unspecified')}</td><td>${item.billable ? '<span class="billable">Yes</span>' : '<span class="muted">No</span>'}</td><td>${h(item.description || '—')}</td><td>${item.active ? `<span class="running" data-running-since="${h(item.startedAt)}">${h(runningDuration(item.startedAt))}</span>` : h(formatDuration(item.durationSeconds))}</td><td>${item.active ? `<button data-action="stop-time" data-id="${h(item.id)}">Stop</button>` : ''}</td></tr>`).join('')}</tbody></table></div>` : empty('No time entries to show.');
    $('#content').innerHTML = heading('My time', 'All time you have registered across your dossiers.') + `
      <div class="cards">
        <article class="card"><span class="muted">Total registered</span><p class="metric">${h(formatDuration(report.totalSeconds))}</p></article>
        <article class="card gold"><span class="muted">Billable</span><p class="metric">${h(formatDuration(report.billableSeconds))}</p></article>
        <article class="card"><span class="muted">Running timers</span><p class="metric">${h(report.runningCount)}</p></article>
      </div>
      <div class="page-head section-head"><div><h2>By dossier</h2><p>Dossiers on which you have registered time</p></div></div>${dossierRows}
      <div class="page-head section-head"><div><h2>All registrations</h2><p>Your complete time-entry history</p></div></div>${entryRows}`;
  } catch (error) {
    if (state.view === 'time') $('#content').innerHTML = heading('Unable to load time', error.message);
  }
}

const reportValue = (value,type) => {
  if (value == null || value === '') return '—';
  if (type === 'date') return date(value);
  if (type === 'duration') return formatDuration(Number(value) || 0);
  if (type === 'bytes') return formatBytes(Number(value) || 0);
  if (type === 'boolean') return value ? 'Yes' : 'No';
  if (type === 'number') return new Intl.NumberFormat(undefined,{ maximumFractionDigits:2 }).format(Number(value) || 0);
  return String(value);
};

function defaultReportDefinition(dataset = 'time') {
  const spec=state.reportCatalog?.find(item=>item.id===dataset) || state.reportCatalog?.[0];
  const today=new Date(),start=`${today.getFullYear()}-01-01`;
  return { dataset:spec?.id || 'time',from:start,to:today.toISOString().slice(0,10),search:'',filters:{},columns:[...(spec?.defaultColumns || [])],groupBy:'',sortBy:spec?.defaultColumns?.[0] || '',sortDirection:'desc',limit:1000 };
}

function reportDefinitionFromForm() {
  const form=$('#report-builder'),data=new FormData(form);
  return { dataset:data.get('dataset'),from:data.get('from'),to:data.get('to'),search:data.get('search'),filters:{ clientId:data.get('clientId'),dossierId:data.get('dossierId'),userId:data.get('userId'),status:data.get('status'),billable:data.get('billable'),closed:data.get('closed') },columns:data.getAll('columns'),groupBy:data.get('groupBy'),sortBy:data.get('sortBy'),sortDirection:data.get('sortDirection'),limit:Number(data.get('limit')) };
}

function reportCsv() {
  const result=state.reportResult;if(!result)return;
  const columnMap=new Map(result.dataset.columns.map(column=>[column.id,column])),columns=result.definition.columns;
  const safe=value=>{let text=String(value??'');if(/^[=+\-@]/.test(text))text=`'${text}`;return `"${text.replaceAll('"','""')}"`;};
  const lines=[columns.map(id=>safe(columnMap.get(id)?.label||id)).join(','),...result.rows.map(row=>columns.map(id=>safe(row[id])).join(','))];
  const blob=new Blob([`\uFEFF${lines.join('\r\n')}`],{type:'text/csv;charset=utf-8'}),url=URL.createObjectURL(blob),link=document.createElement('a');
  link.href=url;link.download=`themis-${result.definition.dataset}-${new Date().toISOString().slice(0,10)}.csv`;link.click();URL.revokeObjectURL(url);
}

function wireReportBuilder() {
  const form=$('#report-builder');if(!form)return;
  form.addEventListener('submit',async event=>{event.preventDefault();try{state.reportDefinition=reportDefinitionFromForm();setStatus('Running report…');state.reportResult=await api('/api/reporting/run',{method:'POST',body:state.reportDefinition});await renderReports();setStatus(`Report ready · ${state.reportResult.totalRows} records`);}catch(error){setStatus(`Report failed: ${error.message}`);}});
  form.elements.dataset.addEventListener('change',()=>{state.reportDefinition=defaultReportDefinition(form.elements.dataset.value);state.reportResult=null;renderReports();});
  $('#saved-report-select')?.addEventListener('change',event=>{const report=state.savedReports.find(item=>item.id===event.target.value);state.selectedSavedReportId=event.target.value;if(report){state.reportDefinition=structuredClone(report.definition);state.reportResult=null;renderReports();}});
  $('#report-reset')?.addEventListener('click',()=>{state.reportDefinition=defaultReportDefinition(state.reportDefinition?.dataset);state.reportResult=null;state.selectedSavedReportId='';renderReports();});
  $('#report-export')?.addEventListener('click',reportCsv);
  $('#report-save')?.addEventListener('click',()=>{const current=state.savedReports.find(item=>item.id===state.selectedSavedReportId);showModal(current?'Update report':'Save report',field({name:'name',label:'Name',value:current?.name||''})+field({name:'description',label:'Description',type:'textarea',required:false,value:current?.description||''}),async body=>{const endpoint=current?`/api/saved-reports/${encodeURIComponent(current.id)}`:'/api/saved-reports';await api(endpoint,{method:current?'PATCH':'POST',body:{...body,definition:reportDefinitionFromForm()}});state.savedReports=null;state.selectedSavedReportId='';},current?'Update report':'Save report');});
  $('#report-delete')?.addEventListener('click',async()=>{const current=state.savedReports.find(item=>item.id===state.selectedSavedReportId);if(!current||!window.confirm(`Delete saved report “${current.name}”?`))return;try{await api(`/api/saved-reports/${encodeURIComponent(current.id)}`,{method:'DELETE'});state.savedReports=null;state.selectedSavedReportId='';state.reportDefinition=defaultReportDefinition(state.reportDefinition.dataset);state.reportResult=null;await renderReports();setStatus('Saved report deleted');}catch(error){setStatus(error.message);}});
}

async function renderReports() {
  $('#content').innerHTML=heading('Reports','Loading the customizable report workspace…');
  try {
    if(!state.reportCatalog||!state.savedReports){const[catalog,saved]=await Promise.all([state.reportCatalog?Promise.resolve({datasets:state.reportCatalog}):api('/api/reporting/catalog'),state.savedReports?Promise.resolve({reports:state.savedReports}):api('/api/saved-reports')]);state.reportCatalog=catalog.datasets;state.savedReports=saved.reports;}
    if(!state.reportDefinition)state.reportDefinition=defaultReportDefinition();
    const definition=state.reportDefinition,spec=state.reportCatalog.find(item=>item.id===definition.dataset)||state.reportCatalog[0];
    if(!spec)throw new Error('No report datasets are available.');
    const options=(items,value)=>items.map(item=>`<option value="${h(item.value)}" ${String(item.value)===String(value)?'selected':''}>${h(item.label)}</option>`).join('');
    const columnOptions=spec.columns.map(column=>({value:column.id,label:column.label}));
    const savedOptions=[{value:'',label:'Unsaved report'},...state.savedReports.map(item=>({value:item.id,label:item.name}))];
    const clientOptions=[{value:'',label:'All clients'},...state.clients.map(item=>({value:item.id,label:item.name}))],dossierOptions=[{value:'',label:'All dossiers'},...state.dossiers.map(item=>({value:item.id,label:`${item.reference} — ${item.title}`}))],userOptions=[{value:'',label:'All users'},...state.workerUsers.map(item=>({value:item.id,label:item.displayName}))];
    const filter=(id,markup)=>spec.filterIds.includes(id)?markup:'';
    const builder=`<form id="report-builder" class="report-builder"><div class="report-builder-head"><div><h2>Report builder</h2><p>Choose the data, filters, columns, grouping, and sort order.</p></div><div class="toolbar"><select id="saved-report-select" aria-label="Saved report">${options(savedOptions,state.selectedSavedReportId)}</select><button id="report-save" type="button">${state.selectedSavedReportId?'Update':'Save'}</button><button id="report-delete" type="button" ${state.selectedSavedReportId?'':'disabled'}>Delete</button></div></div><div class="report-controls">
      <label>Dataset<select name="dataset">${options(state.reportCatalog.map(item=>({value:item.id,label:item.label})),definition.dataset)}</select></label><label>From<input type="date" name="from" value="${h(definition.from||'')}"></label><label>To<input type="date" name="to" value="${h(definition.to||'')}"></label><label>Search<input name="search" value="${h(definition.search||'')}" placeholder="Search all fields"></label>
      ${filter('clientId',`<label>Client<select name="clientId">${options(clientOptions,definition.filters?.clientId||'')}</select></label>`)}${filter('dossierId',`<label>Dossier<select name="dossierId">${options(dossierOptions,definition.filters?.dossierId||'')}</select></label>`)}${filter('userId',`<label>User<select name="userId">${options(userOptions,definition.filters?.userId||'')}</select></label>`)}${filter('status',`<label>Status<input name="status" value="${h(definition.filters?.status||'')}" placeholder="Any status"></label>`)}
      ${filter('billable',`<label>Billable<select name="billable">${options([{value:'',label:'Any'},{value:'true',label:'Yes'},{value:'false',label:'No'}],definition.filters?.billable||'')}</select></label>`)}${filter('closed',`<label>Closed<select name="closed">${options([{value:'',label:'Any'},{value:'true',label:'Closed'},{value:'false',label:'Open'}],definition.filters?.closed||'')}</select></label>`)}<label>Group by<select name="groupBy">${options([{value:'',label:'No grouping'},...columnOptions],definition.groupBy||'')}</select></label><label>Sort by<select name="sortBy">${options(columnOptions,definition.sortBy)}</select></label><label>Direction<select name="sortDirection">${options([{value:'desc',label:'Descending'},{value:'asc',label:'Ascending'}],definition.sortDirection)}</select></label><label>Maximum rows<input name="limit" type="number" min="1" max="5000" value="${h(definition.limit||1000)}"></label>
      </div><fieldset class="report-columns"><legend>Visible columns</legend>${spec.columns.map(column=>`<label><input type="checkbox" name="columns" value="${h(column.id)}" ${definition.columns.includes(column.id)?'checked':''}>${h(column.label)}</label>`).join('')}</fieldset><div class="report-builder-actions"><button id="report-reset" type="button">Reset</button><button class="primary" type="submit">Run report</button></div></form>`;
    let output='<div class="empty">Configure the report and select <strong>Run report</strong>. You can then save it for reuse or export it to CSV.</div>';
    if(state.reportResult&&state.reportResult.definition.dataset===definition.dataset){const result=state.reportResult,columnMap=new Map(result.dataset.columns.map(column=>[column.id,column])),max=Math.max(1,...result.groups.map(group=>Number(group.value)||group.count));const cards=result.summary.map((item,index)=>`<article class="card ${index===1?'gold':''}"><span class="muted">${h(item.label)}</span><p class="metric">${h(reportValue(item.value,item.type))}</p></article>`).join('');const chart=result.groups.length?`<section class="report-chart"><h2>Breakdown by ${h(columnMap.get(result.definition.groupBy)?.label||result.definition.groupBy)}</h2>${result.groups.map(group=>`<div class="report-bar"><span title="${h(group.label)}">${h(group.label)}</span><i style="--bar-width:${Math.max(1,Math.round(((Number(group.value)||group.count)/max)*100))}%"></i><strong>${h(reportValue(group.value,result.dataset.valueType))}</strong><small>${h(group.count)} record${group.count===1?'':'s'}</small></div>`).join('')}</section>`:'';const table=result.rows.length?`<div class="table-wrap report-table"><table><thead><tr>${result.definition.columns.map(id=>`<th>${h(columnMap.get(id)?.label||id)}</th>`).join('')}</tr></thead><tbody>${result.rows.map(row=>`<tr>${result.definition.columns.map(id=>`<td>${h(reportValue(row[id],columnMap.get(id)?.type))}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`:empty('No records match these filters.');output=`<div class="report-result-head"><div><h2>${h(result.dataset.label)}</h2><p>${h(result.totalRows)} matching record${result.totalRows===1?'':'s'}${result.truncated?' · displayed rows limited':''}</p></div><button id="report-export" ${result.rows.length?'':'disabled'}>Export CSV</button></div><div class="cards">${cards}</div>${chart}${table}`;}
    $('#content').innerHTML=heading('Reports','Build, save, group, analyze, and export reports across Themis and ITSM.')+builder+`<section class="report-output">${output}</section>`;wireReportBuilder();
  } catch(error) { if(state.view==='reports')$('#content').innerHTML=heading('Unable to load reports',error.message); }
}

function renderClients() {
  const body = state.clients.length ? `<div class="table-wrap"><table><thead><tr><th>Code</th><th>Name</th><th>Type</th><th>KvK</th><th>Categories</th><th>E-mail</th><th>Phone</th></tr></thead><tbody>${state.clients.map(item => `<tr><td>${h(item.code || '—')}</td><td class="subject"><button class="link-button" data-action="open-client" data-id="${h(item.id)}">${h(item.name)}</button></td><td><span class="pill">${item.clientType === 'natural_person' ? 'Natural person' : 'Company'}</span></td><td>${h(item.kvkNumber||'—')}</td><td>${categoryEditor('client', item.id)}</td><td>${h(item.email || '—')}</td><td>${h(item.phone || '—')}</td></tr>`).join('')}</tbody></table></div>` : empty('No clients yet. Add a client and link it to dossiers.');
  $('#content').innerHTML = heading('Clients', 'Organizations and people in your CRM.', '<button class="primary" data-action="new-client">New client</button>') + body;
}

const commercialLinesText = lines => (lines || []).map(line => `${line.description} | ${Number(line.quantity)} | ${Number(line.unitPrice).toFixed(2)} | ${Number(line.taxRate)}`).join('\n');
const parseCommercialLines = value => String(value || '').split(/\r?\n/).map(line => line.trim()).filter(Boolean).map((line, index) => {
  const parts=line.split('|').map(part=>part.trim());
  if(parts.length!==4)throw new Error(`Line ${index+1} must use: Description | quantity | unit price | tax %`);
  const [description,quantity,unitPrice,taxRate]=parts;
  if(!description)throw new Error(`Line ${index+1} needs a description.`);
  return{description,quantity:Number(quantity),unitPrice:Number(unitPrice),taxRate:Number(taxRate)};
});

function commercialWorkspace(data = {}, scope = {}) {
  const rates=data.rates||[],quotes=data.quotes||[],invoices=data.invoices||[],transactions=data.transactions||[];
  const rateRows=rates.map(item=>`<tr><td class="subject">${h(item.name)}${item.notes?`<div class="muted">${h(item.notes)}</div>`:''}</td><td>${item.inherited?'<span class="pill">Client default</span>':`<span class="pill">${item.scopeType==='dossier'?'Dossier':'Client'}</span>`}</td><td>${h(item.registrationType||'All work')}</td><td>${h(formatMoney(item.hourlyRate,item.currency))}/h</td><td>${item.validFrom?h(date(item.validFrom)):'Any time'}${item.validUntil?` – ${h(date(item.validUntil))}`:''}</td><td>${item.active?'Active':'Inactive'}</td><td>${item.inherited?'<span class="muted">Manage on client</span>':`<button data-action="edit-agreed-rate" data-id="${h(item.id)}">Edit</button> <button class="danger" data-action="delete-agreed-rate" data-id="${h(item.id)}" data-name="${h(item.name)}">Delete</button>`}</td></tr>`).join('');
  const quoteRows=quotes.map(item=>`<tr><td class="subject">${h(item.number)}<div class="muted">${h(item.subject)}${item.dossierReference?` · ${h(item.dossierReference)}`:''}</div></td><td><span class="pill commercial-${h(item.status)}">${h(item.status.replaceAll('_',' '))}</span></td><td>${h(date(item.issueDate))}${item.expiryDate?`<div class="muted">Expires ${h(date(item.expiryDate))}</div>`:''}</td><td>${h(formatMoney(item.totalAmount,item.currency))}<div class="muted">${item.lines.length} line${item.lines.length===1?'':'s'}</div></td><td><button data-action="edit-quote" data-id="${h(item.id)}">Edit</button>${item.status==='accepted'?` <button class="primary" data-action="convert-quote" data-id="${h(item.id)}">Create invoice</button>`:''}${item.status==='draft'?` <button class="danger" data-action="delete-quote" data-id="${h(item.id)}" data-name="${h(item.number)}">Delete</button>`:''}</td></tr>`).join('');
  const invoiceRows=invoices.map(item=>`<tr><td class="subject">${h(item.number)}<div class="muted">${h(item.subject)}${item.dossierReference?` · ${h(item.dossierReference)}`:''}</div></td><td><span class="pill commercial-${h(item.status)}">${h(item.status.replaceAll('_',' '))}</span></td><td>${h(date(item.issueDate))}${item.dueDate?`<div class="muted">Due ${h(date(item.dueDate))}</div>`:''}</td><td>${h(formatMoney(item.totalAmount,item.currency))}<div class="muted">Paid ${h(formatMoney(item.paidAmount,item.currency))} · Outstanding ${h(formatMoney(item.outstandingAmount,item.currency))}</div></td><td><button data-action="edit-invoice" data-id="${h(item.id)}">Edit</button>${item.status==='draft'?` <button class="danger" data-action="delete-invoice" data-id="${h(item.id)}" data-name="${h(item.number)}">Delete</button>`:''}</td></tr>`).join('');
  const transactionRows=transactions.map(item=>`<tr><td>${h(date(item.transactionDate))}</td><td><span class="pill">${h(item.transactionType)}</span></td><td>${item.invoiceNumber?h(item.invoiceNumber):'—'}${item.dossierReference?`<div class="muted">${h(item.dossierReference)}</div>`:''}</td><td class="subject">${h(item.description)}${item.reference?`<div class="muted">${h(item.reference)}</div>`:''}</td><td>${h(formatMoney(item.amount,item.currency))}</td><td><button data-action="edit-commercial-transaction" data-id="${h(item.id)}">Edit</button> <button class="danger" data-action="delete-commercial-transaction" data-id="${h(item.id)}">Delete</button></td></tr>`).join('');
  return `<div class="commercial-workspace" data-client-id="${h(scope.clientId||'')}" data-dossier-id="${h(scope.dossierId||'')}">
    <div class="settings-panel-head"><div><h2>Agreed rates</h2><p>${scope.dossierId?'Dossier rates override the client defaults shown here.':'Default hourly rates agreed with this client.'}</p></div><button class="primary" data-action="new-agreed-rate">New rate</button></div>
    ${rateRows?`<div class="table-wrap"><table><thead><tr><th>Rate</th><th>Scope</th><th>Registration type</th><th>Price</th><th>Validity</th><th>State</th><th></th></tr></thead><tbody>${rateRows}</tbody></table></div>`:empty('No agreed rates have been configured.')}
    <div class="settings-panel-head section-head"><div><h2>Quotes</h2><p>Proposals with fixed line snapshots and automatic numbering.</p></div><button class="primary" data-action="new-quote">New quote</button></div>
    ${quoteRows?`<div class="table-wrap"><table><thead><tr><th>Quote</th><th>Status</th><th>Dates</th><th>Total</th><th></th></tr></thead><tbody>${quoteRows}</tbody></table></div>`:empty('No quotes have been created.')}
    <div class="settings-panel-head section-head"><div><h2>Invoices</h2><p>Invoices can be created directly or from an accepted quote.</p></div><button class="primary" data-action="new-invoice">New invoice</button></div>
    ${invoiceRows?`<div class="table-wrap"><table><thead><tr><th>Invoice</th><th>Status</th><th>Dates</th><th>Total and balance</th><th></th></tr></thead><tbody>${invoiceRows}</tbody></table></div>`:empty('No invoices have been created.')}
    <div class="settings-panel-head section-head"><div><h2>Transactions</h2><p>Payments, refunds, credits and expenses. Linked payments update invoice balances.</p></div><button class="primary" data-action="new-commercial-transaction">New transaction</button></div>
    ${transactionRows?`<div class="table-wrap"><table><thead><tr><th>Date</th><th>Type</th><th>Invoice</th><th>Description</th><th>Amount</th><th></th></tr></thead><tbody>${transactionRows}</tbody></table></div>`:empty('No transactions have been registered.')}
  </div>`;
}

async function renderClient() {
  const id = state.activeClientId;
  if (!id) return navigate('clients');
  $('#content').innerHTML = heading('Opening client…', 'Loading client card');
  try {
    const [{ client, contacts, dossiers },commercialData] = await Promise.all([api(`/api/clients/${encodeURIComponent(id)}`),api(`/api/clients/${encodeURIComponent(id)}/commercial`)]);
    if (state.view !== 'client' || state.activeClientId !== id) return;
    state.clientCommercial=commercialData;
    const naturalPerson = client.clientType === 'natural_person';
    const contactRows = contacts.length ? `<div class="table-wrap"><table><thead><tr><th>Name</th><th>Position</th><th>Department</th><th>E-mail</th><th>Phone</th><th>Portal</th><th>Actions</th></tr></thead><tbody>${contacts.map(contact => `<tr><td class="subject">${h(contact.name)} ${contact.isPrimary ? '<span class="pill">Primary</span>' : ''}${contact.representsClient ? '<span class="pill">Client</span>' : ''}${contact.notes ? `<div class="muted contact-notes">${h(contact.notes)}</div>` : ''}</td><td>${h(contact.jobTitle || '—')}</td><td>${h(contact.department || '—')}</td><td>${h(contact.email || '—')}</td><td>${h(contact.phone || '—')}${contact.mobile ? `<div class="muted">Mobile: ${h(contact.mobile)}</div>` : ''}</td><td>${contact.portalEnabled?`<span class="pill">Enabled${contact.portalManager?' · manager':''}</span>`:'—'}</td><td>${contact.representsClient ? '<span class="muted">Edit client card</span>' : `<button data-action="edit-contact" data-id="${h(contact.id)}" data-type="${h(id)}">Edit</button>`}${state.user.role==='admin'?` <button data-action="portal-contact" data-id="${h(contact.id)}" data-type="${h(id)}">Portal</button>`:''}</td></tr>`).join('')}</tbody></table></div>` : empty(naturalPerson ? 'The automatic contact could not be loaded.' : 'No contacts have been added to this client company.');
    $('#content').innerHTML = heading(client.name, 'Client card', `<button data-action="back-clients">Back</button><button data-action="edit-client" data-id="${h(id)}">Edit</button><button data-action="manage-categories" data-type="client" data-id="${h(id)}">Categories</button>`) + `
      <dl class="dossier-summary"><div><dt>Client type</dt><dd>${naturalPerson ? 'Natural person' : 'Company'}</dd></div><div><dt>Client code</dt><dd>${h(client.code || '—')}</dd></div>${naturalPerson?'':`<div><dt>KvK number</dt><dd>${h(client.kvkNumber||'—')}</dd></div><div><dt>RSIN</dt><dd>${h(client.rsin||'—')}</dd></div><div><dt>Legal form</dt><dd>${h(client.legalForm||'—')}</dd></div><div><dt>KvK verified</dt><dd>${client.kvkVerifiedAt?h(date(client.kvkVerifiedAt)):'Not verified'}</dd></div>`}<div><dt>E-mail</dt><dd>${h(client.email || '—')}</dd></div><div><dt>Phone</dt><dd>${h(client.phone || '—')}</dd></div><div><dt>Categories</dt><dd><span class="category-list">${categoryBadges('client', id) || 'None'}</span></dd></div><div><dt>Created</dt><dd>${h(date(client.createdAt))}</dd></div><div><dt>Updated</dt><dd>${h(date(client.updatedAt))}</dd></div></dl>
      ${!naturalPerson&&client.sbiActivities?.length?`<section class="record-section"><h2>Registered activities</h2><div class="kvk-activity-list">${client.sbiActivities.map(item=>`<span><strong>${h(item.code)}</strong> ${h(item.description)}${item.main?' <em>Main activity</em>':''}</span>`).join('')}</div>${client.kvkNonMailing?'<p class="muted">KvK non-mailing indicator is active. Do not use these details for unsolicited direct marketing.</p>':''}</section>`:''}
      ${client.address ? `<section class="record-section"><h2>Address</h2><div class="description">${h(client.address)}</div></section>` : ''}
      ${client.notes ? `<section class="record-section"><h2>Notes</h2><div class="description">${h(client.notes)}</div></section>` : ''}
      <div class="page-head section-head"><div><h2>${naturalPerson ? 'Person' : 'Contacts'}</h2><p>${naturalPerson ? 'This client is automatically also the ITSM contact.' : 'People who work for this client company'}</p></div>${naturalPerson ? '' : `<button class="primary" data-action="new-contact" data-id="${h(id)}">Add contact</button>`}</div>${contactRows}
      <div class="page-head section-head"><div><h2>Dossiers</h2><p>Case files linked to this client</p></div></div>${dossierTable(dossiers)}
      <section class="record-section commercial-client-section">${commercialWorkspace(commercialData,{clientId:id,dossierId:''})}</section>`;
  } catch (error) {
    $('#content').innerHTML = heading('Unable to open client', error.message, '<button data-action="back-clients">Back to clients</button>');
  }
}

function renderMail() {
  const tree = state.mailboxes.map(account => {
    const folderByPath = new Map(account.folders.map(folder => [folder.path, folder]));
    const childrenByParent = new Map();
    for (const folder of account.folders) {
      const parent = folder.parentPath && folderByPath.has(folder.parentPath) ? folder.parentPath : '';
      if (!childrenByParent.has(parent)) childrenByParent.set(parent, []);
      childrenByParent.get(parent).push(folder);
    }
    for (const children of childrenByParent.values()) children.sort((left, right) => String(left.name || left.path).localeCompare(String(right.name || right.path)));
    const renderFolder = (folder, depth, ancestors = new Set()) => {
      if (ancestors.has(folder.path)) return '';
      const children = childrenByParent.get(folder.path) || [];
      const collapseKey = `${account.id}\n${folder.path}`;
      const collapsed = state.collapsedMailFolders.has(collapseKey);
      const active = account.id === state.selectedMailAccountId && folder.path === state.selectedMailFolder;
      const toggle = children.length
        ? `<button class="mail-folder-toggle" data-action="toggle-mail-folder" data-id="${h(account.id)}" data-type="${h(folder.path)}" aria-label="${collapsed ? 'Expand' : 'Collapse'} ${h(folder.name || folder.path)}" aria-expanded="${collapsed ? 'false' : 'true'}">${collapsed ? '▸' : '▾'}</button>`
        : '<span class="mail-folder-toggle-spacer"></span>';
      const folderData = `data-mail-folder="true" data-account-id="${h(account.id)}" data-folder-path="${h(folder.path)}" data-dossier-root="${folder.dossierRoot ? 'true' : 'false'}" ${folder.dossierId ? `data-dossier-id="${h(folder.dossierId)}" data-dossier-reference="${h(folder.dossierReference)}"` : ''}`;
      const select = folder.selectable
        ? `<button class="mail-folder ${active ? 'active' : ''} ${folder.dossierId ? 'dossier-folder' : ''}" ${folderData} data-action="select-mail-folder" data-id="${h(account.id)}" data-type="${h(folder.path)}"><span>${folder.dossierId ? '<i>◆</i>' : ''}${h(folder.name || folder.path)}</span><small>${h(folder.unseenCount || '')}</small></button>`
        : `<div class="mail-folder noselect" ${folderData}><span>${folder.dossierId ? '<i>◆</i>' : ''}${h(folder.name || folder.path)}</span><small>${h(folder.unseenCount || '')}</small></div>`;
      const nextAncestors = new Set(ancestors); nextAncestors.add(folder.path);
      return `<div class="mail-folder-row" style="--folder-depth:${depth}">${toggle}${select}</div>${collapsed ? '' : children.map(child => renderFolder(child, depth + 1, nextAncestors)).join('')}`;
    };
    const folders = (childrenByParent.get('') || []).map(folder => renderFolder(folder, 0)).join('');
    return `<section class="mail-account"><div class="mail-account-bar"><button class="mail-account-head" data-action="select-mail-account" data-id="${h(account.id)}"><strong>${h(account.label)}</strong><small>${h(account.emailAddress)}</small></button><button class="mail-folder-add" data-action="create-mail-folder" data-id="${h(account.id)}" title="New IMAP folder" aria-label="Create folder in ${h(account.label)}">＋</button></div>${folders || '<p class="mail-tree-empty">Synchronize to discover folders.</p>'}</section>`;
  }).join('');
  const list = state.messages.map(item => {
    const active = state.activeMessage?.id === item.id, unread = !(item.flags || []).includes('\\Seen');
    return `<button class="mail-list-item ${active ? 'active' : ''} ${unread ? 'unread' : ''}" draggable="true" data-mail-message="true" data-action="read-message" data-id="${h(item.id)}" data-account-id="${h(item.accountId)}" data-mailbox="${h(item.mailbox)}" data-unread="${unread ? 'true' : 'false'}" data-subject="${h(item.subject || '(no subject)')}"><span class="mail-list-from">${h(sender(item.sender))}</span><time>${h(date(item.receivedAt || item.sentAt))}</time><strong>${h(item.subject || '(no subject)')}</strong><span>${h((item.textBody || '').replace(/\s+/g, ' ').slice(0, 150))}</span></button>`;
  }).join('');
  const message = state.activeMessage;
  const canSendMessage = message && state.mailboxes.some(account => account.id === message.accountId && account.canSend);
  const messageBody = message?.htmlBody
    ? `<div class="reading-html">${message.htmlBody}</div>`
    : `<div class="reading-body">${h(message?.textBody || '(This message has no readable body.)')}</div>`;
  const reading = message ? `<article class="reading-message" data-mail-message="true" data-id="${h(message.id)}" data-account-id="${h(message.accountId)}" data-mailbox="${h(message.mailbox)}" data-unread="${(message.flags || []).includes('\\Seen') ? 'false' : 'true'}" data-subject="${h(message.subject || '(no subject)')}">
    <header><div><p class="eyebrow">${h(message.accountLabel)} · ${h(message.mailbox)}</p><h2>${h(message.subject || '(no subject)')}</h2></div><div class="toolbar">${canSendMessage ? `<button data-action="reply-message" data-id="${h(message.id)}">Reply</button><button data-action="forward-message" data-id="${h(message.id)}">Forward</button>` : ''}<button data-action="manage-categories" data-type="email" data-id="${h(message.id)}">Categories</button><button data-action="archive-message" data-id="${h(message.id)}">Archive in dossier…</button></div></header>
    <dl><div><dt>From</dt><dd>${h(sender(message.sender))}</dd></div><div><dt>To</dt><dd>${h(sender(message.recipients))}</dd></div>${message.cc?.length ? `<div><dt>Cc</dt><dd>${h(sender(message.cc))}</dd></div>` : ''}${message.bcc?.length ? `<div><dt>Bcc</dt><dd>${h(sender(message.bcc))}</dd></div>` : ''}<div><dt>Date</dt><dd>${h(date(message.receivedAt || message.sentAt))}</dd></div></dl>
    ${messageBody}
  </article>` : `<div class="reading-placeholder"><span>✉</span><h2>Select a message to read</h2><p>The message will open here without leaving the mailbox.</p></div>`;
  $('#content').innerHTML = `<div class="mail-title"><div><h1>Mail</h1><p>Connected accounts, folders and archived correspondence</p></div><button class="primary" data-action="compose-email">New message</button></div><div class="mail-layout"><aside class="mail-tree">${tree || '<p class="mail-tree-empty">No mailbox is connected to this user.</p>'}</aside><section class="mail-list"><header><strong>${h(state.selectedMailFolder || 'Messages')}</strong><span>${state.messages.length}</span></header>${list || '<p class="mail-list-empty">No messages in this folder.</p>'}</section><section class="reading-pane">${reading}</section></div>`;
}

function renderAdmin() {
  if (state.user.role !== 'admin') return navigate('home');
  const tabs = [
    { id:'instances', label:'Instances', icon:'◫' },
    { id:'users', label:'Users', icon:'♙' },
    { id:'mail', label:'Mail accounts', icon:'✉' },
    { id:'categories', label:'Categories', icon:'◆' },
    { id:'dossier-lifecycle', label:'Dossier lifecycle', icon:'↻' },
    { id:'dossier-parties', label:'Dossier party roles', icon:'♙' },
    { id:'time', label:'Time registration', icon:'◷' },
    { id:'custom-fields', label:'Custom fields', icon:'▤' },
    { id:'templates', label:'Templates', icon:'▧' }
  ];
  if (!tabs.some(tab => tab.id === state.adminTab)) state.adminTab = 'users';
  const instanceRows = (state.user.instances || []).map(item => `<tr><td class="subject">${h(item.name)}</td><td><span class="pill">${h(item.instanceKey)}</span></td><td>${h(item.role)}</td><td>${item.id === state.user.instanceId ? '<span class="pill">Active</span>' : `<button data-action="switch-instance" data-id="${h(item.id)}">Switch</button>`}</td></tr>`).join('');
  const memberRows = state.instanceMembers.map(item => `<tr><td class="subject">${h(item.displayName)}</td><td>${h(item.username)}</td><td>${h(item.role)}</td><td>${item.active ? 'Active' : 'Disabled'}</td><td><button data-action="edit-instance-member" data-id="${h(item.id)}" data-type="${h(item.role)}">Membership</button>${state.user.instanceKey !== 'DEFAULT' && item.id !== state.user.id ? ` <button class="danger" data-action="remove-instance-member" data-id="${h(item.id)}" data-name="${h(item.displayName)}">Remove</button>` : ''}</td></tr>`).join('');
  const users = state.users.map(item => `<tr><td class="subject">${h(item.displayName)}</td><td>${h(item.username)}</td><td><span class="pill">${h(item.role)}</span></td><td>${item.active ? 'Active' : 'Disabled'}</td><td><button data-action="edit-user" data-id="${h(item.id)}">Edit</button></td></tr>`).join('');
  const accounts = state.accounts.map(item => `<tr><td class="subject">${h(item.label)}</td><td>${h(item.userNames || '—')}</td><td>${h(item.emailAddress)}</td><td>${item.enabled ? (item.lastError ? `<span class="error">${h(item.lastError)}</span>` : h(date(item.lastSyncAt))) : '<span class="muted">Disabled</span>'}</td><td><button data-action="edit-account" data-id="${h(item.id)}">Edit</button> <button data-action="sync-account" data-id="${h(item.id)}">Sync</button> <button data-action="test-account" data-id="${h(item.id)}">Test</button></td></tr>`).join('');
  const categoryTargets = [{ type:'dossier', label:'Dossier' }, { type:'email', label:'Email' }, { type:'document', label:'File' }, { type:'client', label:'Client' }];
  const categoryGroups = categoryTargets.map(group => {
    const rows = state.categories.filter(item => item.entityType === group.type).map(item => `<tr><td><span class="category category-${h(item.color)}">${h(item.name)}</span></td><td>${h(item.description || '—')}</td><td>${h(item.color)}</td></tr>`).join('');
    return `<section class="category-admin-group"><div class="page-head section-head"><div><h3>${h(group.label)} categories</h3><p>Used only for ${h(group.label.toLowerCase())} records</p></div><button data-action="new-category" data-type="${h(group.type)}">New category</button></div>${rows ? `<div class="table-wrap"><table><thead><tr><th>Category</th><th>Description</th><th>Color</th></tr></thead><tbody>${rows}</tbody></table></div>` : empty(`No ${group.label.toLowerCase()} categories have been created.`)}</section>`;
  }).join('');
  const timeTypes = state.timeTypes.map(item => `<tr><td class="subject">${h(item.name)}</td><td>${h(item.description || '—')}</td><td>${item.defaultBillable ? 'Yes' : 'No'}</td></tr>`).join('');
  const lifecycleRows = state.dossierStatuses.map(item => {
    const outgoing = state.dossierTransitions.filter(transition => transition.fromStatusId === item.id);
    return `<tr><td class="subject">${dossierStatusBadge(item.statusKey)}${item.description ? `<div class="muted">${h(item.description)}</div>` : ''}</td><td><code>${h(item.statusKey)}</code></td><td>${h(item.lifecyclePhase)}</td><td>${item.initial ? '<span class="pill">Initial</span>' : '—'}</td><td>${item.archived ? 'Archived' : item.closed ? 'Closed' : 'Open'}</td><td>${item.active ? 'Active' : 'Disabled'}</td><td>${h(outgoing.length)}</td><td><button data-action="edit-dossier-status" data-id="${h(item.id)}">Edit</button> <button data-action="edit-dossier-transitions" data-id="${h(item.id)}">Transitions</button></td></tr>`;
  }).join('');
  const partyRoleRows=state.dossierPartyRoles.map(item=>`<tr><td class="subject"><span class="category category-${h(item.color)}">${h(item.name)}</span>${item.description?`<div class="muted">${h(item.description)}</div>`:''}</td><td>${h(item.sortOrder)}</td><td>${item.active?'Active':'Disabled'}</td><td><button data-action="edit-dossier-party-role" data-id="${h(item.id)}">Edit</button></td></tr>`).join('');
  const fieldTypeLabels = { text:'Text', number:'Number', date:'Date', boolean:'Yes / No' };
  const customFields = state.customFields.map(item => `<tr><td class="subject">${h(item.name)}${item.description ? `<div class="muted">${h(item.description)}</div>` : ''}</td><td>${h(fieldTypeLabels[item.fieldType] || item.fieldType)}</td><td>${item.required ? 'Yes' : 'No'}</td><td>${h(item.sortOrder)}</td><td>${item.active ? 'Active' : 'Disabled'}</td><td><button data-action="edit-custom-field" data-id="${h(item.id)}">Edit</button></td></tr>`).join('');
  const documentTemplates = state.documentTemplates.map(item => `<tr><td class="subject">${h(item.name)}${item.description ? `<div class="muted">${h(item.description)}</div>` : ''}</td><td>${h(item.extension.toUpperCase())}</td><td>${h(formatBytes(item.size))}</td><td>${item.active ? 'Active' : 'Disabled'}</td><td class="table-actions"><button data-action="open-document-template" data-id="${h(item.id)}" data-name="${h(item.originalName)}">Open template</button><button data-action="manage-template-variables" data-id="${h(item.id)}">Variables</button><button data-action="edit-document-template" data-id="${h(item.id)}">Settings</button></td></tr>`).join('');
  const emailTemplates = state.emailTemplates.map(item => `<tr><td class="subject">${h(item.name)}${item.description ? `<div class="muted">${h(item.description)}</div>` : ''}</td><td>${h(item.subject || '—')}</td><td>${item.active ? 'Active' : 'Disabled'}</td><td><button data-action="edit-email-template" data-id="${h(item.id)}">Edit</button></td></tr>`).join('');
  const panels = {
    instances: `<div class="settings-panel-head"><div><h2>Instances</h2><p>Separate workspaces in this database. You always sign in to DEFAULT and can switch from the top bar.</p></div><button class="primary" data-action="new-instance">New instance</button></div>
      ${instanceRows ? `<div class="table-wrap"><table><thead><tr><th>Name</th><th>Key</th><th>Your role</th><th></th></tr></thead><tbody>${instanceRows}</tbody></table></div>` : empty('No instances are available.')}
      <div class="settings-panel-head section-head"><div><h2>${h(state.user.instanceName)} members</h2><p>Users can belong to multiple instances with a different role in each.</p></div><button data-action="add-instance-member">Add existing user</button></div>
      ${memberRows ? `<div class="table-wrap"><table><thead><tr><th>Name</th><th>Username</th><th>Role</th><th>State</th><th>Actions</th></tr></thead><tbody>${memberRows}</tbody></table></div>` : empty('No members in this instance.')}`,
    users: `<div class="settings-panel-head"><div><h2>Users</h2><p>Accounts that can sign in to Themis</p></div><button class="primary" data-action="new-user">New user</button></div>
      ${users ? `<div class="table-wrap"><table><thead><tr><th>Name</th><th>Username</th><th>Role</th><th>State</th><th>Actions</th></tr></thead><tbody>${users}</tbody></table></div>` : empty('No users have been created.')}`,
    mail: `<div class="settings-panel-head"><div><h2>Mail accounts</h2><p>External IMAP archive and SMTP connection settings</p></div><button class="primary" data-action="new-account">Connect mail</button></div>
      ${accounts ? `<div class="table-wrap"><table><thead><tr><th>Account</th><th>Assigned people</th><th>Address</th><th>Last sync</th><th>Actions</th></tr></thead><tbody>${accounts}</tbody></table></div>` : empty('No external mail accounts connected.')}`,
    categories: `<div class="settings-panel-head"><div><h2>System categories</h2><p>Independent category sets for each kind of record</p></div></div><div class="category-admin-grid">${categoryGroups}</div>`,
    'dossier-lifecycle': `<div class="settings-panel-head"><div><h2>Dossier lifecycle</h2><p>Define statuses, phases and the permitted route from intake through archive.</p></div><button class="primary" data-action="new-dossier-status">New status</button></div>
      <p class="settings-hint">Every dossier starts in the initial status. Users can only follow transitions configured here; closing and reopening dates are maintained automatically.</p>
      ${lifecycleRows ? `<div class="table-wrap"><table><thead><tr><th>Status</th><th>Key</th><th>Phase</th><th>Start</th><th>Behavior</th><th>State</th><th>Transitions</th><th>Actions</th></tr></thead><tbody>${lifecycleRows}</tbody></table></div>` : empty('No dossier lifecycle statuses have been configured.')}`,
    'dossier-parties': `<div class="settings-panel-head"><div><h2>Dossier party roles</h2><p>Reusable roles for contacts linked to dossiers, such as representative, expert or witness.</p></div><button class="primary" data-action="new-dossier-party-role">New role</button></div>
      ${partyRoleRows?`<div class="table-wrap"><table><thead><tr><th>Role</th><th>Order</th><th>State</th><th></th></tr></thead><tbody>${partyRoleRows}</tbody></table></div>`:empty('No dossier party roles have been configured.')}`,
    time: `<div class="settings-panel-head"><div><h2>Time registration types</h2><p>Shared work types and their default billing behavior</p></div><button class="primary" data-action="new-time-type">New type</button></div>
      ${timeTypes ? `<div class="table-wrap"><table><thead><tr><th>Type</th><th>Description</th><th>Billable by default</th></tr></thead><tbody>${timeTypes}</tbody></table></div>` : empty('No time registration types have been created.')}`,
    'custom-fields': `<div class="settings-panel-head"><div><h2>Custom fields</h2><p>Dossier-specific metadata fields</p></div><button class="primary" data-action="new-custom-field">New custom field</button></div>
      ${customFields ? `<div class="table-wrap"><table><thead><tr><th>Field</th><th>Type</th><th>Required</th><th>Order</th><th>State</th><th>Actions</th></tr></thead><tbody>${customFields}</tbody></table></div>` : empty('No dossier custom fields have been created.')}`,
    templates: `<div class="settings-panel-head"><div><h2>Document templates</h2><p>DOCX, XLSX and PPTX starting files with automatic dossier, client and user variables</p></div><div class="settings-head-actions"><a class="button-link" href="/api/onlyoffice-plugin/download">Download OnlyOffice plugin</a><button class="primary" data-action="new-document-template">Upload template</button></div></div>
      <p class="settings-hint">Define variables, export their catalog to the OnlyOffice plugin, then open the template and insert placeholders. Themis asks for any values it cannot resolve when a document is created.</p>
      ${documentTemplates ? `<div class="table-wrap"><table><thead><tr><th>Template</th><th>Format</th><th>Size</th><th>State</th><th>Actions</th></tr></thead><tbody>${documentTemplates}</tbody></table></div>` : empty('No document templates have been uploaded.')}
      <div class="settings-panel-head section-head"><div><h2>Email HTML templates</h2><p>Reusable subject and formatted HTML content. Variables: {{user.name}}, {{dossier.reference}}, {{dossier.title}}, {{client.name}}.</p></div><button class="primary" data-action="new-email-template">New email template</button></div>
      ${emailTemplates ? `<div class="table-wrap"><table><thead><tr><th>Template</th><th>Subject</th><th>State</th><th>Actions</th></tr></thead><tbody>${emailTemplates}</tbody></table></div>` : empty('No email templates have been created.')}`
  };
  const tabButtons = tabs.map(tab => `<button type="button" role="tab" aria-selected="${state.adminTab === tab.id}" aria-controls="settings-panel-${h(tab.id)}" class="${state.adminTab === tab.id ? 'active' : ''}" data-action="admin-tab" data-type="${h(tab.id)}"><span aria-hidden="true">${tab.icon}</span>${h(tab.label)}</button>`).join('');
  $('#content').innerHTML = heading('Settings', 'Manage Themis system-wide configuration.') + `
    <nav class="settings-tabs" role="tablist" aria-label="Settings sections">${tabButtons}</nav>
    <section id="settings-panel-${h(state.adminTab)}" class="settings-panel" role="tabpanel">${panels[state.adminTab]}</section>`;
}

const renderers = { home: renderHome, mail: renderMail, dossiers: renderDossiers, dossier: renderDossierTabbed, calendar: renderCalendar, time: renderTime, reports: renderReports, clients: renderClients, client: renderClient, admin: renderAdmin };
function navigate(view, { refresh = true } = {}) {
  state.view = view;
  $('#content').classList.toggle('mail-content', view === 'mail');
  const railView = view === 'dossier' ? 'dossiers' : view === 'client' ? 'clients' : view;
  document.querySelectorAll('.rail button').forEach(button => button.classList.toggle('active', button.dataset.view === railView));
  renderers[view]();
  $('#content').focus();
  if (refresh) refreshWorkspace();
}

async function refreshWorkspace({ quiet = false } = {}) {
  if (!state.user) return;
  if (state.refreshPromise) return state.refreshPromise;
  if (!quiet) setStatus('Refreshing workspace…');
  state.refreshPromise = (async () => {
    try {
      await loadCore();
      const renderer = renderers[state.view];
      if (renderer) await renderer();
      if (!quiet) setStatus(`Updated ${new Date().toLocaleTimeString()}`);
    } catch (error) {
      setStatus(`Refresh failed: ${error.message}`);
    } finally {
      state.refreshPromise = null;
    }
  })();
  return state.refreshPromise;
}

function connectionState(mode, label) {
  const element = $('#connection');
  element.className = `connection ${mode}`;
  element.lastChild.textContent = label;
}

function connectToServer() {
  eventStream?.close();
  connectionState('connecting', 'Connecting');
  eventStream = new EventSource('/api/events');
  eventStream.addEventListener('connected', () => connectionState('online', 'Live'));
  eventStream.addEventListener('change', () => refreshWorkspace({ quiet:true }));
  eventStream.onerror = () => connectionState('offline', 'Reconnecting');
}

function renderIdentity() {
  $('#identity').textContent = `${state.user.displayName} · ${state.user.role}`;
  $('#instance-switch').innerHTML = (state.user.instances || []).map(item => `<option value="${h(item.id)}" ${item.id === state.user.instanceId ? 'selected' : ''}>${h(item.name)} (${h(item.instanceKey)})</option>`).join('');
  document.querySelectorAll('.admin-only').forEach(item => item.hidden = state.user.role !== 'admin');
}

async function switchWorkspace(instanceId) {
  if (!instanceId || instanceId === state.user.instanceId) return;
  setStatus('Switching instance…');
  eventStream?.close();
  const { user } = await api('/api/auth/instance', { method:'POST',body:{ instanceId } });
  state.user=user; state.csrf=user.csrfToken; state.activeDossierId=null; state.activeClientId=null; state.activeMessage=null;
  state.dossierTab='overview'; state.activeDocumentFolderId=null; state.dossierNotes=[]; state.dossierTasks=[]; state.dossierBudget=null; state.dossierCommercial=null; state.clientCommercial=null; state.dossierCalendarEntries=[]; state.dossierMailFolders=[]; state.calendarEntries=[]; state.calendarShares=[]; state.calendarMonth=''; state.selectedDossierDocumentId=''; state.selectedDossierMessageId=''; state.activeDossierMessage=null; state.dossierMailFolder='';
  state.selectedMailAccountId=''; state.selectedMailFolder=''; state.adminTab='users'; state.collapsedMailFolders.clear();
  state.reportCatalog=null;state.savedReports=null;state.reportDefinition=null;state.reportResult=null;state.selectedSavedReportId='';
  renderIdentity(); await loadCore(); navigate('home',{refresh:false}); connectToServer(); setStatus(`Switched to ${user.instanceName}`);
}

const field = ({ name, label, type = 'text', value = '', required = true, options, step }) => `<label>${h(label)}${options ? `<select name="${h(name)}" ${required ? 'required' : ''}>${options.map(option => `<option value="${h(option.value)}" ${option.defaultBillable == null ? '' : `data-default-billable="${option.defaultBillable ? 'true' : 'false'}"`} ${String(option.value) === String(value) ? 'selected' : ''}>${h(option.label)}</option>`).join('')}</select>` : type === 'textarea' ? `<textarea name="${h(name)}" ${required ? 'required' : ''}>${h(value)}</textarea>` : `<input name="${h(name)}" type="${h(type)}" value="${h(value)}" ${step ? `step="${h(step)}"` : ''} ${required ? 'required' : ''}>`}</label>`;
const dossierStatusFields = (item = {}, creating = false) => `${creating ? field({ name:'statusKey',label:'Status key',value:item.statusKey || '' }) : `<label>Status key<input value="${h(item.statusKey)}" readonly aria-readonly="true"></label>`}${field({ name:'name',label:'Display name',value:item.name || '' })}${field({ name:'description',label:'Description',type:'textarea',value:item.description || '',required:false })}<div class="two-col">${field({ name:'color',label:'Color',value:item.color || 'blue',options:['blue','green','gold','red','purple','gray'].map(value=>({value,label:value[0].toUpperCase()+value.slice(1)})) })}${field({ name:'lifecyclePhase',label:'Lifecycle phase',value:item.lifecyclePhase || 'active',options:[{value:'intake',label:'Intake'},{value:'active',label:'Active'},{value:'waiting',label:'Waiting'},{value:'completed',label:'Completed'},{value:'archived',label:'Archived'}] })}${field({ name:'sortOrder',label:'Sort order',type:'number',value:item.sortOrder ?? 0 })}${field({ name:'initial',label:'Starting status',value:String(Boolean(item.initial)),options:[{value:'false',label:'No'},{value:'true',label:'Yes — use for new dossiers'}] })}${field({ name:'closed',label:'Closed behavior',value:String(Boolean(item.closed)),options:[{value:'false',label:'Dossier remains open'},{value:'true',label:'Set closed date'}] })}${field({ name:'archived',label:'Archive behavior',value:String(Boolean(item.archived)),options:[{value:'false',label:'Not archived'},{value:'true',label:'Archived record'}] })}${field({ name:'active',label:'Availability',value:String(item.active !== false),options:[{value:'true',label:'Active'},{value:'false',label:'Disabled'}] })}</div>`;
const dossierStatusPayload = body => ({ ...body, sortOrder:Number(body.sortOrder), initial:body.initial === 'true', closed:body.closed === 'true', archived:body.archived === 'true', active:body.active === 'true' });
const dossierPartyRoleFields=(item={})=>`${field({name:'name',label:'Role name',value:item.name||''})}${field({name:'description',label:'Description',type:'textarea',value:item.description||'',required:false})}<div class="two-col">${field({name:'color',label:'Color',value:item.color||'blue',options:['blue','green','gold','red','purple','gray'].map(value=>({value,label:value[0].toUpperCase()+value.slice(1)}))})}${field({name:'sortOrder',label:'Sort order',type:'number',value:item.sortOrder??0})}${field({name:'active',label:'Availability',value:String(item.active!==false),options:[{value:'true',label:'Active'},{value:'false',label:'Disabled'}]})}</div>`;
const dossierPartyRolePayload=body=>({...body,sortOrder:Number(body.sortOrder),active:body.active==='true'});
const dossierTaskFields=(item={})=>`${field({name:'title',label:'Task',value:item.title||''})}${field({name:'description',label:'Notes',type:'textarea',value:item.description||'',required:false})}<div class="two-col">${field({name:'assignedTo',label:'Assignee',value:item.assignedTo||'',required:false,options:workerOptions(item.assignedTo,item.assignedToName)})}${field({name:'dueOn',label:'Due date',type:'date',value:dateInput(item.dueOn),required:false})}${field({name:'priority',label:'Priority',value:item.priority||'normal',options:[{value:'low',label:'Low'},{value:'normal',label:'Normal'},{value:'high',label:'High'},{value:'urgent',label:'Urgent'}]})}</div>`;
const dossierBudgetFields=(budget={})=>`<div class="two-col">${field({name:'currency',label:'Currency (ISO)',value:budget.currency||'EUR'})}${field({name:'totalAmount',label:'Total financial budget',type:'number',step:'0.01',value:budget.totalAmount??0})}${field({name:'timeBudgetHours',label:'Planned billable hours',type:'number',step:'0.25',value:((budget.timeBudgetMinutes||0)/60).toFixed(2)})}${field({name:'hourlyRate',label:'Hourly rate',type:'number',step:'0.01',value:budget.hourlyRate??0})}</div>${field({name:'notes',label:'Budget notes',type:'textarea',value:budget.notes||'',required:false})}`;
const dossierBudgetLineFields=(line={})=>`${field({name:'description',label:'Description',value:line.description||''})}<div class="two-col">${field({name:'category',label:'Category',value:line.category||'',required:false})}${field({name:'sortOrder',label:'Sort order',type:'number',value:line.sortOrder??0})}${field({name:'budgetedAmount',label:'Budgeted amount',type:'number',step:'0.01',value:line.budgetedAmount??0})}${field({name:'actualAmount',label:'Actual amount',type:'number',step:'0.01',value:line.actualAmount??0})}</div>${field({name:'notes',label:'Notes',type:'textarea',value:line.notes||'',required:false})}`;
const commercialScopeFields=scope=>`<input type="hidden" name="clientId" value="${h(scope.clientId||'')}"><input type="hidden" name="dossierId" value="${h(scope.dossierId||'')}">`;
const agreedRateFields=(item={},scope={})=>`${commercialScopeFields(scope)}<input type="hidden" name="scopeType" value="${scope.dossierId?'dossier':'client'}">${field({name:'name',label:'Rate name',value:item.name||''})}<div class="two-col">${field({name:'registrationTypeId',label:'Registration type',value:item.registrationTypeId||'',required:false,options:[{value:'',label:'All work'},...state.timeTypes.map(type=>({value:type.id,label:type.name}))]})}${field({name:'hourlyRate',label:'Hourly rate',type:'number',step:'0.01',value:item.hourlyRate??0})}${field({name:'currency',label:'Currency (ISO)',value:item.currency||'EUR'})}${field({name:'active',label:'Availability',value:String(item.active!==false),options:[{value:'true',label:'Active'},{value:'false',label:'Inactive'}]})}${field({name:'validFrom',label:'Valid from',type:'date',value:dateInput(item.validFrom),required:false})}${field({name:'validUntil',label:'Valid until',type:'date',value:dateInput(item.validUntil),required:false})}</div>${field({name:'notes',label:'Notes',type:'textarea',value:item.notes||'',required:false})}`;
const commercialDocumentFields=(kind,item={},scope={})=>{
  const today=new Date().toISOString().slice(0,10),secondary=kind==='quote'?'expiryDate':'dueDate',secondaryLabel=kind==='quote'?'Expiry date':'Due date';
  const statuses=kind==='quote'?[{value:'draft',label:'Draft'},{value:'sent',label:'Sent'},{value:'accepted',label:'Accepted'},{value:'rejected',label:'Rejected'},{value:'expired',label:'Expired'},{value:'cancelled',label:'Cancelled'}]:[{value:'draft',label:'Draft'},{value:'sent',label:'Sent'},{value:'partially_paid',label:'Partially paid'},{value:'paid',label:'Paid'},{value:'overdue',label:'Overdue'},{value:'cancelled',label:'Cancelled'}];
  return `${commercialScopeFields(scope)}${field({name:'subject',label:'Subject',value:item.subject||''})}<div class="two-col">${field({name:'status',label:'Status',value:item.status||'draft',options:statuses})}${field({name:'currency',label:'Currency (ISO)',value:item.currency||'EUR'})}${field({name:'issueDate',label:'Issue date',type:'date',value:dateInput(item.issueDate)||today})}${field({name:secondary,label:secondaryLabel,type:'date',value:dateInput(item[secondary]),required:false})}</div>${field({name:'linesText',label:'Lines — one per row: Description | quantity | unit price | tax %',type:'textarea',value:commercialLinesText(item.lines)||'Work | 1 | 0.00 | 21'})}${field({name:'notes',label:'Internal notes',type:'textarea',value:item.notes||'',required:false})}${field({name:'terms',label:'Terms',type:'textarea',value:item.terms||'',required:false})}`;
};
const commercialDocumentPayload=body=>({...body,lines:parseCommercialLines(body.linesText)});
const commercialTransactionFields=(item={},scope={},commercial={})=>`${commercialScopeFields(scope)}<div class="two-col">${field({name:'transactionType',label:'Type',value:item.transactionType||'payment',options:[{value:'payment',label:'Payment'},{value:'refund',label:'Refund'},{value:'credit',label:'Credit'},{value:'expense',label:'Expense'}]})}${field({name:'transactionDate',label:'Date',type:'date',value:dateInput(item.transactionDate)||new Date().toISOString().slice(0,10)})}${field({name:'invoiceId',label:'Invoice',value:item.invoiceId||'',required:false,options:[{value:'',label:'No invoice'},...(commercial.invoices||[]).map(invoice=>({value:invoice.id,label:`${invoice.number} — ${invoice.subject}`}))]})}${field({name:'currency',label:'Currency (ISO)',value:item.currency||'EUR'})}${field({name:'amount',label:'Amount',type:'number',step:'0.01',value:item.amount??0})}${field({name:'reference',label:'Reference',value:item.reference||'',required:false})}</div>${field({name:'description',label:'Description',value:item.description||''})}`;
const mailboxUserChoices = selectedIds => {
  const selected=new Set(selectedIds || []);
  return `<fieldset><legend>Assigned people</legend><p class="muted">Everyone selected here can read, organize and send from this mailbox.</p><div class="category-choices">${state.users.map(user => `<label><input type="checkbox" name="userIds" value="${h(user.id)}" ${selected.has(user.id) ? 'checked' : ''}><span>${h(user.displayName)}</span>${user.active ? '' : '<small>Disabled</small>'}</label>`).join('')}</div></fieldset>`;
};

const contactFields = (contact = {}) => field({ name:'name',label:'Name',value:contact.name || '' }) + `<div class="two-col">${field({ name:'jobTitle',label:'Job title',value:contact.jobTitle || '',required:false })}${field({ name:'department',label:'Department',value:contact.department || '',required:false })}${field({ name:'email',label:'E-mail',type:'email',value:contact.email || '',required:false })}${field({ name:'phone',label:'Phone',value:contact.phone || '',required:false })}${field({ name:'mobile',label:'Mobile',value:contact.mobile || '',required:false })}${field({ name:'isPrimary',label:'Primary contact',value:String(Boolean(contact.isPrimary)),options:[{value:'false',label:'No'},{value:'true',label:'Yes'}] })}</div>` + field({ name:'notes',label:'Notes',type:'textarea',value:contact.notes || '',required:false });

const richTextField = ({ name, label, value = '', required = true }) => `<div class="rich-field">
  <span class="rich-label">${h(label)}</span>
  <div class="rich-toolbar" role="toolbar" aria-label="Text formatting">
    <span class="rich-tools rich-tools-wide">
      <select class="rich-control" data-rich-select="formatBlock" aria-label="Paragraph style" title="Paragraph style"><option value="p">Paragraph</option><option value="h1">Heading 1</option><option value="h2">Heading 2</option><option value="h3">Heading 3</option><option value="pre">Preformatted</option></select>
      <select class="rich-control" data-rich-select="fontName" aria-label="Font" title="Font"><option value="Arial">Arial</option><option value="Georgia">Georgia</option><option value="Tahoma">Tahoma</option><option value="Times New Roman">Times New Roman</option><option value="Verdana">Verdana</option><option value="monospace">Monospace</option></select>
      <select class="rich-control rich-size" data-rich-select="fontSize" aria-label="Font size" title="Font size"><option value="2">Small</option><option value="3" selected>Normal</option><option value="4">Large</option><option value="5">Larger</option><option value="6">Huge</option></select>
    </span>
    <span class="rich-tools">
      <button type="button" data-rich-command="bold" title="Bold (Ctrl+B)" aria-label="Bold"><strong>B</strong></button>
      <button type="button" data-rich-command="italic" title="Italic (Ctrl+I)" aria-label="Italic"><em>I</em></button>
      <button type="button" data-rich-command="underline" title="Underline (Ctrl+U)" aria-label="Underline"><u>U</u></button>
      <button type="button" data-rich-command="strikeThrough" title="Strikethrough" aria-label="Strikethrough"><s>S</s></button>
      <label class="rich-color" title="Text color">A<input type="color" value="#24251f" data-rich-select="foreColor" aria-label="Text color"></label>
      <label class="rich-color rich-highlight" title="Highlight color">A<input type="color" value="#fff2a8" data-rich-select="hiliteColor" aria-label="Highlight color"></label>
    </span>
    <span class="rich-tools">
      <button type="button" data-rich-command="justifyLeft" title="Align left" aria-label="Align left">≡</button>
      <button type="button" data-rich-command="justifyCenter" title="Align center" aria-label="Align center">≡</button>
      <button type="button" data-rich-command="justifyRight" title="Align right" aria-label="Align right">≡</button>
      <button type="button" data-rich-command="justifyFull" title="Justify" aria-label="Justify">☰</button>
      <button type="button" data-rich-command="insertUnorderedList" title="Bulleted list" aria-label="Bulleted list">• List</button>
      <button type="button" data-rich-command="insertOrderedList" title="Numbered list" aria-label="Numbered list">1. List</button>
      <button type="button" data-rich-command="outdent" title="Decrease indent" aria-label="Decrease indent">←</button>
      <button type="button" data-rich-command="indent" title="Increase indent" aria-label="Increase indent">→</button>
    </span>
    <span class="rich-tools">
      <button type="button" data-rich-command="formatBlock" data-rich-value="blockquote" title="Quote" aria-label="Quote">❝</button>
      <button type="button" data-rich-command="createLink" title="Insert link" aria-label="Insert link">Link</button>
      <button type="button" data-rich-command="unlink" title="Remove link" aria-label="Remove link">Unlink</button>
      <button type="button" data-rich-command="insertHorizontalRule" title="Horizontal rule" aria-label="Horizontal rule">―</button>
      <button type="button" data-rich-command="removeFormat" title="Clear formatting" aria-label="Clear formatting">Clear</button>
      <button type="button" data-rich-command="undo" title="Undo (Ctrl+Z)" aria-label="Undo">↶</button>
      <button type="button" data-rich-command="redo" title="Redo (Ctrl+Y)" aria-label="Redo">↷</button>
      <button type="button" data-rich-action="fullscreen" title="Expand editor" aria-label="Expand editor">⛶</button>
    </span>
  </div>
  <div class="rich-editor" contenteditable="true" role="textbox" aria-multiline="true" spellcheck="true" data-rich-editor="${h(name)}" data-required="${required ? 'true' : 'false'}">${value}</div>
  <div class="rich-status"><span>Rich text · Ctrl+B/I/U supported</span><span data-rich-count>0 words · 0 characters</span></div>
  <input type="hidden" name="${h(name)}" value="">
</div>`;

function showModal(title, fields, submit, submitLabel = 'Save') {
  $('#modal-title').textContent = title;
  $('#modal-submit').textContent = submitLabel;
  $('#modal-fields').innerHTML = fields;
  $('#modal-error').textContent = '';
  const modal = $('#modal'), form = $('#modal-form');
  modal.classList.toggle('compose-dialog', Boolean(form.querySelector('[data-rich-editor]')));
  modal.classList.remove('compose-fullscreen');
  form.reset();
  form.querySelectorAll('.rich-field').forEach(richField => {
    const editor = richField.querySelector('[data-rich-editor]'), counter = richField.querySelector('[data-rich-count]');
    let savedRange = null;
    const rememberSelection = () => {
      const selection = document.getSelection();
      if (selection?.rangeCount && editor.contains(selection.anchorNode)) savedRange = selection.getRangeAt(0).cloneRange();
    };
    const restoreSelection = () => {
      editor.focus();
      if (!savedRange) return;
      const selection = document.getSelection(); selection.removeAllRanges(); selection.addRange(savedRange);
    };
    const updateStatus = () => {
      const content = editor.textContent.replace(/\u00a0/g, ' ').trim();
      counter.textContent = `${content ? content.split(/\s+/).length : 0} words · ${content.length} characters`;
      richField.querySelectorAll('[data-rich-command]').forEach(button => {
        try { button.classList.toggle('active', document.queryCommandState(button.dataset.richCommand)); } catch { button.classList.remove('active'); }
      });
      rememberSelection();
    };
    editor.addEventListener('input', updateStatus);
    editor.addEventListener('keyup', updateStatus);
    editor.addEventListener('mouseup', updateStatus);
    editor.addEventListener('focus', rememberSelection);
    richField.querySelectorAll('[data-rich-command]').forEach(button => {
      button.addEventListener('mousedown', event => event.preventDefault());
      button.addEventListener('click', () => {
        restoreSelection();
        const command = button.dataset.richCommand;
        if (command === 'createLink') {
          const url = window.prompt('Link address (https:// or mailto:)');
          if (!url) return;
          if (!/^(https?:\/\/|mailto:)/i.test(url)) { $('#modal-error').textContent = 'Links must start with https://, http:// or mailto:.'; return; }
          document.execCommand(command, false, url);
        } else document.execCommand(command, false, button.dataset.richValue || null);
        updateStatus();
      });
    });
    richField.querySelectorAll('[data-rich-select]').forEach(control => {
      control.addEventListener('change', () => {
        restoreSelection(); document.execCommand(control.dataset.richSelect, false, control.value); updateStatus();
      });
    });
    richField.querySelector('[data-rich-action="fullscreen"]')?.addEventListener('click', () => {
      modal.classList.toggle('compose-fullscreen');
      restoreSelection();
    });
    updateStatus();
  });
  const handler = async event => {
    event.preventDefault();
    $('#modal-submit').disabled = true;
    try {
      form.querySelectorAll('[data-rich-editor]').forEach(editor => {
        if (editor.dataset.required === 'true' && !editor.textContent.trim()) throw new Error('Message is required.');
        form.elements[editor.dataset.richEditor].value = editor.innerHTML;
      });
      const formData = new FormData(form); await submit(Object.fromEntries(formData), formData); modal.close(); await loadCore(); navigate(state.view, { refresh:false }); setStatus(`${title} saved`);
    }
    catch (error) { $('#modal-error').textContent = error.message; }
    finally { $('#modal-submit').disabled = false; }
  };
  form.onsubmit = handler;
  modal.showModal();
  const typeSelect = form.elements.registrationTypeId, billableSelect = form.elements.billable;
  if (typeSelect && billableSelect) {
    const applyDefault = () => { const value = typeSelect.selectedOptions[0]?.dataset.defaultBillable; if (value) billableSelect.value = value; };
    typeSelect.addEventListener('change', applyDefault); applyDefault();
  }
  form.querySelector('input:not([type="hidden"]),select,textarea,[contenteditable="true"]')?.focus();
}

function templateValue(value, context = {}) {
  const values = { 'user.name':state.user?.displayName || '', ...context };
  return String(value || '').replace(/{{\s*([\w.]+)\s*}}/g, (match, key) => values[key] ?? match);
}

function emailTemplatePicker() {
  const templates = state.emailTemplates.filter(item => item.active);
  if (!templates.length) return '';
  return field({ name:'emailTemplateId',label:'HTML template',required:false,options:[{value:'',label:'No template'},...templates.map(item=>({value:item.id,label:item.name}))] });
}

function wireEmailTemplatePicker(context = {}, preservedHtml = '') {
  const form = $('#modal-form'), picker = form.elements.emailTemplateId;
  if (!picker) return;
  picker.addEventListener('change', () => {
    const template = state.emailTemplates.find(item => item.id === picker.value);
    if (!template) return;
    if (template.subject && form.elements.subject) form.elements.subject.value = templateValue(template.subject, context);
    const editor = form.querySelector('[data-rich-editor="html"]');
    if (editor) {
      const body = templateValue(template.htmlBody, context);
      editor.innerHTML = preservedHtml ? `${body}<div><br></div>${preservedHtml}` : body;
      editor.dispatchEvent(new Event('input', { bubbles:true }));
    }
  });
}

const templateVariableTypeLabels = { text:'Text',textarea:'Long text',number:'Number',date:'Date',select:'Select list',radio:'Radio choices',boolean:'Yes / No' };

function templateVariableSources(selected = '') {
  const sources = [
    {value:'',label:'Ask the person creating the document'},
    {value:'dossier.reference',label:'Dossier — number'}, {value:'dossier.title',label:'Dossier — title'},
    {value:'dossier.description',label:'Dossier — description'}, {value:'dossier.status',label:'Dossier — status'},
    {value:'dossier.openedAt',label:'Dossier — opened date'}, {value:'client.name',label:'Client — name'},
    {value:'client.code',label:'Client — code'}, {value:'client.email',label:'Client — email'},
    {value:'client.phone',label:'Client — phone'}, {value:'client.address',label:'Client — address'},
    {value:'user.displayName',label:'Current user — display name'}, {value:'user.username',label:'Current user — username'},
    {value:'system.currentDate',label:'System — current date'},
    ...state.customFields.map(item=>({value:`dossier.custom.${item.id}`,label:`Dossier custom field — ${item.name}`}))
  ];
  if (selected && !sources.some(item=>item.value===selected)) sources.push({value:selected,label:`Other source — ${selected}`});
  return sources;
}

function templateVariableFields(item = {}) {
  const types = Object.entries(templateVariableTypeLabels).map(([value,label])=>({value,label}));
  return `<div class="two-col">${field({name:'variableKey',label:'Variable key',value:item.variableKey||'',required:true})}${field({name:'title',label:'Title shown to users',value:item.title||'',required:true})}</div>` +
    field({name:'description',label:'Description',type:'textarea',value:item.description||'',required:false}) +
    field({name:'helpText',label:'Help text shown while filling in',type:'textarea',value:item.helpText||'',required:false}) +
    `<div class="two-col">${field({name:'fieldType',label:'Input type',value:item.fieldType||'text',options:types})}${field({name:'sourceKey',label:'Automatic source',value:item.sourceKey||'',required:false,options:templateVariableSources(item.sourceKey)})}${field({name:'required',label:'Required',value:String(Boolean(item.required)),options:[{value:'false',label:'No'},{value:'true',label:'Yes'}]})}${field({name:'sortOrder',label:'Display order',type:'number',value:item.sortOrder||0})}</div>` +
    field({name:'options',label:'Select / radio options (one per line)',type:'textarea',value:(item.options||[]).join('\n'),required:false}) +
    field({name:'defaultValue',label:'Default value',value:item.defaultValue||'',required:false}) +
    `<p class="muted">Insert this placeholder in OnlyOffice: <code>{{${h(item.variableKey||'variable.key')}}}</code></p>`;
}

function templateVariablePayload(data) {
  return { ...data,options:String(data.options||'').split(/\r?\n/).map(value=>value.trim()).filter(Boolean),required:data.required==='true',sortOrder:Number(data.sortOrder||0) };
}

async function openTemplateVariableManager(templateId) {
  const definition = await api(`/api/document-templates/${encodeURIComponent(templateId)}/variables`);
  state.activeTemplateVariables = definition.variables;
  state.activeTemplateVariableTemplateId = templateId;
  const rows = definition.variables.map(item=>`<tr><td class="subject">${h(item.title)}<div class="muted"><code>{{${h(item.variableKey)}}}</code></div></td><td>${h(templateVariableTypeLabels[item.fieldType]||item.fieldType)}</td><td>${item.sourceKey?h(item.sourceKey):'Ask user'}</td><td>${item.required?'Yes':'No'}</td><td class="table-actions"><button data-action="edit-template-variable" data-id="${h(item.id)}" data-type="${h(templateId)}">Edit</button><button class="danger" data-action="delete-template-variable" data-id="${h(item.id)}" data-type="${h(templateId)}">Delete</button></td></tr>`).join('');
  $('#modal-title').textContent=`Template variables — ${definition.template.name}`;
  $('#modal-error').textContent='';
  $('#modal-fields').innerHTML=`<div class="template-variable-toolbar"><p class="muted">These fields are resolved when a dossier document is created. Import the catalog into the Themis plugin inside OnlyOffice to insert the placeholders.</p><div><a class="button-link" href="/api/document-templates/${encodeURIComponent(templateId)}/variables/export">Export plugin catalog</a> <button type="button" class="primary" data-action="new-template-variable" data-id="${h(templateId)}">Add variable</button></div></div>${rows?`<div class="table-wrap"><table><thead><tr><th>Variable</th><th>Input</th><th>Value source</th><th>Required</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>`:empty('No variables exist yet. Add one, then insert it in the document template through the OnlyOffice plugin.')}`;
  const modal=$('#modal'),form=$('#modal-form');
  modal.classList.remove('compose-dialog','compose-fullscreen');
  $('#modal-submit').textContent='Close';
  form.onsubmit=event=>{event.preventDefault();modal.close();};
  if (!modal.open) modal.showModal();
}

function templatePromptControl(variable) {
  const name=`variable__${variable.variableKey}`,value=variable.resolvedValue||'',required=variable.required?' required':'';
  const introduction=`<div class="template-prompt-copy"><strong>${h(variable.title)}</strong>${variable.description?`<span>${h(variable.description)}</span>`:''}${variable.helpText?`<small>${h(variable.helpText)}</small>`:''}</div>`;
  if(variable.fieldType==='radio') return `<fieldset class="template-variable-input"${required?' data-required="true"':''}><legend>${h(variable.title)}${variable.required?' *':''}</legend>${variable.description?`<p>${h(variable.description)}</p>`:''}${variable.helpText?`<small>${h(variable.helpText)}</small>`:''}<div class="radio-options">${(variable.options||[]).map((option,index)=>`<label><input type="radio" name="${h(name)}" value="${h(option)}" ${String(value)===String(option)?'checked':''} ${required&&index===0?'required':''}>${h(option)}</label>`).join('')}</div></fieldset>`;
  const input = variable.fieldType==='textarea'
    ? `<textarea name="${h(name)}"${required}>${h(value)}</textarea>`
    : variable.fieldType==='select'
      ? `<select name="${h(name)}"${required}><option value="">Choose…</option>${(variable.options||[]).map(option=>`<option value="${h(option)}" ${String(value)===String(option)?'selected':''}>${h(option)}</option>`).join('')}</select>`
      : variable.fieldType==='boolean'
        ? `<select name="${h(name)}"${required}><option value="">Choose…</option><option value="Yes" ${value==='Yes'?'selected':''}>Yes</option><option value="No" ${value==='No'?'selected':''}>No</option></select>`
        : `<input name="${h(name)}" type="${h(variable.fieldType==='number'?'number':variable.fieldType==='date'?'date':'text')}" value="${h(value)}"${required}>`;
  return `<label class="template-variable-input">${introduction}${input}</label>`;
}

function wireDocumentTemplatePicker() {
  const form=$('#modal-form'),picker=form.elements.source,container=$('#document-template-variables');
  if(!picker||!container)return;
  let requestNumber=0;
  const update=async()=>{
    const [kind,templateId]=picker.value.split(':');
    if(kind!=='template'){container.innerHTML='';return;}
    const current=++requestNumber;container.innerHTML='<p class="muted">Checking template variables…</p>';
    try{
      const definition=await api(`/api/document-templates/${encodeURIComponent(templateId)}/variables?dossierId=${encodeURIComponent(state.activeDossierId)}`);
      if(current!==requestNumber)return;
      const automatic=definition.variables.filter(item=>item.automatic),prompts=definition.variables.filter(item=>item.needsInput);
      container.innerHTML=`${automatic.length?`<div class="template-auto-values"><strong>Filled automatically</strong>${automatic.map(item=>`<span>${h(item.title)}: ${h(item.resolvedValue)}</span>`).join('')}</div>`:''}${prompts.length?`<section class="template-prompts"><h3>Complete this document</h3><p class="muted">Only values that Themis could not obtain from the dossier, client or your user account are shown.</p>${prompts.map(templatePromptControl).join('')}</section>`:'<p class="template-ready">All template values can be filled automatically.</p>'}`;
    }catch(error){container.innerHTML=`<p class="error">${h(error.message)}</p>`;}
  };
  picker.addEventListener('change',update);update();
}

function kvkLookupFields(client={}) {
  return `<section class="kvk-lookup" data-kvk-lookup ${client.clientType==='company'?'':'hidden'}><div class="kvk-lookup-head"><div><strong>Kamer van Koophandel</strong><small>Search the Dutch Handelsregister and import verified company details.</small></div></div><div class="kvk-search-row"><label>Company name or KvK number<input type="search" data-kvk-query value="${h(client.kvkNumber||client.name||'')}" autocomplete="off"></label><button type="button" data-kvk-search>Search KvK</button></div><div class="kvk-results" data-kvk-results aria-live="polite"></div><div class="two-col kvk-imported-fields">${field({name:'kvkNumber',label:'KvK number',value:client.kvkNumber||'',required:false})}${field({name:'rsin',label:'RSIN',value:client.rsin||'',required:false})}${field({name:'legalForm',label:'Legal form',value:client.legalForm||'',required:false})}</div><input type="hidden" name="tradeNames" value="${h(JSON.stringify(client.tradeNames||[]))}"><input type="hidden" name="sbiActivities" value="${h(JSON.stringify(client.sbiActivities||[]))}"><input type="hidden" name="kvkNonMailing" value="${client.kvkNonMailing==null?'':String(Boolean(client.kvkNonMailing))}"><input type="hidden" name="kvkVerified" value="false"><p class="muted" data-kvk-verification>${client.kvkVerifiedAt?`Last verified with KvK: ${h(date(client.kvkVerifiedAt))}`:'Choose a search result to import verified details.'}</p></section>`;
}

function wireKvkLookup({company=false}={}) {
  const form=$('#modal-form'),block=form.querySelector('[data-kvk-lookup]'),typeSelect=form.elements.clientType;
  if(!block)return;
  const updateVisibility=()=>{block.hidden=!(company||typeSelect?.value==='company');};
  typeSelect?.addEventListener('change',updateVisibility);updateVisibility();
  const query=block.querySelector('[data-kvk-query]'),results=block.querySelector('[data-kvk-results]'),searchButton=block.querySelector('[data-kvk-search]');
  const selectCompany=async kvkNumber=>{
    results.innerHTML='<p class="muted">Loading the official company profile…</p>';
    try{
      const profile=await api(`/api/kvk/companies/${encodeURIComponent(kvkNumber)}`);
      form.elements.kvkNumber.value=profile.kvkNumber;form.elements.rsin.value=profile.rsin||'';form.elements.legalForm.value=profile.legalForm||'';form.elements.tradeNames.value=JSON.stringify(profile.tradeNames||[]);form.elements.sbiActivities.value=JSON.stringify(profile.sbiActivities||[]);form.elements.kvkNonMailing.value=String(Boolean(profile.nonMailing));form.elements.kvkVerified.value='true';
      if(form.elements.name)form.elements.name.value=profile.name||form.elements.name.value;if(form.elements.address&&profile.address)form.elements.address.value=profile.address;if(form.elements.code&&!form.elements.code.value)form.elements.code.value=profile.kvkNumber;
      block.querySelector('[data-kvk-verification]').textContent=`Verified profile selected: ${profile.name} (${profile.kvkNumber})`;
      results.innerHTML=`<div class="kvk-selected"><strong>${h(profile.name)}</strong><span>${h(profile.legalForm||'Registered company')}</span>${profile.address?`<small>${h(profile.address).replaceAll('\n',' · ')}</small>`:''}${profile.sbiActivities?.length?`<small>${h(profile.sbiActivities.map(item=>`${item.code} ${item.description}`).join(' · '))}</small>`:''}</div>`;
    }catch(error){results.innerHTML=`<p class="error">${h(error.message)}</p>`;}
  };
  const search=async()=>{
    const value=query.value.trim();if(value.length<2){results.innerHTML='<p class="error">Enter at least two characters.</p>';return;}
    searchButton.disabled=true;results.innerHTML='<p class="muted">Searching the KvK Handelsregister…</p>';
    try{const response=await api(`/api/kvk/search?q=${encodeURIComponent(value)}`);results.innerHTML=response.results.length?`<div class="kvk-result-list">${response.results.map(item=>`<button type="button" data-kvk-result="${h(item.kvkNumber)}"><strong>${h(item.name)}</strong><span>KvK ${h(item.kvkNumber)}${item.type?` · ${h(item.type)}`:''}</span>${item.address?`<small>${h(item.address).replaceAll('\n',' · ')}</small>`:''}</button>`).join('')}</div>${response.total>response.results.length?`<p class="muted">Showing ${response.results.length} of ${response.total} results. Refine the search to narrow it down.</p>`:''}`:'<p class="muted">No active companies found.</p>';results.querySelectorAll('[data-kvk-result]').forEach(button=>button.addEventListener('click',()=>selectCompany(button.dataset.kvkResult)));}
    catch(error){results.innerHTML=`<p class="error">${h(error.message)}</p>`;}finally{searchButton.disabled=false;}
  };
  searchButton.addEventListener('click',search);query.addEventListener('keydown',event=>{if(event.key==='Enter'){event.preventDefault();search();}});
}

async function selectMailFolder(accountId, mailbox) {
  state.selectedMailAccountId = accountId;
  state.selectedMailFolder = mailbox;
  state.activeMessage = null;
  await loadMailMessages();
  renderMail();
}

async function readMessage(id) {
  const { message } = await api(`/api/messages/${encodeURIComponent(id)}`);
  state.activeMessage = message;
  renderMail();
  const summary = state.messages.find(item => item.id === id);
  if (summary && !(summary.flags || []).includes('\\Seen')) {
    try {
      await api(`/api/messages/${encodeURIComponent(id)}/read`, { method:'POST' });
      summary.flags = [...(summary.flags || []), '\\Seen'];
      message.flags = [...(message.flags || []), '\\Seen'];
      const folder = state.mailboxes.find(item => item.id === state.selectedMailAccountId)?.folders.find(item => item.path === state.selectedMailFolder);
      if (folder) folder.unseenCount = Math.max(0, Number(folder.unseenCount) - 1);
    } catch (error) { setStatus(`Message opened, but its read state could not be synchronized: ${error.message}`); }
  }
  renderMail();
}

function action(name, id, type, data = {}) {
  if (name === 'admin-tab') {
    state.adminTab = type;
    renderAdmin();
    return;
  }
  if (name === 'dossier-tab') {
    state.dossierTab = type;
    renderDossierTabbed();
    return;
  }
  if (name === 'open-calendar') { navigate('calendar'); return; }
  if (name === 'enable-calendar-alerts') {
    if (typeof Notification === 'undefined') return setStatus('Notifications are not supported by this browser.');
    Notification.requestPermission().then(permission => { setStatus(permission === 'granted' ? 'Calendar alerts enabled' : 'Calendar alerts were not enabled'); if (permission === 'granted') checkCalendarAlerts(); renderCalendar(); });
    return;
  }
  if (name === 'calendar-previous' || name === 'calendar-next') {
    const [year,month] = state.calendarMonth.split('-').map(Number), target = new Date(year, month - 1 + (name === 'calendar-next' ? 1 : -1), 1);
    state.calendarMonth = localDayKey(target); renderCalendar(); return;
  }
  if (name === 'calendar-today') { const today = new Date(); state.calendarMonth = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-01`; renderCalendar(); return; }
  if (name === 'new-calendar-entry') {
    showModal('New calendar item', calendarEntryFields({}, data.dossierId || '', data.date || ''), body => api('/api/calendar', { method:'POST', body:calendarEntryPayload(body) }), 'Add to calendar');
  }
  if (name === 'edit-calendar-entry') {
    const entry = [...state.calendarEntries,...state.dossierCalendarEntries].find(item => item.id === id);
    if (!entry || !entry.canEdit) return setStatus('This calendar item is view only.');
    showModal('Edit calendar item', calendarEntryFields(entry), body => api(`/api/calendar/${encodeURIComponent(id)}`, { method:'PATCH', body:calendarEntryPayload(body) }));
  }
  if (name === 'delete-calendar-entry') {
    const entry = [...state.calendarEntries,...state.dossierCalendarEntries].find(item => item.id === id);
    if (!entry?.canEdit || !window.confirm(`Delete “${entry.title}”?`)) return;
    api(`/api/calendar/${encodeURIComponent(id)}`, { method:'DELETE' }).then(async () => { const renderer=renderers[state.view]; if (renderer) await renderer(); setStatus('Calendar item deleted'); }).catch(error => setStatus(error.message));
  }
  if (name === 'complete-calendar-entry') {
    api(`/api/calendar/${encodeURIComponent(id)}/complete`, { method:'POST',body:{ completed:data.completed === 'true' } }).then(async () => { const renderer=renderers[state.view]; if (renderer) await renderer(); setStatus(data.completed === 'true' ? 'Reminder completed' : 'Reminder reopened'); }).catch(error => setStatus(error.message));
  }
  if (name === 'share-calendar') {
    const permissions = new Map(state.calendarShares.map(item => [item.userId,item.permission]));
    const choices = state.workerUsers.filter(item => item.id !== state.user.id).map(item => field({ name:`share_${item.id}`,label:item.displayName,value:permissions.get(item.id) || '',required:false,options:[{value:'',label:'Not shared'},{value:'view',label:'Can view'},{value:'edit',label:'Can edit'}] })).join('');
    showModal('Share my calendar', `<p class="muted">Sharing applies only inside ${h(state.user.instanceName)}. Private dossier items remain hidden from users without dossier access.</p><div class="calendar-share-list">${choices || '<p>No other users are available in this instance.</p>'}</div>`, data => {
      const shares = state.workerUsers.filter(item => item.id !== state.user.id && ['view','edit'].includes(data[`share_${item.id}`])).map(item => ({ userId:item.id,permission:data[`share_${item.id}`] }));
      return api('/api/calendar/shares', { method:'PUT',body:{ shares } });
    }, 'Save sharing');
  }
  if (name === 'switch-instance') switchWorkspace(id).catch(error => setStatus(`Could not switch instance: ${error.message}`));
  if (name === 'new-instance') showModal('New instance', field({ name:'name',label:'Name' }) + field({ name:'instanceKey',label:'Key',value:'PRIVATE' }), async body => { const created=await api('/api/instances',{method:'POST',body}); await switchWorkspace(created.id); }, 'Create and switch');
  if (name === 'add-instance-member') showModal('Add existing user', field({ name:'username',label:'Username' }) + field({ name:'role',label:'Role in this instance',options:[{value:'user',label:'User'},{value:'admin',label:'Administrator'}] }), body => api('/api/instance-members',{method:'POST',body}), 'Add member');
  if (name === 'edit-instance-member') showModal('Edit instance membership', field({ name:'role',label:'Role in this instance',value:type,options:[{value:'user',label:'User'},{value:'admin',label:'Administrator'}] }), body => api(`/api/instance-members/${encodeURIComponent(id)}`,{method:'PATCH',body}));
  if (name === 'remove-instance-member') {
    if (!window.confirm(`Remove ${data.name || 'this user'} from ${state.user.instanceName}?`)) return;
    api(`/api/instance-members/${encodeURIComponent(id)}`,{method:'DELETE'}).then(async()=>{ await loadCore(); renderAdmin(); setStatus('Instance member removed'); }).catch(error=>setStatus(error.message));
  }
  if (name === 'launch-itsm') {
    window.location.assign('/itsm.html');
  }
  if (name === 'open-dossier') { state.activeDossierId = id; state.dossierTab = 'overview'; state.activeDocumentFolderId = null; state.dossierNotes = []; state.dossierTasks = []; state.dossierBudget = null; state.dossierCommercial = null; state.dossierCalendarEntries = []; state.dossierParties = []; state.selectedDossierDocumentId = ''; state.selectedDossierMessageId = ''; state.activeDossierMessage = null; state.dossierMailFolder = ''; state.documentSearch = ''; state.documentCategoryFilter = ''; navigate('dossier'); }
  if (name === 'back-dossiers') navigate('dossiers');
  if (name === 'new-sub-dossier') {
    const parent=state.dossiers.find(item=>item.id===id);
    if(!parent||parent.parentDossierId)return setStatus('Open a root dossier before creating a sub-dossier.');
    const fields=`<p class="muted">The next available number from ${h(parent.reference)}.01 through ${h(parent.reference)}.99 will be assigned automatically.</p>${field({name:'openedAt',label:'Opened on',type:'date',value:new Date().toISOString().slice(0,10)})}${field({name:'title',label:'Title'})}${field({name:'clientId',label:'Client',value:parent.clientId||'',required:false,options:[{value:'',label:'No client'},...state.clients.map(item=>({value:item.id,label:item.name}))]})}<div class="two-col">${field({name:'primaryWorkerId',label:'Primary worker',value:parent.primaryWorkerId||'',required:false,options:workerOptions(parent.primaryWorkerId,parent.primaryWorkerName)})}${field({name:'secondaryWorkerId',label:'Secondary worker',value:parent.secondaryWorkerId||'',required:false,options:workerOptions(parent.secondaryWorkerId,parent.secondaryWorkerName)})}${field({name:'private',label:'Visibility',value:String(Boolean(parent.private)),options:[{value:'false',label:'Shared with all users'},{value:'true',label:'Private — workers only'}]})}${field({name:'portalAccess',label:'Client portal',value:String(Boolean(parent.portalAccess)),options:[{value:'false',label:'Not shared'},{value:'true',label:'Share with client contacts'}]})}</div>${field({name:'description',label:'Description',type:'textarea',required:false})}${customFieldControls()}`;
    showModal('New sub-dossier',fields,async data=>{const created=await api('/api/dossiers',{method:'POST',body:{...dossierFormPayload(data),parentDossierId:id}});state.activeDossierId=created.id;state.dossierTab='overview';},'Create sub-dossier');
  }
  if (name === 'open-client') { state.activeClientId = id; state.clientCommercial=null; navigate('client'); }
  if (name === 'back-clients') navigate('clients');
  if (name === 'edit-client') {
    api(`/api/clients/${encodeURIComponent(id)}`).then(({ client }) => {
      showModal('Edit client', `<label>Client type<select disabled><option>${client.clientType === 'natural_person' ? 'Natural person' : 'Company'}</option></select></label>` + (client.clientType==='company'?kvkLookupFields(client):'') + field({ name:'name',label:client.clientType === 'natural_person' ? 'Person name' : 'Company name',value:client.name }) + `<div class="two-col">${field({ name:'code',label:'Client code',value:client.code || '',required:false })}${field({ name:'email',label:'E-mail',type:'email',value:client.email || '',required:false })}${field({ name:'phone',label:'Phone',value:client.phone || '',required:false })}</div>` + field({ name:'address',label:'Address',type:'textarea',value:client.address || '',required:false }) + field({ name:'notes',label:'Notes',type:'textarea',value:client.notes || '',required:false }), body => api(`/api/clients/${encodeURIComponent(id)}`, { method:'PATCH', body }));
      if(client.clientType==='company')wireKvkLookup({company:true});
    }).catch(error => setStatus(error.message));
  }
  if (name === 'new-contact') {
    showModal('Add contact', contactFields(), body => api(`/api/clients/${encodeURIComponent(id)}/contacts`, { method:'POST', body:{ ...body, isPrimary:body.isPrimary === 'true' } }), 'Add contact');
  }
  if (name === 'edit-contact') {
    api(`/api/clients/${encodeURIComponent(type)}`).then(({ contacts }) => {
      const contact = contacts.find(item => item.id === id);
      if (!contact) throw new Error('Contact not found.');
      showModal('Edit contact', contactFields(contact), body => api(`/api/clients/${encodeURIComponent(type)}/contacts/${encodeURIComponent(id)}`, { method:'PATCH', body:{ ...body, isPrimary:body.isPrimary === 'true' } }));
    }).catch(error => setStatus(error.message));
  }
  if (name === 'portal-contact') {
    api(`/api/clients/${encodeURIComponent(type)}`).then(({ contacts }) => {
      const contact=contacts.find(item=>item.id===id);if(!contact)throw new Error('Contact not found.');
      showModal(`Portal access — ${contact.name}`,field({name:'enabled',label:'Self-service login',value:String(Boolean(contact.portalEnabled)),options:[{value:'false',label:'Disabled'},{value:'true',label:'Enabled'}]})+`<div class="two-col">${field({name:'manager',label:'Portal scope',value:String(Boolean(contact.portalManager)),options:[{value:'false',label:'Own ITSM items'},{value:'true',label:'All client ITSM items'}]})}${field({name:'infraShop',label:'InfraShop',value:String(Boolean(contact.portalInfraShop)),options:[{value:'false',label:'Hidden'},{value:'true',label:'Available'}]})}</div>`+field({name:'password',label:'New portal password (leave blank to keep current)',type:'password',required:false}),body=>api(`/api/clients/${encodeURIComponent(type)}/contacts/${encodeURIComponent(id)}/portal`,{method:'PATCH',body:{enabled:body.enabled==='true',manager:body.manager==='true',infraShop:body.infraShop==='true',password:body.password}}),'Save portal access');
    }).catch(error=>setStatus(error.message));
  }
  if (name === 'edit-dossier') {
    api(`/api/dossiers/${encodeURIComponent(id)}`).then(({ dossier, customFields }) => {
      const clients = [{ value:'',label:'No client' }, ...state.clients.map(item => ({ value:item.id,label:item.name }))];
      const customValues = Object.fromEntries(customFields.map(item => [item.id, item.value ?? '']));
      showModal('Edit dossier', `<div class="two-col"><label>Dossier number<input value="${h(dossier.reference)}" readonly aria-readonly="true"></label>${field({ name:'openedAt',label:'Opened on',type:'date',value:dateInput(dossier.openedAt) })}</div><div class="lifecycle-current"><span>Current status</span>${dossierStatusBadge(dossier.status)}<small>Use “Change status” to follow the configured lifecycle.</small></div>` + field({ name:'title',label:'Title',value:dossier.title }) + `<div class="two-col">${field({ name:'clientId',label:'Client',value:dossier.clientId || '',required:false,options:clients })}${field({ name:'primaryWorkerId',label:'Primary worker',value:dossier.primaryWorkerId || '',required:false,options:workerOptions(dossier.primaryWorkerId, dossier.primaryWorkerName) })}${field({ name:'secondaryWorkerId',label:'Secondary worker',value:dossier.secondaryWorkerId || '',required:false,options:workerOptions(dossier.secondaryWorkerId, dossier.secondaryWorkerName) })}${field({ name:'private',label:'Visibility',value:String(Boolean(dossier.private)),options:[{value:'false',label:'Shared with all users'},{value:'true',label:'Private — workers only'}] })}${field({ name:'portalAccess',label:'Client portal',value:String(Boolean(dossier.portalAccess)),options:[{value:'false',label:'Not shared'},{value:'true',label:'Share with client contacts'}] })}</div>` + field({ name:'description',label:'Description',type:'textarea',value:dossier.description || '',required:false }) + customFieldControls(customValues), body => api(`/api/dossiers/${encodeURIComponent(id)}`, { method:'PATCH', body:dossierFormPayload(body) }));
    }).catch(error => setStatus(error.message));
  }
  if (name === 'change-dossier-status') {
    const dossier = state.dossiers.find(item => item.id === id), targets = dossierTransitionTargets(dossier?.status);
    if (!dossier) return setStatus('Dossier not found.');
    if (!targets.length) return setStatus(`No lifecycle transitions are configured from ${dossierStatus(dossier.status).name}.`);
    const options = targets.map(item => ({ value:item.id,label:`${item.name} — ${item.lifecyclePhase}${item.requiresNote ? ' (note required)' : ''}` }));
    showModal('Change dossier status', `<div class="lifecycle-current"><span>Current status</span>${dossierStatusBadge(dossier.status)}</div>${field({ name:'targetStatusId',label:'New status',options })}${field({ name:'note',label:'Lifecycle note',type:'textarea',required:false })}<p class="muted">A lifecycle note is kept permanently in this dossier. The selected transition may require one.</p>`, body => api(`/api/dossiers/${encodeURIComponent(id)}/status`, { method:'POST', body }), 'Change status');
  }
  if (name === 'add-dossier-party') {
    api('/api/contact-directory').then(({contacts})=>{
      const linked=new Set(state.dossierParties.map(item=>item.contactId)),available=contacts.filter(item=>!linked.has(item.id)),roles=state.dossierPartyRoles.filter(item=>item.active);
      if(!available.length)throw new Error('All available CRM contacts are already linked. Add another contact to a client first.');
      if(!roles.length)throw new Error('An administrator must create an active dossier party role first.');
      showModal('Link person to dossier',field({name:'contactId',label:'Contact',options:available.map(item=>({value:item.id,label:`${item.clientName} — ${item.name}${item.jobTitle?` (${item.jobTitle})`:''}`}))})+field({name:'roleId',label:'Role',options:roles.map(item=>({value:item.id,label:item.name}))})+field({name:'notes',label:'Dossier-specific notes',type:'textarea',required:false}),body=>api(`/api/dossiers/${encodeURIComponent(state.activeDossierId)}/parties`,{method:'POST',body}),'Link person');
    }).catch(error=>setStatus(error.message));
  }
  if (name === 'edit-dossier-party') {
    const party=state.dossierParties.find(item=>item.id===id),roles=state.dossierPartyRoles.filter(item=>item.active);if(!party)return setStatus('Linked person not found.');
    showModal(`Edit role — ${party.name}`,`<p class="muted">${h(party.clientName)}${party.email?` · ${h(party.email)}`:''}</p>`+field({name:'roleId',label:'Role',value:party.roleId,options:roles.map(item=>({value:item.id,label:item.name}))})+field({name:'notes',label:'Dossier-specific notes',type:'textarea',value:party.notes||'',required:false}),body=>api(`/api/dossiers/${encodeURIComponent(state.activeDossierId)}/parties/${encodeURIComponent(id)}`,{method:'PATCH',body}));
  }
  if (name === 'remove-dossier-party') {
    if(!window.confirm(`Remove ${data.name||'this person'} from the dossier?`))return;
    api(`/api/dossiers/${encodeURIComponent(state.activeDossierId)}/parties/${encodeURIComponent(id)}`,{method:'DELETE'}).then(()=>renderDossierTabbed()).catch(error=>setStatus(error.message));
  }
  if (name === 'new-dossier-note') {
    showModal('New dossier note', field({ name:'title',label:'Title' }) + field({ name:'body',label:'Note',type:'textarea' }), body => api(`/api/dossiers/${encodeURIComponent(state.activeDossierId)}/notes`, { method:'POST', body }), 'Add note');
  }
  if (name === 'edit-dossier-note') {
    const note = state.dossierNotes.find(item => item.id === id);
    if (!note) return setStatus('Note not found.');
    showModal('Edit dossier note', field({ name:'title',label:'Title',value:note.title }) + field({ name:'body',label:'Note',type:'textarea',value:note.body }), body => api(`/api/dossiers/${encodeURIComponent(state.activeDossierId)}/notes/${encodeURIComponent(id)}`, { method:'PATCH', body }));
  }
  if (name === 'delete-dossier-note') {
    const note = state.dossierNotes.find(item => item.id === id);
    if (!window.confirm(`Delete “${note?.title || 'this note'}”?`)) return;
    api(`/api/dossiers/${encodeURIComponent(state.activeDossierId)}/notes/${encodeURIComponent(id)}`, { method:'DELETE' }).then(async () => { await renderDossierTabbed(); setStatus('Note deleted'); }).catch(error => setStatus(error.message));
  }
  if(name==='new-dossier-task')showModal('New dossier task',dossierTaskFields(),body=>api(`/api/dossiers/${encodeURIComponent(state.activeDossierId)}/tasks`,{method:'POST',body}),'Add task');
  if(name==='edit-dossier-task'){
    const task=state.dossierTasks.find(item=>item.id===id);if(!task)return setStatus('Task not found.');
    showModal('Edit dossier task',dossierTaskFields(task),body=>api(`/api/dossiers/${encodeURIComponent(state.activeDossierId)}/tasks/${encodeURIComponent(id)}`,{method:'PATCH',body}));
  }
  if(name==='toggle-dossier-task'){
    const completed=data.completed==='true';
    api(`/api/dossiers/${encodeURIComponent(state.activeDossierId)}/tasks/${encodeURIComponent(id)}/complete`,{method:'POST',body:{completed}}).then(async()=>{await renderDossierTabbed();setStatus(completed?'Task completed':'Task reopened');}).catch(error=>setStatus(error.message));
  }
  if(name==='delete-dossier-task'){
    if(!window.confirm(`Delete “${data.name||'this task'}”?`))return;
    api(`/api/dossiers/${encodeURIComponent(state.activeDossierId)}/tasks/${encodeURIComponent(id)}`,{method:'DELETE'}).then(async()=>{await renderDossierTabbed();setStatus('Task deleted');}).catch(error=>setStatus(error.message));
  }
  if(name==='edit-dossier-budget'){
    const budget=state.dossierBudget?.budget||{};
    showModal(budget.configured?'Edit dossier budget':'Set dossier budget',dossierBudgetFields(budget),body=>api(`/api/dossiers/${encodeURIComponent(state.activeDossierId)}/budget`,{method:'PUT',body}),'Save budget');
  }
  if(name==='new-budget-line')showModal('New budget line',dossierBudgetLineFields(),body=>api(`/api/dossiers/${encodeURIComponent(state.activeDossierId)}/budget-lines`,{method:'POST',body}),'Add cost line');
  if(name==='edit-budget-line'){
    const line=state.dossierBudget?.lines?.find(item=>item.id===id);if(!line)return setStatus('Budget line not found.');
    showModal('Edit budget line',dossierBudgetLineFields(line),body=>api(`/api/dossiers/${encodeURIComponent(state.activeDossierId)}/budget-lines/${encodeURIComponent(id)}`,{method:'PATCH',body}));
  }
  if(name==='delete-budget-line'){
    if(!window.confirm(`Delete “${data.name||'this budget line'}”?`))return;
    api(`/api/dossiers/${encodeURIComponent(state.activeDossierId)}/budget-lines/${encodeURIComponent(id)}`,{method:'DELETE'}).then(async()=>{await renderDossierTabbed();setStatus('Budget line deleted');}).catch(error=>setStatus(error.message));
  }
  const commercial=state.view==='client'?state.clientCommercial:state.dossierCommercial;
  const defaultCommercialScope=state.view==='client'?{clientId:state.activeClientId,dossierId:''}:{clientId:state.dossiers.find(item=>item.id===state.activeDossierId)?.clientId||'',dossierId:state.activeDossierId};
  if(name==='new-agreed-rate')showModal('New agreed rate',agreedRateFields({},defaultCommercialScope),body=>api('/api/agreed-rates',{method:'POST',body:{...body,active:body.active==='true'}}),'Add rate');
  if(name==='edit-agreed-rate'){
    const item=commercial?.rates?.find(rate=>rate.id===id);if(!item)return setStatus('Agreed rate not found.');if(item.inherited)return setStatus('Open the client card to edit this inherited rate.');
    const scope={clientId:item.clientId||defaultCommercialScope.clientId,dossierId:item.dossierId||''};
    showModal('Edit agreed rate',agreedRateFields(item,scope),body=>api(`/api/agreed-rates/${encodeURIComponent(id)}`,{method:'PATCH',body:{...body,active:body.active==='true'}}));
  }
  if(name==='delete-agreed-rate'){
    if(!window.confirm(`Delete agreed rate “${data.name||'this rate'}”?`))return;
    api(`/api/agreed-rates/${encodeURIComponent(id)}`,{method:'DELETE'}).then(()=>state.view==='client'?renderClient():renderDossierTabbed()).catch(error=>setStatus(error.message));
  }
  if(name==='new-quote')showModal('New quote',commercialDocumentFields('quote',{},defaultCommercialScope),body=>api('/api/quotes',{method:'POST',body:commercialDocumentPayload(body)}),'Create quote');
  if(name==='edit-quote'){
    const item=commercial?.quotes?.find(document=>document.id===id);if(!item)return setStatus('Quote not found.');
    showModal(`Edit ${item.number}`,commercialDocumentFields('quote',item,{clientId:item.clientId,dossierId:item.dossierId||''}),body=>api(`/api/quotes/${encodeURIComponent(id)}`,{method:'PATCH',body:commercialDocumentPayload(body)}));
  }
  if(name==='delete-quote'){
    if(!window.confirm(`Delete draft quote “${data.name||'this quote'}”?`))return;
    api(`/api/quotes/${encodeURIComponent(id)}`,{method:'DELETE'}).then(()=>state.view==='client'?renderClient():renderDossierTabbed()).catch(error=>setStatus(error.message));
  }
  if(name==='convert-quote'){
    const issueDate=new Date().toISOString().slice(0,10);
    showModal('Create invoice from quote',`<p class="muted">The accepted quote lines and totals will be copied into a new draft invoice.</p><div class="two-col">${field({name:'issueDate',label:'Issue date',type:'date',value:issueDate})}${field({name:'dueDate',label:'Due date',type:'date',required:false})}</div>`,body=>api(`/api/quotes/${encodeURIComponent(id)}/convert-to-invoice`,{method:'POST',body}),'Create invoice');
  }
  if(name==='new-invoice')showModal('New invoice',commercialDocumentFields('invoice',{},defaultCommercialScope),body=>api('/api/invoices',{method:'POST',body:commercialDocumentPayload(body)}),'Create invoice');
  if(name==='edit-invoice'){
    const item=commercial?.invoices?.find(document=>document.id===id);if(!item)return setStatus('Invoice not found.');
    showModal(`Edit ${item.number}`,commercialDocumentFields('invoice',item,{clientId:item.clientId,dossierId:item.dossierId||''}),body=>api(`/api/invoices/${encodeURIComponent(id)}`,{method:'PATCH',body:commercialDocumentPayload(body)}));
  }
  if(name==='delete-invoice'){
    if(!window.confirm(`Delete draft invoice “${data.name||'this invoice'}”?`))return;
    api(`/api/invoices/${encodeURIComponent(id)}`,{method:'DELETE'}).then(()=>state.view==='client'?renderClient():renderDossierTabbed()).catch(error=>setStatus(error.message));
  }
  if(name==='new-commercial-transaction')showModal('New transaction',commercialTransactionFields({},defaultCommercialScope,{...commercial,invoices:(commercial?.invoices||[]).filter(item=>String(item.dossierId||'')===String(defaultCommercialScope.dossierId||''))}),body=>api('/api/commercial-transactions',{method:'POST',body}),'Register transaction');
  if(name==='edit-commercial-transaction'){
    const item=commercial?.transactions?.find(transaction=>transaction.id===id);if(!item)return setStatus('Transaction not found.');
    const scope={clientId:item.clientId,dossierId:item.dossierId||''},available={...commercial,invoices:(commercial?.invoices||[]).filter(invoice=>String(invoice.dossierId||'')===String(scope.dossierId||''))};
    showModal('Edit transaction',commercialTransactionFields(item,scope,available),body=>api(`/api/commercial-transactions/${encodeURIComponent(id)}`,{method:'PATCH',body}));
  }
  if(name==='delete-commercial-transaction'){
    if(!window.confirm('Delete this transaction? Invoice balances will be recalculated.'))return;
    api(`/api/commercial-transactions/${encodeURIComponent(id)}`,{method:'DELETE'}).then(()=>state.view==='client'?renderClient():renderDossierTabbed()).catch(error=>setStatus(error.message));
  }
  if (name === 'select-dossier-document') {
    state.selectedDossierDocumentId = id;
    renderDossierTabbed();
    return;
  }
  if (name === 'select-dossier-mail-folder') {
    state.dossierMailFolder = type || '';
    state.selectedDossierMessageId = '';
    state.activeDossierMessage = null;
    renderDossierTabbed();
    return;
  }
  if (name === 'preview-dossier-message') {
    api(`/api/dossiers/${encodeURIComponent(state.activeDossierId)}/messages/${encodeURIComponent(id)}`).then(({ message }) => {
      state.selectedDossierMessageId = id;
      state.activeDossierMessage = message;
      return renderDossierTabbed();
    }).catch(error => setStatus(error.message));
    return;
  }
  if (name === 'select-mail-folder') selectMailFolder(id, type).catch(error => setStatus(error.message));
  if (name === 'toggle-mail-folder') {
    const key = `${id}\n${type}`;
    if (state.collapsedMailFolders.has(key)) state.collapsedMailFolders.delete(key);
    else state.collapsedMailFolders.add(key);
    renderMail();
  }
  if (name === 'select-mail-account') {
    const account = state.mailboxes.find(item => item.id === id);
    const folder = account?.folders.find(item => String(item.specialUse || '').toLowerCase() === '\\inbox') || account?.folders.find(item => item.selectable);
    selectMailFolder(id, folder?.path || '').catch(error => setStatus(error.message));
  }
  if (name === 'create-mail-folder') {
    const account = state.mailboxes.find(item => item.id === id); if (!account) return;
    const parentOptions = [{ value:'', label:'Top level' }, ...account.folders
      .filter(folder => !(folder.flags || []).some(flag => String(flag).toLowerCase() === '\\noinferiors'))
      .map(folder => ({ value:folder.path, label:`${folder.delimiter ? '  '.repeat(Math.max(0, folder.path.split(folder.delimiter).length - 1)) : ''}${folder.name || folder.path}` }))];
    showModal('New IMAP folder', field({ name:'name',label:'Folder name' }) + field({ name:'parentPath',label:'Create under',value:state.selectedMailAccountId === id ? state.selectedMailFolder : '',required:false,options:parentOptions }), async data => {
      const created = await api(`/api/mailboxes/${encodeURIComponent(id)}/folders`, { method:'POST', body:data });
      state.selectedMailAccountId = id; state.selectedMailFolder = created.path;
      let parentPath = data.parentPath;
      while (parentPath) {
        state.collapsedMailFolders.delete(`${id}\n${parentPath}`);
        parentPath = account.folders.find(folder => folder.path === parentPath)?.parentPath || '';
      }
    }, 'Create');
  }
  if (name === 'create-dossier-email-folder') {
    const linked = new Set(state.dossierMailFolders.map(folder => `${folder.accountId}\n${folder.rootPath}`));
    const locations = state.mailboxes.flatMap(account => account.folders
      .filter(folder => !folder.dossierId && !linked.has(`${account.id}\n${folder.path}`) && !(folder.flags || []).some(flag => String(flag).toLowerCase() === '\\noinferiors'))
      .map(folder => ({ value:JSON.stringify([account.id,folder.path]),label:`${account.label} — ${folder.path}` })));
    if (!locations.length) return setStatus('No available mailbox folder can contain a dossier folder. Create or synchronize an IMAP folder first.');
    showModal('Create email folder', `<p class="muted">Themis will create one folder for this dossier below the parent you select. No folders are created for other dossiers.</p>${field({name:'location',label:'Mailbox and parent folder',options:locations})}`, async body => {
      const [accountId,rootPath]=JSON.parse(body.location);
      return api(`/api/dossiers/${encodeURIComponent(state.activeDossierId)}/mail-folders`,{method:'POST',body:{accountId,rootPath}});
    }, 'Create email folder');
  }
  if (name === 'sync-dossier-folders') {
    closeContextMenus();
    setStatus('Checking linked dossier folders with IMAP…');
    api(`/api/mailboxes/${encodeURIComponent(id)}/dossier-roots`, { method:'POST', body:{ rootPath:type } })
      .then(async result => {
        state.collapsedMailFolders.delete(`${id}\n${type}`);
        await loadCore(); renderMail();
        setStatus(`Linked dossier folders checked; ${result.created} missing folder${result.created === 1 ? '' : 's'} restored`);
      }).catch(error => setStatus(`Dossier folder check failed: ${error.message}`));
  }
  if (name === 'read-message') readMessage(id).catch(error => setStatus(error.message));
  if (name === 'move-message') {
    const message = state.messages.find(item => item.id === id) || (state.activeMessage?.id === id ? state.activeMessage : null);
    const account = state.mailboxes.find(item => item.id === message?.accountId);
    if (!message || !account) return setStatus('Message or mailbox not found.');
    const folders = account.folders.filter(folder => folder.selectable && folder.path !== message.mailbox);
    if (!folders.length) return setStatus('This mailbox has no other selectable folder.');
    const options = folders.map(folder => ({ value:folder.path, label:folder.path }));
    showModal('Move message', `<p class="muted">Move “${h(message.subject || '(no subject)')}” within ${h(account.label)}.</p>` + field({ name:'folderPath',label:'Destination folder',options }), body => api(`/api/messages/${encodeURIComponent(id)}/location`, { method:'PATCH', body }), 'Move');
  }
  if (name === 'set-message-read-state') {
    const read = type === 'true';
    setStatus(read ? 'Marking message as read…' : 'Marking message as unread…');
    api(`/api/messages/${encodeURIComponent(id)}/read-state`, { method:'PATCH', body:{ read } })
      .then(async () => { await loadCore(); renderMail(); setStatus(read ? 'Message marked as read' : 'Message marked as unread'); })
      .catch(error => setStatus(`Could not update message: ${error.message}`));
  }
  if (name === 'delete-message') {
    const message = state.messages.find(item => item.id === id) || (state.activeMessage?.id === id ? state.activeMessage : null);
    const subject = message?.subject || data.subject || '(no subject)';
    if (!window.confirm(`Permanently delete “${subject}” from the IMAP server?`)) return;
    setStatus(`Deleting “${subject}”…`);
    api(`/api/messages/${encodeURIComponent(id)}`, { method:'DELETE' })
      .then(async () => { if (state.activeMessage?.id === id) state.activeMessage = null; await loadCore(); renderMail(); setStatus('Message deleted'); })
      .catch(error => setStatus(`Could not delete message: ${error.message}`));
  }
  if (name === 'compose-email') {
    const accounts = state.mailboxes.filter(account => account.canSend);
    if (!accounts.length) return setStatus('Connect an enabled mailbox before sending email.');
    showModal('New message', emailTemplatePicker() + field({ name:'accountId',label:'From mailbox',value:state.selectedMailAccountId,options:accounts.map(account=>({value:account.id,label:`${account.label} — ${account.emailAddress}`})) }) + field({ name:'to',label:'To (comma-separated)' }) + `<div class="two-col">${field({ name:'cc',label:'Cc (comma-separated)',required:false })}${field({ name:'bcc',label:'Bcc (comma-separated)',required:false })}</div>` + field({ name:'subject',label:'Subject' }) + richTextField({ name:'html',label:'Message' }), data => api(`/api/mail-accounts/${encodeURIComponent(data.accountId)}/send-email`, { method:'POST',body:data }), 'Send');
    wireEmailTemplatePicker();
  }
  if (name === 'reply-message' || name === 'forward-message') {
    const message = state.activeMessage;
    if (!message || message.id !== id) {
      api(`/api/messages/${encodeURIComponent(id)}`).then(result => { state.activeMessage = result.message; action(name, id, type, data); }).catch(error => setStatus(error.message));
      return;
    }
    const mode = name === 'reply-message' ? 'reply' : 'forward';
    const ownAddress = String(message.accountAddress || '').toLowerCase();
    const replyAddresses = (message.sender || []).filter(item => String(item.address || '').toLowerCase() !== ownAddress);
    const fallbackAddresses = (message.recipients || []).filter(item => String(item.address || '').toLowerCase() !== ownAddress);
    const to = mode === 'reply' ? addressValues(replyAddresses.length ? replyAddresses : fallbackAddresses) : '';
    const originalBody = message.htmlBody || h(message.textBody || '').replace(/\r?\n/g, '<br>');
    const replyHeader = `On ${h(date(message.receivedAt || message.sentAt))}, ${h(sender(message.sender))} wrote:`;
    const forwardHeader = `<strong>Forwarded message</strong><br><strong>From:</strong> ${h(sender(message.sender))}<br><strong>Date:</strong> ${h(date(message.receivedAt || message.sentAt))}<br><strong>Subject:</strong> ${h(message.subject || '(no subject)')}<br><strong>To:</strong> ${h(sender(message.recipients))}`;
    const content = mode === 'reply'
      ? `<div><br></div><blockquote>${replyHeader}<br>${originalBody}</blockquote>`
      : `<div><br></div><hr><div>${forwardHeader}</div><br>${originalBody}`;
    const fields = emailTemplatePicker() + field({ name:'to',label:'To (comma-separated)',value:to }) + `<div class="two-col">${field({ name:'cc',label:'Cc (comma-separated)',required:false })}${field({ name:'bcc',label:'Bcc (comma-separated)',required:false })}</div>` + field({ name:'subject',label:'Subject',value:prefixedSubject(mode === 'reply' ? 'Re' : 'Fwd', message.subject) }) + (mode === 'forward' ? '<p class="muted">Attachments from the original message will be included automatically.</p>' : '') + richTextField({ name:'html',label:'Message',value:content });
    showModal(mode === 'reply' ? 'Reply to message' : 'Forward message', fields, body => api(`/api/messages/${encodeURIComponent(id)}/send`, { method:'POST', body:{ ...body, mode } }), 'Send');
    wireEmailTemplatePicker({}, content);
  }
  if (name === 'open-dossier-message') {
    api(`/api/messages/${encodeURIComponent(id)}`).then(({ message }) => {
      state.selectedMailAccountId = message.accountId; state.selectedMailFolder = message.mailbox;
      return loadMailMessages();
    }).then(() => { navigate('mail', { refresh:false }); return readMessage(id); }).catch(error => setStatus(error.message));
  }
  if (name === 'send-dossier-email') {
    api(`/api/dossiers/${encodeURIComponent(id)}`).then(({ dossier }) => {
      const accounts = state.mailboxes.filter(account => account.canSend);
      if (!accounts.length) throw new Error('Connect an enabled mailbox to your user before sending email.');
      const context = { 'dossier.reference':dossier.reference,'dossier.title':dossier.title,'client.name':dossier.clientName || '' };
      showModal('Send dossier email', emailTemplatePicker() + field({ name:'accountId',label:'From mailbox',options:accounts.map(account => ({value:account.id,label:`${account.label} — ${account.emailAddress}`})) }) + field({ name:'to',label:'To (comma-separated)',value:dossier.clientEmail || '' }) + `<div class="two-col">${field({ name:'cc',label:'Cc (comma-separated)',required:false })}${field({ name:'bcc',label:'Bcc (comma-separated)',required:false })}</div>` + field({ name:'subject',label:'Subject',value:`[${dossier.reference}] ${dossier.title}` }) + richTextField({ name:'html',label:'Message' }), data => api(`/api/dossiers/${encodeURIComponent(id)}/send-email`, { method:'POST', body:data }), 'Send');
      wireEmailTemplatePicker(context);
    }).catch(error => setStatus(error.message));
  }
  if (name === 'create-document') {
    const templates = state.documentTemplates.filter(item=>item.active);
    const choices = [{value:'blank:docx',label:'Blank Word document (.docx)'},{value:'blank:xlsx',label:'Blank spreadsheet (.xlsx)'},{value:'blank:pptx',label:'Blank presentation (.pptx)'},...templates.map(item=>({value:`template:${item.id}`,label:`${item.name} (${item.extension.toUpperCase()})`}))];
    showModal('New dossier document', `<p class="muted">Folder: ${h(documentFolderLabel(state.dossierDocumentFolders, state.activeDocumentFolderId))}</p>` + field({ name:'name',label:'Document name',value:'New document' }) + field({ name:'source',label:'Start from',options:choices }) + '<div id="document-template-variables" aria-live="polite"></div>', body => { const [source,value]=body.source.split(':'),values={};for(const[key,fieldValue]of Object.entries(body))if(key.startsWith('variable__'))values[key.slice('variable__'.length)]=fieldValue;return api(`/api/dossiers/${encodeURIComponent(state.activeDossierId)}/documents`, { method:'POST',body:{ name:body.name,folderId:state.activeDocumentFolderId||'',...(source==='template'?{templateId:value,values}:{type:value}) } }); }, 'Create');
    wireDocumentTemplatePicker();
  }
  if (name === 'new-document-folder') {
    showModal('New document folder', `<p class="muted">Create under: ${h(documentFolderLabel(state.dossierDocumentFolders, state.activeDocumentFolderId))}</p>` + field({ name:'name',label:'Folder name' }), body => api(`/api/dossiers/${encodeURIComponent(state.activeDossierId)}/document-folders`, { method:'POST', body:{ name:body.name, parentId:state.activeDocumentFolderId || '' } }), 'Create folder');
  }
  if (name === 'open-document-folder') {
    state.activeDocumentFolderId = id || null;
    state.selectedDossierDocumentId = '';
    state.documentSearch = '';
    state.documentCategoryFilter = '';
    renderDossierTabbed();
  }
  if (name === 'move-document') {
    const document = { id, name:data.name || 'File' };
    const options = documentFolderOptions(state.dossierDocumentFolders);
    showModal(`Move ${document.name}`, field({ name:'folderId',label:'Destination folder',value:data.folderId || '',options }), body => api(`/api/dossiers/${encodeURIComponent(state.activeDossierId)}/documents/${encodeURIComponent(document.id)}/location`, { method:'PATCH', body }), 'Move file');
  }
  if (name === 'toggle-document-portal') {
    api(`/api/dossiers/${encodeURIComponent(state.activeDossierId)}/documents/${encodeURIComponent(id)}/portal`,{method:'PATCH',body:{visible:data.visible==='true'}})
      .then(()=>renderDossierTabbed()).catch(error=>setStatus(error.message));
  }
  if (name === 'edit-document') {
    const documentUrl = `/api/dossiers/${encodeURIComponent(type)}/documents/${encodeURIComponent(id)}`;
    if (window.dominoDesktop?.editDocument) {
      setStatus(`Opening ${data.name || 'document'} in ONLYOFFICE…`);
      window.dominoDesktop.editDocument({ downloadUrl:documentUrl, uploadUrl:documentUrl, name:data.name, csrfToken:state.csrf })
        .then(() => setStatus(`${data.name || 'Document'} opened in ONLYOFFICE; changes will save back automatically`))
        .catch(error => setStatus(error.message));
    } else location.assign(documentUrl);
  }
  if(name==='convert-document-pdf'){
    const dossierId=type||state.activeDossierId,documentName=data.name||'document';
    if(!window.confirm(`Convert “${documentName}” to PDF? The PDF will be added as a new file in the same folder.`))return;
    setStatus(`Converting ${documentName} to PDF…`);
    api(`/api/dossiers/${encodeURIComponent(dossierId)}/documents/${encodeURIComponent(id)}/convert-to-pdf`,{method:'POST',body:{}}).then(async result=>{state.selectedDossierDocumentId=result.id;await renderDossierTabbed();setStatus(`${result.name} created`);}).catch(error=>setStatus(`PDF conversion failed: ${error.message}`));
  }
  if(name==='document-versions'){
    const dossierId=type||state.activeDossierId,documentName=data.name||'Document';
    api(`/api/dossiers/${encodeURIComponent(dossierId)}/documents/${encodeURIComponent(id)}/versions`).then(({currentRevision,versions})=>{
      const rows=versions.map(version=>{const url=`/api/dossiers/${encodeURIComponent(dossierId)}/documents/${encodeURIComponent(id)}/versions/${encodeURIComponent(version.revision)}`,safePreview=/^(?:image\/(?:avif|gif|jpeg|png|webp)|application\/pdf|text\/plain)(?:;|$)/i.test(version.contentType||'');return `<tr><td class="subject">Version ${h(version.revision)} ${version.current?'<span class="pill">Current</span>':''}</td><td>${h(formatBytes(version.size))}</td><td>${h(version.createdBy||'Unknown')}</td><td>${h(date(version.createdAt))}</td><td><a class="button-link" href="${url}">Download</a>${safePreview?` <a class="button-link" href="${url}?preview=true" target="_blank" rel="noopener">Preview</a>`:''}${version.current?'':` <button data-action="restore-document-version" data-id="${h(id)}" data-type="${h(dossierId)}" data-revision="${h(version.revision)}" data-current-revision="${h(currentRevision)}" data-name="${h(documentName)}">Restore</button>`}</td></tr>`;}).join('');
      $('#modal-title').textContent=`Versions — ${documentName}`;$('#modal-error').textContent='';$('#modal-fields').innerHTML=`<p class="muted">Every saved revision is retained. Restoring an older revision creates a new current version; it never deletes later history.</p>${rows?`<div class="table-wrap version-history"><table><thead><tr><th>Version</th><th>Size</th><th>Saved by</th><th>Saved</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>`:empty('No versions are available.')}`;
      const modal=$('#modal'),form=$('#modal-form');modal.classList.remove('compose-dialog','compose-fullscreen');$('#modal-submit').textContent='Close';form.onsubmit=event=>{event.preventDefault();modal.close();};modal.showModal();
    }).catch(error=>setStatus(`Could not load versions: ${error.message}`));
  }
  if(name==='restore-document-version'){
    const revision=Number(data.revision),expectedRevision=Number(data.currentRevision),documentName=data.name||'document';
    if(!window.confirm(`Restore version ${revision} of “${documentName}”? The restored content will become version ${expectedRevision+1}.`))return;
    $('#modal').close();setStatus(`Restoring version ${revision} of ${documentName}…`);
    api(`/api/dossiers/${encodeURIComponent(type||state.activeDossierId)}/documents/${encodeURIComponent(id)}/versions/${encodeURIComponent(revision)}/restore`,{method:'POST',body:{expectedRevision}}).then(async result=>{await renderDossierTabbed();setStatus(`${documentName} restored as version ${result.revision}`);}).catch(error=>setStatus(`Restore failed: ${error.message}`));
  }
  if (name === 'delete-document') {
    const documentName = data.name || 'this file';
    if (!window.confirm(`Permanently delete "${documentName}"? Any open editor will no longer be able to save it.`)) return;
    setStatus(`Deleting ${documentName}…`);
    api(`/api/dossiers/${encodeURIComponent(state.activeDossierId)}/documents/${encodeURIComponent(id)}`, { method:'DELETE' })
      .then(async () => { state.selectedDossierDocumentId = ''; await loadCore(); await renderDossierTabbed(); setStatus(`${documentName} deleted`); })
      .catch(error => setStatus(`Delete failed: ${error.message}`));
  }
  if (name === 'upload-documents') {
    const input = document.createElement('input');
    input.type = 'file'; input.multiple = true;
    input.addEventListener('change', () => uploadDossierFiles(input.files).catch(error => setStatus(`Upload failed: ${error.message}`)));
    input.click();
  }
  if (name === 'start-time') {
    const options = state.timeTypes.map(item => ({ value:item.id,label:item.name,defaultBillable:Boolean(item.defaultBillable) }));
    showModal('Start timer', `<div class="two-col">${field({ name:'registrationTypeId',label:'Registration type',options })}${field({ name:'billable',label:'Billable',value:'true',options:[{value:'true',label:'Yes'},{value:'false',label:'No'}] })}</div>` + field({ name:'description',label:'Description',type:'textarea',required:false }), data => api(`/api/dossiers/${encodeURIComponent(state.activeDossierId)}/time-entries/start`, { method:'POST', body:{...data,billable:data.billable === 'true'} }));
  }
  if (name === 'add-time') {
    const options = state.timeTypes.map(item => ({ value:item.id,label:item.name,defaultBillable:Boolean(item.defaultBillable) }));
    showModal('Add time manually', `<div class="two-col">${field({ name:'startedAt',label:'Started at',type:'datetime-local',value:localDateTime() })}${field({ name:'minutes',label:'Duration in minutes',type:'number',value:'60' })}${field({ name:'registrationTypeId',label:'Registration type',options })}${field({ name:'billable',label:'Billable',value:'true',options:[{value:'true',label:'Yes'},{value:'false',label:'No'}] })}</div>` + field({ name:'description',label:'Description',type:'textarea',required:false }), data => api(`/api/dossiers/${encodeURIComponent(state.activeDossierId)}/time-entries`, { method:'POST', body:{...data,startedAt:new Date(data.startedAt).toISOString(),minutes:Number(data.minutes),billable:data.billable === 'true'} }));
  }
  if (name === 'stop-time') api(`/api/time-entries/${encodeURIComponent(id)}/stop`, { method:'POST' }).then(() => refreshWorkspace()).catch(error => setStatus(error.message));
  if (name === 'new-client') {showModal('New client', field({ name:'clientType',label:'Client type',value:'',options:[{value:'',label:'Choose company or natural person'},{value:'company',label:'Company'},{value:'natural_person',label:'Natural person'}] }) + kvkLookupFields() + field({ name:'name',label:'Client / person name' }) + `<div class="two-col">${field({ name:'code',label:'Client code',required:false })}${field({ name:'email',label:'E-mail',type:'email',required:false })}${field({ name:'phone',label:'Phone',required:false })}</div>` + field({ name:'address',label:'Address',type:'textarea',required:false }) + field({ name:'notes',label:'Notes',type:'textarea',required:false }), data => api('/api/clients', { method:'POST', body:data }));wireKvkLookup();}
  if (name === 'new-dossier') showModal('New dossier', `<p class="muted">The dossier number is assigned automatically from the opening month, for example 2026.12.0001.</p>` + field({ name:'openedAt',label:'Opened on',type:'date',value:new Date().toISOString().slice(0,10) }) + field({ name:'title',label:'Title' }) + field({ name:'clientId',label:'Client',required:false,options:[{value:'',label:'No client'},...state.clients.map(item => ({ value:item.id,label:item.name }))] }) + `<div class="two-col">${field({ name:'primaryWorkerId',label:'Primary worker',required:false,options:workerOptions() })}${field({ name:'secondaryWorkerId',label:'Secondary worker',required:false,options:workerOptions() })}${field({ name:'private',label:'Visibility',value:'false',options:[{value:'false',label:'Shared with all users'},{value:'true',label:'Private — workers only'}] })}${field({ name:'portalAccess',label:'Client portal',value:'false',options:[{value:'false',label:'Not shared'},{value:'true',label:'Share with client contacts'}] })}</div>` + field({ name:'description',label:'Description',type:'textarea',required:false }) + customFieldControls(), data => api('/api/dossiers', { method:'POST', body:dossierFormPayload(data) }));
  if (name === 'new-user') showModal('New user', `<div class="two-col">${field({ name:'displayName',label:'Display name' })}${field({ name:'username',label:'Username' })}</div>` + field({ name:'role',label:'Role',options:[{value:'user',label:'User'},{value:'admin',label:'Administrator'}] }) + field({ name:'password',label:'Temporary password',type:'password' }), data => api('/api/users', { method:'POST', body:data }));
  if (name === 'edit-user') {
    const item = state.users.find(user => user.id === id); if (!item) return;
    showModal('Edit user', `<div class="two-col">${field({ name:'displayName',label:'Display name',value:item.displayName })}${field({ name:'username',label:'Username',value:item.username })}</div>` + field({ name:'role',label:'Role',value:item.role,options:[{value:'user',label:'User'},{value:'admin',label:'Administrator'}] }) + field({ name:'active',label:'Account state',value:String(Boolean(item.active)),options:[{value:'true',label:'Active'},{value:'false',label:'Disabled'}] }) + field({ name:'password',label:'New password (leave blank to keep current)',type:'password',required:false }), data => api(`/api/users/${encodeURIComponent(id)}`, { method:'PATCH', body:{...data,active:data.active === 'true'} }));
  }
  if (name === 'new-category') {
    const labels = { dossier:'Dossier', email:'Email', document:'File', client:'Client' }, label = labels[type];
    if (!label) return;
    showModal(`New ${label.toLowerCase()} category`, field({ name:'name',label:'Name' }) + field({ name:'color',label:'Color',options:[{value:'blue',label:'Blue'},{value:'green',label:'Green'},{value:'gold',label:'Gold'},{value:'red',label:'Red'},{value:'purple',label:'Purple'},{value:'gray',label:'Gray'}] }) + field({ name:'description',label:'Description',type:'textarea',required:false }), data => api('/api/categories', { method:'POST', body:{...data,entityType:type} }));
  }
  if (name === 'new-dossier-status') showModal('New dossier status', dossierStatusFields({}, true), data => api('/api/dossier-statuses', { method:'POST', body:dossierStatusPayload(data) }), 'Create status');
  if (name === 'edit-dossier-status') {
    const item = state.dossierStatuses.find(status => status.id === id); if (!item) return;
    showModal('Edit dossier status', dossierStatusFields(item), data => api(`/api/dossier-statuses/${encodeURIComponent(id)}`, { method:'PATCH', body:dossierStatusPayload(data) }));
  }
  if (name === 'edit-dossier-transitions') {
    const source = state.dossierStatuses.find(status => status.id === id); if (!source) return;
    const configured = new Map(state.dossierTransitions.filter(item => item.fromStatusId === id).map(item => [item.toStatusId,item]));
    const choices = state.dossierStatuses.filter(item => item.id !== id).map(item => {
      const transition = configured.get(item.id);
      return `<div class="transition-choice"><label><input type="checkbox" name="target_${h(item.id)}" ${transition ? 'checked' : ''}>${dossierStatusBadge(item.statusKey)}<span>${item.active ? h(item.lifecyclePhase) : 'Disabled'}</span></label><label>Note<select name="note_${h(item.id)}"><option value="false" ${transition?.requiresNote ? '' : 'selected'}>Optional</option><option value="true" ${transition?.requiresNote ? 'selected' : ''}>Required</option></select></label></div>`;
    }).join('');
    showModal(`Transitions from ${source.name}`, `<p class="muted">Select the statuses users may move to from ${h(source.name)}.</p><div class="transition-choices">${choices || empty('Create another status before configuring transitions.')}</div>`, (_data, formData) => api(`/api/dossier-statuses/${encodeURIComponent(id)}/transitions`, { method:'PUT', body:{ transitions:state.dossierStatuses.filter(item => item.id !== id && formData.has(`target_${item.id}`)).map(item => ({ toStatusId:item.id,requiresNote:formData.get(`note_${item.id}`) === 'true' })) } }), 'Save transitions');
  }
  if(name==='new-dossier-party-role')showModal('New dossier party role',dossierPartyRoleFields(),body=>api('/api/dossier-party-roles',{method:'POST',body:dossierPartyRolePayload(body)}),'Create role');
  if(name==='edit-dossier-party-role'){
    const item=state.dossierPartyRoles.find(role=>role.id===id);if(!item)return;
    showModal('Edit dossier party role',dossierPartyRoleFields(item),body=>api(`/api/dossier-party-roles/${encodeURIComponent(id)}`,{method:'PATCH',body:dossierPartyRolePayload(body)}));
  }
  if (name === 'new-time-type') showModal('New registration type', field({ name:'name',label:'Name' }) + field({ name:'defaultBillable',label:'Billable by default',value:'true',options:[{value:'true',label:'Yes'},{value:'false',label:'No'}] }) + field({ name:'description',label:'Description',type:'textarea',required:false }), data => api('/api/time-registration-types', { method:'POST', body:{...data,defaultBillable:data.defaultBillable === 'true'} }));
  if (name === 'new-document-template') {
    showModal('Upload document template', field({ name:'name',label:'Template name' }) + field({ name:'description',label:'Description',type:'textarea',required:false }) + '<label>Template file<input name="file" type="file" accept=".docx,.xlsx,.pptx" required></label>', (data,formData) => {
      const query=new URLSearchParams({name:data.name,description:data.description||''});
      const upload=new FormData();upload.append('file',formData.get('file'));
      return api(`/api/document-templates?${query}`,{method:'POST',body:upload});
    }, 'Upload');
  }
  if (name === 'edit-document-template') {
    const item=state.documentTemplates.find(template=>template.id===id);if(!item)return;
    showModal('Edit document template', `<p class="muted">${h(item.originalName)} · ${h(item.extension.toUpperCase())} · ${h(formatBytes(item.size))}</p>` + field({name:'name',label:'Template name',value:item.name}) + field({name:'description',label:'Description',type:'textarea',value:item.description||'',required:false}) + field({name:'active',label:'State',value:String(Boolean(item.active)),options:[{value:'true',label:'Active'},{value:'false',label:'Disabled'}]}), data=>api(`/api/document-templates/${encodeURIComponent(id)}`,{method:'PATCH',body:{...data,active:data.active==='true'}}));
  }
  if (name === 'open-document-template') {
    const item=state.documentTemplates.find(template=>template.id===id);if(!item)return;
    const templateUrl=`/api/document-templates/${encodeURIComponent(id)}/file`;
    if(window.dominoDesktop?.editDocument){setStatus(`Opening ${item.name} in OnlyOffice…`);window.dominoDesktop.editDocument({downloadUrl:templateUrl,uploadUrl:templateUrl,name:item.originalName,csrfToken:state.csrf}).then(()=>setStatus(`${item.name} opened; saved changes will update the template`)).catch(error=>setStatus(error.message));}
    else location.assign(templateUrl);
  }
  if (name === 'manage-template-variables') openTemplateVariableManager(id).catch(error=>setStatus(`Could not load template variables: ${error.message}`));
  if (name === 'new-template-variable') {
    $('#modal').close();
    showModal('Add template variable',templateVariableFields(),body=>api(`/api/document-templates/${encodeURIComponent(id)}/variables`,{method:'POST',body:templateVariablePayload(body)}),'Add variable');
  }
  if (name === 'edit-template-variable') {
    const item=state.activeTemplateVariables.find(variable=>variable.id===id);if(!item)return;
    $('#modal').close();
    showModal('Edit template variable',templateVariableFields(item),body=>api(`/api/document-templates/${encodeURIComponent(type)}/variables/${encodeURIComponent(id)}`,{method:'PATCH',body:templateVariablePayload(body)}));
  }
  if (name === 'delete-template-variable') {
    const item=state.activeTemplateVariables.find(variable=>variable.id===id);if(!item||!window.confirm(`Delete variable “${item.title}”? Existing {{${item.variableKey}}} placeholders will no longer be filled.`))return;
    api(`/api/document-templates/${encodeURIComponent(type)}/variables/${encodeURIComponent(id)}`,{method:'DELETE'}).then(()=>openTemplateVariableManager(type)).catch(error=>{$('#modal-error').textContent=error.message;});
  }
  if (name === 'new-email-template') {
    showModal('New email HTML template', field({name:'name',label:'Template name'}) + field({name:'description',label:'Description',type:'textarea',required:false}) + field({name:'subject',label:'Subject template',required:false}) + '<p class="muted">Available variables: {{user.name}}, {{dossier.reference}}, {{dossier.title}}, {{client.name}}</p>' + richTextField({name:'htmlBody',label:'HTML message template'}), data=>api('/api/email-templates',{method:'POST',body:data}));
  }
  if (name === 'edit-email-template') {
    const item=state.emailTemplates.find(template=>template.id===id);if(!item)return;
    showModal('Edit email HTML template', field({name:'name',label:'Template name',value:item.name}) + field({name:'description',label:'Description',type:'textarea',value:item.description||'',required:false}) + field({name:'subject',label:'Subject template',value:item.subject||'',required:false}) + field({name:'active',label:'State',value:String(Boolean(item.active)),options:[{value:'true',label:'Active'},{value:'false',label:'Disabled'}]}) + '<p class="muted">Available variables: {{user.name}}, {{dossier.reference}}, {{dossier.title}}, {{client.name}}</p>' + richTextField({name:'htmlBody',label:'HTML message template',value:item.htmlBody}), data=>api(`/api/email-templates/${encodeURIComponent(id)}`,{method:'PATCH',body:{...data,active:data.active==='true'}}));
  }
  if (name === 'new-custom-field') {
    const types = [{value:'text',label:'Text'},{value:'number',label:'Number'},{value:'date',label:'Date'},{value:'boolean',label:'Yes / No'}];
    showModal('New dossier custom field', field({ name:'name',label:'Field name' }) + `<div class="two-col">${field({ name:'fieldType',label:'Field type',options:types })}${field({ name:'required',label:'Required',value:'false',options:[{value:'false',label:'No'},{value:'true',label:'Yes'}] })}${field({ name:'sortOrder',label:'Display order',type:'number',value:'0' })}</div>` + field({ name:'description',label:'Help text',type:'textarea',required:false }), data => api('/api/dossier-custom-fields', { method:'POST', body:{ ...data, required:data.required === 'true', sortOrder:Number(data.sortOrder) } }));
  }
  if (name === 'edit-custom-field') {
    const item = state.customFields.find(customField => customField.id === id); if (!item) return;
    const typeLabels = { text:'Text',number:'Number',date:'Date',boolean:'Yes / No' };
    showModal('Edit dossier custom field', `<p class="muted">Field type: ${h(typeLabels[item.fieldType] || item.fieldType)}. The type cannot be changed after creation.</p>` + field({ name:'name',label:'Field name',value:item.name }) + `<div class="two-col">${field({ name:'required',label:'Required',value:String(Boolean(item.required)),options:[{value:'false',label:'No'},{value:'true',label:'Yes'}] })}${field({ name:'active',label:'State',value:String(Boolean(item.active)),options:[{value:'true',label:'Active'},{value:'false',label:'Disabled'}] })}${field({ name:'sortOrder',label:'Display order',type:'number',value:item.sortOrder })}</div>` + field({ name:'description',label:'Help text',type:'textarea',value:item.description || '',required:false }), data => api(`/api/dossier-custom-fields/${encodeURIComponent(id)}`, { method:'PATCH', body:{ ...data, required:data.required === 'true', active:data.active === 'true', sortOrder:Number(data.sortOrder) } }));
  }
  if (name === 'manage-categories') {
    const selected = new Set(state.categoryAssignments[type]?.[id] || []);
    const available = state.categories.filter(item => item.entityType === type);
    const choices = available.length ? `<div class="category-choices">${available.map(item => `<label><input type="checkbox" name="categoryId" value="${h(item.id)}" ${selected.has(item.id) ? 'checked' : ''}><span class="category category-${h(item.color)}">${h(item.name)}</span>${item.description ? `<small>${h(item.description)}</small>` : ''}</label>`).join('')}</div>` : '<p class="muted">No categories exist for this record type. An administrator can create them under Administration.</p>';
    showModal('Assign categories', choices, async (_data, formData) => {
      const desired = new Set(formData.getAll('categoryId'));
      for (const categoryId of desired) if (!selected.has(categoryId)) await api('/api/category-assignments', { method:'POST', body:{ categoryId, entityType:type, entityId:id } });
      for (const categoryId of selected) if (!desired.has(categoryId)) await api(`/api/category-assignments/${encodeURIComponent(categoryId)}?entityType=${encodeURIComponent(type)}&entityId=${encodeURIComponent(id)}`, { method:'DELETE' });
    });
  }
  if (name === 'new-account') {
    const tlsModes = [{value:'true',label:'Implicit TLS'},{value:'false',label:'STARTTLS (required)'}];
    showModal('Connect mail account', mailboxUserChoices([state.user.id]) + `<div class="two-col">${field({ name:'label',label:'Label',value:'Work mail' })}${field({ name:'emailAddress',label:'E-mail',type:'email' })}${field({ name:'username',label:'Mail username' })}${field({ name:'password',label:'Mail password',type:'password' })}${field({ name:'imapHost',label:'IMAP host' })}${field({ name:'imapPort',label:'IMAP port',type:'number',value:'993' })}${field({ name:'imapSecure',label:'IMAP connection',value:'true',options:tlsModes })}${field({ name:'smtpHost',label:'SMTP host' })}${field({ name:'smtpPort',label:'SMTP port',type:'number',value:'465' })}${field({ name:'smtpSecure',label:'SMTP connection',value:'true',options:tlsModes })}</div>`, (data,formData) => api('/api/mail-accounts', { method:'POST', body:{...data,userIds:formData.getAll('userIds'),imapSecure:data.imapSecure === 'true',smtpSecure:data.smtpSecure === 'true'} }));
  }
  if (name === 'edit-account') {
    const item = state.accounts.find(account => account.id === id); if (!item) return;
    const yesNo = [{value:'true',label:'Implicit TLS'},{value:'false',label:'STARTTLS (required)'}], enabled = [{value:'true',label:'Enabled'},{value:'false',label:'Disabled'}];
    showModal('Edit mail account', mailboxUserChoices(item.assignedUserIds) + `<div class="two-col">${field({ name:'label',label:'Label',value:item.label })}${field({ name:'emailAddress',label:'E-mail',type:'email',value:item.emailAddress })}${field({ name:'username',label:'Mail username',value:item.username })}${field({ name:'password',label:'New mail password (optional)',type:'password',required:false })}${field({ name:'imapHost',label:'IMAP host',value:item.imapHost })}${field({ name:'imapPort',label:'IMAP port',type:'number',value:item.imapPort })}${field({ name:'imapSecure',label:'IMAP connection',value:String(Boolean(item.imapSecure)),options:yesNo })}${field({ name:'smtpHost',label:'SMTP host',value:item.smtpHost })}${field({ name:'smtpPort',label:'SMTP port',type:'number',value:item.smtpPort })}${field({ name:'smtpSecure',label:'SMTP connection',value:String(Boolean(item.smtpSecure)),options:yesNo })}${field({ name:'enabled',label:'Account state',value:String(Boolean(item.enabled)),options:enabled })}</div>`, (data,formData) => api(`/api/mail-accounts/${encodeURIComponent(id)}`, { method:'PATCH', body:{...data,userIds:formData.getAll('userIds'),imapSecure:data.imapSecure === 'true',smtpSecure:data.smtpSecure === 'true',enabled:data.enabled === 'true'} }));
  }
  if (name === 'archive-message') showModal('Archive in dossier', field({ name:'dossierId',label:'Dossier',options:state.dossiers.map(item => ({value:item.id,label:`${item.reference} — ${item.title}`})) }), data => api(`/api/dossiers/${encodeURIComponent(data.dossierId)}/messages/${encodeURIComponent(id)}`, { method:'POST' }));
  if (name === 'sync-account' || name === 'test-account') {
    setStatus(name === 'sync-account' ? 'Synchronizing mailbox…' : 'Testing mail servers…');
    api(`/api/mail-accounts/${encodeURIComponent(id)}/${name === 'sync-account' ? 'sync' : 'test'}`, { method:'POST' }).then(async () => { await loadCore(); navigate('admin', { refresh:false }); setStatus(name === 'sync-account' ? 'Mailbox synchronized' : 'Connection successful'); }).catch(error => setStatus(error.message));
  }
}

function closeContextMenus() {
  document.querySelectorAll('[data-context-menu]').forEach(menu => menu.remove());
}

function placeContextMenu(menu, x, y) {
  document.body.append(menu);
  const left = Math.min(x, window.innerWidth - menu.offsetWidth - 8);
  const top = Math.min(y, window.innerHeight - menu.offsetHeight - 8);
  menu.style.left = `${Math.max(8, left)}px`;
  menu.style.top = `${Math.max(8, top)}px`;
}

document.addEventListener('click', event => {
  if (!event.target.closest('[data-context-menu]')) closeContextMenus();
  const navigation = event.target.closest('[data-view]');
  if (navigation) navigate(navigation.dataset.view);
  const control = event.target.closest('[data-action]');
  if (control) {
    action(control.dataset.action, control.dataset.id, control.dataset.type, control.dataset);
    if (control.closest('[data-context-menu]')) closeContextMenus();
  }
});

document.addEventListener('dblclick', event => {
  const file = event.target.closest('[data-document-item]');
  if (!file) return;
  action('edit-document', file.dataset.documentId, file.dataset.dossierId, file.dataset);
});

document.addEventListener('keydown', event => {
  if (event.key === 'Escape') closeContextMenus();
});

document.addEventListener('input', event => {
  if (event.target.id !== 'document-search') return;
  state.documentSearch = event.target.value;
  applyDocumentFilters();
});

document.addEventListener('change', event => {
  if (event.target.id !== 'document-category-filter') return;
  state.documentCategoryFilter = event.target.value;
  applyDocumentFilters();
});

document.addEventListener('dragenter', event => {
  const dropzone = event.target.closest('[data-document-dropzone]');
  if (!dropzone || !Array.from(event.dataTransfer?.types || []).includes('Files')) return;
  event.preventDefault();
  dropzone.classList.add('drag-over');
});

document.addEventListener('dragover', event => {
  const dropzone = event.target.closest('[data-document-dropzone]');
  if (!dropzone || !Array.from(event.dataTransfer?.types || []).includes('Files')) return;
  event.preventDefault();
  event.dataTransfer.dropEffect = 'copy';
  dropzone.classList.add('drag-over');
});

document.addEventListener('dragleave', event => {
  const dropzone = event.target.closest('[data-document-dropzone]');
  if (dropzone && !dropzone.contains(event.relatedTarget)) dropzone.classList.remove('drag-over');
});

document.addEventListener('drop', event => {
  const dropzone = event.target.closest('[data-document-dropzone]');
  if (!dropzone || !event.dataTransfer?.files?.length) return;
  event.preventDefault();
  dropzone.classList.remove('drag-over');
  uploadDossierFiles(event.dataTransfer.files).catch(error => setStatus(`Upload failed: ${error.message}`));
});

document.addEventListener('contextmenu', event => {
  const dossierMessage = event.target.closest('[data-dossier-mail-message="true"]');
  if (dossierMessage) {
    event.preventDefault();
    closeContextMenus();
    const menu = document.createElement('div');
    menu.className = 'context-menu mail-context-menu';
    menu.dataset.contextMenu = 'true';
    menu.setAttribute('role', 'menu');
    menu.setAttribute('aria-label', `Actions for ${dossierMessage.dataset.subject || 'archived message'}`);
    menu.innerHTML = `<button role="menuitem" data-action="preview-dossier-message" data-id="${h(dossierMessage.dataset.id)}">Read in dossier</button><button role="menuitem" data-action="open-dossier-message" data-id="${h(dossierMessage.dataset.id)}">Open in Mail</button><button role="menuitem" data-action="manage-categories" data-type="email" data-id="${h(dossierMessage.dataset.id)}">Edit categories…</button>`;
    placeContextMenu(menu, event.clientX, event.clientY);
    return;
  }
  const file = event.target.closest('[data-document-id]');
  if (file) {
    event.preventDefault();
    closeContextMenus();
    const menu = document.createElement('div');
    menu.className = 'context-menu file-context-menu';
    menu.dataset.contextMenu = 'true';
    menu.setAttribute('role', 'menu');
    menu.setAttribute('aria-label', `Actions for ${file.dataset.documentName}`);
    const extension=String(file.dataset.documentName||'').split('.').pop().toLowerCase(),canConvertPdf=['doc','docx','odt','rtf','xls','xlsx','ods','csv','ppt','pptx','odp'].includes(extension);
    menu.innerHTML = `<button role="menuitem" data-action="edit-document" data-id="${h(file.dataset.documentId)}" data-type="${h(file.dataset.dossierId)}" data-name="${h(file.dataset.documentName)}">Open / edit</button>${canConvertPdf?`<button role="menuitem" data-action="convert-document-pdf" data-id="${h(file.dataset.documentId)}" data-type="${h(file.dataset.dossierId)}" data-name="${h(file.dataset.documentName)}">Convert to PDF</button>`:''}<button role="menuitem" data-action="document-versions" data-id="${h(file.dataset.documentId)}" data-type="${h(file.dataset.dossierId)}" data-name="${h(file.dataset.documentName)}">Version history…</button><button role="menuitem" data-action="move-document" data-id="${h(file.dataset.documentId)}" data-name="${h(file.dataset.documentName)}" data-folder-id="${h(file.dataset.folderId || '')}">Move to folder…</button><div class="context-menu-separator" role="separator"></div><button class="danger" role="menuitem" data-action="delete-document" data-id="${h(file.dataset.documentId)}" data-name="${h(file.dataset.documentName)}">Delete</button>`;
    placeContextMenu(menu, event.clientX, event.clientY);
    return;
  }
  const message = event.target.closest('[data-mail-message="true"]');
  if (message) {
    event.preventDefault();
    closeContextMenus();
    const account = state.mailboxes.find(item => item.id === message.dataset.accountId);
    const canSend = Boolean(account?.canSend);
    const unread = message.dataset.unread === 'true';
    const menu = document.createElement('div');
    menu.className = 'context-menu mail-context-menu';
    menu.dataset.contextMenu = 'true';
    menu.setAttribute('role', 'menu');
    menu.setAttribute('aria-label', `Actions for ${message.dataset.subject || 'message'}`);
    menu.innerHTML = `<button role="menuitem" data-action="read-message" data-id="${h(message.dataset.id)}">Open</button>${canSend ? `<button role="menuitem" data-action="reply-message" data-id="${h(message.dataset.id)}">Reply</button><button role="menuitem" data-action="forward-message" data-id="${h(message.dataset.id)}">Forward</button>` : ''}<div class="context-menu-separator" role="separator"></div><button role="menuitem" data-action="manage-categories" data-type="email" data-id="${h(message.dataset.id)}">Edit categories…</button><button role="menuitem" data-action="move-message" data-id="${h(message.dataset.id)}">Move to folder…</button><button role="menuitem" data-action="set-message-read-state" data-id="${h(message.dataset.id)}" data-type="${unread ? 'true' : 'false'}">Mark as ${unread ? 'read' : 'unread'}</button><div class="context-menu-separator" role="separator"></div><button class="danger" role="menuitem" data-action="delete-message" data-id="${h(message.dataset.id)}" data-subject="${h(message.dataset.subject || '(no subject)')}">Delete</button>`;
    placeContextMenu(menu, event.clientX, event.clientY);
    return;
  }
  const folder = event.target.closest('[data-mail-folder="true"]');
  if (!folder) return;
  event.preventDefault();
  closeContextMenus();
  const menu = document.createElement('div');
  menu.className = 'context-menu mail-context-menu';
  menu.dataset.contextMenu = 'true';
  menu.setAttribute('role', 'menu');
  menu.innerHTML = `<button data-action="sync-dossier-folders" data-id="${h(folder.dataset.accountId)}" data-type="${h(folder.dataset.folderPath)}">${folder.dataset.dossierRoot === 'true' ? 'Check linked dossier folders' : 'Use as dossier folder location'}</button>`;
  placeContextMenu(menu, event.clientX, event.clientY);
});

document.addEventListener('dragstart', event => {
  const message = event.target.closest('.mail-list-item[draggable="true"]');
  if (!message) return;
  state.draggedMessageId = message.dataset.id;
  event.dataTransfer.effectAllowed = 'move';
  event.dataTransfer.setData('text/domino-message-id', message.dataset.id);
  message.classList.add('dragging');
});
document.addEventListener('dragend', event => {
  event.target.closest('.mail-list-item')?.classList.remove('dragging');
  document.querySelectorAll('.mail-folder.drop-target').forEach(folder => folder.classList.remove('drop-target'));
  state.draggedMessageId = null;
});
document.addEventListener('dragover', event => {
  const folder = event.target.closest('.mail-folder[data-dossier-id]');
  const message = state.messages.find(item => item.id === state.draggedMessageId);
  document.querySelectorAll('.mail-folder.drop-target').forEach(item => { if (item !== folder) item.classList.remove('drop-target'); });
  if (!folder || !message || folder.dataset.accountId !== message.accountId) return;
  event.preventDefault(); event.dataTransfer.dropEffect = 'move'; folder.classList.add('drop-target');
});
document.addEventListener('drop', event => {
  const folder = event.target.closest('.mail-folder[data-dossier-id]');
  const messageId = event.dataTransfer.getData('text/domino-message-id') || state.draggedMessageId;
  const message = state.messages.find(item => item.id === messageId);
  if (!folder || !message || folder.dataset.accountId !== message.accountId) return;
  event.preventDefault(); folder.classList.remove('drop-target');
  setStatus(`Archiving message in dossier ${folder.dataset.dossierReference}…`);
  api(`/api/messages/${encodeURIComponent(messageId)}/archive-to-dossier-folder`, { method:'POST', body:{ accountId:folder.dataset.accountId,folderPath:folder.dataset.folderPath } })
    .then(async result => { state.activeMessage = null; await loadCore(); renderMail(); setStatus(`Message archived in dossier ${result.reference}`); })
    .catch(error => setStatus(`Could not archive message: ${error.message}`));
});

$('#login-form').addEventListener('submit', async event => {
  event.preventDefault(); $('#login-error').textContent = '';
  try {
    const credentials = Object.fromEntries(new FormData(event.currentTarget));
    const { user } = await api('/api/auth/login', { method:'POST', body:credentials });
    await enter(user);
  } catch (error) { $('#login-error').textContent = error.message; }
});
$('#logout').addEventListener('click', async () => { eventStream?.close(); await api('/api/auth/logout', { method:'POST' }).catch(() => {}); location.reload(); });
$('#refresh').addEventListener('click', () => refreshWorkspace());
$('#instance-switch').addEventListener('change', event => switchWorkspace(event.target.value).catch(error => { renderIdentity(); setStatus(`Could not switch instance: ${error.message}`); }));
$('#modal-close').addEventListener('click', () => $('#modal').close());
$('#modal-cancel').addEventListener('click', () => $('#modal').close());

async function enter(user) {
  state.user = user; state.csrf = user.csrfToken;
  await loadCore();
  $('#login-view').hidden = true; $('#app-view').hidden = false;
  renderIdentity();
  navigate('home', { refresh:false });
  connectToServer();
  checkCalendarAlerts();
}

setInterval(() => {
  $('#clock').textContent = new Date().toLocaleString();
  document.querySelectorAll('[data-running-since]').forEach(element => { element.textContent = runningDuration(element.dataset.runningSince); });
}, 1000);
setInterval(checkCalendarAlerts, 60000);
window.addEventListener('focus', () => refreshWorkspace({ quiet:true }));
document.addEventListener('visibilitychange', () => { if (!document.hidden) refreshWorkspace({ quiet:true }); });
window.dominoDesktop?.onDocumentEditorStatus(detail => {
  setStatus(detail.message);
  if (detail.state === 'saved') refreshWorkspace({ quiet:true });
});
api('/api/me').then(({ user }) => enter(user)).catch(() => { $('#login-view').hidden = false; });

