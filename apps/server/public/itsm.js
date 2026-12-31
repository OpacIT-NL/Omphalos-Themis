const state = { user:null, csrf:null, type:'all', records:[], clients:[], contacts:[], dossiers:[], users:[], configuration:[], activeRecordId:null };
const modules = [
  ['all','Overview','▦'],['incident','Incidents','!'],['change','Changes','⇄'],['problem','Problems','?'],
  ['event','Events','◉'],['operation','Operations','⚙'],['ubm','UBM','▤'],['knowledge','Knowledge','◇'],['news','News','◆']
];
const typeLabel = type => modules.find(item => item[0] === type)?.[1] || type.replaceAll('_',' ');
const $ = selector => document.querySelector(selector);
const h = value => String(value ?? '').replace(/[&<>"']/g, character => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' })[character]);
const date = value => value ? new Intl.DateTimeFormat(undefined,{ dateStyle:'medium',timeStyle:'short' }).format(new Date(String(value).replace(' ','T') + (/Z$|[+-]\d\d:\d\d$/.test(String(value)) ? '' : 'Z'))) : '—';

async function api(url, options = {}) {
  const headers = { ...(options.body ? { 'content-type':'application/json' } : {}), ...(state.csrf ? { 'x-csrf-token':state.csrf } : {}), ...options.headers };
  const response = await fetch(url, { ...options, headers, body:options.body && typeof options.body !== 'string' ? JSON.stringify(options.body) : options.body });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error || `Request failed (${response.status})`);
  return result;
}
const optionList = (items, valueKey, label, selected = '', empty = 'None') => `<option value="">${h(empty)}</option>${items.map(item => `<option value="${h(item[valueKey])}"${item[valueKey] === selected ? ' selected' : ''}>${h(label(item))}</option>`).join('')}`;
const selectedValue = (form, name) => form.elements[name]?.value || '';
const setStatus = message => { $('#status').textContent = message; };

function renderNavigation() {
  $('#module-nav').innerHTML = `<h3>Workspace</h3>${modules.map(([type,label,icon]) => `<button type="button" data-type="${type}" class="${state.type === type ? 'active' : ''}"><span>${icon}</span>${h(label)}</button>`).join('')}`;
}

function renderRecords() {
  const label = typeLabel(state.type);
  $('#page-title').textContent = label;
  $('#page-subtitle').textContent = state.type === 'all' ? 'All service-management work in one place' : `Manage ${label.toLowerCase()} and their linked Themis data`;
  const open = state.records.filter(item => !item.closed).length;
  const assigned = state.records.filter(item => item.assignedUserId === state.user.id && !item.closed).length;
  const critical = state.records.filter(item => /critical|urgent|1|highest/i.test(item.priority || '') && !item.closed).length;
  $('#metrics').innerHTML = `<div class="metric"><strong>${state.records.length}</strong><span>Visible records</span></div><div class="metric"><strong>${open}</strong><span>Open</span></div><div class="metric"><strong>${assigned}</strong><span>Assigned to me</span></div><div class="metric"><strong>${critical}</strong><span>High attention</span></div>`;
  if (!state.records.length) {
    $('#records').innerHTML = '<div class="empty">No records match this view. Create the first one with “New record”.</div>';
    return;
  }
  $('#records').innerHTML = `<table><thead><tr><th>Number</th><th>Type</th><th>Title</th><th>Client</th><th>Status</th><th>Priority</th><th>Assigned to</th><th>Updated</th></tr></thead><tbody>${state.records.map(record => `<tr data-record-id="${h(record.id)}"><td class="record-number">${h(record.recordNumber)}</td><td>${h(typeLabel(record.recordType))}</td><td class="title-cell">${h(record.title)}</td><td>${h(record.clientName || '—')}</td><td><span class="pill ${record.closed ? 'closed' : ''}">${h(record.status)}</span></td><td>${h(record.priority || '—')}</td><td>${h(record.assignedUserName || 'Unassigned')}</td><td>${h(date(record.updatedAt))}</td></tr>`).join('')}</tbody></table>`;
}

async function loadRecords() {
  const query = new URLSearchParams({ type:state.type });
  const search = $('#search').value.trim();
  if (search) query.set('search', search);
  const result = await api(`/api/itsm/records?${query}`);
  state.records = result.records;
  renderNavigation(); renderRecords();
}

function updateLinkedOptions(record = {}) {
  const form = $('#record-form'), clientId = selectedValue(form, 'clientId');
  const client = state.clients.find(item => item.id === clientId);
  const naturalContact = client?.clientType === 'natural_person' ? state.contacts.find(item => item.clientId === clientId && item.representsClient) : null;
  const contactId = record.contactId || naturalContact?.id || selectedValue(form, 'contactId');
  const dossierId = record.dossierId || selectedValue(form, 'dossierId');
  const contacts = clientId ? state.contacts.filter(item => item.clientId === clientId) : [];
  const dossiers = state.dossiers.filter(item => !clientId || item.clientId === clientId);
  $('#record-contact').innerHTML = optionList(contacts, 'id', item => `${item.name}${item.email ? ` · ${item.email}` : ''}`, contactId, 'No contact');
  $('#record-dossier').innerHTML = optionList(dossiers, 'id', item => `${item.reference} · ${item.title}`, dossierId, 'No dossier');
}

function renderComments(comments) {
  $('#comments-list').innerHTML = comments.length ? comments.map(comment => `<article class="comment"><header><strong>${h(comment.createdBy)}</strong><span>${comment.internalOnly ? 'Internal · ' : ''}${h(date(comment.createdAt))}</span></header><p>${h(comment.body)}</p></article>`).join('') : '<p class="muted">No comments yet.</p>';
}

async function showEditor(id = null) {
  let record = { recordType:state.type === 'all' ? 'incident' : state.type, status:'new' }, comments = [];
  if (id) ({ record, comments } = await api(`/api/itsm/records/${encodeURIComponent(id)}`));
  state.activeRecordId = id;
  const form = $('#record-form'); form.reset();
  $('#dialog-title').textContent = id ? `${record.recordNumber} · Edit` : 'New record';
  $('#record-type').innerHTML = modules.filter(item => item[0] !== 'all').map(([type,label]) => `<option value="${type}"${record.recordType === type ? ' selected' : ''}>${h(label.replace(/s$/, ''))}</option>`).join('');
  form.elements.status.value = record.status || 'new'; form.elements.title.value = record.title || '';
  form.elements.priority.value = record.priority || ''; form.elements.impact.value = record.impact || ''; form.elements.urgency.value = record.urgency || '';
  form.elements.description.value = record.description || ''; form.elements.publicAccess.checked = Boolean(record.publicAccess); form.elements.closed.checked = Boolean(record.closed);
  $('#record-assignee').innerHTML = optionList(state.users, 'id', item => item.displayName, record.assignedUserId, 'Unassigned');
  $('#record-client').innerHTML = optionList(state.clients, 'id', item => `${item.code ? `${item.code} · ` : ''}${item.name}`, record.clientId, 'No client');
  updateLinkedOptions(record);
  $('#comments-panel').hidden = !id; renderComments(comments); $('#comment-body').value = ''; $('#comment-internal').checked = false;
  $('#dialog-error').textContent = ''; $('#record-dialog').showModal();
}

async function saveRecord(event) {
  event.preventDefault(); $('#dialog-error').textContent = '';
  const form = event.currentTarget, values = Object.fromEntries(new FormData(form));
  values.publicAccess = form.elements.publicAccess.checked; values.closed = form.elements.closed.checked;
  try {
    const url = state.activeRecordId ? `/api/itsm/records/${encodeURIComponent(state.activeRecordId)}` : '/api/itsm/records';
    const result = await api(url, { method:state.activeRecordId ? 'PATCH' : 'POST', body:values });
    $('#record-dialog').close(); await loadRecords(); setStatus(`${result.recordNumber || 'Record'} saved`);
  } catch (error) { $('#dialog-error').textContent = error.message; }
}

async function addComment() {
  const body = $('#comment-body').value.trim();
  if (!body || !state.activeRecordId) return;
  try {
    await api(`/api/itsm/records/${encodeURIComponent(state.activeRecordId)}/comments`, { method:'POST', body:{ body, internalOnly:$('#comment-internal').checked } });
    const { comments } = await api(`/api/itsm/records/${encodeURIComponent(state.activeRecordId)}`); renderComments(comments);
    $('#comment-body').value = ''; $('#comment-internal').checked = false; setStatus('Comment added');
  } catch (error) { $('#dialog-error').textContent = error.message; }
}

async function enter(user) {
  state.user = user; state.csrf = user.csrfToken;
  const bootstrap = await api('/api/itsm/bootstrap'); Object.assign(state, bootstrap);
  $('#identity').textContent = `${user.displayName} · ${user.role}`;
  $('#login-view').hidden = true; $('#itsm-view').hidden = false;
  await loadRecords(); connect();
}

function connect() {
  const connection = $('#connection'), stream = new EventSource('/api/events');
  stream.addEventListener('connected', () => { connection.className = 'connection online'; connection.lastChild.textContent = 'Connected'; });
  stream.addEventListener('change', event => { const detail = JSON.parse(event.data); if (String(detail.kind || '').startsWith('itsm_')) loadRecords().catch(() => {}); });
  stream.onerror = () => { connection.className = 'connection offline'; connection.lastChild.textContent = 'Reconnecting'; };
}

$('#module-nav').addEventListener('click', event => { const button = event.target.closest('[data-type]'); if (!button) return; state.type = button.dataset.type; loadRecords().catch(error => setStatus(error.message)); });
$('#records').addEventListener('click', event => { const row = event.target.closest('[data-record-id]'); if (row) showEditor(row.dataset.recordId).catch(error => setStatus(error.message)); });
$('#new-record').addEventListener('click', () => showEditor().catch(error => setStatus(error.message)));
$('#record-client').addEventListener('change', () => updateLinkedOptions());
$('#record-form').addEventListener('submit', saveRecord);
$('#add-comment').addEventListener('click', addComment);
$('#dialog-close').addEventListener('click', () => $('#record-dialog').close());
$('#dialog-cancel').addEventListener('click', () => $('#record-dialog').close());
$('#refresh').addEventListener('click', () => loadRecords().then(() => setStatus('Up to date')).catch(error => setStatus(error.message)));
$('#logout').addEventListener('click', async () => { await api('/api/auth/logout',{ method:'POST' }).catch(() => {}); location.reload(); });
let searchTimer; $('#search').addEventListener('input', () => { clearTimeout(searchTimer); searchTimer = setTimeout(() => loadRecords().catch(error => setStatus(error.message)), 250); });
$('#login-form').addEventListener('submit', async event => { event.preventDefault(); $('#login-error').textContent = ''; try { const { user } = await api('/api/auth/login',{ method:'POST',body:Object.fromEntries(new FormData(event.currentTarget)) }); await enter(user); } catch (error) { $('#login-error').textContent = error.message; } });
setInterval(() => { $('#clock').textContent = new Date().toLocaleString(); }, 1000);
window.addEventListener('focus', () => { if (state.user) loadRecords().catch(() => {}); });
api('/api/me').then(({ user }) => enter(user)).catch(() => { $('#login-view').hidden = false; });
