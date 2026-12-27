const state = { user: null, csrf: null, view: 'home', users: [], clients: [], dossiers: [], messages: [], accounts: [] };
const $ = selector => document.querySelector(selector);
const h = value => String(value ?? '').replace(/[&<>"']/g, character => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' })[character]);
const date = value => value ? new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: value.includes?.(':') ? 'short' : undefined }).format(new Date(value.replace?.(' ', 'T') || value)) : '—';
const sender = list => list?.map(item => item.name || item.address).filter(Boolean).join(', ') || 'Unknown sender';

async function api(url, options = {}) {
  const headers = { ...(options.body ? { 'content-type': 'application/json' } : {}), ...(state.csrf ? { 'x-csrf-token': state.csrf } : {}), ...options.headers };
  const response = await fetch(url, { ...options, headers, body: options.body && typeof options.body !== 'string' ? JSON.stringify(options.body) : options.body });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error || `Request failed (${response.status})`);
  return result;
}

function setStatus(message) { $('#status').textContent = message; }
function heading(title, subtitle, action = '') { return `<div class="page-head"><div><h1>${h(title)}</h1><p>${h(subtitle)}</p></div><div class="toolbar">${action}</div></div>`; }
function empty(message) { return `<div class="empty">${h(message)}</div>`; }

async function loadCore() {
  const [clients, dossiers, messages] = await Promise.all([api('/api/clients'), api('/api/dossiers'), api('/api/messages')]);
  Object.assign(state, clients, dossiers, messages);
  if (state.user.role === 'admin') {
    const [users, accounts] = await Promise.all([api('/api/users'), api('/api/mail-accounts')]);
    Object.assign(state, users, accounts);
  }
}

function renderHome() {
  $('#content').innerHTML = heading('Welcome back', `${state.user.displayName} · Your Domino workspace`) + `
    <div class="cards">
      <article class="card"><span class="muted">Open dossiers</span><p class="metric">${state.dossiers.filter(item => item.status === 'open').length}</p></article>
      <article class="card gold"><span class="muted">Archived messages</span><p class="metric">${state.messages.length}</p></article>
      <article class="card"><span class="muted">CRM clients</span><p class="metric">${state.clients.length}</p></article>
    </div>
    <div class="page-head section-head"><div><h2>Recent dossiers</h2><p>Case files updated most recently</p></div></div>
    ${dossierTable(state.dossiers.slice(0, 8))}`;
}

function dossierTable(items) {
  if (!items.length) return empty('No dossiers yet. Create the first dossier to begin organizing work.');
  return `<div class="table-wrap"><table><thead><tr><th>Reference</th><th>Title</th><th>Client</th><th>Status</th><th>Mail</th></tr></thead><tbody>${items.map(item => `<tr><td class="subject">${h(item.reference)}</td><td>${h(item.title)}</td><td>${h(item.clientName || '—')}</td><td><span class="pill">${h(item.status)}</span></td><td>${h(item.messageCount)}</td></tr>`).join('')}</tbody></table></div>`;
}

function renderDossiers() {
  $('#content').innerHTML = heading('Dossiers', 'Case files connect clients, correspondence and work.', '<button class="primary" data-action="new-dossier">New dossier</button>') + dossierTable(state.dossiers);
}

function renderClients() {
  const body = state.clients.length ? `<div class="table-wrap"><table><thead><tr><th>Code</th><th>Name</th><th>E-mail</th><th>Phone</th></tr></thead><tbody>${state.clients.map(item => `<tr><td>${h(item.code || '—')}</td><td class="subject">${h(item.name)}</td><td>${h(item.email || '—')}</td><td>${h(item.phone || '—')}</td></tr>`).join('')}</tbody></table></div>` : empty('No clients yet. Add a client and link it to dossiers.');
  $('#content').innerHTML = heading('Clients', 'Organizations and people in your CRM.', '<button class="primary" data-action="new-client">New client</button>') + body;
}

function renderMail() {
  const body = state.messages.length ? `<div class="table-wrap"><table><thead><tr><th>From</th><th>Subject</th><th>Received</th><th>Dossier</th></tr></thead><tbody>${state.messages.map(item => `<tr><td>${h(sender(item.sender))}</td><td><div class="subject">${h(item.subject || '(no subject)')}</div><div class="message-preview">${h((item.textBody || '').slice(0, 160))}</div></td><td>${h(date(item.receivedAt || item.sentAt))}</td><td><button data-action="archive-message" data-id="${h(item.id)}">Archive…</button></td></tr>`).join('')}</tbody></table></div>` : empty('No archived mail yet. An administrator can connect and synchronize an IMAP account.');
  $('#content').innerHTML = heading('Mail', 'The server-side archive of connected mailboxes.') + body;
}

function renderAdmin() {
  if (state.user.role !== 'admin') return navigate('home');
  const users = state.users.map(item => `<tr><td class="subject">${h(item.displayName)}</td><td>${h(item.username)}</td><td><span class="pill">${h(item.role)}</span></td><td>${item.active ? 'Active' : 'Disabled'}</td></tr>`).join('');
  const accounts = state.accounts.map(item => `<tr><td class="subject">${h(item.label)}</td><td>${h(item.userName)}</td><td>${h(item.emailAddress)}</td><td>${item.lastError ? `<span class="error">${h(item.lastError)}</span>` : h(date(item.lastSyncAt))}</td><td><button data-action="sync-account" data-id="${h(item.id)}">Sync</button> <button data-action="test-account" data-id="${h(item.id)}">Test</button></td></tr>`).join('');
  $('#content').innerHTML = heading('Administration', 'Manage local users and their external mail accounts.', '<button data-action="new-user">New user</button><button class="primary" data-action="new-account">Connect mail</button>') + `
    <h2>Users</h2><div class="table-wrap"><table><thead><tr><th>Name</th><th>Username</th><th>Role</th><th>State</th></tr></thead><tbody>${users}</tbody></table></div>
    <div class="page-head section-head"><div><h2>Mail accounts</h2><p>IMAP archive and SMTP connection settings</p></div></div>
    ${accounts ? `<div class="table-wrap"><table><thead><tr><th>Account</th><th>User</th><th>Address</th><th>Last sync</th><th>Actions</th></tr></thead><tbody>${accounts}</tbody></table></div>` : empty('No external mail accounts connected.')}`;
}

const renderers = { home: renderHome, mail: renderMail, dossiers: renderDossiers, clients: renderClients, admin: renderAdmin };
function navigate(view) {
  state.view = view;
  document.querySelectorAll('.rail button').forEach(button => button.classList.toggle('active', button.dataset.view === view));
  renderers[view]();
  $('#content').focus();
}

const field = ({ name, label, type = 'text', value = '', required = true, options }) => `<label>${h(label)}${options ? `<select name="${h(name)}" ${required ? 'required' : ''}>${options.map(option => `<option value="${h(option.value)}">${h(option.label)}</option>`).join('')}</select>` : type === 'textarea' ? `<textarea name="${h(name)}" ${required ? 'required' : ''}>${h(value)}</textarea>` : `<input name="${h(name)}" type="${h(type)}" value="${h(value)}" ${required ? 'required' : ''}>`}</label>`;

function showModal(title, fields, submit) {
  $('#modal-title').textContent = title;
  $('#modal-fields').innerHTML = fields;
  $('#modal-error').textContent = '';
  const modal = $('#modal'), form = $('#modal-form');
  const handler = async event => {
    event.preventDefault();
    if (event.submitter?.value === 'cancel') { modal.close(); return; }
    $('#modal-submit').disabled = true;
    try { await submit(Object.fromEntries(new FormData(form))); modal.close(); await loadCore(); navigate(state.view); setStatus(`${title} saved`); }
    catch (error) { $('#modal-error').textContent = error.message; }
    finally { $('#modal-submit').disabled = false; }
  };
  form.onsubmit = handler;
  modal.showModal();
}

function action(name, id) {
  if (name === 'new-client') showModal('New client', field({ name:'name',label:'Name' }) + `<div class="two-col">${field({ name:'code',label:'Client code',required:false })}${field({ name:'email',label:'E-mail',type:'email',required:false })}${field({ name:'phone',label:'Phone',required:false })}</div>` + field({ name:'address',label:'Address',type:'textarea',required:false }) + field({ name:'notes',label:'Notes',type:'textarea',required:false }), data => api('/api/clients', { method:'POST', body:data }));
  if (name === 'new-dossier') showModal('New dossier', `<div class="two-col">${field({ name:'reference',label:'Reference' })}${field({ name:'openedAt',label:'Opened on',type:'date',value:new Date().toISOString().slice(0,10) })}</div>` + field({ name:'title',label:'Title' }) + field({ name:'clientId',label:'Client',required:false,options:[{value:'',label:'No client'},...state.clients.map(item => ({ value:item.id,label:item.name }))] }) + field({ name:'description',label:'Description',type:'textarea',required:false }), data => api('/api/dossiers', { method:'POST', body:data }));
  if (name === 'new-user') showModal('New user', `<div class="two-col">${field({ name:'displayName',label:'Display name' })}${field({ name:'username',label:'Username' })}</div>` + field({ name:'role',label:'Role',options:[{value:'user',label:'User'},{value:'admin',label:'Administrator'}] }) + field({ name:'password',label:'Temporary password',type:'password' }), data => api('/api/users', { method:'POST', body:data }));
  if (name === 'new-account') showModal('Connect mail account', field({ name:'userId',label:'Domino user',options:state.users.map(item => ({value:item.id,label:item.displayName})) }) + `<div class="two-col">${field({ name:'label',label:'Label',value:'Work mail' })}${field({ name:'emailAddress',label:'E-mail',type:'email' })}${field({ name:'username',label:'Mail username' })}${field({ name:'password',label:'Mail password',type:'password' })}${field({ name:'imapHost',label:'IMAP host' })}${field({ name:'imapPort',label:'IMAP port',type:'number',value:'993' })}${field({ name:'smtpHost',label:'SMTP host' })}${field({ name:'smtpPort',label:'SMTP port',type:'number',value:'465' })}</div>`, data => api('/api/mail-accounts', { method:'POST', body:{...data,imapSecure:true,smtpSecure:true} }));
  if (name === 'archive-message') showModal('Archive in dossier', field({ name:'dossierId',label:'Dossier',options:state.dossiers.map(item => ({value:item.id,label:`${item.reference} — ${item.title}`})) }), data => api(`/api/dossiers/${encodeURIComponent(data.dossierId)}/messages/${encodeURIComponent(id)}`, { method:'POST' }));
  if (name === 'sync-account' || name === 'test-account') {
    setStatus(name === 'sync-account' ? 'Synchronizing mailbox…' : 'Testing mail servers…');
    api(`/api/mail-accounts/${encodeURIComponent(id)}/${name === 'sync-account' ? 'sync' : 'test'}`, { method:'POST' }).then(async () => { await loadCore(); navigate('admin'); setStatus(name === 'sync-account' ? 'Mailbox synchronized' : 'Connection successful'); }).catch(error => setStatus(error.message));
  }
}

document.addEventListener('click', event => {
  const navigation = event.target.closest('[data-view]');
  if (navigation) navigate(navigation.dataset.view);
  const control = event.target.closest('[data-action]');
  if (control) action(control.dataset.action, control.dataset.id);
});

$('#login-form').addEventListener('submit', async event => {
  event.preventDefault(); $('#login-error').textContent = '';
  try {
    const credentials = Object.fromEntries(new FormData(event.currentTarget));
    const { user } = await api('/api/auth/login', { method:'POST', body:credentials });
    await enter(user);
  } catch (error) { $('#login-error').textContent = error.message; }
});
$('#logout').addEventListener('click', async () => { await api('/api/auth/logout', { method:'POST' }).catch(() => {}); location.reload(); });

async function enter(user) {
  state.user = user; state.csrf = user.csrfToken;
  await loadCore();
  $('#login-view').hidden = true; $('#app-view').hidden = false;
  $('#identity').textContent = `${user.displayName} · ${user.role}`;
  document.querySelectorAll('.admin-only').forEach(item => item.hidden = user.role !== 'admin');
  navigate('home');
}

setInterval(() => { $('#clock').textContent = new Date().toLocaleString(); }, 1000);
api('/api/me').then(({ user }) => enter(user)).catch(() => { $('#login-view').hidden = false; });

