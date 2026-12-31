import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { AsyncLocalStorage } from 'node:async_hooks';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Fastify from 'fastify';
import cookie from '@fastify/cookie';
import formbody from '@fastify/formbody';
import multipart from '@fastify/multipart';
import fastifyStatic from '@fastify/static';
import { simpleParser } from 'mailparser';
import JSZip from 'jszip';
import fs from 'node:fs/promises';
import { authService } from './auth.js';
import { audit as persistAudit, transaction } from './db.js';
import { createBlankDocument, documentTypes } from './documents.js';
import { convertDocumentToPdf, pdfConvertibleExtensions } from './document-pdf.js';
import { fillOfficeTemplate } from './document-template.js';
import { createKvkService, validateKvkNumber } from './kvk.js';
import { encryptSecret, hashPassword, normalizeUsername, validatePassword, verifyPassword } from './security.js';
import { mailService } from './mail.js';
import { sanitizeMailHtml, textFromMailHtml } from './mail-content.js';
import { formatItsmRecordNumber, itsmNumberPeriod, itsmNumberPrefix } from './itsm-numbering.js';
import { executeReport, normalizeReportDefinition, publicReportCatalog } from './reporting.js';
import { dossierNumberPeriod, formatDossierNumber } from './dossier-numbering.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../public');
const required = (value, label, max = 255) => {
  const clean = String(value || '').trim();
  if (!clean || clean.length > max) throw Object.assign(new Error(`${label} is required and must be at most ${max} characters.`), { statusCode: 400 });
  return clean;
};
const optional = (value, label, max = 255) => {
  const clean = String(value ?? '').trim();
  if (clean.length > max) throw Object.assign(new Error(`${label} must be at most ${max} characters.`), { statusCode: 400 });
  return clean || null;
};
const nonNegativeAmount = (value, label) => {
  const number = Number(value);
  if (!Number.isFinite(number) || number < 0 || number > 9999999999999.99) throw Object.assign(new Error(`${label} must be a non-negative amount.`), { statusCode:400 });
  return number.toFixed(2);
};
const budgetMinutes = value => {
  const hours = Number(value);
  if (!Number.isFinite(hours) || hours < 0 || hours > 1000000) throw Object.assign(new Error('Time budget must be between 0 and 1,000,000 hours.'), { statusCode:400 });
  return Math.round(hours * 60);
};
const dateOnly = (value, label, requiredValue = true) => {
  const clean = String(value ?? '').trim();
  if (!clean && !requiredValue) return null;
  const parsed = Date.parse(`${clean}T00:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(clean) || Number.isNaN(parsed) || new Date(parsed).toISOString().slice(0, 10) !== clean) {
    throw Object.assign(new Error(`${label} must be a valid date.`), { statusCode: 400 });
  }
  return clean;
};
const port = value => {
  const number = Number(value);
  if (!Number.isInteger(number) || number < 1 || number > 65535) throw Object.assign(new Error('Port must be between 1 and 65535.'), { statusCode: 400 });
  return number;
};
const email = value => {
  const clean = required(value, 'E-mail address', 320);
  if (!/^[^\s@]+@[^\s@]+$/.test(clean)) throw Object.assign(new Error('Use a valid e-mail address.'), { statusCode: 400 });
  return clean;
};
const normalizedInstanceKey = value => {
  const clean = String(value || '').trim().toUpperCase();
  if (!/^[A-Z0-9][A-Z0-9_-]{1,63}$/.test(clean)) throw Object.assign(new Error('Instance key must be 2–64 letters, numbers, underscores or dashes.'), { statusCode:400 });
  return clean;
};
const emailList = (value, label, requiredList = false) => {
  const values = String(value || '').split(/[;,]/).map(item => item.trim()).filter(Boolean);
  if (requiredList && !values.length) throw Object.assign(new Error(`${label} is required.`), { statusCode: 400 });
  if (values.length > 100) throw Object.assign(new Error(`${label} may contain at most 100 addresses.`), { statusCode: 400 });
  return values.map(item => email(item));
};
const plainMessageBody = row => row.textBody || textFromMailHtml(row.htmlBody);
const jsonValue = (value, fallback = []) => {
  if (value == null) return fallback;
  if (typeof value === 'string' || Buffer.isBuffer(value)) {
    try { return JSON.parse(value.toString()); } catch { return fallback; }
  }
  return value;
};
const categoryTypes = new Set(['email', 'document', 'dossier', 'client']);
const categoryColors = new Set(['blue', 'green', 'gold', 'red', 'purple', 'gray']);
const dossierCustomFieldTypes = new Set(['text', 'number', 'date', 'boolean']);
const mailboxAssignmentSql = alias => `EXISTS (SELECT 1 FROM mail_account_users mau WHERE mau.account_id=${alias}.id AND mau.user_id=?)`;
const itsmRecordTypes = new Set(['incident', 'change', 'change_activity', 'problem', 'event', 'operation', 'ubm', 'knowledge', 'news']);
const itsmConfigurationTypes = new Set(['status','priority','impact','urgency','category','subcategory','template','mail_rule','imap_rule','asset_type','connection_type','asset_configuration_template','supplier','building','setting']);
const sqlDateTime = value => {
  const parsed = new Date(value);
  if (Number.isNaN(parsed.valueOf())) throw Object.assign(new Error('Use a valid date and time.'), { statusCode: 400 });
  return parsed.toISOString().slice(0, 23).replace('T', ' ');
};

export async function buildApp({ db, config }) {
  const app = Fastify({
    https: config.https || undefined,
    trustProxy: config.trustProxy,
    logger: { level: process.env.LOG_LEVEL || 'info', redact: ['req.headers.cookie', 'req.headers.authorization', 'req.headers.apikey', 'body.password'] },
    bodyLimit: 2 * 1024 * 1024
  });
  app.addContentTypeParser('application/octet-stream', { parseAs: 'buffer' }, (_request, body, done) => done(null, body));
  await app.register(cookie);
  await app.register(formbody);
  await app.register(multipart, { limits: { files: 1, fileSize: 10 * 1024 * 1024 } });
  await app.register(fastifyStatic, { root, prefix: '/', wildcard: false });
  const auth = authService(db, config);
  const kvk = createKvkService(config);
  const instanceContext = new AsyncLocalStorage();
  const audit = (database, actorId, action, entityType, entityId, details) => persistAudit(database,actorId,action,entityType,entityId,details,instanceContext.getStore());
  const eventClients = new Map();
  const sendEvent = (client, data) => {
    const message = `event: change\ndata: ${JSON.stringify({ ...data, at: new Date().toISOString() })}\n\n`;
    if (!client.destroyed && !client.writableEnded) client.write(message);
    else eventClients.delete(client);
  };
  const broadcast = data => {
    data = { ...data,instanceId:data.instanceId || instanceContext.getStore() };
    for (const [client, membership] of eventClients) {
      if (!data.instanceId || membership.instanceId === data.instanceId) sendEvent(client, data);
    }
  };
  const broadcastDossier = async (dossierId, data) => {
    const [rows] = await db.execute('SELECT instance_id AS instanceId,is_private AS private,primary_worker_id AS primaryWorkerId,secondary_worker_id AS secondaryWorkerId FROM dossiers WHERE id=?', [dossierId]);
    const dossier = rows[0];
    if (!dossier || !dossier.private) return broadcast({ ...data,instanceId:dossier?.instanceId });
    const workers = new Set([dossier.primaryWorkerId, dossier.secondaryWorkerId].filter(Boolean));
    for (const [client, membership] of eventClients) {
      if (membership.instanceId === dossier.instanceId && workers.has(membership.userId)) sendEvent(client, { ...data,instanceId:dossier.instanceId });
    }
  };
  const broadcastCategorizedEntity = async (type, entityId, data) => {
    if (type === 'dossier') return broadcastDossier(entityId, data);
    if (type === 'document') {
      const [rows] = await db.execute('SELECT dossier_id AS dossierId FROM dossier_documents WHERE id=?', [entityId]);
      if (rows[0]) return broadcastDossier(rows[0].dossierId, data);
    }
    broadcast(data);
  };
  const mail = mailService(db, config, app.log, broadcast);
  const user = { preHandler:async request => { await auth.requireUser(request); instanceContext.enterWith(request.user.instanceId); } };
  const admin = { preHandler:async request => { await auth.requireAdmin(request); instanceContext.enterWith(request.user.instanceId); } };
  const portalCookie='domino_itsm_portal';
  const portalCookieOptions={httpOnly:true,sameSite:'strict',secure:config.cookieSecure,path:'/',maxAge:Math.max(1,config.sessionHours)*3600};
  const portalLoginFailures=new Map(),portalResetRequests=new Map();
  const rateEntry=(store,key,windowMs)=>{const now=Date.now(),current=store.get(key);if(!current||current.until<=now){const fresh={count:0,until:now+windowMs};store.set(key,fresh);return fresh}return current};
  const portalSession = async request => {
    const raw=request.cookies[portalCookie];if(!raw)throw Object.assign(new Error('Portal sign-in required.'),{statusCode:401});
    const tokenHash=createHash('sha256').update(raw).digest('hex');
    const[rows]=await db.execute(`SELECT s.instance_id AS instanceId,s.contact_id AS id,s.csrf_token AS csrfToken,cc.client_id AS clientId,
      cc.name,cc.email,cc.phone,cc.preferred_language AS preferredLanguage,cc.itsm_portal_manager AS manager,
      cc.itsm_portal_infra_shop AS infraShop,c.name AS clientName,i.instance_key AS instanceKey,i.name AS instanceName
      FROM itsm_portal_sessions s JOIN client_contacts cc ON cc.id=s.contact_id JOIN clients c ON c.id=cc.client_id
      JOIN instances i ON i.id=s.instance_id WHERE s.token_hash=? AND s.expires_at>UTC_TIMESTAMP(6)
      AND cc.itsm_portal_enabled=TRUE AND c.instance_id=s.instance_id AND i.active=TRUE`,[tokenHash]);
    if(!rows[0])throw Object.assign(new Error('Portal session expired.'),{statusCode:401});
    request.portal={...rows[0],manager:Boolean(rows[0].manager),infraShop:Boolean(rows[0].infraShop)};instanceContext.enterWith(rows[0].instanceId);
    if(!['GET','HEAD','OPTIONS'].includes(request.method)&&request.headers['x-csrf-token']!==rows[0].csrfToken)throw Object.assign(new Error('Invalid portal security token.'),{statusCode:403});
  };
  const portalUser={preHandler:portalSession};
  const portalRecordAccess=async(id,portal)=>{const values=[id,portal.instanceId,portal.clientId,portal.id],manager=portal.manager;
    const[rows]=await db.execute(`SELECT r.id,r.record_type AS recordType,r.record_number AS recordNumber,r.title,r.description,r.status,r.priority,r.impact,r.urgency,
      r.client_id AS clientId,r.contact_id AS contactId,r.closed,r.fields_json AS fields,r.created_at AS createdAt,r.updated_at AS updatedAt
      FROM itsm_records r WHERE r.id=? AND r.instance_id=? AND r.public_access=TRUE AND r.client_id=? AND (r.contact_id=?${manager?' OR r.contact_id IS NOT NULL':''})`,values);
    if(!rows[0])throw Object.assign(new Error('Portal item not found.'),{statusCode:404});return{...rows[0],fields:jsonValue(rows[0].fields,{})};};
  const portalDossierAccess=async(id,portal)=>{const[rows]=await db.execute(`SELECT d.id,d.reference,d.title,d.status,d.description,d.opened_at AS openedAt,d.closed_at AS closedAt,d.updated_at AS updatedAt
    FROM dossiers d WHERE d.id=? AND d.instance_id=? AND d.client_id=? AND d.portal_access=TRUE AND d.is_private=FALSE`,[id,portal.instanceId,portal.clientId]);
    if(!rows[0])throw Object.assign(new Error('Portal dossier not found.'),{statusCode:404});return rows[0];};
  const portalActor=async instanceId=>{const[rows]=await db.execute(`SELECT u.id FROM users u JOIN instance_members im ON im.user_id=u.id
    WHERE im.instance_id=? AND u.active=TRUE ORDER BY (im.role='admin') DESC,u.created_at LIMIT 1`,[instanceId]);
    if(!rows[0])throw Object.assign(new Error('This instance has no active portal service user.'),{statusCode:503});return rows[0].id;};
  const dossierWorkers = async (body, requestUser) => {
    const primaryWorkerId = optional(body.primaryWorkerId, 'Primary worker ID', 36);
    const secondaryWorkerId = optional(body.secondaryWorkerId, 'Secondary worker ID', 36);
    if (primaryWorkerId && primaryWorkerId === secondaryWorkerId) throw Object.assign(new Error('Primary and secondary worker must be different users.'), { statusCode: 400 });
    const workerIds = [primaryWorkerId, secondaryWorkerId].filter(Boolean);
    if (workerIds.length) {
      const placeholders = workerIds.map(() => '?').join(',');
      const [workers] = await db.execute(`SELECT u.id FROM users u JOIN instance_members im ON im.user_id=u.id WHERE u.active=TRUE AND im.instance_id=? AND u.id IN (${placeholders})`, [requestUser.instanceId, ...workerIds]);
      if (workers.length !== workerIds.length) throw Object.assign(new Error('Choose active Themis users as dossier workers.'), { statusCode: 400 });
    }
    return { primaryWorkerId, secondaryWorkerId };
  };
  const nextDossierReference = async (connection, instanceId, openedAt) => {
    const period=dossierNumberPeriod(openedAt);
    await connection.execute('INSERT IGNORE INTO dossier_number_sequences (instance_id,`period`,`last_value`) VALUES (?,?,0)',[instanceId,period]);
    const[rows]=await connection.execute('SELECT `last_value` AS lastValue FROM dossier_number_sequences WHERE instance_id=? AND `period`=? FOR UPDATE',[instanceId,period]);
    const nextValue=Number(rows[0]?.lastValue||0)+1;
    if(nextValue>9999)throw Object.assign(new Error(`Dossier number capacity for ${period} has been exhausted.`),{statusCode:409});
    await connection.execute('UPDATE dossier_number_sequences SET `last_value`=? WHERE instance_id=? AND `period`=?',[nextValue,instanceId,period]);
    return formatDossierNumber(period,nextValue);
  };
  const nextCommercialNumber = async (connection,instanceId,documentType,issueDate) => {
    const numberYear=Number(String(issueDate).slice(0,4)),prefix=documentType==='quote'?'Q':'INV';
    await connection.execute('INSERT IGNORE INTO commercial_number_sequences (instance_id,document_type,number_year,`last_value`) VALUES (?,?,?,0)',[instanceId,documentType,numberYear]);
    const[rows]=await connection.execute('SELECT `last_value` AS lastValue FROM commercial_number_sequences WHERE instance_id=? AND document_type=? AND number_year=? FOR UPDATE',[instanceId,documentType,numberYear]);
    const nextValue=Number(rows[0]?.lastValue||0)+1;
    if(nextValue>999999)throw Object.assign(new Error(`${documentType} number capacity for ${numberYear} has been exhausted.`),{statusCode:409});
    await connection.execute('UPDATE commercial_number_sequences SET `last_value`=? WHERE instance_id=? AND document_type=? AND number_year=?',[nextValue,instanceId,documentType,numberYear]);
    return `${prefix}-${numberYear}-${String(nextValue).padStart(4,'0')}`;
  };
  const defaultDossierLifecycle = async (connection,instanceId) => {
    const definitions=[
      ['open','Open','Work can be performed on the dossier.','blue','active',1,false,false,10],
      ['on_hold','On hold','Work is temporarily waiting.','gold','waiting',null,false,false,20],
      ['closed','Closed','The dossier has been completed.','green','completed',null,true,false,30],
      ['archived','Archived','The dossier is retained as an archived record.','gray','archived',null,true,true,40]
    ],ids={};
    for(const [key,name,description,color,phase,initial,closed,archived,order] of definitions){const id=randomUUID();ids[key]=id;await connection.execute('INSERT INTO dossier_statuses (id,instance_id,status_key,name,description,color,lifecycle_phase,initial_marker,is_closed,is_archived,sort_order) VALUES (?,?,?,?,?,?,?,?,?,?,?)',[id,instanceId,key,name,description,color,phase,initial,closed,archived,order]);}
    for(const [from,to] of [['open','on_hold'],['open','closed'],['on_hold','open'],['on_hold','closed'],['closed','open'],['closed','archived'],['archived','open']])await connection.execute('INSERT INTO dossier_status_transitions (from_status_id,to_status_id) VALUES (?,?)',[ids[from],ids[to]]);
  };
  const defaultDossierPartyRoles = async (connection,instanceId) => {
    for(const [name,description,color,sortOrder] of [['Other party','A person or organization involved in the dossier.','blue',10],['Representative','A legal or authorized representative.','purple',20],['Expert','An adviser or subject-matter expert.','gold',30],['Witness','A witness or other information provider.','green',40]]) {
      await connection.execute('INSERT INTO dossier_party_roles (id,instance_id,name,description,color,sort_order) VALUES (?,?,?,?,?,?)',[randomUUID(),instanceId,name,description,color,sortOrder]);
    }
  };
  const dossierPartyRoleValues = body => {
    const name=required(body?.name,'Role name',100),description=optional(body?.description,'Description',500),colors=new Set(['blue','green','gold','red','purple','gray']);
    const color=colors.has(body?.color)?body.color:'blue',sortOrder=Number(body?.sortOrder||0);
    if(!Number.isInteger(sortOrder)||sortOrder < -10000||sortOrder > 10000)throw Object.assign(new Error('Sort order must be a whole number between -10,000 and 10,000.'),{statusCode:400});
    return{name,description,color,active:body?.active!==false,sortOrder};
  };
  const dossierStatusValues = body => {
    const name=required(body?.name,'Status name',100),description=optional(body?.description,'Description',500);
    const colors=new Set(['blue','green','gold','red','purple','gray']),phases=new Set(['intake','active','waiting','completed','archived']);
    const color=colors.has(body?.color)?body.color:'blue',lifecyclePhase=phases.has(body?.lifecyclePhase)?body.lifecyclePhase:'active';
    const sortOrder=Number(body?.sortOrder||0);if(!Number.isInteger(sortOrder)||sortOrder < -10000 || sortOrder > 10000)throw Object.assign(new Error('Sort order must be a whole number between -10,000 and 10,000.'),{statusCode:400});
    const values={name,description,color,lifecyclePhase,initial:body?.initial===true,closed:body?.closed===true,archived:body?.archived===true,active:body?.active!==false,sortOrder};
    if(values.initial&&!values.active)throw Object.assign(new Error('The initial dossier status must remain active.'),{statusCode:400});
    if(values.archived&&!values.closed)throw Object.assign(new Error('An archived dossier status must also be a closed status.'),{statusCode:400});
    return values;
  };
  const validateDossierCustomValues = async (suppliedValue, requestUser) => {
    const supplied = suppliedValue && typeof suppliedValue === 'object' && !Array.isArray(suppliedValue) ? suppliedValue : {};
    const [fields] = await db.execute('SELECT id,name,field_type AS fieldType,is_required AS required FROM dossier_custom_fields WHERE instance_id=? AND active=TRUE ORDER BY sort_order,name', [requestUser.instanceId]);
    const known = new Set(fields.map(field => field.id));
    if (Object.keys(supplied).some(id => !known.has(id))) throw Object.assign(new Error('One or more custom fields are no longer available.'), { statusCode: 400 });
    return fields.map(field => {
      const raw = supplied[field.id];
      let value = raw == null ? '' : String(raw).trim();
      if (!value) {
        if (field.required) throw Object.assign(new Error(`${field.name} is required.`), { statusCode: 400 });
        return { fieldId: field.id, value: null };
      }
      if (field.fieldType === 'text') value = optional(value, field.name, 65535);
      else if (field.fieldType === 'number') {
        const number = Number(value);
        if (!Number.isFinite(number)) throw Object.assign(new Error(`${field.name} must be a valid number.`), { statusCode: 400 });
        value = String(number);
      } else if (field.fieldType === 'date') value = dateOnly(value, field.name);
      else if (field.fieldType === 'boolean') {
        if (raw === true || value === 'true') value = 'true';
        else if (raw === false || value === 'false') value = 'false';
        else throw Object.assign(new Error(`${field.name} must be Yes or No.`), { statusCode: 400 });
      }
      return { fieldId: field.id, value };
    });
  };
  const saveDossierCustomValues = async (executor, dossierId, values, userId) => {
    for (const item of values) {
      if (item.value == null) await executor.execute('DELETE FROM dossier_custom_values WHERE dossier_id=? AND field_id=?', [dossierId, item.fieldId]);
      else await executor.execute(`INSERT INTO dossier_custom_values (dossier_id,field_id,value_text,updated_by) VALUES (?,?,?,?)
        ON DUPLICATE KEY UPDATE value_text=VALUES(value_text),updated_by=VALUES(updated_by)`, [dossierId, item.fieldId, item.value, userId]);
    }
  };
  const dossierAccess = async (id, requestUser, executor = db) => {
    const [rows] = await executor.execute('SELECT id,client_id AS clientId,is_private AS private,primary_worker_id AS primaryWorkerId,secondary_worker_id AS secondaryWorkerId FROM dossiers WHERE id=? AND instance_id=? AND (is_private=FALSE OR primary_worker_id=? OR secondary_worker_id=?)', [id, requestUser.instanceId, requestUser.id, requestUser.id]);
    return rows[0] || null;
  };
  const requireDossierAccess = async (id, requestUser, executor = db) => {
    const dossier = await dossierAccess(id, requestUser, executor);
    if (!dossier) throw Object.assign(new Error('Dossier not found.'), { statusCode: 404 });
    return dossier;
  };
  const calendarEntryAccess = async (id, requestUser, requireEdit = false, executor = db) => {
    const [rows] = await executor.execute(`SELECT ce.id,ce.owner_user_id AS ownerUserId,ce.dossier_id AS dossierId,cs.permission
      FROM calendar_entries ce
      LEFT JOIN calendar_shares cs ON cs.instance_id=ce.instance_id AND cs.owner_user_id=ce.owner_user_id AND cs.shared_with_user_id=?
      LEFT JOIN dossiers d ON d.id=ce.dossier_id
      WHERE ce.id=? AND ce.instance_id=?
        AND (ce.owner_user_id=? OR cs.permission${requireEdit ? "='edit'" : ' IS NOT NULL'})
        AND (ce.dossier_id IS NULL OR d.is_private=FALSE OR d.primary_worker_id=? OR d.secondary_worker_id=?)`,
      [requestUser.id,id,requestUser.instanceId,requestUser.id,requestUser.id,requestUser.id]);
    if (!rows[0]) throw Object.assign(new Error('Calendar entry not found or unavailable.'), { statusCode:404 });
    return rows[0];
  };
  const calendarValues = async (body, requestUser) => {
    const entryType = body?.entryType === 'reminder' ? 'reminder' : body?.entryType === 'appointment' ? 'appointment' : null;
    if (!entryType) throw Object.assign(new Error('Choose an appointment or reminder.'), { statusCode:400 });
    const title = required(body?.title, 'Title', 240), description = optional(body?.description, 'Description', 65535), location = optional(body?.location, 'Location', 500);
    const startsAt = sqlDateTime(body?.startsAt), endsAt = body?.endsAt ? sqlDateTime(body.endsAt) : null;
    if (entryType === 'appointment' && !endsAt) throw Object.assign(new Error('Appointments require an end date and time.'), { statusCode:400 });
    if (endsAt && new Date(`${endsAt.replace(' ', 'T')}Z`) <= new Date(`${startsAt.replace(' ', 'T')}Z`)) throw Object.assign(new Error('The end must be after the start.'), { statusCode:400 });
    const allDay = body?.allDay === true || body?.allDay === 'true';
    const reminderMinutes = body?.reminderMinutes === '' || body?.reminderMinutes == null ? null : Number(body.reminderMinutes);
    if (reminderMinutes != null && (!Number.isInteger(reminderMinutes) || reminderMinutes < 0 || reminderMinutes > 525600)) throw Object.assign(new Error('Reminder lead time must be between 0 and 525,600 minutes.'), { statusCode:400 });
    const dossierId = optional(body?.dossierId, 'Dossier ID', 36);
    if (dossierId) await requireDossierAccess(dossierId, requestUser);
    return { entryType,title,description,location,startsAt,endsAt,allDay,reminderMinutes,dossierId };
  };
  const documentFolder = async (dossierId, folderId, executor = db) => {
    if (!folderId) return null;
    const [rows] = await executor.execute('SELECT id,dossier_id AS dossierId,parent_id AS parentId,name FROM dossier_document_folders WHERE id=? AND dossier_id=?', [folderId, dossierId]);
    if (!rows[0]) throw Object.assign(new Error('Document folder not found.'), { statusCode: 404 });
    return rows[0];
  };
  const mailboxPrivacySql = messageAlias => `NOT EXISTS (
    SELECT 1 FROM dossier_mail_folders pdf
    JOIN dossiers pd ON pd.id=pdf.dossier_id
    LEFT JOIN mail_folders pmf ON pmf.account_id=pdf.account_id AND pmf.path=pdf.folder_path
    WHERE pdf.account_id=${messageAlias}.account_id AND pd.is_private=TRUE
      AND (pd.primary_worker_id IS NULL OR pd.primary_worker_id<>?)
      AND (pd.secondary_worker_id IS NULL OR pd.secondary_worker_id<>?)
      AND (${messageAlias}.mailbox=pdf.folder_path OR LEFT(${messageAlias}.mailbox,CHAR_LENGTH(pdf.folder_path)+CHAR_LENGTH(COALESCE(NULLIF(pmf.delimiter,''),'/')))=CONCAT(pdf.folder_path,COALESCE(NULLIF(pmf.delimiter,''),'/')))
  )`;

  app.setErrorHandler((error, request, reply) => {
    request.log[error.statusCode && error.statusCode < 500 ? 'info' : 'error']({ err: error }, 'Request failed');
    reply.code(error.statusCode || 500).send({ error: error.statusCode && error.statusCode < 500 ? error.message : 'Internal server error.' });
  });

  app.addHook('onRequest', async (request, reply) => {
    if (config.production && request.protocol !== 'https') {
      return reply.code(426).send({ error: 'HTTPS is required.' });
    }
  });

  app.addHook('onSend', async (request, reply, payload) => {
    reply.header('content-security-policy', "default-src 'self'; connect-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");
    reply.header('permissions-policy', 'camera=(), microphone=(), geolocation=(), payment=(), usb=()');
    reply.header('referrer-policy', 'no-referrer');
    reply.header('cross-origin-opener-policy', 'same-origin');
    reply.header('cross-origin-resource-policy', 'same-origin');
    reply.header('x-content-type-options', 'nosniff');
    reply.header('x-frame-options', 'DENY');
    if (request.protocol === 'https') reply.header('strict-transport-security', 'max-age=31536000; includeSubDomains');
    if (request.url.startsWith('/api/') || request.url === '/login' || request.url.startsWith('/itsm.') || request.url.startsWith('/portal')) reply.header('cache-control', 'no-store');
    return payload;
  });

  app.get('/api/health', async () => ({ status: 'ok' }));
  app.post('/api/auth/login', async (request, reply) => ({ user: await auth.login(normalizeUsername(request.body?.username), String(request.body?.password || ''), reply, `${request.ip}:${String(request.body?.username || '').toLowerCase()}`) }));
  app.post('/api/auth/logout', user, async (request, reply) => { await auth.logout(request, reply); return { ok: true }; });
  app.post('/api/auth/instance', user, async request => ({ user:await auth.switchInstance(request, required(request.body?.instanceId, 'Instance', 36)) }));
  app.get('/api/me', user, async request => ({ user: request.user }));
  app.get('/api/events', user, async (request, reply) => {
    reply.hijack();
    reply.raw.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache, no-transform',
      'connection': 'keep-alive',
      'x-accel-buffering': 'no'
    });
    reply.raw.setTimeout(0);
    eventClients.set(reply.raw, { userId:request.user.id,instanceId:request.user.instanceId });
    reply.raw.write(`event: connected\ndata: ${JSON.stringify({ at: new Date().toISOString() })}\n\n`);
    const heartbeat = setInterval(() => {
      if (!reply.raw.destroyed && !reply.raw.writableEnded) reply.raw.write(`: heartbeat ${Date.now()}\n\n`);
    }, 20000);
    heartbeat.unref();
    request.raw.once('close', () => { clearInterval(heartbeat); eventClients.delete(reply.raw); });
  });

  app.post('/api/portal/auth/login', async (request,reply) => {
    const body=request.body||{},address=email(body.email).toLowerCase(),instanceKey=String(body.instanceKey||'DEFAULT').trim().toUpperCase();
    const rateKey=`${request.ip}:${instanceKey}:${address}`,limit=rateEntry(portalLoginFailures,rateKey,15*60*1000);if(limit.count>=8)throw Object.assign(new Error('Too many sign-in attempts. Try again later.'),{statusCode:429});
    const[rows]=await db.execute(`SELECT cc.id,cc.itsm_portal_password_hash AS passwordHash,c.instance_id AS instanceId
      FROM client_contacts cc JOIN clients c ON c.id=cc.client_id JOIN instances i ON i.id=c.instance_id
      WHERE LOWER(cc.email)=? AND cc.itsm_portal_enabled=TRUE AND i.instance_key=? AND i.active=TRUE LIMIT 1`,[address,instanceKey]);
    const contact=rows[0];if(!contact?.passwordHash||!await verifyPassword(contact.passwordHash,String(body.password||''))){limit.count+=1;throw Object.assign(new Error('Invalid portal e-mail address or password.'),{statusCode:401});}portalLoginFailures.delete(rateKey);
    const token=randomBytes(32).toString('base64url'),tokenHash=createHash('sha256').update(token).digest('hex'),csrfToken=randomBytes(24).toString('base64url');
    await db.execute('DELETE FROM itsm_portal_sessions WHERE expires_at<=UTC_TIMESTAMP(6)');
    await db.execute('INSERT INTO itsm_portal_sessions (token_hash,instance_id,contact_id,csrf_token,expires_at) VALUES (?,?,?,?,DATE_ADD(UTC_TIMESTAMP(6),INTERVAL ? HOUR))',[tokenHash,contact.instanceId,contact.id,csrfToken,Math.max(1,config.sessionHours)]);
    reply.setCookie(portalCookie,token,portalCookieOptions);return{ok:true};
  });
  app.post('/api/portal/auth/logout',portalUser,async(request,reply)=>{const raw=request.cookies[portalCookie];if(raw)await db.execute('DELETE FROM itsm_portal_sessions WHERE token_hash=?',[createHash('sha256').update(raw).digest('hex')]);reply.clearCookie(portalCookie,{path:'/'});return{ok:true};});
  app.post('/api/portal/auth/forgot-password',async request=>{const address=String(request.body?.email||'').trim().toLowerCase(),instanceKey=String(request.body?.instanceKey||'DEFAULT').trim().toUpperCase();if(!address)return{ok:true};
    const resetLimit=rateEntry(portalResetRequests,`${request.ip}:${instanceKey}:${address}`,15*60*1000);if(resetLimit.count>=3)return{ok:true};resetLimit.count+=1;
    const[contacts]=await db.execute(`SELECT cc.id,cc.name,c.instance_id AS instanceId FROM client_contacts cc JOIN clients c ON c.id=cc.client_id JOIN instances i ON i.id=c.instance_id WHERE LOWER(cc.email)=? AND cc.itsm_portal_enabled=TRUE AND i.instance_key=? AND i.active=TRUE LIMIT 1`,[address,instanceKey]);
    const contact=contacts[0];if(contact){const raw=randomBytes(32).toString('base64url'),hash=createHash('sha256').update(raw).digest('hex'),id=randomUUID();await db.execute('UPDATE itsm_portal_password_resets SET used_at=UTC_TIMESTAMP(6) WHERE contact_id=? AND used_at IS NULL',[contact.id]);await db.execute('INSERT INTO itsm_portal_password_resets (id,instance_id,contact_id,token_hash,expires_at) VALUES (?,?,?,?,DATE_ADD(UTC_TIMESTAMP(6),INTERVAL 1 HOUR))',[id,contact.instanceId,contact.id,hash]);
      const[accounts]=await db.execute('SELECT * FROM mail_accounts WHERE instance_id=? AND enabled=TRUE ORDER BY created_at LIMIT 1',[contact.instanceId]);if(accounts[0]){const base=config.publicUrl?.origin||`${config.https?'https':'http'}://${config.host}:${config.port}`,link=`${base}/portal?reset=${encodeURIComponent(raw)}`,safeName=String(contact.name||'').replace(/[&<>"']/g,char=>({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[char]));await mail.sendFromAccount(accounts[0],{to:[address],cc:[],bcc:[],subject:'Wachtwoord herstellen voor Themis Selfservice',text:`Hallo ${contact.name},\n\nOpen deze link om je wachtwoord te herstellen:\n${link}\n\nDeze link is één uur geldig.`,html:`<p>Hallo ${safeName},</p><p><a href="${link}">Herstel je wachtwoord</a></p><p>Deze link is één uur geldig.</p>`}).catch(error=>app.log.error({err:error,contactId:contact.id},'Portal password reset e-mail failed'));}}
    return{ok:true};});
  app.post('/api/portal/auth/reset-password',async request=>{const raw=required(request.body?.token,'Reset token',200),password=String(request.body?.password||''),confirmation=String(request.body?.confirmation||'');validatePassword(password);if(password!==confirmation)throw Object.assign(new Error('Password confirmation does not match.'),{statusCode:400});const hash=createHash('sha256').update(raw).digest('hex');const[rows]=await db.execute('SELECT id,contact_id AS contactId FROM itsm_portal_password_resets WHERE token_hash=? AND used_at IS NULL AND expires_at>UTC_TIMESTAMP(6)',[hash]);if(!rows[0])throw Object.assign(new Error('This password reset link is invalid or expired.'),{statusCode:400});await transaction(db,async connection=>{await connection.execute('UPDATE client_contacts SET itsm_portal_password_hash=? WHERE id=?',[await hashPassword(password),rows[0].contactId]);await connection.execute('UPDATE itsm_portal_password_resets SET used_at=UTC_TIMESTAMP(6) WHERE id=?',[rows[0].id]);await connection.execute('DELETE FROM itsm_portal_sessions WHERE contact_id=?',[rows[0].contactId]);});return{ok:true};});
  app.get('/api/portal/me',portalUser,async request=>({contact:request.portal}));
  app.patch('/api/portal/profile',portalUser,async request=>{const body=request.body||{};await db.execute('UPDATE client_contacts SET phone=?,preferred_language=? WHERE id=?',[optional(body.phone,'Phone',50),optional(body.preferredLanguage,'Preferred language',12),request.portal.id]);return{ok:true};});
  app.post('/api/portal/profile/password',portalUser,async request=>{const password=String(request.body?.password||''),confirmation=String(request.body?.confirmation||'');validatePassword(password);if(password!==confirmation)throw Object.assign(new Error('Password confirmation does not match.'),{statusCode:400});await db.execute('UPDATE client_contacts SET itsm_portal_password_hash=? WHERE id=?',[await hashPassword(password),request.portal.id]);await db.execute('DELETE FROM itsm_portal_sessions WHERE contact_id=? AND token_hash<>?',[request.portal.id,createHash('sha256').update(request.cookies[portalCookie]).digest('hex')]);return{ok:true};});

  app.get('/api/portal/bootstrap',portalUser,async request=>{const p=request.portal,recordScope=p.manager?'r.client_id=?':'r.contact_id=?',recordValue=p.manager?p.clientId:p.id;
    const[records,assets,dossiers,knowledge,news,configuration]=await Promise.all([
      db.execute(`SELECT r.id,r.record_type AS recordType,r.record_number AS recordNumber,r.title,r.status,r.priority,r.closed,r.contact_id AS contactId,cc.name AS contactName,r.created_at AS createdAt,r.updated_at AS updatedAt
        FROM itsm_records r LEFT JOIN client_contacts cc ON cc.id=r.contact_id WHERE r.instance_id=? AND r.public_access=TRUE AND ${recordScope} AND r.record_type IN ('incident','change') ORDER BY r.closed,r.updated_at DESC`,[p.instanceId,recordValue]),
      db.execute(`SELECT a.id,a.object_id AS objectId,t.name AS assetType,a.status,a.start_date AS startDate,a.end_date AS endDate,a.purchase_price AS purchasePrice
        FROM itsm_assets a LEFT JOIN itsm_configuration t ON t.id=a.asset_type_id WHERE a.instance_id=? AND a.contact_id=? AND a.archived=FALSE ORDER BY a.object_id`,[p.instanceId,p.id]),
      db.execute(`SELECT d.id,d.reference,d.title,d.status,d.description,d.opened_at AS openedAt,d.closed_at AS closedAt,d.updated_at AS updatedAt,
        (SELECT COUNT(*) FROM dossier_documents dd WHERE dd.dossier_id=d.id AND dd.portal_access=TRUE) AS documentCount
        FROM dossiers d WHERE d.instance_id=? AND d.client_id=? AND d.portal_access=TRUE AND d.is_private=FALSE ORDER BY d.updated_at DESC`,[p.instanceId,p.clientId]),
      db.execute(`SELECT id,record_number AS recordNumber,title,description,fields_json AS fields,updated_at AS updatedAt FROM itsm_records
        WHERE instance_id=? AND record_type='knowledge' AND public_access=TRUE ORDER BY title`,[p.instanceId]),
      db.execute(`SELECT id,title,description,fields_json AS fields,updated_at AS updatedAt FROM itsm_records
        WHERE instance_id=? AND record_type='news' AND public_access=TRUE AND closed=FALSE ORDER BY updated_at DESC LIMIT 6`,[p.instanceId]),
      db.execute(`SELECT id,config_type AS configType,name,parent_id AS parentId,config_json AS config FROM itsm_configuration
        WHERE instance_id=? AND active=TRUE AND config_type IN ('category','subcategory','template','status') ORDER BY sort_order,name`,[p.instanceId])
    ]);return{contact:p,records:records[0],assets:assets[0],dossiers:dossiers[0],knowledge:knowledge[0].map(x=>({...x,fields:jsonValue(x.fields,{})})),news:news[0].map(x=>({...x,fields:jsonValue(x.fields,{})})),configuration:configuration[0].map(x=>({...x,config:jsonValue(x.config,{})}))};});

  app.get('/api/portal/records/:id',portalUser,async request=>{const record=await portalRecordAccess(request.params.id,request.portal);
    const[comments,attachments]=await Promise.all([
      db.execute(`SELECT c.id,c.body,c.created_at AS createdAt,COALESCE(u.display_name,cc.name,'Systeem') AS createdBy
        FROM itsm_comments c LEFT JOIN users u ON u.id=c.created_by LEFT JOIN client_contacts cc ON cc.id=c.created_by_contact_id
        WHERE c.record_id=? AND c.internal_only=FALSE ORDER BY c.created_at`,[record.id]),
      db.execute(`SELECT id,original_name AS name,content_type AS contentType,size_bytes AS size,created_at AS createdAt
        FROM itsm_attachments WHERE record_id=? AND internal_only=FALSE ORDER BY created_at`,[record.id])
    ]);return{record,comments:comments[0],attachments:attachments[0]};});
  app.post('/api/portal/records',portalUser,async request=>{const p=request.portal,body=request.body||{},type=String(body.recordType||'incident');if(!new Set(['incident','change']).has(type))throw Object.assign(new Error('Choose incident or change.'),{statusCode:400});
    const fields=itsmFields(body.fields),resolved=await resolveItsmRecordConfiguration(body,type,{...p,userId:p.id},fields),id=randomUUID(),number=await itsmRecordNumber(p.instanceId,type,resolved.fields),actor=await portalActor(p.instanceId);
    await db.execute(`INSERT INTO itsm_records (id,instance_id,record_type,record_number,title,description,status,priority,impact,urgency,client_id,contact_id,assigned_group_id,public_access,closed,fields_json,created_by)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,TRUE,?,?,?)`,[id,p.instanceId,type,number,required(body.title,'Title',255),resolved.description,resolved.status,resolved.priority,resolved.impact,resolved.urgency,p.clientId,p.id,resolved.assignedGroupId,resolved.closed,JSON.stringify(resolved.fields),actor]);
    if(body.comment){await db.execute('INSERT INTO itsm_comments (id,record_id,body,internal_only,created_by_contact_id) VALUES (?,?,?,FALSE,?)',[randomUUID(),id,required(body.comment,'Comment',1048576),p.id]);}
    if(type==='change'&&fields.templateId){const[activities]=await db.execute('SELECT * FROM itsm_template_activities WHERE template_id=? AND instance_id=? ORDER BY sort_order,title',[fields.templateId,p.instanceId]);for(const a of activities)await db.execute(`INSERT INTO itsm_records (id,instance_id,record_type,record_number,title,description,status,client_id,contact_id,parent_id,assigned_user_id,assigned_group_id,public_access,fields_json,created_by) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,FALSE,?,?)`,[randomUUID(),p.instanceId,'change_activity',await itsmRecordNumber(p.instanceId,'change_activity'),a.title,a.description,a.status||'new',p.clientId,p.id,id,a.assigned_user_id,a.assigned_group_id,JSON.stringify({templateId:fields.templateId}),actor]);}
    await db.execute('INSERT INTO itsm_task_log (record_id,action_type,message,created_by) VALUES (?,?,?,?)',[id,'created','Created through Self Service Portal',actor]);broadcast({kind:'itsm_record.created',entityId:id,recordType:type,instanceId:p.instanceId});return{id,recordNumber:number};});
  app.post('/api/portal/records/:id/comments',portalUser,async request=>{const record=await portalRecordAccess(request.params.id,request.portal),id=randomUUID();await db.execute('INSERT INTO itsm_comments (id,record_id,body,internal_only,created_by_contact_id) VALUES (?,?,?,FALSE,?)',[id,record.id,required(request.body?.body,'Comment',1048576),request.portal.id]);broadcast({kind:'itsm_comment.created',entityId:record.id,instanceId:request.portal.instanceId});return{id};});
  app.post('/api/portal/records/:id/attachments',{...portalUser,bodyLimit:10*1024*1024},async request=>{const record=await portalRecordAccess(request.params.id,request.portal),part=await request.file();if(!part)throw Object.assign(new Error('Choose a file.'),{statusCode:400});const content=await part.toBuffer(),name=required(part.filename,'File name',255),id=randomUUID();await db.execute('INSERT INTO itsm_attachments (id,record_id,original_name,content_type,size_bytes,content,uploaded_by_contact_id,internal_only) VALUES (?,?,?,?,?,?,?,FALSE)',[id,record.id,name,String(part.mimetype||'application/octet-stream').slice(0,150),content.length,content,request.portal.id]);return{id,name};});
  app.get('/api/portal/attachments/:id',portalUser,async(request,reply)=>{const[rows]=await db.execute(`SELECT a.record_id AS recordId,a.original_name AS name,a.content_type AS contentType,a.content FROM itsm_attachments a JOIN itsm_records r ON r.id=a.record_id WHERE a.id=? AND a.internal_only=FALSE AND r.instance_id=?`,[request.params.id,request.portal.instanceId]);if(!rows[0])throw Object.assign(new Error('Attachment not found.'),{statusCode:404});await portalRecordAccess(rows[0].recordId,request.portal);reply.header('content-type',rows[0].contentType).header('content-disposition',`attachment; filename*=UTF-8''${encodeURIComponent(rows[0].name)}`);return reply.send(rows[0].content);});

  app.get('/api/portal/dossiers/:id',portalUser,async request=>{const dossier=await portalDossierAccess(request.params.id,request.portal);const[documents,comments]=await Promise.all([
    db.execute('SELECT id,original_name AS name,content_type AS contentType,size_bytes AS size,revision,modified_at AS modifiedAt FROM dossier_documents WHERE dossier_id=? AND portal_access=TRUE ORDER BY original_name',[dossier.id]),
    db.execute(`SELECT pc.id,pc.body,pc.created_at AS createdAt,COALESCE(cc.name,u.display_name,'Systeem') AS createdBy FROM dossier_portal_comments pc LEFT JOIN client_contacts cc ON cc.id=pc.created_by_contact_id LEFT JOIN users u ON u.id=pc.created_by_user_id WHERE pc.dossier_id=? ORDER BY pc.created_at`,[dossier.id])
  ]);return{dossier,documents:documents[0],comments:comments[0]};});
  app.post('/api/portal/dossiers/:id/comments',portalUser,async request=>{const dossier=await portalDossierAccess(request.params.id,request.portal),id=randomUUID();await db.execute('INSERT INTO dossier_portal_comments (id,dossier_id,body,created_by_contact_id) VALUES (?,?,?,?)',[id,dossier.id,required(request.body?.body,'Comment',1048576),request.portal.id]);broadcastDossier(dossier.id,{kind:'dossier_portal_comment.created',entityId:dossier.id});return{id};});
  app.get('/api/portal/documents/:id',portalUser,async(request,reply)=>{const[rows]=await db.execute(`SELECT dd.dossier_id AS dossierId,dd.original_name AS name,dd.content_type AS contentType,dd.content FROM dossier_documents dd JOIN dossiers d ON d.id=dd.dossier_id WHERE dd.id=? AND dd.portal_access=TRUE AND d.instance_id=?`,[request.params.id,request.portal.instanceId]);if(!rows[0])throw Object.assign(new Error('Document not found.'),{statusCode:404});await portalDossierAccess(rows[0].dossierId,request.portal);reply.header('content-type',rows[0].contentType).header('content-disposition',`attachment; filename*=UTF-8''${encodeURIComponent(rows[0].name)}`);return reply.send(rows[0].content);});

  const templateVariableTypes=new Set(['text','textarea','number','date','select','radio','boolean']);
  const templateVariableKey=value=>{const key=String(value||'').trim();if(!/^[A-Za-z][A-Za-z0-9_.-]{0,79}$/.test(key))throw Object.assign(new Error('Variable key must start with a letter and contain only letters, numbers, dots, dashes or underscores.'),{statusCode:400});return key;};
  const templateVariableValues=body=>{const fieldType=String(body.fieldType||'text');if(!templateVariableTypes.has(fieldType))throw Object.assign(new Error('Choose a valid variable input type.'),{statusCode:400});const options=Array.isArray(body.options)?body.options.map(value=>String(value).trim()).filter(Boolean):[];if(['select','radio'].includes(fieldType)&&!options.length)throw Object.assign(new Error('Select and radio variables need at least one option.'),{statusCode:400});if(options.length>100||options.some(value=>value.length>200))throw Object.assign(new Error('Variables may have at most 100 options of 200 characters.'),{statusCode:400});const sortOrder=Number(body.sortOrder||0);if(!Number.isInteger(sortOrder)||Math.abs(sortOrder)>1000000)throw Object.assign(new Error('Sort order must be a whole number.'),{statusCode:400});return{key:templateVariableKey(body.variableKey),title:required(body.title,'Variable title',160),description:optional(body.description,'Variable description',500),helpText:optional(body.helpText,'Variable help text',1000),fieldType,sourceKey:optional(body.sourceKey,'Automatic source',120),options,defaultValue:optional(body.defaultValue,'Default value',1000),required:body.required===true,sortOrder};};
  const templateVariables=async(templateId,requestUser,requireActive=false)=>{const[templates]=await db.execute(`SELECT id,name,extension,content_type AS contentType,content,active,revision,original_name AS originalName FROM document_templates WHERE id=? AND instance_id=? ${requireActive?"AND active=TRUE":''}`,[templateId,requestUser.instanceId]);if(!templates[0])throw Object.assign(new Error('Document template not found or unavailable.'),{statusCode:404});const[variables]=await db.execute(`SELECT id,variable_key AS variableKey,title,description,help_text AS helpText,field_type AS fieldType,source_key AS sourceKey,options_json AS options,default_value AS defaultValue,required,sort_order AS sortOrder FROM document_template_variables WHERE template_id=? ORDER BY sort_order,title`,[templateId]);return{template:templates[0],variables:variables.map(item=>({...item,options:jsonValue(item.options)}))};};
  const templateContext=async(dossierId,requestUser)=>{const dossier=await requireDossierAccess(dossierId,requestUser);const[rows]=await db.execute(`SELECT d.reference,d.title,d.description,d.status,d.opened_at AS openedAt,c.name AS clientName,c.code AS clientCode,c.email AS clientEmail,c.phone AS clientPhone,c.address AS clientAddress FROM dossiers d LEFT JOIN clients c ON c.id=d.client_id WHERE d.id=?`,[dossier.id]);const row=rows[0],[custom]=await db.execute('SELECT dcv.field_id AS fieldId,dcv.value_text AS value FROM dossier_custom_values dcv WHERE dcv.dossier_id=?',[dossier.id]);const values={'dossier.reference':row.reference,'dossier.title':row.title,'dossier.description':row.description,'dossier.status':row.status,'dossier.openedAt':row.openedAt?String(row.openedAt).slice(0,10):'','client.name':row.clientName,'client.code':row.clientCode,'client.email':row.clientEmail,'client.phone':row.clientPhone,'client.address':row.clientAddress,'user.displayName':requestUser.displayName,'user.username':requestUser.username,'system.currentDate':new Date().toISOString().slice(0,10)};for(const item of custom)values[`dossier.custom.${item.fieldId}`]=item.value;return values;};
  const resolveTemplateVariables=async(templateId,dossierId,requestUser,provided={})=>{const definition=await templateVariables(templateId,requestUser,true),context=await templateContext(dossierId,requestUser),values={};for(const variable of definition.variables){let value=variable.sourceKey?context[variable.sourceKey]:undefined;if(value==null||String(value)==='')value=Object.hasOwn(provided,variable.variableKey)?provided[variable.variableKey]:variable.defaultValue;if(value==null)value='';value=String(value);if(variable.fieldType==='boolean'&&value){const normalized=value.trim().toLowerCase();if(['true','1','yes'].includes(normalized))value='Yes';else if(['false','0','no'].includes(normalized))value='No';else throw Object.assign(new Error(`${variable.title} must be Yes or No.`),{statusCode:400});}if(['select','radio'].includes(variable.fieldType)&&value&&!variable.options.includes(value))throw Object.assign(new Error(`${variable.title} must use one of its configured options.`),{statusCode:400});if(variable.fieldType==='number'&&value&&!Number.isFinite(Number(value)))throw Object.assign(new Error(`${variable.title} must be a number.`),{statusCode:400});if(variable.fieldType==='date'&&value&&!/^\d{4}-\d{2}-\d{2}$/.test(value))throw Object.assign(new Error(`${variable.title} must be a date.`),{statusCode:400});if(variable.required&&!value)throw Object.assign(new Error(`${variable.title} is required.`),{statusCode:400});values[variable.variableKey]=value;}return{...definition,context,values};};
  app.get('/api/document-templates', user, async request => {
    const [rows] = await db.execute(`SELECT id,name,description,original_name AS originalName,extension,content_type AS contentType,size_bytes AS size,revision,active,created_at AS createdAt,updated_at AS updatedAt
      FROM document_templates WHERE instance_id=? AND (active=TRUE OR ?='admin') ORDER BY active DESC,name`, [request.user.instanceId,request.user.role]);
    return { documentTemplates:rows };
  });
  app.post('/api/document-templates', { ...admin, bodyLimit:10 * 1024 * 1024 }, async request => {
    const name = required(request.query?.name, 'Template name', 150), description = optional(request.query?.description, 'Description', 500);
    const part = await request.file();
    if (!part) throw Object.assign(new Error('Choose a DOCX, XLSX or PPTX template file.'), { statusCode:400 });
    const originalName = required(part.filename, 'File name', 255), extension = originalName.split('.').pop()?.toLowerCase();
    if (!documentTypes[extension]) throw Object.assign(new Error('Document templates must be DOCX, XLSX or PPTX files.'), { statusCode:400 });
    const content = await part.toBuffer();
    if (!content.length) throw Object.assign(new Error('The template file is empty.'), { statusCode:400 });
    const id = randomUUID();
    try { await db.execute('INSERT INTO document_templates (id,instance_id,name,description,original_name,extension,content_type,size_bytes,content,created_by) VALUES (?,?,?,?,?,?,?,?,?,?)', [id,request.user.instanceId,name,description,originalName,extension,documentTypes[extension],content.length,content,request.user.id]); }
    catch (error) { if (error.code === 'ER_DUP_ENTRY') throw Object.assign(new Error('A document template with that name already exists.'), { statusCode:409 }); throw error; }
    await audit(db,request.user.id,'document_template.created','document_template',id,{ name,extension,size:content.length }); broadcast({ kind:'document_template.created',entityId:id });
    return { id };
  });
  app.patch('/api/document-templates/:id', admin, async request => {
    const body = request.body || {};
    try {
      const [result] = await db.execute('UPDATE document_templates SET name=?,description=?,active=? WHERE id=? AND instance_id=?', [required(body.name,'Template name',150),optional(body.description,'Description',500),body.active!==false,request.params.id,request.user.instanceId]);
      if (!result.affectedRows) throw Object.assign(new Error('Document template not found.'), { statusCode:404 });
    } catch (error) { if (error.code === 'ER_DUP_ENTRY') throw Object.assign(new Error('A document template with that name already exists.'), { statusCode:409 }); throw error; }
    await audit(db,request.user.id,'document_template.updated','document_template',request.params.id,{ active:body.active!==false }); broadcast({ kind:'document_template.updated',entityId:request.params.id }); return { id:request.params.id };
  });
  app.get('/api/document-templates/:id/file', admin, async(request,reply)=>{const{template}=await templateVariables(request.params.id,request.user);reply.header('content-type',template.contentType).header('content-disposition',`attachment; filename*=UTF-8''${encodeURIComponent(template.originalName)}`).header('etag',`"${template.revision}"`);return reply.send(template.content);});
  app.put('/api/document-templates/:id/file',{...admin,bodyLimit:10*1024*1024},async request=>{const content=request.body,expectedRevision=Number(String(request.headers['if-match']||'').replace(/^W\//,'').replaceAll('"',''));if(!Buffer.isBuffer(content)||!content.length)throw Object.assign(new Error('The saved template is empty.'),{statusCode:400});if(!Number.isInteger(expectedRevision)||expectedRevision<1)throw Object.assign(new Error('A valid template revision is required.'),{statusCode:428});const result=await transaction(db,async connection=>{const[rows]=await connection.execute('SELECT revision FROM document_templates WHERE id=? AND instance_id=? FOR UPDATE',[request.params.id,request.user.instanceId]);if(!rows[0])throw Object.assign(new Error('Document template not found.'),{statusCode:404});if(Number(rows[0].revision)!==expectedRevision)throw Object.assign(new Error('This template changed elsewhere. Reopen it before saving.'),{statusCode:409});const revision=expectedRevision+1;await connection.execute('UPDATE document_templates SET content=?,size_bytes=?,revision=?,modified_by=? WHERE id=?',[content,content.length,revision,request.user.id,request.params.id]);return{revision};});await audit(db,request.user.id,'document_template.file_saved','document_template',request.params.id,{revision:result.revision,size:content.length});broadcast({kind:'document_template.updated',entityId:request.params.id});return{revision:result.revision,size:content.length};});
  app.get('/api/document-templates/:id/variables',user,async request=>{const definition=await templateVariables(request.params.id,request.user,request.user.role!=='admin'),context=request.query?.dossierId?await templateContext(request.query.dossierId,request.user):{};return{template:{id:definition.template.id,name:definition.template.name,extension:definition.template.extension},variables:definition.variables.map(variable=>{const automatic=variable.sourceKey&&context[variable.sourceKey]!=null&&String(context[variable.sourceKey])!=='';return{...variable,resolvedValue:automatic?String(context[variable.sourceKey]):variable.defaultValue||'',automatic:Boolean(automatic),needsInput:!automatic};})};});
  app.post('/api/document-templates/:id/variables',admin,async request=>{await templateVariables(request.params.id,request.user);const value=templateVariableValues(request.body||{}),id=randomUUID();try{await db.execute('INSERT INTO document_template_variables (id,template_id,variable_key,title,description,help_text,field_type,source_key,options_json,default_value,required,sort_order) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)',[id,request.params.id,value.key,value.title,value.description,value.helpText,value.fieldType,value.sourceKey,JSON.stringify(value.options),value.defaultValue,value.required,value.sortOrder]);}catch(error){if(error.code==='ER_DUP_ENTRY')throw Object.assign(new Error('That variable key is already used by this template.'),{statusCode:409});throw error;}await audit(db,request.user.id,'document_template_variable.created','document_template',request.params.id,{variableId:id,key:value.key});broadcast({kind:'document_template.updated',entityId:request.params.id});return{id};});
  app.patch('/api/document-templates/:id/variables/:variableId',admin,async request=>{await templateVariables(request.params.id,request.user);const value=templateVariableValues(request.body||{});try{const[result]=await db.execute('UPDATE document_template_variables SET variable_key=?,title=?,description=?,help_text=?,field_type=?,source_key=?,options_json=?,default_value=?,required=?,sort_order=? WHERE id=? AND template_id=?',[value.key,value.title,value.description,value.helpText,value.fieldType,value.sourceKey,JSON.stringify(value.options),value.defaultValue,value.required,value.sortOrder,request.params.variableId,request.params.id]);if(!result.affectedRows)throw Object.assign(new Error('Template variable not found.'),{statusCode:404});}catch(error){if(error.code==='ER_DUP_ENTRY')throw Object.assign(new Error('That variable key is already used by this template.'),{statusCode:409});throw error;}await audit(db,request.user.id,'document_template_variable.updated','document_template',request.params.id,{variableId:request.params.variableId,key:value.key});broadcast({kind:'document_template.updated',entityId:request.params.id});return{id:request.params.variableId};});
  app.delete('/api/document-templates/:id/variables/:variableId',admin,async request=>{await templateVariables(request.params.id,request.user);const[result]=await db.execute('DELETE FROM document_template_variables WHERE id=? AND template_id=?',[request.params.variableId,request.params.id]);if(!result.affectedRows)throw Object.assign(new Error('Template variable not found.'),{statusCode:404});await audit(db,request.user.id,'document_template_variable.deleted','document_template',request.params.id,{variableId:request.params.variableId});broadcast({kind:'document_template.updated',entityId:request.params.id});return{ok:true};});
  app.get('/api/document-templates/:id/variables/export',admin,async(request,reply)=>{const definition=await templateVariables(request.params.id,request.user);const payload=JSON.stringify({schema:'domino.onlyoffice.variables.v1',template:{id:definition.template.id,name:definition.template.name,extension:definition.template.extension},variables:definition.variables},null,2);reply.header('content-type','application/json').header('content-disposition',`attachment; filename*=UTF-8''${encodeURIComponent(`${definition.template.name}-variables.json`)}`);return reply.send(payload);});
  app.get('/api/onlyoffice-plugin/download',user,async(request,reply)=>{const pluginRoot=path.join(root,'onlyoffice-plugin'),zip=new JSZip();for(const name of ['config.json','index.html','plugin.js','styles.css','icon.svg'])zip.file(name,await fs.readFile(path.join(pluginRoot,name)));const content=await zip.generateAsync({type:'nodebuffer',compression:'DEFLATE'});reply.header('content-type','application/octet-stream').header('content-disposition','attachment; filename="ThemisTemplateVariables.plugin"');return reply.send(content);});
  app.get('/api/email-templates', user, async request => {
    const [rows] = await db.execute('SELECT id,name,description,subject,html_body AS htmlBody,active,created_at AS createdAt,updated_at AS updatedAt FROM email_templates WHERE instance_id=? AND (active=TRUE OR ?=\'admin\') ORDER BY active DESC,name', [request.user.instanceId,request.user.role]);
    return { emailTemplates:rows.map(row=>({ ...row,htmlBody:sanitizeMailHtml(row.htmlBody) })) };
  });
  app.post('/api/email-templates', admin, async request => {
    const body=request.body||{},id=randomUUID(),htmlBody=sanitizeMailHtml(body.htmlBody);
    if (!htmlBody || htmlBody.length>1000000) throw Object.assign(new Error('HTML content is required and must be at most 1,000,000 characters.'), { statusCode:400 });
    try { await db.execute('INSERT INTO email_templates (id,instance_id,name,description,subject,html_body,created_by) VALUES (?,?,?,?,?,?,?)', [id,request.user.instanceId,required(body.name,'Template name',150),optional(body.description,'Description',500),optional(body.subject,'Subject',500),htmlBody,request.user.id]); }
    catch(error){ if(error.code==='ER_DUP_ENTRY') throw Object.assign(new Error('An email template with that name already exists.'),{statusCode:409}); throw error; }
    await audit(db,request.user.id,'email_template.created','email_template',id,{ name:body.name });broadcast({kind:'email_template.created',entityId:id});return{id};
  });
  app.patch('/api/email-templates/:id', admin, async request => {
    const body=request.body||{},htmlBody=sanitizeMailHtml(body.htmlBody);
    if (!htmlBody || htmlBody.length>1000000) throw Object.assign(new Error('HTML content is required and must be at most 1,000,000 characters.'), { statusCode:400 });
    try { const[result]=await db.execute('UPDATE email_templates SET name=?,description=?,subject=?,html_body=?,active=? WHERE id=? AND instance_id=?',[required(body.name,'Template name',150),optional(body.description,'Description',500),optional(body.subject,'Subject',500),htmlBody,body.active!==false,request.params.id,request.user.instanceId]);if(!result.affectedRows)throw Object.assign(new Error('Email template not found.'),{statusCode:404}); }
    catch(error){if(error.code==='ER_DUP_ENTRY')throw Object.assign(new Error('An email template with that name already exists.'),{statusCode:409});throw error;}
    await audit(db,request.user.id,'email_template.updated','email_template',request.params.id,{active:body.active!==false});broadcast({kind:'email_template.updated',entityId:request.params.id});return{id:request.params.id};
  });

  const itsmRecordType = value => {
    const type = String(value || 'incident');
    if (!itsmRecordTypes.has(type)) throw Object.assign(new Error('Choose a valid ITSM record type.'), { statusCode: 400 });
    return type;
  };
  const itsmRecordNumber = async (instanceId, type, fields = {}) => {
    const prefix = itsmNumberPrefix(type, fields), period = itsmNumberPeriod();
    return transaction(db, async connection => {
      await connection.execute('INSERT IGNORE INTO itsm_number_sequences (instance_id,prefix,`period`,`last_value`) VALUES (?,?,?,0)', [instanceId,prefix,period]);
      const [sequences] = await connection.execute('SELECT `last_value` AS lastValue FROM itsm_number_sequences WHERE instance_id=? AND prefix=? AND `period`=? FOR UPDATE', [instanceId,prefix,period]);
      let lastValue = Number(sequences[0]?.lastValue || 0);
      if (!lastValue) {
        const [existing] = await connection.execute(`SELECT COALESCE(MAX(CAST(RIGHT(record_number,4) AS UNSIGNED)),0) AS lastValue
          FROM itsm_records WHERE instance_id=? AND record_number LIKE ?`, [instanceId,`${prefix}${period} %`]);
        lastValue = Number(existing[0]?.lastValue || 0);
      }
      const nextValue = lastValue + 1;
      if (nextValue > 9999) throw Object.assign(new Error(`The ${prefix}${period} ITSM number range is exhausted.`), { statusCode:409 });
      await connection.execute('UPDATE itsm_number_sequences SET `last_value`=? WHERE instance_id=? AND prefix=? AND `period`=?', [nextValue,instanceId,prefix,period]);
      return formatItsmRecordNumber(prefix, period, nextValue);
    });
  };
  const itsmDossierAccess = async (id, requestUser) => {
    if (!id) return null;
    return requireDossierAccess(id, requestUser);
  };
  const validateItsmLinks = async ({ clientId, contactId, dossierId, assignedUserId }, requestUser) => {
    const dossier = await itsmDossierAccess(dossierId, requestUser);
    if (clientId) {
      const [clients] = await db.execute('SELECT id FROM clients WHERE id=? AND instance_id=?', [clientId,requestUser.instanceId]);
      if (!clients[0]) throw Object.assign(new Error('Choose a valid client.'), { statusCode: 400 });
    }
    if (dossier && dossier.clientId !== clientId) throw Object.assign(new Error('Choose a dossier belonging to the selected client.'), { statusCode: 400 });
    if (contactId) {
      if (!clientId) throw Object.assign(new Error('Choose the contact’s client first.'), { statusCode: 400 });
      const [contacts] = await db.execute('SELECT id FROM client_contacts WHERE id=? AND client_id=?', [contactId, clientId]);
      if (!contacts[0]) throw Object.assign(new Error('Choose a contact belonging to the selected client.'), { statusCode: 400 });
    }
    if (assignedUserId) {
      const [users] = await db.execute('SELECT u.id FROM users u JOIN instance_members im ON im.user_id=u.id WHERE u.id=? AND im.instance_id=? AND u.active=TRUE', [assignedUserId,requestUser.instanceId]);
      if (!users[0]) throw Object.assign(new Error('Choose an active Themis user.'), { statusCode: 400 });
    }
  };
  const resolveNaturalPersonContact = async (clientId, contactId, requestUser) => {
    if (!clientId || contactId) return contactId;
    const [contacts] = await db.execute(`SELECT cc.id FROM clients c
      JOIN client_contacts cc ON cc.client_id=c.id AND cc.natural_person_marker=1
      WHERE c.id=? AND c.instance_id=? AND c.client_type='natural_person' LIMIT 1`, [clientId,requestUser.instanceId]);
    return contacts[0]?.id || null;
  };
  const itsmFields = value => {
    if (value == null || value === '') return {};
    if (typeof value !== 'object' || Array.isArray(value)) throw Object.assign(new Error('ITSM fields must be an object.'), { statusCode: 400 });
    const encoded = JSON.stringify(value);
    if (encoded.length > 65535) throw Object.assign(new Error('ITSM custom fields are too large.'), { statusCode: 400 });
    return value;
  };
  const validateItsmGroup = async (id, requestUser) => {
    if (!id) return null;
    const [groups] = await db.execute('SELECT id FROM access_groups WHERE id=? AND instance_id=?', [id,requestUser.instanceId]);
    if (!groups[0]) throw Object.assign(new Error('Choose a valid assignment group.'), { statusCode: 400 });
    return id;
  };
  const validateItsmConfiguration = async (body, requestUser, currentType = '') => {
    const configType = String(body.configType || currentType || '');
    if (!itsmConfigurationTypes.has(configType)) throw Object.assign(new Error('Choose a valid configuration type.'), { statusCode:400 });
    const config = itsmFields(body.config);
    const taskType = String(config.taskType || '').toLowerCase();
    const taskTypes = new Set([...itsmRecordTypes, 'asset']);
    if (['status','category'].includes(configType) && !taskTypes.has(taskType)) throw Object.assign(new Error('Choose the module this item belongs to.'), { statusCode:400 });
    if (['template','imap_rule'].includes(configType) && !new Set(['incident','change']).has(taskType)) throw Object.assign(new Error('Choose Incident or Change as task type.'), { statusCode:400 });
    if (configType === 'mail_rule' && !new Set(['incident','change','problem']).has(taskType)) throw Object.assign(new Error('Choose Incident, Change or Problem as task type.'), { statusCode:400 });
    const reference = async (id, types, label) => {
      if (!id) return null;
      const placeholders = types.map(() => '?').join(',');
      const [rows] = await db.execute(`SELECT id,parent_id AS parentId,config_json AS config FROM itsm_configuration WHERE id=? AND instance_id=? AND config_type IN (${placeholders})`, [id,requestUser.instanceId,...types]);
      if (!rows[0]) throw Object.assign(new Error(`Choose a valid ${label}.`), { statusCode:400 });
      return { ...rows[0],config:jsonValue(rows[0].config,{}) };
    };
    const parentId = optional(body.parentId, 'Parent configuration ID', 36);
    if (configType === 'subcategory') {
      if (!parentId) throw Object.assign(new Error('Choose a parent category.'), { statusCode:400 });
      await reference(parentId,['category'],'parent category');
    }
    if (configType === 'template') {
      if (!config.categoryId) throw Object.assign(new Error('Choose a category for this template.'), { statusCode:400 });
      const category = await reference(config.categoryId,['category'],'category');
      const subcategory = await reference(config.subcategoryId,['subcategory'],'subcategory');
      if (category && category.config.taskType !== taskType) throw Object.assign(new Error('The category must belong to the template task type.'), { statusCode:400 });
      if (subcategory && subcategory.parentId !== category?.id) throw Object.assign(new Error('The subcategory must belong to the selected category.'), { statusCode:400 });
      await validateItsmGroup(config.groupId,requestUser);
    }
    if (configType === 'mail_rule') {
      const fromStatus = await reference(config.fromStatusId,['status'],'from status');
      const toStatus = await reference(config.toStatusId,['status'],'to status');
      if (fromStatus && fromStatus.config.taskType !== taskType) throw Object.assign(new Error('The from status must belong to the mail rule task type.'), { statusCode:400 });
      if (toStatus && toStatus.config.taskType !== taskType) throw Object.assign(new Error('The to status must belong to the mail rule task type.'), { statusCode:400 });
      if (!String(config.subject || '').trim()) throw Object.assign(new Error('Mail rule subject is required.'), { statusCode:400 });
      const [templates] = await db.execute('SELECT id FROM email_templates WHERE id=? AND instance_id=? AND active=TRUE', [config.templateId,requestUser.instanceId]);
      if (!templates[0]) throw Object.assign(new Error('Choose an active HTML e-mail template.'), { statusCode:400 });
    }
    if (configType === 'imap_rule') {
      if (!String(config.folder || '').trim()) throw Object.assign(new Error('IMAP folder is required.'), { statusCode:400 });
      const category = await reference(config.categoryId,['category'],'category');
      const subcategory = await reference(config.subcategoryId,['subcategory'],'subcategory');
      if (category && category.config.taskType !== taskType) throw Object.assign(new Error('The category must belong to the IMAP rule task type.'), { statusCode:400 });
      if (subcategory && subcategory.parentId !== category?.id) throw Object.assign(new Error('The subcategory must belong to the selected category.'), { statusCode:400 });
      await validateItsmLinks({ clientId:config.fallbackClientId || null,contactId:config.fallbackContactId || null },requestUser);
      await validateItsmGroup(config.groupId,requestUser);
    }
    if (configType === 'setting' && config.kind === 'priority_matrix') {
      await reference(config.impactId,['impact'],'impact');
      await reference(config.urgencyId,['urgency'],'urgency');
      await reference(config.priorityId,['priority'],'priority');
    }
    const clientId = optional(body.clientId,'Client ID',36);
    if (clientId) await validateItsmLinks({ clientId },requestUser);
    return { configType,config,parentId,clientId };
  };
  const resolveItsmRecordConfiguration = async (body, type, requestUser, submittedFields) => {
    const [rows] = await db.execute(`SELECT id,config_type AS configType,name,parent_id AS parentId,config_json AS config
      FROM itsm_configuration WHERE instance_id=? AND active=TRUE
      AND config_type IN ('status','impact','urgency','priority','setting','template','category','subcategory')
      ORDER BY sort_order,name`, [requestUser.instanceId]);
    const items = rows.map(item => ({ ...item,config:jsonValue(item.config,{}) }));
    const byType = configType => items.filter(item => item.configType === configType);
    const statuses = byType('status').filter(item => item.config.taskType === type);
    let status = String(body.status || '').trim();
    let statusItem = statuses.find(item => item.name === status);
    if ((!status || status === 'new') && !statusItem && statuses.length) {
      statusItem = statuses.find(item => item.config.closed !== true) || statuses[0];
      status = statusItem.name;
    }
    if (!status) status = 'new';
    const impact = optional(body.impact,'Impact',80), urgency = optional(body.urgency,'Urgency',80);
    let priority = optional(body.priority,'Priority',80);
    const impactItem = byType('impact').find(item => item.name === impact);
    const urgencyItem = byType('urgency').find(item => item.name === urgency);
    const matrix = byType('setting').find(item => item.config.kind === 'priority_matrix' && item.config.impactId === impactItem?.id && item.config.urgencyId === urgencyItem?.id);
    const matrixPriority = byType('priority').find(item => item.id === matrix?.config.priorityId);
    if (matrixPriority) priority = matrixPriority.name;
    const fields = { ...submittedFields };
    let description = optional(body.description,'Description',1048576), assignedGroupId = optional(body.assignedGroupId,'Assigned group ID',36);
    if (fields.templateId) {
      const template = byType('template').find(item => item.id === fields.templateId && item.config.taskType === type);
      if (!template) throw Object.assign(new Error('Choose a valid template for this task type.'), { statusCode:400 });
      if (template.config.categoryId) fields.categoryId = template.config.categoryId;
      if (template.config.subcategoryId) fields.subcategoryId = template.config.subcategoryId;
      if (!description && template.config.description) description = optional(template.config.description,'Template description',1048576);
      if (!assignedGroupId && template.config.groupId) assignedGroupId = template.config.groupId;
    }
    if (fields.categoryId) {
      const category = byType('category').find(item => item.id === fields.categoryId && item.config.taskType === type);
      if (!category) throw Object.assign(new Error('Choose a category belonging to this task type.'), { statusCode:400 });
    }
    if (fields.subcategoryId) {
      const subcategory = byType('subcategory').find(item => item.id === fields.subcategoryId && item.parentId === fields.categoryId);
      if (!subcategory) throw Object.assign(new Error('Choose a subcategory belonging to the selected category.'), { statusCode:400 });
    }
    let closed = statusItem ? statusItem.config.closed === true : body.closed === true;
    if (type === 'change' && fields.approvalState === 'rejected') closed = true;
    if (type === 'event' && body.action === 'close_event') { closed = true; fields.acknowledged = true; }
    return { status,closed,impact,urgency,priority,fields,description,assignedGroupId,templateComment:fields.templateId ? byType('template').find(item => item.id === fields.templateId)?.config.commentText || null : null };
  };
  const broadcastItsm = (dossierId, data) => dossierId ? broadcastDossier(dossierId, data) : Promise.resolve(broadcast(data));

  const validateItsmParent = async (parentId, type, currentId, requestUser) => {
    const seen = new Set(currentId ? [currentId] : []);
    const parentType = type === 'change_activity' ? 'change' : type;
    let next = parentId;
    while (next) {
      if (seen.has(next)) throw Object.assign(new Error('A record cannot be placed below itself or one of its descendants.'), { statusCode:400 });
      if (seen.size >= 100) throw Object.assign(new Error('The record hierarchy is too deep.'), { statusCode:400 });
      seen.add(next);
      await requireItsmRecord(next, requestUser);
      const [parents] = await db.execute('SELECT parent_id AS parentId,record_type AS recordType FROM itsm_records WHERE id=? AND instance_id=?', [next,requestUser.instanceId]);
      if (!parents[0] || parents[0].recordType !== parentType) throw Object.assign(new Error('Choose a parent belonging to the same module (or a change for an activity).'), { statusCode:400 });
      next = type === 'change_activity' ? null : parents[0].parentId;
    }
  };

  app.patch('/api/itsm/profile/password', user, async request => {
    const password=String(request.body?.password||''),confirmation=String(request.body?.confirmation||'');
    validatePassword(password);
    if(password!==confirmation)throw Object.assign(new Error('Password confirmation does not match.'),{statusCode:400});
    await db.execute('UPDATE users SET password_hash=? WHERE id=?',[await hashPassword(password),request.user.id]);
    await audit(db,request.user.id,'user.password_changed','user',request.user.id,{});
    return{ok:true};
  });

  app.get('/api/itsm/bootstrap', user, async request => {
    const [clients, contacts, dossiers, users, configuration, groups, emailTemplates, templateActivities, assetConfigurations, assetConnections, mailAccounts, groupMembers] = await Promise.all([
      db.execute('SELECT id,code,name,email,phone,client_type AS clientType FROM clients WHERE instance_id=? ORDER BY name',[request.user.instanceId]),
      db.execute('SELECT cc.id,cc.client_id AS clientId,cc.name,cc.job_title AS jobTitle,cc.department,cc.email,cc.phone,cc.mobile,cc.notes,cc.primary_marker AS primaryContact,(cc.natural_person_marker=1) AS representsClient,cc.itsm_portal_enabled AS portalEnabled,cc.itsm_portal_manager AS portalManager,cc.itsm_portal_infra_shop AS portalInfraShop,cc.preferred_language AS preferredLanguage FROM client_contacts cc JOIN clients c ON c.id=cc.client_id WHERE c.instance_id=? ORDER BY cc.name',[request.user.instanceId]),
      db.execute('SELECT id,reference,title,client_id AS clientId FROM dossiers WHERE instance_id=? AND (is_private=FALSE OR primary_worker_id=? OR secondary_worker_id=?) ORDER BY reference', [request.user.instanceId,request.user.id,request.user.id]),
      db.execute('SELECT u.id,u.username,u.display_name AS displayName,u.active,im.role FROM users u JOIN instance_members im ON im.user_id=u.id WHERE im.instance_id=? ORDER BY u.active DESC,u.display_name',[request.user.instanceId]),
      db.execute('SELECT id,config_type AS configType,name,client_id AS clientId,parent_id AS parentId,config_json AS config,active,sort_order AS sortOrder FROM itsm_configuration WHERE instance_id=? ORDER BY config_type,sort_order,name',[request.user.instanceId]),
      db.execute(`SELECT g.id,g.name,g.description,EXISTS(SELECT 1 FROM access_group_members agm WHERE agm.group_id=g.id AND agm.user_id=?) AS currentUserMember
        FROM access_groups g WHERE g.instance_id=? ORDER BY g.name`,[request.user.id,request.user.instanceId]),
      db.execute('SELECT id,name,subject,active FROM email_templates WHERE instance_id=? ORDER BY active DESC,name',[request.user.instanceId]),
      db.execute(`SELECT ta.id,ta.template_id AS templateId,ta.title,ta.description,ta.assigned_group_id AS assignedGroupId,
        ta.assigned_user_id AS assignedUserId,ta.status,ta.sort_order AS sortOrder
        FROM itsm_template_activities ta WHERE ta.instance_id=? ORDER BY ta.template_id,ta.sort_order,ta.title`,[request.user.instanceId]),
      db.execute(`SELECT ac.id,ac.client_id AS clientId,c.name AS clientName,ac.template_id AS templateId,ac.name,ac.description,ac.active,
        GROUP_CONCAT(aca.asset_id ORDER BY aca.asset_id) AS assetIds
        FROM itsm_asset_configurations ac LEFT JOIN clients c ON c.id=ac.client_id
        LEFT JOIN itsm_asset_configuration_assets aca ON aca.configuration_id=ac.id
        WHERE ac.instance_id=? GROUP BY ac.id ORDER BY ac.active DESC,ac.name`,[request.user.instanceId]),
      db.execute(`SELECT cn.id,cn.configuration_id AS configurationId,cn.source_asset_id AS sourceAssetId,sa.object_id AS sourceObjectId,
        cn.target_asset_id AS targetAssetId,ta.object_id AS targetObjectId,cn.connection_type_id AS connectionTypeId,
        ct.name AS connectionType,cn.notes,cn.created_at AS createdAt
        FROM itsm_asset_connections cn JOIN itsm_assets sa ON sa.id=cn.source_asset_id JOIN itsm_assets ta ON ta.id=cn.target_asset_id
        JOIN itsm_configuration ct ON ct.id=cn.connection_type_id WHERE cn.instance_id=? ORDER BY sa.object_id,ct.name,ta.object_id`,[request.user.instanceId]),
      db.execute(`SELECT a.id,a.label,a.email_address AS emailAddress FROM mail_accounts a WHERE a.instance_id=? AND a.enabled=TRUE AND (${mailboxAssignmentSql('a')} OR ?='admin') ORDER BY a.label,a.email_address`,[request.user.instanceId,request.user.id,request.user.role]),
      db.execute('SELECT agm.group_id AS groupId,agm.user_id AS userId FROM access_group_members agm JOIN access_groups g ON g.id=agm.group_id WHERE g.instance_id=?',[request.user.instanceId])
    ]);
    return {
      clients: clients[0], contacts: contacts[0], dossiers: dossiers[0], users: users[0],
      configuration: configuration[0].map(item => ({ ...item, config: jsonValue(item.config, {}) })), groups: groups[0], emailTemplates:emailTemplates[0],
      templateActivities:templateActivities[0], assetConfigurations:assetConfigurations[0].map(item=>({ ...item,assetIds:item.assetIds?item.assetIds.split(','):[] })),
      assetConnections:assetConnections[0], mailAccounts:mailAccounts[0], groupMembers:groupMembers[0], canManage: request.user.role === 'admin'
    };
  });

  app.get('/api/itsm/update-status', admin, async () => ({
    currentVersion: process.env.npm_package_version || '0.1.0',
    deploymentModel: 'tagged-release',
    artifact: 'server.zip'
  }));

  app.get('/api/itsm/records', user, async request => {
    const requestedType = String(request.query?.type || 'all');
    if (requestedType !== 'all') itsmRecordType(requestedType);
    const search = optional(request.query?.search, 'Search', 120);
    const values = [request.user.instanceId,request.user.id,request.user.id];
    const where = ['r.instance_id=?','(r.dossier_id IS NULL OR d.is_private=FALSE OR d.primary_worker_id=? OR d.secondary_worker_id=?)'];
    if (requestedType !== 'all') { where.push('r.record_type=?'); values.push(requestedType); }
    if (search) {
      where.push('(r.record_number LIKE ? OR r.title LIKE ? OR c.name LIKE ?)');
      const like = `%${search}%`; values.push(like, like, like);
    }
    const [records] = await db.execute(`SELECT r.id,r.record_type AS recordType,r.record_number AS recordNumber,r.title,r.description,r.status,r.priority,r.impact,r.urgency,
      r.client_id AS clientId,c.name AS clientName,r.contact_id AS contactId,cc.name AS contactName,r.dossier_id AS dossierId,d.reference AS dossierReference,
      r.assigned_user_id AS assignedUserId,u.display_name AS assignedUserName,r.assigned_group_id AS assignedGroupId,g.name AS assignedGroupName,r.parent_id AS parentId,
      r.created_by AS createdBy,r.public_access AS publicAccess,r.closed,r.fields_json AS fields,r.created_at AS createdAt,r.updated_at AS updatedAt,
      (SELECT GROUP_CONCAT(ic.body ORDER BY ic.created_at DESC SEPARATOR '\n\n') FROM itsm_comments ic WHERE ic.record_id=r.id) AS previewComments
      FROM itsm_records r LEFT JOIN clients c ON c.id=r.client_id LEFT JOIN client_contacts cc ON cc.id=r.contact_id
      LEFT JOIN dossiers d ON d.id=r.dossier_id LEFT JOIN users u ON u.id=r.assigned_user_id LEFT JOIN access_groups g ON g.id=r.assigned_group_id
      WHERE ${where.join(' AND ')} ORDER BY r.closed,r.updated_at DESC LIMIT 5000`, values);
    return { records: records.map(item => ({ ...item, fields:jsonValue(item.fields, {}) })) };
  });

  app.get('/api/itsm/records/:id', user, async request => {
    const [records] = await db.execute(`SELECT r.id,r.record_type AS recordType,r.record_number AS recordNumber,r.title,r.description,r.status,r.priority,r.impact,r.urgency,
      r.client_id AS clientId,c.name AS clientName,r.contact_id AS contactId,cc.name AS contactName,r.dossier_id AS dossierId,d.reference AS dossierReference,
      r.assigned_user_id AS assignedUserId,u.display_name AS assignedUserName,r.assigned_group_id AS assignedGroupId,g.name AS assignedGroupName,r.parent_id AS parentId,
      r.public_access AS publicAccess,r.closed,r.fields_json AS fields,r.created_at AS createdAt,r.updated_at AS updatedAt
      FROM itsm_records r LEFT JOIN clients c ON c.id=r.client_id LEFT JOIN client_contacts cc ON cc.id=r.contact_id
      LEFT JOIN dossiers d ON d.id=r.dossier_id LEFT JOIN users u ON u.id=r.assigned_user_id LEFT JOIN access_groups g ON g.id=r.assigned_group_id
      WHERE r.id=? AND r.instance_id=? AND (r.dossier_id IS NULL OR d.is_private=FALSE OR d.primary_worker_id=? OR d.secondary_worker_id=?)`, [request.params.id,request.user.instanceId,request.user.id,request.user.id]);
    if (!records[0]) throw Object.assign(new Error('ITSM record not found.'), { statusCode: 404 });
    const [comments] = await db.execute(`SELECT c.id,c.body,c.internal_only AS internalOnly,c.created_by AS createdByUserId,c.created_by_contact_id AS createdByContactId,c.created_at AS createdAt,COALESCE(u.display_name,cc.name,'Systeem') AS createdBy
      FROM itsm_comments c LEFT JOIN users u ON u.id=c.created_by LEFT JOIN client_contacts cc ON cc.id=c.created_by_contact_id WHERE c.record_id=? ORDER BY c.created_at`, [request.params.id]);
    const [log] = await db.execute(`SELECT l.id,l.action_type AS actionType,l.message,l.old_value AS oldValue,l.new_value AS newValue,l.created_at AS createdAt,u.display_name AS createdBy
      FROM itsm_task_log l LEFT JOIN users u ON u.id=l.created_by WHERE l.record_id=? ORDER BY l.created_at DESC LIMIT 200`, [request.params.id]);
    const [attachments] = await db.execute(`SELECT a.id,a.original_name AS name,a.content_type AS contentType,a.size_bytes AS size,a.internal_only AS internalOnly,a.created_at AS createdAt,COALESCE(u.display_name,cc.name,'Systeem') AS uploadedBy
      FROM itsm_attachments a LEFT JOIN users u ON u.id=a.uploaded_by LEFT JOIN client_contacts cc ON cc.id=a.uploaded_by_contact_id WHERE a.record_id=? ORDER BY a.created_at`, [request.params.id]);
    const [links] = await db.execute(`SELECT l.id,l.relation_type AS relationType,
      CASE WHEN l.left_id=? THEN l.right_type ELSE l.left_type END AS linkedType,
      CASE WHEN l.left_id=? THEN l.right_id ELSE l.left_id END AS linkedId,
      r.record_number AS recordNumber,r.title,a.object_id AS objectId,l.created_at AS createdAt
      FROM itsm_task_links l
      LEFT JOIN itsm_records r ON r.id=CASE WHEN l.left_id=? THEN l.right_id ELSE l.left_id END
      LEFT JOIN itsm_assets a ON a.id=CASE WHEN l.left_id=? THEN l.right_id ELSE l.left_id END
      WHERE (l.left_id=? OR l.right_id=?) ORDER BY l.created_at`,Array(6).fill(request.params.id));
    const [presence] = await db.execute(`SELECT p.token,p.user_id AS userId,u.display_name AS displayName,p.opened_at AS openedAt,p.last_seen AS lastSeen
      FROM itsm_form_presence p JOIN users u ON u.id=p.user_id WHERE p.record_id=? AND p.last_seen > UTC_TIMESTAMP(6)-INTERVAL 90 SECOND`,[request.params.id]);
    return { record:{ ...records[0], fields:jsonValue(records[0].fields, {}) }, comments, log, attachments, links, presence };
  });

  app.post('/api/itsm/records', user, async request => {
    const body = request.body || {}, id = randomUUID(), type = itsmRecordType(body.recordType);
    const title = required(body.title, 'Title', 255), clientId = optional(body.clientId, 'Client ID', 36);
    let contactId = optional(body.contactId, 'Contact ID', 36);
    const dossierId = optional(body.dossierId, 'Dossier ID', 36);
    const assignedUserId = optional(body.assignedUserId, 'Assigned user ID', 36), parentId = optional(body.parentId, 'Parent record ID', 36);
    const resolved = await resolveItsmRecordConfiguration(body,type,request.user,itsmFields(body.fields));
    contactId = await resolveNaturalPersonContact(clientId,contactId,request.user);
    await validateItsmLinks({ clientId, contactId, dossierId, assignedUserId }, request.user);
    await validateItsmGroup(resolved.assignedGroupId,request.user);
    await validateItsmParent(parentId,type,null,request.user);
    const sourceId = optional(resolved.fields.sourceRecordId || resolved.fields.sourceEventId,'Source record ID',36);
    const source = sourceId ? await requireItsmRecord(sourceId,request.user) : null;
    const number = await itsmRecordNumber(request.user.instanceId,type,resolved.fields);
    await db.execute(`INSERT INTO itsm_records (id,instance_id,record_type,record_number,title,description,status,priority,impact,urgency,client_id,contact_id,dossier_id,assigned_user_id,assigned_group_id,parent_id,public_access,closed,fields_json,created_by)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, [id,request.user.instanceId,type,number,title,resolved.description,resolved.status,resolved.priority,resolved.impact,resolved.urgency,clientId,contactId,dossierId,assignedUserId,resolved.assignedGroupId,parentId,body.publicAccess===true,resolved.closed,JSON.stringify(resolved.fields),request.user.id]);
    if (resolved.templateComment) await db.execute('INSERT INTO itsm_comments (id,record_id,body,internal_only,created_by) VALUES (?,?,?,?,?)', [randomUUID(),id,resolved.templateComment,false,request.user.id]);
    if (type === 'change' && resolved.fields.templateId) {
      const [activities] = await db.execute(`SELECT title,description,assigned_group_id AS assignedGroupId,assigned_user_id AS assignedUserId,status
        FROM itsm_template_activities WHERE template_id=? AND instance_id=? ORDER BY sort_order,title`,[resolved.fields.templateId,request.user.instanceId]);
      for (const activity of activities) {
        const activityId=randomUUID(), activityNumber=await itsmRecordNumber(request.user.instanceId,'change_activity');
        await db.execute(`INSERT INTO itsm_records (id,instance_id,record_type,record_number,title,description,status,client_id,contact_id,dossier_id,assigned_user_id,assigned_group_id,parent_id,fields_json,created_by)
          VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,[activityId,request.user.instanceId,'change_activity',activityNumber,activity.title,activity.description,activity.status||'new',clientId,contactId,dossierId,activity.assignedUserId,activity.assignedGroupId,id,JSON.stringify({ templateId:resolved.fields.templateId }),request.user.id]);
      }
    }
    if (source) {
      await db.execute('INSERT INTO itsm_task_links (id,left_type,left_id,relation_type,right_type,right_id,created_by) VALUES (?,?,?,?,?,?,?)', [randomUUID(),'record',id,'Afgeleid van','record',source.id,request.user.id]);
      if (type === 'incident' && resolved.fields.sourceEventId) {
        await db.execute("UPDATE itsm_records SET fields_json=JSON_SET(COALESCE(fields_json,JSON_OBJECT()),'$.incidentId',?) WHERE id=? AND instance_id=? AND record_type='event'", [id,source.id,request.user.instanceId]);
      }
      await db.execute('INSERT INTO itsm_task_log (record_id,action_type,message,created_by) VALUES (?,?,?,?)', [source.id,'record_created',`${number} created from this record`,request.user.id]);
      await broadcastItsm(source.dossierId,{kind:'itsm_record.updated',entityId:source.id});
    }
    await db.execute('INSERT INTO itsm_task_log (record_id,action_type,message,created_by) VALUES (?,?,?,?)', [id, 'created', `${number} created`, request.user.id]);
    await audit(db, request.user.id, 'itsm_record.created', 'itsm_record', id, { type, number, title });
    await broadcastItsm(dossierId, { kind: 'itsm_record.created', entityId: id, recordType: type });
    return { id, recordNumber: number };
  });

  app.patch('/api/itsm/records/:id', user, async request => {
    const [currentRows] = await db.execute(`SELECT r.id,r.record_type AS recordType,r.dossier_id AS dossierId FROM itsm_records r LEFT JOIN dossiers d ON d.id=r.dossier_id
      WHERE r.id=? AND r.instance_id=? AND (r.dossier_id IS NULL OR d.is_private=FALSE OR d.primary_worker_id=? OR d.secondary_worker_id=?)`, [request.params.id,request.user.instanceId,request.user.id,request.user.id]);
    const current = currentRows[0];
    if (!current) throw Object.assign(new Error('ITSM record not found.'), { statusCode: 404 });
    const body = request.body || {}, type = itsmRecordType(body.recordType || current.recordType), title = required(body.title, 'Title', 255);
    const clientId = optional(body.clientId, 'Client ID', 36);
    let contactId = optional(body.contactId, 'Contact ID', 36);
    const dossierId = optional(body.dossierId, 'Dossier ID', 36), assignedUserId = optional(body.assignedUserId, 'Assigned user ID', 36);
    const parentId = optional(body.parentId, 'Parent record ID', 36), resolved = await resolveItsmRecordConfiguration(body,type,request.user,itsmFields(body.fields));
    contactId = await resolveNaturalPersonContact(clientId,contactId,request.user);
    await validateItsmLinks({ clientId, contactId, dossierId, assignedUserId }, request.user);
    await validateItsmGroup(resolved.assignedGroupId,request.user);
    await validateItsmParent(parentId,type,request.params.id,request.user);
    await db.execute(`UPDATE itsm_records SET record_type=?,title=?,description=?,status=?,priority=?,impact=?,urgency=?,client_id=?,contact_id=?,dossier_id=?,assigned_user_id=?,assigned_group_id=?,parent_id=?,public_access=?,closed=?,fields_json=? WHERE id=?`,
      [type,title,resolved.description,resolved.status,resolved.priority,resolved.impact,resolved.urgency,clientId,contactId,dossierId,assignedUserId,resolved.assignedGroupId,parentId,body.publicAccess===true,resolved.closed,JSON.stringify(resolved.fields),request.params.id]);
    await db.execute('INSERT INTO itsm_task_log (record_id,action_type,message,created_by) VALUES (?,?,?,?)', [request.params.id, 'updated', `${title} updated`, request.user.id]);
    await audit(db, request.user.id, 'itsm_record.updated', 'itsm_record', request.params.id, { type, title, closed: resolved.closed });
    await broadcastItsm(dossierId, { kind: 'itsm_record.updated', entityId: request.params.id, recordType: type });
    return { id: request.params.id };
  });

  app.delete('/api/itsm/records/:id', user, async request => {
    const record = await requireItsmRecord(request.params.id,request.user);
    const [rows] = await db.execute('SELECT record_type AS recordType FROM itsm_records WHERE id=? AND instance_id=?', [record.id,request.user.instanceId]);
    if (rows[0]?.recordType !== 'knowledge') throw Object.assign(new Error('Only knowledge items can be deleted here.'), { statusCode:400 });
    await transaction(db, async connection => {
      await connection.execute('SELECT id FROM itsm_records WHERE id=? AND instance_id=? FOR UPDATE', [record.id,request.user.instanceId]);
      const [children] = await connection.execute('SELECT id FROM itsm_records WHERE parent_id=? LIMIT 1', [record.id]);
      if (children.length) throw Object.assign(new Error('Move or remove the knowledge subitems before deleting their parent.'), { statusCode:409 });
      await connection.execute("DELETE FROM itsm_task_links WHERE (left_type='record' AND left_id=?) OR (right_type='record' AND right_id=?)", [record.id,record.id]);
      await connection.execute('DELETE FROM itsm_records WHERE id=? AND instance_id=?', [record.id,request.user.instanceId]);
    });
    await audit(db,request.user.id,'itsm_record.deleted','itsm_record',record.id,{});
    await broadcastItsm(record.dossierId,{kind:'itsm_record.deleted',entityId:record.id});
    return { ok:true };
  });

  app.post('/api/itsm/records/:id/comments', user, async request => {
    const [records] = await db.execute(`SELECT r.id,r.dossier_id AS dossierId FROM itsm_records r LEFT JOIN dossiers d ON d.id=r.dossier_id
      WHERE r.id=? AND r.instance_id=? AND (r.dossier_id IS NULL OR d.is_private=FALSE OR d.primary_worker_id=? OR d.secondary_worker_id=?)`, [request.params.id,request.user.instanceId,request.user.id,request.user.id]);
    if (!records[0]) throw Object.assign(new Error('ITSM record not found.'), { statusCode: 404 });
    const id = randomUUID(), body = required(request.body?.body, 'Comment', 1048576);
    await db.execute('INSERT INTO itsm_comments (id,record_id,body,internal_only,created_by) VALUES (?,?,?,?,?)', [id, request.params.id, body, request.body?.internalOnly === true, request.user.id]);
    await db.execute('INSERT INTO itsm_task_log (record_id,action_type,message,created_by) VALUES (?,?,?,?)', [request.params.id, 'comment', 'Comment added', request.user.id]);
    await audit(db, request.user.id, 'itsm_comment.created', 'itsm_record', request.params.id, { commentId: id });
    await broadcastItsm(records[0].dossierId, { kind: 'itsm_comment.created', entityId: request.params.id });
    return { id };
  });

  app.patch('/api/itsm/records/:id/comments/:commentId', user, async request => {
    const [rows] = await db.execute(`SELECT c.id,r.dossier_id AS dossierId,c.created_by AS createdBy FROM itsm_comments c JOIN itsm_records r ON r.id=c.record_id LEFT JOIN dossiers d ON d.id=r.dossier_id
      WHERE c.id=? AND c.record_id=? AND r.instance_id=? AND (r.dossier_id IS NULL OR d.is_private=FALSE OR d.primary_worker_id=? OR d.secondary_worker_id=?)`,[request.params.commentId,request.params.id,request.user.instanceId,request.user.id,request.user.id]);
    if (!rows[0]) throw Object.assign(new Error('Comment not found.'),{statusCode:404});
    if (rows[0].createdBy !== request.user.id && request.user.role !== 'admin') throw Object.assign(new Error('Only the author or an administrator can edit this comment.'),{statusCode:403});
    const body=required(request.body?.body,'Comment',1048576),internalOnly=request.body?.internalOnly===true;
    await db.execute('UPDATE itsm_comments SET body=?,internal_only=? WHERE id=?',[body,internalOnly,request.params.commentId]);
    await db.execute('INSERT INTO itsm_task_log (record_id,action_type,message,created_by) VALUES (?,?,?,?)',[request.params.id,'comment_updated','Comment updated',request.user.id]);
    await audit(db,request.user.id,'itsm_comment.updated','itsm_record',request.params.id,{commentId:request.params.commentId});
    await broadcastItsm(rows[0].dossierId,{kind:'itsm_comment.updated',entityId:request.params.id});
    return { id:request.params.commentId };
  });

  app.delete('/api/itsm/records/:id/comments/:commentId', user, async request => {
    const [rows] = await db.execute(`SELECT c.id,r.dossier_id AS dossierId,c.created_by AS createdBy FROM itsm_comments c JOIN itsm_records r ON r.id=c.record_id LEFT JOIN dossiers d ON d.id=r.dossier_id
      WHERE c.id=? AND c.record_id=? AND r.instance_id=? AND (r.dossier_id IS NULL OR d.is_private=FALSE OR d.primary_worker_id=? OR d.secondary_worker_id=?)`,[request.params.commentId,request.params.id,request.user.instanceId,request.user.id,request.user.id]);
    if (!rows[0]) throw Object.assign(new Error('Comment not found.'),{statusCode:404});
    if (rows[0].createdBy !== request.user.id && request.user.role !== 'admin') throw Object.assign(new Error('Only the author or an administrator can delete this comment.'),{statusCode:403});
    await db.execute('DELETE FROM itsm_comments WHERE id=?',[request.params.commentId]);
    await db.execute('INSERT INTO itsm_task_log (record_id,action_type,message,created_by) VALUES (?,?,?,?)',[request.params.id,'comment_deleted','Comment deleted',request.user.id]);
    await audit(db,request.user.id,'itsm_comment.deleted','itsm_record',request.params.id,{commentId:request.params.commentId});
    await broadcastItsm(rows[0].dossierId,{kind:'itsm_comment.deleted',entityId:request.params.id});
    return { ok:true };
  });

  app.post('/api/itsm/records/:id/send-mail-rule', user, async request => {
    const [records]=await db.execute(`SELECT r.id,r.record_type AS recordType,r.record_number AS recordNumber,r.title,r.description,r.status,r.dossier_id AS dossierId,
      c.name AS clientName,cc.name AS contactName,cc.email AS contactEmail,u.display_name AS operatorName,u.username AS operatorEmail,g.name AS groupName,r.created_at AS createdAt,r.updated_at AS updatedAt
      FROM itsm_records r LEFT JOIN clients c ON c.id=r.client_id LEFT JOIN client_contacts cc ON cc.id=r.contact_id LEFT JOIN users u ON u.id=r.assigned_user_id
      LEFT JOIN access_groups g ON g.id=r.assigned_group_id LEFT JOIN dossiers d ON d.id=r.dossier_id
      WHERE r.id=? AND r.instance_id=? AND (r.dossier_id IS NULL OR d.is_private=FALSE OR d.primary_worker_id=? OR d.secondary_worker_id=?)`,[request.params.id,request.user.instanceId,request.user.id,request.user.id]);
    const record=records[0];
    if(!record)throw Object.assign(new Error('ITSM record not found.'),{statusCode:404});
    const[ruleRows]=await db.execute(`SELECT config_json AS config FROM itsm_configuration WHERE id=? AND instance_id=? AND config_type='mail_rule' AND active=TRUE`,[request.body?.ruleId,request.user.instanceId]);
    const rule=jsonValue(ruleRows[0]?.config,{});
    if(!ruleRows[0]||rule.taskType!==record.recordType)throw Object.assign(new Error('Choose an active e-mail rule for this task type.'),{statusCode:400});
    const[templateRows]=await db.execute('SELECT subject,html_body AS htmlBody FROM email_templates WHERE id=? AND instance_id=? AND active=TRUE',[rule.templateId,request.user.instanceId]);
    if(!templateRows[0])throw Object.assign(new Error('The e-mail rule template is unavailable.'),{statusCode:409});
    const[commentRows]=await db.execute('SELECT body FROM itsm_comments WHERE record_id=? ORDER BY created_at DESC LIMIT 1',[record.id]);
    const variables={task_number:record.recordNumber,title:record.title,description:record.description||'',latest_comment:commentRows[0]?.body||'',status_name:record.status,customer_name:record.clientName||'',person_name:record.contactName||'',person_email:record.contactEmail||'',operator_name:record.operatorName||'',operator_email:record.operatorEmail||'',group_name:record.groupName||'',operator_group:record.groupName||'',logged_in_operator:request.user.displayName||request.user.username,createdat:String(record.createdAt||''),updatedat:String(record.updatedAt||'')};
    const substitute=(value,map)=>String(value||'').replace(/%([a-z_]+)%|\{\{\s*([a-z_]+)\s*\}\}/gi,(_all,a,b)=>String(map[a||b]??''));
    const htmlVariables=Object.fromEntries(Object.entries(variables).map(([key,value])=>[key,String(value).replace(/[&<>"']/g,char=>({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[char]))]));
    const subject=required(substitute(rule.subject||templateRows[0].subject||record.title,variables),'Subject',500),html=sanitizeMailHtml(substitute(templateRows[0].htmlBody,htmlVariables)),text=textFromMailHtml(html);
    let recipients=[];
    if(rule.recipientType==='custom')recipients=emailList(rule.customRecipients,'Recipients',true);
    else if(['operator','coordinator'].includes(rule.recipientType))recipients=emailList(record.operatorEmail,'Operator e-mail',true);
    else recipients=emailList(record.contactEmail,'Requester e-mail',true);
    const[accounts]=await db.execute(`SELECT a.* FROM mail_accounts a WHERE a.instance_id=? AND a.enabled=TRUE AND (${mailboxAssignmentSql('a')} OR ?='admin') AND (?='' OR a.id=?) ORDER BY a.created_at LIMIT 1`,[request.user.instanceId,request.user.id,request.user.role,String(request.body?.accountId||''),String(request.body?.accountId||'')]);
    const account=accounts[0];if(!account)throw Object.assign(new Error('No enabled sending mailbox is available.'),{statusCode:409});
    const sent=await mail.sendFromAccount(account,{to:recipients,cc:[],bcc:[],subject,text,html:html||undefined}),messageId=randomUUID(),sentAt=sent.sentAt.toISOString().slice(0,23).replace('T',' ');
    await transaction(db,async connection=>{await connection.execute(`INSERT IGNORE INTO email_messages (id,account_id,mailbox,uid_validity,message_uid,internet_message_id,subject,from_json,to_json,cc_json,bcc_json,sent_at,received_at,text_body,html_body,flags_json,raw_message)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,[messageId,account.id,sent.mailbox,sent.uidValidity,sent.messageUid,sent.messageId,subject,JSON.stringify([{name:account.label,address:account.email_address}]),JSON.stringify(recipients.map(address=>({name:'',address}))),JSON.stringify([]),JSON.stringify([]),sentAt,sentAt,text,html||null,JSON.stringify(['\\Seen']),sent.raw]);
      if(record.dossierId)await connection.execute('INSERT IGNORE INTO dossier_messages (dossier_id,message_id,linked_by) VALUES (?,?,?)',[record.dossierId,messageId,request.user.id]);
      await connection.execute('INSERT INTO itsm_task_log (record_id,action_type,message,created_by) VALUES (?,?,?,?)',[record.id,'mail_sent',`E-mail sent using rule ${request.body.ruleId}`,request.user.id]);});
    await audit(db,request.user.id,'itsm_mail.sent','itsm_record',record.id,{ruleId:request.body.ruleId,accountId:account.id,to:recipients,subject});
    await broadcastItsm(record.dossierId,{kind:'itsm_mail.sent',entityId:record.id});
    return{id:messageId,messageId:sent.messageId};
  });

  app.get('/api/itsm/assets', user, async request => {
    const [assets] = await db.query(`SELECT a.id,a.object_id AS objectId,a.asset_type_id AS assetTypeId,t.name AS assetType,a.client_id AS clientId,c.name AS clientName,
      a.contact_id AS contactId,cc.name AS contactName,a.status,a.active,a.archived,a.purchase_price AS purchasePrice,a.start_date AS startDate,a.end_date AS endDate,
      a.fields_json AS fields,a.created_at AS createdAt,a.updated_at AS updatedAt FROM itsm_assets a LEFT JOIN itsm_configuration t ON t.id=a.asset_type_id
      LEFT JOIN clients c ON c.id=a.client_id LEFT JOIN client_contacts cc ON cc.id=a.contact_id WHERE a.instance_id=? ORDER BY a.archived,a.object_id`,[request.user.instanceId]);
    return { assets:assets.map(item => ({ ...item, fields:jsonValue(item.fields, {}) })) };
  });
  app.post('/api/itsm/assets', user, async request => {
    const body = request.body || {}, id = randomUUID(), objectId = required(body.objectId, 'Object ID', 255);
    const clientId = optional(body.clientId, 'Client ID', 36);
    let contactId = optional(body.contactId, 'Contact ID', 36);
    contactId = await resolveNaturalPersonContact(clientId,contactId,request.user);
    await validateItsmLinks({ clientId, contactId }, request.user);
    await db.execute(`INSERT INTO itsm_assets (id,instance_id,object_id,asset_type_id,client_id,contact_id,status,active,archived,purchase_price,start_date,end_date,fields_json,created_by)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, [id,request.user.instanceId,objectId,optional(body.assetTypeId,'Asset type ID',36),clientId,contactId,required(body.status||'active','Status',80),body.active!==false,body.archived===true,body.purchasePrice||null,optional(body.startDate,'Start date',10),optional(body.endDate,'End date',10),JSON.stringify(itsmFields(body.fields)),request.user.id]);
    await audit(db, request.user.id, 'itsm_asset.created', 'itsm_asset', id, { objectId }); broadcast({ kind:'itsm_asset.created', entityId:id }); return { id };
  });
  app.patch('/api/itsm/assets/:id', user, async request => {
    const body = request.body || {}, objectId = required(body.objectId, 'Object ID', 255), clientId = optional(body.clientId, 'Client ID', 36);
    let contactId = optional(body.contactId, 'Contact ID', 36);
    contactId = await resolveNaturalPersonContact(clientId,contactId,request.user);
    await validateItsmLinks({ clientId, contactId }, request.user);
    const [result] = await db.execute(`UPDATE itsm_assets SET object_id=?,asset_type_id=?,client_id=?,contact_id=?,status=?,active=?,archived=?,purchase_price=?,start_date=?,end_date=?,fields_json=? WHERE id=? AND instance_id=?`,
      [objectId,optional(body.assetTypeId,'Asset type ID',36),clientId,contactId,required(body.status||'active','Status',80),body.active!==false,body.archived===true,body.purchasePrice||null,optional(body.startDate,'Start date',10),optional(body.endDate,'End date',10),JSON.stringify(itsmFields(body.fields)),request.params.id,request.user.instanceId]);
    if (!result.affectedRows) throw Object.assign(new Error('Asset not found.'), { statusCode:404 });
    await audit(db, request.user.id, 'itsm_asset.updated', 'itsm_asset', request.params.id, { objectId }); broadcast({ kind:'itsm_asset.updated', entityId:request.params.id }); return { id:request.params.id };
  });

  const requireItsmRecord = async (id, requestUser) => {
    const [rows]=await db.execute(`SELECT r.id,r.record_type AS recordType,r.record_number AS recordNumber,r.dossier_id AS dossierId
      FROM itsm_records r LEFT JOIN dossiers d ON d.id=r.dossier_id
      WHERE r.id=? AND r.instance_id=? AND (r.dossier_id IS NULL OR d.is_private=FALSE OR d.primary_worker_id=? OR d.secondary_worker_id=?)`,
      [id,requestUser.instanceId,requestUser.id,requestUser.id]);
    if(!rows[0]) throw Object.assign(new Error('ITSM record not found.'),{statusCode:404});
    return rows[0];
  };

  app.post('/api/itsm/records/:id/presence', user, async request => {
    const record=await requireItsmRecord(request.params.id,request.user),token=optional(request.body?.token,'Presence token',36)||randomUUID();
    await db.execute(`INSERT INTO itsm_form_presence (token,instance_id,record_id,user_id) VALUES (?,?,?,?)
      ON DUPLICATE KEY UPDATE token=VALUES(token),last_seen=UTC_TIMESTAMP(6)`,[token,request.user.instanceId,record.id,request.user.id]);
    const [presence]=await db.execute(`SELECT p.token,p.user_id AS userId,u.display_name AS displayName,p.opened_at AS openedAt,p.last_seen AS lastSeen
      FROM itsm_form_presence p JOIN users u ON u.id=p.user_id WHERE p.record_id=? AND p.last_seen > UTC_TIMESTAMP(6)-INTERVAL 90 SECOND`,[record.id]);
    return { token,presence };
  });
  app.delete('/api/itsm/presence/:token', user, async request => {
    await db.execute('DELETE FROM itsm_form_presence WHERE token=? AND user_id=? AND instance_id=?',[request.params.token,request.user.id,request.user.instanceId]);
    return { ok:true };
  });

  app.post('/api/itsm/records/:id/links', user, async request => {
    const source=await requireItsmRecord(request.params.id,request.user),body=request.body||{},linkedType=String(body.linkedType||'record');
    if(!new Set(['record','asset']).has(linkedType)) throw Object.assign(new Error('Choose a record or asset to link.'),{statusCode:400});
    const linkedId=required(body.linkedId,'Linked item ID',36),relationType=required(body.relationType,'Relation type',64);
    if(linkedType==='record') await requireItsmRecord(linkedId,request.user);
    else {
      const [assets]=await db.execute('SELECT id FROM itsm_assets WHERE id=? AND instance_id=?',[linkedId,request.user.instanceId]);
      if(!assets[0]) throw Object.assign(new Error('Asset not found.'),{statusCode:404});
    }
    if(linkedId===source.id) throw Object.assign(new Error('A record cannot link to itself.'),{statusCode:400});
    const id=randomUUID();
    try { await db.execute('INSERT INTO itsm_task_links (id,left_type,left_id,relation_type,right_type,right_id,created_by) VALUES (?,?,?,?,?,?,?)',[id,'record',source.id,relationType,linkedType,linkedId,request.user.id]); }
    catch(error){ if(error.code==='ER_DUP_ENTRY') throw Object.assign(new Error('This link already exists.'),{statusCode:409}); throw error; }
    await db.execute('INSERT INTO itsm_task_log (record_id,action_type,message,created_by) VALUES (?,?,?,?)',[source.id,'link',`${relationType} link added`,request.user.id]);
    await broadcastItsm(source.dossierId,{kind:'itsm_link.created',entityId:source.id});
    return { id };
  });
  app.delete('/api/itsm/records/:id/links/:linkId', user, async request => {
    const source=await requireItsmRecord(request.params.id,request.user);
    const [result]=await db.execute('DELETE FROM itsm_task_links WHERE id=? AND (left_id=? OR right_id=?)',[request.params.linkId,source.id,source.id]);
    if(!result.affectedRows) throw Object.assign(new Error('Link not found.'),{statusCode:404});
    await broadcastItsm(source.dossierId,{kind:'itsm_link.deleted',entityId:source.id});
    return { ok:true };
  });

  app.post('/api/itsm/template-activities', admin, async request => {
    const body=request.body||{},templateId=required(body.templateId,'Template ID',36);
    const [templates]=await db.execute(`SELECT id,config_json AS config FROM itsm_configuration WHERE id=? AND instance_id=? AND config_type='template'`,[templateId,request.user.instanceId]);
    if(!templates[0]||jsonValue(templates[0].config,{}).taskType!=='change') throw Object.assign(new Error('Choose a change template.'),{statusCode:400});
    const assignedGroupId=optional(body.assignedGroupId,'Assigned group ID',36),assignedUserId=optional(body.assignedUserId,'Assigned user ID',36);
    await validateItsmGroup(assignedGroupId,request.user); await validateItsmLinks({assignedUserId},request.user);
    const id=randomUUID();
    await db.execute(`INSERT INTO itsm_template_activities (id,instance_id,template_id,title,description,assigned_group_id,assigned_user_id,status,sort_order,created_by)
      VALUES (?,?,?,?,?,?,?,?,?,?)`,[id,request.user.instanceId,templateId,required(body.title,'Title',255),optional(body.description,'Description',1048576),assignedGroupId,assignedUserId,optional(body.status,'Status',80),Number(body.sortOrder)||0,request.user.id]);
    broadcast({kind:'itsm_template_activity.created',entityId:id}); return {id};
  });
  app.patch('/api/itsm/template-activities/:id', admin, async request => {
    const body=request.body||{},assignedGroupId=optional(body.assignedGroupId,'Assigned group ID',36),assignedUserId=optional(body.assignedUserId,'Assigned user ID',36);
    await validateItsmGroup(assignedGroupId,request.user); await validateItsmLinks({assignedUserId},request.user);
    const [result]=await db.execute(`UPDATE itsm_template_activities SET title=?,description=?,assigned_group_id=?,assigned_user_id=?,status=?,sort_order=? WHERE id=? AND instance_id=?`,
      [required(body.title,'Title',255),optional(body.description,'Description',1048576),assignedGroupId,assignedUserId,optional(body.status,'Status',80),Number(body.sortOrder)||0,request.params.id,request.user.instanceId]);
    if(!result.affectedRows) throw Object.assign(new Error('Template activity not found.'),{statusCode:404});
    broadcast({kind:'itsm_template_activity.updated',entityId:request.params.id}); return {id:request.params.id};
  });
  app.delete('/api/itsm/template-activities/:id', admin, async request => {
    const [result]=await db.execute('DELETE FROM itsm_template_activities WHERE id=? AND instance_id=?',[request.params.id,request.user.instanceId]);
    if(!result.affectedRows) throw Object.assign(new Error('Template activity not found.'),{statusCode:404});
    broadcast({kind:'itsm_template_activity.deleted',entityId:request.params.id}); return {ok:true};
  });

  const validateAssetIds=async(ids,requestUser)=>{
    const clean=[...new Set((Array.isArray(ids)?ids:[]).map(String).filter(Boolean))];
    if(!clean.length)return clean;
    const [rows]=await db.execute(`SELECT id FROM itsm_assets WHERE instance_id=? AND id IN (${clean.map(()=>'?').join(',')})`,[requestUser.instanceId,...clean]);
    if(rows.length!==clean.length) throw Object.assign(new Error('One or more assets are invalid.'),{statusCode:400});
    return clean;
  };
  const validateAssetConfigurationTemplate=async(id,requestUser)=>{
    const templateId=optional(id,'Template ID',36);if(!templateId)return null;
    const[rows]=await db.execute("SELECT id FROM itsm_configuration WHERE id=? AND instance_id=? AND config_type='asset_configuration_template' AND active=TRUE",[templateId,requestUser.instanceId]);
    if(!rows[0])throw Object.assign(new Error('Choose an active configuration template.'),{statusCode:400});
    return templateId;
  };
  app.post('/api/itsm/asset-configurations', user, async request => {
    const body=request.body||{},id=randomUUID(),clientId=optional(body.clientId,'Client ID',36),assetIds=await validateAssetIds(body.assetIds,request.user),templateId=await validateAssetConfigurationTemplate(body.templateId,request.user);
    await validateItsmLinks({clientId},request.user);
    await db.execute(`INSERT INTO itsm_asset_configurations (id,instance_id,client_id,template_id,name,description,active,created_by) VALUES (?,?,?,?,?,?,?,?)`,
      [id,request.user.instanceId,clientId,templateId,required(body.name,'Name',255),optional(body.description,'Description',1048576),body.active!==false,request.user.id]);
    for(const assetId of assetIds)await db.execute('INSERT INTO itsm_asset_configuration_assets (configuration_id,asset_id) VALUES (?,?)',[id,assetId]);
    broadcast({kind:'itsm_asset_configuration.created',entityId:id});return{id};
  });
  app.patch('/api/itsm/asset-configurations/:id', user, async request => {
    const body=request.body||{},clientId=optional(body.clientId,'Client ID',36),assetIds=await validateAssetIds(body.assetIds,request.user),templateId=await validateAssetConfigurationTemplate(body.templateId,request.user);
    await validateItsmLinks({clientId},request.user);
    await transaction(db, async connection => {
      const [result]=await connection.execute(`UPDATE itsm_asset_configurations SET client_id=?,template_id=?,name=?,description=?,active=? WHERE id=? AND instance_id=?`,
        [clientId,templateId,required(body.name,'Name',255),optional(body.description,'Description',1048576),body.active!==false,request.params.id,request.user.instanceId]);
      if(!result.affectedRows)throw Object.assign(new Error('Asset configuration not found.'),{statusCode:404});
      if(assetIds.length){
        const placeholders=assetIds.map(()=>'?').join(',');
        await connection.execute(`DELETE FROM itsm_asset_connections WHERE configuration_id=? AND (source_asset_id NOT IN (${placeholders}) OR target_asset_id NOT IN (${placeholders}))`,[request.params.id,...assetIds,...assetIds]);
      }else await connection.execute('DELETE FROM itsm_asset_connections WHERE configuration_id=?',[request.params.id]);
      await connection.execute('DELETE FROM itsm_asset_configuration_assets WHERE configuration_id=?',[request.params.id]);
      for(const assetId of assetIds)await connection.execute('INSERT INTO itsm_asset_configuration_assets (configuration_id,asset_id) VALUES (?,?)',[request.params.id,assetId]);
    });
    broadcast({kind:'itsm_asset_configuration.updated',entityId:request.params.id});return{id:request.params.id};
  });
  app.delete('/api/itsm/asset-configurations/:id', user, async request => {
    const [result]=await db.execute('DELETE FROM itsm_asset_configurations WHERE id=? AND instance_id=?',[request.params.id,request.user.instanceId]);
    if(!result.affectedRows)throw Object.assign(new Error('Asset configuration not found.'),{statusCode:404});
    broadcast({kind:'itsm_asset_configuration.deleted',entityId:request.params.id});return{ok:true};
  });
  app.post('/api/itsm/asset-connections', user, async request => {
    const body=request.body||{},[sourceId,targetId]=await validateAssetIds([body.sourceAssetId,body.targetAssetId],request.user);
    if(!sourceId||!targetId||sourceId===targetId)throw Object.assign(new Error('Choose two different assets.'),{statusCode:400});
    const connectionTypeId=required(body.connectionTypeId,'Connection type ID',36);
    const [types]=await db.execute(`SELECT id FROM itsm_configuration WHERE id=? AND instance_id=? AND config_type='connection_type'`,[connectionTypeId,request.user.instanceId]);
    if(!types[0])throw Object.assign(new Error('Choose a valid connection type.'),{statusCode:400});
    const configurationId=optional(body.configurationId,'Configuration ID',36);
    if(configurationId){const[rows]=await db.execute('SELECT id FROM itsm_asset_configurations WHERE id=? AND instance_id=?',[configurationId,request.user.instanceId]);if(!rows[0])throw Object.assign(new Error('Choose a valid asset configuration.'),{statusCode:400});}
    const id=randomUUID();
    try{await db.execute(`INSERT INTO itsm_asset_connections (id,instance_id,configuration_id,source_asset_id,target_asset_id,connection_type_id,notes,created_by) VALUES (?,?,?,?,?,?,?,?)`,[id,request.user.instanceId,configurationId,sourceId,targetId,connectionTypeId,optional(body.notes,'Notes',65535),request.user.id]);}
    catch(error){if(error.code==='ER_DUP_ENTRY')throw Object.assign(new Error('This asset connection already exists.'),{statusCode:409});throw error;}
    broadcast({kind:'itsm_asset_connection.created',entityId:id});return{id};
  });
  app.delete('/api/itsm/asset-connections/:id', user, async request => {
    const[result]=await db.execute('DELETE FROM itsm_asset_connections WHERE id=? AND instance_id=?',[request.params.id,request.user.instanceId]);
    if(!result.affectedRows)throw Object.assign(new Error('Asset connection not found.'),{statusCode:404});
    broadcast({kind:'itsm_asset_connection.deleted',entityId:request.params.id});return{ok:true};
  });

  app.post('/api/itsm/configuration', admin, async request => {
    const body = request.body || {}, id = randomUUID(), validated=await validateItsmConfiguration(body,request.user);
    await db.execute('INSERT INTO itsm_configuration (id,instance_id,config_type,name,client_id,parent_id,active,sort_order,config_json,created_by) VALUES (?,?,?,?,?,?,?,?,?,?)', [id,request.user.instanceId,validated.configType,required(body.name,'Name',255),validated.clientId,validated.parentId,body.active!==false,Number(body.sortOrder)||0,JSON.stringify(validated.config),request.user.id]);
    broadcast({ kind:'itsm_configuration.created', entityId:id }); return { id };
  });
  app.patch('/api/itsm/configuration/:id', admin, async request => {
    const body = request.body || {};
    const [existing]=await db.execute('SELECT config_type AS configType FROM itsm_configuration WHERE id=? AND instance_id=?',[request.params.id,request.user.instanceId]);
    if(!existing[0]) throw Object.assign(new Error('Configuration item not found.'),{statusCode:404});
    const validated=await validateItsmConfiguration(body,request.user,existing[0].configType);
    if(validated.configType!==existing[0].configType) throw Object.assign(new Error('Configuration type cannot be changed.'),{statusCode:400});
    const [result] = await db.execute('UPDATE itsm_configuration SET name=?,client_id=?,parent_id=?,active=?,sort_order=?,config_json=? WHERE id=? AND instance_id=?', [required(body.name,'Name',255),validated.clientId,validated.parentId,body.active!==false,Number(body.sortOrder)||0,JSON.stringify(validated.config),request.params.id,request.user.instanceId]);
    if (!result.affectedRows) throw Object.assign(new Error('Configuration item not found.'), { statusCode:404 }); broadcast({ kind:'itsm_configuration.updated', entityId:request.params.id }); return { id:request.params.id };
  });
  app.delete('/api/itsm/configuration/:id', admin, async request => {
    const [result]=await db.execute('DELETE FROM itsm_configuration WHERE id=? AND instance_id=?',[request.params.id,request.user.instanceId]);
    if(!result.affectedRows) throw Object.assign(new Error('Configuration item not found.'),{statusCode:404});
    broadcast({kind:'itsm_configuration.deleted',entityId:request.params.id});return{ok:true};
  });

  app.get('/api/itsm/api-tokens', admin, async request => {
    const [tokens]=await db.execute(`SELECT t.id,t.name,t.token_prefix AS tokenPrefix,t.user_id AS userId,u.display_name AS userName,
      t.created_at AS createdAt,t.last_used_at AS lastUsedAt,t.expires_at AS expiresAt,t.active
      FROM itsm_api_tokens t JOIN users u ON u.id=t.user_id WHERE t.instance_id=? ORDER BY t.active DESC,t.created_at DESC`,[request.user.instanceId]);
    return {tokens};
  });
  app.post('/api/itsm/api-tokens', admin, async request => {
    const body=request.body||{},userId=optional(body.userId,'User ID',36)||request.user.id;
    await validateItsmLinks({assignedUserId:userId},request.user);
    const raw=`itsm_${randomBytes(32).toString('base64url')}`,prefix=raw.slice(0,16),hash=createHash('sha256').update(raw).digest('hex'),id=randomUUID();
    const expiresAt=body.expiresAt?sqlDateTime(body.expiresAt):null;
    await db.execute(`INSERT INTO itsm_api_tokens (id,instance_id,name,token_prefix,token_hash,user_id,created_by,expires_at) VALUES (?,?,?,?,?,?,?,?)`,
      [id,request.user.instanceId,required(body.name,'Name',120),prefix,hash,userId,request.user.id,expiresAt]);
    await audit(db,request.user.id,'itsm_api_token.created','itsm_api_token',id,{name:body.name,userId});
    return {id,token:raw};
  });
  app.patch('/api/itsm/api-tokens/:id', admin, async request => {
    const body=request.body||{},[result]=await db.execute('UPDATE itsm_api_tokens SET name=?,active=? WHERE id=? AND instance_id=?',
      [required(body.name,'Name',120),body.active!==false,request.params.id,request.user.instanceId]);
    if(!result.affectedRows)throw Object.assign(new Error('API token not found.'),{statusCode:404});
    await audit(db,request.user.id,'itsm_api_token.updated','itsm_api_token',request.params.id,{active:body.active!==false});return{id:request.params.id};
  });
  app.delete('/api/itsm/api-tokens/:id', admin, async request => {
    const[result]=await db.execute('DELETE FROM itsm_api_tokens WHERE id=? AND instance_id=?',[request.params.id,request.user.instanceId]);
    if(!result.affectedRows)throw Object.assign(new Error('API token not found.'),{statusCode:404});
    await audit(db,request.user.id,'itsm_api_token.deleted','itsm_api_token',request.params.id,{});return{ok:true};
  });

  app.post('/api/itsm/imap-rules/run', admin, async request => {
    const [ruleRows]=await db.execute(`SELECT id,config_json AS config FROM itsm_configuration
      WHERE instance_id=? AND config_type='imap_rule' AND active=TRUE ORDER BY sort_order,name`,[request.user.instanceId]);
    let imported=0,skipped=0;
    for(const ruleRow of ruleRows){const rule=jsonValue(ruleRow.config,{}),type=itsmRecordType(rule.taskType),folder=String(rule.folder||'').trim();if(!folder)continue;
      const[messages]=await db.execute(`SELECT m.id,m.account_id AS accountId,m.mailbox,m.uid_validity AS uidValidity,m.message_uid AS messageUid,
        m.subject,m.from_json AS sender,m.text_body AS textBody,m.html_body AS htmlBody
        FROM email_messages m JOIN mail_accounts a ON a.id=m.account_id
        LEFT JOIN itsm_imap_imports ii ON ii.rule_id=? AND ii.account_id=m.account_id AND ii.mailbox=m.mailbox AND ii.uid_validity=m.uid_validity AND ii.message_uid=m.message_uid
        WHERE a.instance_id=? AND m.mailbox=? AND ii.id IS NULL ORDER BY COALESCE(m.received_at,m.sent_at,m.archived_at) LIMIT 100`,[ruleRow.id,request.user.instanceId,folder]);
      for(const message of messages){const sender=jsonValue(message.sender,[])[0]?.address?.toLowerCase()||'';
        let clientId=rule.fallbackClientId||null,contactId=rule.fallbackContactId||null;
        if(sender){const[contacts]=await db.execute(`SELECT cc.id,cc.client_id AS clientId FROM client_contacts cc JOIN clients c ON c.id=cc.client_id
          WHERE c.instance_id=? AND LOWER(cc.email)=? LIMIT 1`,[request.user.instanceId,sender]);if(contacts[0]){contactId=contacts[0].id;clientId=contacts[0].clientId;}}
        try{await validateItsmLinks({clientId,contactId},request.user);await validateItsmGroup(rule.groupId||null,request.user);
          const fields={categoryId:rule.categoryId||null,subcategoryId:rule.subcategoryId||null,sourceMessageId:message.id,sourceMailbox:message.mailbox};
          const resolved=await resolveItsmRecordConfiguration({},type,request.user,fields),id=randomUUID(),number=await itsmRecordNumber(request.user.instanceId,type,resolved.fields);
          await db.execute(`INSERT INTO itsm_records (id,instance_id,record_type,record_number,title,description,status,priority,impact,urgency,client_id,contact_id,assigned_group_id,closed,fields_json,created_by)
            VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,[id,request.user.instanceId,type,number,String(message.subject||'(Geen onderwerp)').slice(0,255),message.textBody||textFromMailHtml(message.htmlBody),resolved.status,resolved.priority,resolved.impact,resolved.urgency,clientId,contactId,rule.groupId||null,resolved.closed,JSON.stringify(fields),request.user.id]);
          await db.execute('INSERT INTO itsm_imap_imports (id,instance_id,rule_id,account_id,mailbox,uid_validity,message_uid,record_id) VALUES (?,?,?,?,?,?,?,?)',[randomUUID(),request.user.instanceId,ruleRow.id,message.accountId,message.mailbox,message.uidValidity,message.messageUid,id]);
          await db.execute('INSERT INTO itsm_task_log (record_id,action_type,message,created_by) VALUES (?,?,?,?)',[id,'imap_import',`Imported from ${message.mailbox}`,request.user.id]);
          imported+=1;broadcast({kind:'itsm_record.created',entityId:id,recordType:type});
        }catch(error){skipped+=1;app.log.warn({err:error,ruleId:ruleRow.id,messageId:message.id},'ITSM IMAP rule skipped a message');}
      }
    }
    await audit(db,request.user.id,'itsm_imap_rules.run','itsm_configuration',null,{imported,skipped});return{imported,skipped};
  });

  const itsmApi = { preHandler:async request => {
    const authorization=String(request.headers.authorization||''),match=/^Bearer\s+(.+)$/i.exec(authorization);
    if(!match)throw Object.assign(new Error('Use Authorization: Bearer <token>.'),{statusCode:401});
    const token=match[1].trim(),prefix=token.slice(0,16),candidate=Buffer.from(createHash('sha256').update(token).digest('hex'));
    const[rows]=await db.execute(`SELECT t.id AS tokenId,t.token_hash AS tokenHash,t.instance_id AS instanceId,t.user_id AS id,u.display_name AS displayName,im.role
      FROM itsm_api_tokens t JOIN users u ON u.id=t.user_id JOIN instance_members im ON im.user_id=t.user_id AND im.instance_id=t.instance_id
      WHERE t.token_prefix=? AND t.active=TRUE AND u.active=TRUE AND (t.expires_at IS NULL OR t.expires_at>UTC_TIMESTAMP(6))`,[prefix]);
    const tokenRow=rows.find(row=>{const stored=Buffer.from(row.tokenHash);return stored.length===candidate.length&&timingSafeEqual(stored,candidate)});
    if(!tokenRow)throw Object.assign(new Error('The bearer token is invalid or expired.'),{statusCode:401});
    request.user=tokenRow;instanceContext.enterWith(tokenRow.instanceId);
    await db.execute('UPDATE itsm_api_tokens SET last_used_at=UTC_TIMESTAMP(6) WHERE id=?',[tokenRow.tokenId]);
  }};
  const itsmApiResources={
    incidents:'incident',changes:'change',change_activities:'change_activity',problems:'problem',events:'event',ubm_items:'ubm',knowledge_items:'knowledge',news:'news'
  };
  app.get('/api/itsm/v1',itsmApi,async request=>({api:'Themis ITSM API',version:'v1',user:{id:request.user.id,name:request.user.displayName},resources:[...Object.keys(itsmApiResources),'assets','configuration']}));
  app.get('/api/itsm/v1/:resource',itsmApi,async request=>{
    const resource=String(request.params.resource),limit=Math.min(Math.max(Number(request.query?.limit)||100,1),500),offset=Math.max(Number(request.query?.offset)||0,0);
    if(resource==='assets'){
      const[rows]=await db.execute('SELECT id,object_id AS objectId,asset_type_id AS assetTypeId,client_id AS clientId,contact_id AS contactId,status,active,archived,purchase_price AS purchasePrice,start_date AS startDate,end_date AS endDate,fields_json AS fields,created_at AS createdAt,updated_at AS updatedAt FROM itsm_assets WHERE instance_id=? ORDER BY updated_at DESC LIMIT ? OFFSET ?',[request.user.instanceId,limit,offset]);
      return{data:rows.map(row=>({...row,fields:jsonValue(row.fields,{})})),limit,offset};
    }
    if(resource==='configuration'){
      const[rows]=await db.execute('SELECT id,config_type AS configType,name,client_id AS clientId,parent_id AS parentId,active,sort_order AS sortOrder,config_json AS config,created_at AS createdAt,updated_at AS updatedAt FROM itsm_configuration WHERE instance_id=? ORDER BY config_type,sort_order,name LIMIT ? OFFSET ?',[request.user.instanceId,limit,offset]);
      return{data:rows.map(row=>({...row,config:jsonValue(row.config,{})})),limit,offset};
    }
    const type=itsmApiResources[resource];if(!type)throw Object.assign(new Error('Unknown API resource.'),{statusCode:404});
    const values=[request.user.instanceId,type];let filter='';
    for(const[key,column]of Object.entries({status:'status',clientId:'client_id',assignedUserId:'assigned_user_id',closed:'closed'})){if(request.query?.[key]!==undefined){filter+=` AND ${column}=?`;values.push(request.query[key]);}}
    values.push(limit,offset);
    const[rows]=await db.execute(`SELECT id,record_number AS recordNumber,title,description,status,priority,impact,urgency,client_id AS clientId,contact_id AS contactId,dossier_id AS dossierId,assigned_user_id AS assignedUserId,assigned_group_id AS assignedGroupId,parent_id AS parentId,public_access AS publicAccess,closed,fields_json AS fields,created_at AS createdAt,updated_at AS updatedAt FROM itsm_records WHERE instance_id=? AND record_type=?${filter} ORDER BY updated_at DESC LIMIT ? OFFSET ?`,values);
    return{data:rows.map(row=>({...row,recordType:type,fields:jsonValue(row.fields,{})})),limit,offset};
  });
  app.get('/api/itsm/v1/:resource/:id',itsmApi,async request=>{
    const resource=String(request.params.resource),type=itsmApiResources[resource];
    if(resource==='assets'){const[rows]=await db.execute('SELECT * FROM itsm_assets WHERE id=? AND instance_id=?',[request.params.id,request.user.instanceId]);if(!rows[0])throw Object.assign(new Error('Record not found.'),{statusCode:404});return{data:rows[0]};}
    if(resource==='configuration'){const[rows]=await db.execute('SELECT * FROM itsm_configuration WHERE id=? AND instance_id=?',[request.params.id,request.user.instanceId]);if(!rows[0])throw Object.assign(new Error('Record not found.'),{statusCode:404});return{data:rows[0]};}
    if(!type)throw Object.assign(new Error('Unknown API resource.'),{statusCode:404});
    const[rows]=await db.execute('SELECT * FROM itsm_records WHERE id=? AND instance_id=? AND record_type=?',[request.params.id,request.user.instanceId,type]);if(!rows[0])throw Object.assign(new Error('Record not found.'),{statusCode:404});return{data:rows[0]};
  });

  app.post('/api/itsm/records/:id/attachments', { ...user, bodyLimit:10 * 1024 * 1024 }, async request => {
    const [records] = await db.execute(`SELECT r.id,r.dossier_id AS dossierId FROM itsm_records r LEFT JOIN dossiers d ON d.id=r.dossier_id WHERE r.id=? AND r.instance_id=? AND (r.dossier_id IS NULL OR d.is_private=FALSE OR d.primary_worker_id=? OR d.secondary_worker_id=?)`, [request.params.id,request.user.instanceId,request.user.id,request.user.id]);
    if (!records[0]) throw Object.assign(new Error('ITSM record not found.'), { statusCode:404 });
    const part = await request.file(); if (!part) throw Object.assign(new Error('Choose a file.'), { statusCode:400 });
    const content = await part.toBuffer(), id = randomUUID(), name = required(part.filename,'File name',255);
    await db.execute('INSERT INTO itsm_attachments (id,record_id,original_name,content_type,size_bytes,content,uploaded_by) VALUES (?,?,?,?,?,?,?)', [id,request.params.id,name,String(part.mimetype||'application/octet-stream').slice(0,150),content.length,content,request.user.id]);
    await db.execute('INSERT INTO itsm_task_log (record_id,action_type,message,created_by) VALUES (?,?,?,?)', [request.params.id,'attachment',`${name} attached`,request.user.id]);
    await broadcastItsm(records[0].dossierId,{ kind:'itsm_attachment.created',entityId:request.params.id }); return { id,name };
  });
  app.patch('/api/itsm/attachments/:id/portal', user, async request => {
    const [result]=await db.execute(`UPDATE itsm_attachments a JOIN itsm_records r ON r.id=a.record_id SET a.internal_only=? WHERE a.id=? AND r.instance_id=?`,[request.body?.visible!==true,request.params.id,request.user.instanceId]);
    if(!result.affectedRows)throw Object.assign(new Error('Attachment not found.'),{statusCode:404});return{ok:true};
  });
  app.get('/api/itsm/attachments/:id', user, async (request,reply) => {
    const [rows] = await db.execute(`SELECT a.original_name AS name,a.content_type AS contentType,a.content FROM itsm_attachments a JOIN itsm_records r ON r.id=a.record_id LEFT JOIN dossiers d ON d.id=r.dossier_id WHERE a.id=? AND r.instance_id=? AND (r.dossier_id IS NULL OR d.is_private=FALSE OR d.primary_worker_id=? OR d.secondary_worker_id=?)`, [request.params.id,request.user.instanceId,request.user.id,request.user.id]);
    if (!rows[0]) throw Object.assign(new Error('Attachment not found.'), { statusCode:404 });
    reply.header('content-type',rows[0].contentType).header('content-disposition',`attachment; filename*=UTF-8''${encodeURIComponent(rows[0].name)}`); return reply.send(rows[0].content);
  });

  app.get('/api/instances', user, async request => ({ instances:request.user.instances }));
  app.post('/api/instances', admin, async request => {
    const id=randomUUID(),key=normalizedInstanceKey(request.body?.instanceKey),name=required(request.body?.name,'Instance name',120);
    try {
      await transaction(db, async connection => {
        await connection.execute('INSERT INTO instances (id,instance_key,name) VALUES (?,?,?)',[id,key,name]);
        await connection.execute("INSERT INTO instance_members (instance_id,user_id,role) VALUES (?,?,'admin')",[id,request.user.id]);
        await defaultDossierLifecycle(connection,id);
        await defaultDossierPartyRoles(connection,id);
        for (const [typeName,description,billable] of [['General','General work on a dossier',true],['Consultation','Calls, meetings and client consultation',true],['Administration','Internal administrative work',false],['Travel','Travel related to dossier work',true]]) {
          await connection.execute('INSERT INTO time_registration_types (id,instance_id,name,description,default_billable,created_by) VALUES (?,?,?,?,?,?)',[randomUUID(),id,typeName,description,billable,request.user.id]);
        }
      });
    } catch(error) { if(error.code==='ER_DUP_ENTRY') throw Object.assign(new Error('That instance key already exists.'),{statusCode:409}); throw error; }
    return { id,instanceKey:key,name,role:'admin' };
  });
  app.get('/api/instance-members', admin, async request => {
    const [members]=await db.execute(`SELECT u.id,u.username,u.display_name AS displayName,u.active,im.role,im.created_at AS createdAt
      FROM instance_members im JOIN users u ON u.id=im.user_id WHERE im.instance_id=? ORDER BY u.display_name`,[request.user.instanceId]);
    return { members };
  });
  app.post('/api/instance-members', admin, async request => {
    const username=normalizeUsername(request.body?.username),role=request.body?.role==='admin'?'admin':'user';
    const [users]=await db.execute('SELECT id FROM users WHERE username=? AND active=TRUE',[username]);
    if(!users[0]) throw Object.assign(new Error('Active user not found.'),{statusCode:404});
    await db.execute('INSERT INTO instance_members (instance_id,user_id,role) VALUES (?,?,?) ON DUPLICATE KEY UPDATE role=VALUES(role)',[request.user.instanceId,users[0].id,role]);
    return { userId:users[0].id,role };
  });
  app.patch('/api/instance-members/:id', admin, async request => {
    const role=request.body?.role==='admin'?'admin':'user';
    if(request.params.id===request.user.id && role!=='admin') throw Object.assign(new Error('You cannot remove your own administrator access.'),{statusCode:400});
    const [result]=await db.execute('UPDATE instance_members SET role=? WHERE instance_id=? AND user_id=?',[role,request.user.instanceId,request.params.id]);
    if(!result.affectedRows) throw Object.assign(new Error('Instance member not found.'),{statusCode:404});
    return { userId:request.params.id,role };
  });
  app.delete('/api/instance-members/:id', admin, async request => {
    if(request.user.instanceKey==='DEFAULT') throw Object.assign(new Error('Users always remain members of DEFAULT.'),{statusCode:400});
    if(request.params.id===request.user.id) throw Object.assign(new Error('You cannot remove yourself from the active instance.'),{statusCode:400});
    const [result]=await db.execute('DELETE FROM instance_members WHERE instance_id=? AND user_id=?',[request.user.instanceId,request.params.id]);
    if(!result.affectedRows) throw Object.assign(new Error('Instance member not found.'),{statusCode:404});
    await db.execute(`UPDATE sessions SET active_instance_id='00000000-0000-4000-8000-000000000001' WHERE user_id=? AND active_instance_id=?`,[request.params.id,request.user.instanceId]);
    return { ok:true };
  });

  app.get('/api/users', admin, async request => {
    const [rows] = await db.execute(`SELECT u.id,u.username,u.display_name AS displayName,im.role,u.active,u.created_at AS createdAt
      FROM instance_members im JOIN users u ON u.id=im.user_id WHERE im.instance_id=? ORDER BY u.display_name`,[request.user.instanceId]);
    return { users: rows };
  });

  app.get('/api/user-directory', user, async request => {
    const [rows] = await db.execute('SELECT u.id,u.display_name AS displayName FROM instance_members im JOIN users u ON u.id=im.user_id WHERE im.instance_id=? AND u.active=TRUE ORDER BY u.display_name',[request.user.instanceId]);
    return { workerUsers: rows };
  });

  app.get('/api/calendar', user, async request => {
    const from = sqlDateTime(request.query?.from), to = sqlDateTime(request.query?.to);
    const fromDate = new Date(`${from.replace(' ', 'T')}Z`), toDate = new Date(`${to.replace(' ', 'T')}Z`);
    if (toDate <= fromDate || toDate - fromDate > 370 * 86400000) throw Object.assign(new Error('Choose a calendar range of at most 370 days.'), { statusCode:400 });
    const [entries] = await db.execute(`SELECT ce.id,ce.owner_user_id AS ownerUserId,ou.display_name AS ownerName,ce.dossier_id AS dossierId,
      d.reference AS dossierReference,d.title AS dossierTitle,ce.entry_type AS entryType,ce.title,ce.description,ce.location,
      ce.starts_at AS startsAt,ce.ends_at AS endsAt,ce.all_day AS allDay,ce.reminder_minutes AS reminderMinutes,
      ce.completed_at AS completedAt,ce.created_at AS createdAt,ce.updated_at AS updatedAt,
      COALESCE(cs.permission,'owner') AS permission,IF(cs.permission IS NULL,TRUE,cs.permission='edit') AS canEdit
      FROM calendar_entries ce JOIN users ou ON ou.id=ce.owner_user_id
      LEFT JOIN calendar_shares cs ON cs.instance_id=ce.instance_id AND cs.owner_user_id=ce.owner_user_id AND cs.shared_with_user_id=?
      LEFT JOIN dossiers d ON d.id=ce.dossier_id
      WHERE ce.instance_id=? AND ce.starts_at<? AND COALESCE(ce.ends_at,ce.starts_at)>=?
        AND (ce.owner_user_id=? OR cs.permission IS NOT NULL)
        AND (ce.dossier_id IS NULL OR d.is_private=FALSE OR d.primary_worker_id=? OR d.secondary_worker_id=?)
      ORDER BY ce.starts_at,ce.ends_at,ce.title`, [request.user.id,request.user.instanceId,to,from,request.user.id,request.user.id,request.user.id]);
    return { entries };
  });
  app.get('/api/calendar/shares', user, async request => {
    const [shares] = await db.execute(`SELECT cs.shared_with_user_id AS userId,u.display_name AS displayName,cs.permission
      FROM calendar_shares cs JOIN users u ON u.id=cs.shared_with_user_id
      WHERE cs.instance_id=? AND cs.owner_user_id=? ORDER BY u.display_name`, [request.user.instanceId,request.user.id]);
    return { shares };
  });
  app.put('/api/calendar/shares', user, async request => {
    const shares = Array.isArray(request.body?.shares) ? request.body.shares : [];
    if (shares.length > 500) throw Object.assign(new Error('Too many calendar shares.'), { statusCode:400 });
    const normalized = [], seen = new Set();
    for (const share of shares) {
      const userId = required(share?.userId, 'Shared user', 36), permission = share?.permission === 'edit' ? 'edit' : share?.permission === 'view' ? 'view' : null;
      if (!permission) throw Object.assign(new Error('Calendar share permission must be view or edit.'), { statusCode:400 });
      if (userId === request.user.id || seen.has(userId)) continue;
      const [members] = await db.execute('SELECT user_id AS id FROM instance_members WHERE instance_id=? AND user_id=?', [request.user.instanceId,userId]);
      if (!members[0]) throw Object.assign(new Error('Calendar sharing is limited to users in this instance.'), { statusCode:400 });
      seen.add(userId); normalized.push({ userId,permission });
    }
    await transaction(db, async connection => {
      await connection.execute('DELETE FROM calendar_shares WHERE instance_id=? AND owner_user_id=?', [request.user.instanceId,request.user.id]);
      for (const share of normalized) await connection.execute('INSERT INTO calendar_shares (instance_id,owner_user_id,shared_with_user_id,permission) VALUES (?,?,?,?)', [request.user.instanceId,request.user.id,share.userId,share.permission]);
    });
    await audit(db, request.user.id, 'calendar.shares.updated', 'calendar', request.user.id, { shares:normalized });
    broadcast({ kind:'calendar.shares.updated', entityId:request.user.id });
    return { shares:normalized };
  });
  app.post('/api/calendar', user, async request => {
    const values = await calendarValues(request.body, request.user), id = randomUUID();
    await db.execute(`INSERT INTO calendar_entries (id,instance_id,owner_user_id,dossier_id,entry_type,title,description,location,starts_at,ends_at,all_day,reminder_minutes)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`, [id,request.user.instanceId,request.user.id,values.dossierId,values.entryType,values.title,values.description,values.location,values.startsAt,values.endsAt,values.allDay,values.reminderMinutes]);
    await audit(db, request.user.id, 'calendar.entry.created', 'calendar_entry', id, { dossierId:values.dossierId, entryType:values.entryType, title:values.title });
    if (values.dossierId) await broadcastDossier(values.dossierId, { kind:'calendar.entry.created', entityId:id });
    else broadcast({ kind:'calendar.entry.created', entityId:id });
    return { id };
  });
  app.patch('/api/calendar/:id', user, async request => {
    const current = await calendarEntryAccess(request.params.id, request.user, true), values = await calendarValues(request.body, request.user);
    await db.execute(`UPDATE calendar_entries SET dossier_id=?,entry_type=?,title=?,description=?,location=?,starts_at=?,ends_at=?,all_day=?,reminder_minutes=? WHERE id=? AND instance_id=?`,
      [values.dossierId,values.entryType,values.title,values.description,values.location,values.startsAt,values.endsAt,values.allDay,values.reminderMinutes,request.params.id,request.user.instanceId]);
    await audit(db, request.user.id, 'calendar.entry.updated', 'calendar_entry', request.params.id, { dossierId:values.dossierId, entryType:values.entryType, title:values.title });
    const broadcastId = values.dossierId || current.dossierId;
    if (broadcastId) await broadcastDossier(broadcastId, { kind:'calendar.entry.updated', entityId:request.params.id });
    else broadcast({ kind:'calendar.entry.updated', entityId:request.params.id });
    return { id:request.params.id };
  });
  app.post('/api/calendar/:id/complete', user, async request => {
    const current = await calendarEntryAccess(request.params.id, request.user, true);
    const completed = request.body?.completed === true || request.body?.completed === 'true';
    await db.execute('UPDATE calendar_entries SET completed_at=? WHERE id=? AND instance_id=?', [completed ? sqlDateTime(new Date()) : null,request.params.id,request.user.instanceId]);
    await audit(db, request.user.id, completed ? 'calendar.reminder.completed' : 'calendar.reminder.reopened', 'calendar_entry', request.params.id, {});
    if (current.dossierId) await broadcastDossier(current.dossierId, { kind:'calendar.entry.updated', entityId:request.params.id });
    else broadcast({ kind:'calendar.entry.updated', entityId:request.params.id });
    return { ok:true };
  });
  app.delete('/api/calendar/:id', user, async request => {
    const current = await calendarEntryAccess(request.params.id, request.user, true);
    await db.execute('DELETE FROM calendar_entries WHERE id=? AND instance_id=?', [request.params.id,request.user.instanceId]);
    await audit(db, request.user.id, 'calendar.entry.deleted', 'calendar_entry', request.params.id, {});
    if (current.dossierId) await broadcastDossier(current.dossierId, { kind:'calendar.entry.deleted', entityId:request.params.id });
    else broadcast({ kind:'calendar.entry.deleted', entityId:request.params.id });
    return { ok:true };
  });

  app.get('/api/dossier-custom-fields', user, async request => {
    const [rows] = await db.execute(`SELECT id,name,description,field_type AS fieldType,is_required AS required,active,sort_order AS sortOrder,created_at AS createdAt,updated_at AS updatedAt
      FROM dossier_custom_fields WHERE instance_id=? AND (active=TRUE OR ?='admin') ORDER BY active DESC,sort_order,name`, [request.user.instanceId,request.user.role]);
    return { customFields: rows };
  });
  app.post('/api/dossier-custom-fields', admin, async request => {
    const body = request.body || {}, id = randomUUID(), name = required(body.name, 'Field name', 120);
    const fieldType = String(body.fieldType || ''), sortOrder = Number(body.sortOrder || 0);
    if (!dossierCustomFieldTypes.has(fieldType)) throw Object.assign(new Error('Choose a valid custom field type.'), { statusCode: 400 });
    if (!Number.isInteger(sortOrder) || sortOrder < 0 || sortOrder > 10000) throw Object.assign(new Error('Display order must be a whole number between 0 and 10,000.'), { statusCode: 400 });
    const requiredField = body.required === true;
    try { await db.execute('INSERT INTO dossier_custom_fields (id,instance_id,name,description,field_type,is_required,sort_order,created_by) VALUES (?,?,?,?,?,?,?,?)', [id,request.user.instanceId,name,optional(body.description,'Description',500),fieldType,requiredField,sortOrder,request.user.id]); }
    catch (error) { if (error.code === 'ER_DUP_ENTRY') throw Object.assign(new Error('A custom field with that name already exists.'), { statusCode: 409 }); throw error; }
    await audit(db, request.user.id, 'dossier_custom_field.created', 'dossier_custom_field', id, { name, fieldType, required: requiredField, sortOrder });
    broadcast({ kind: 'dossier_custom_field.created', entityId: id });
    return { id };
  });
  app.patch('/api/dossier-custom-fields/:id', admin, async request => {
    const [rows] = await db.execute('SELECT id,field_type AS fieldType FROM dossier_custom_fields WHERE id=? AND instance_id=?', [request.params.id,request.user.instanceId]);
    if (!rows[0]) throw Object.assign(new Error('Custom field not found.'), { statusCode: 404 });
    const body = request.body || {}, name = required(body.name, 'Field name', 120), sortOrder = Number(body.sortOrder || 0);
    if (!Number.isInteger(sortOrder) || sortOrder < 0 || sortOrder > 10000) throw Object.assign(new Error('Display order must be a whole number between 0 and 10,000.'), { statusCode: 400 });
    const requiredField = body.required === true, active = body.active !== false;
    try { await db.execute('UPDATE dossier_custom_fields SET name=?,description=?,is_required=?,active=?,sort_order=? WHERE id=? AND instance_id=?', [name,optional(body.description,'Description',500),requiredField,active,sortOrder,request.params.id,request.user.instanceId]); }
    catch (error) { if (error.code === 'ER_DUP_ENTRY') throw Object.assign(new Error('A custom field with that name already exists.'), { statusCode: 409 }); throw error; }
    await audit(db, request.user.id, 'dossier_custom_field.updated', 'dossier_custom_field', request.params.id, { name, fieldType: rows[0].fieldType, required: requiredField, active, sortOrder });
    broadcast({ kind: 'dossier_custom_field.updated', entityId: request.params.id });
    return { id: request.params.id };
  });

  app.get('/api/categories', user, async request => {
    const [rows] = await db.execute('SELECT id,entity_type AS entityType,name,description,color,active,created_at AS createdAt FROM categories WHERE instance_id=? AND active=TRUE ORDER BY entity_type,name',[request.user.instanceId]);
    return { categories: rows };
  });
  app.get('/api/time-registration-types', user, async request => {
    const [rows] = await db.execute('SELECT id,name,description,default_billable AS defaultBillable,active,created_at AS createdAt FROM time_registration_types WHERE instance_id=? AND active=TRUE ORDER BY name',[request.user.instanceId]);
    return { timeTypes: rows };
  });
  app.post('/api/time-registration-types', admin, async request => {
    const body = request.body || {}, id = randomUUID(), name = required(body.name, 'Registration type name', 100), defaultBillable = body.defaultBillable !== false;
    try { await db.execute('INSERT INTO time_registration_types (id,instance_id,name,description,default_billable,created_by) VALUES (?,?,?,?,?,?)', [id,request.user.instanceId,name,body.description?.trim()||null,defaultBillable,request.user.id]); }
    catch (error) { if (error.code === 'ER_DUP_ENTRY') throw Object.assign(new Error('That registration type already exists.'), { statusCode: 409 }); throw error; }
    await audit(db, request.user.id, 'time_type.created', 'time_registration_type', id, { name, defaultBillable });
    broadcast({ kind: 'time_type.created', entityId: id });
    return { id, name, defaultBillable };
  });
  app.post('/api/categories', admin, async request => {
    const body = request.body || {}, id = randomUUID(), name = required(body.name, 'Category name', 100);
    const entityType = String(body.entityType || '');
    if (!categoryTypes.has(entityType)) throw Object.assign(new Error('Choose a valid category target.'), { statusCode: 400 });
    const color = categoryColors.has(body.color) ? body.color : 'blue';
    try { await db.execute('INSERT INTO categories (id,instance_id,entity_type,name,description,color,created_by) VALUES (?,?,?,?,?,?,?)', [id,request.user.instanceId,entityType,name,body.description?.trim()||null,color,request.user.id]); }
    catch (error) { if (error.code === 'ER_DUP_ENTRY') throw Object.assign(new Error(`That ${entityType} category already exists.`), { statusCode: 409 }); throw error; }
    await audit(db, request.user.id, 'category.created', 'category', id, { name, entityType, color });
    broadcast({ kind: 'category.created', entityId: id });
    return { id, name, entityType, color };
  });

  const categoryEntityExists = async (type, id, requestUser) => {
    if (type === 'email') {
      const [rows] = await db.execute(`SELECT m.id FROM email_messages m JOIN mail_accounts a ON a.id=m.account_id WHERE m.id=? AND a.instance_id=? AND (${mailboxAssignmentSql('a')} OR ?='admin') AND ${mailboxPrivacySql('m')}`, [id,requestUser.instanceId,requestUser.id,requestUser.role,requestUser.id,requestUser.id]);
      return Boolean(rows[0]);
    }
    if (type === 'dossier') return Boolean(await dossierAccess(id, requestUser));
    if (type === 'document') {
      const [rows] = await db.execute('SELECT dd.id FROM dossier_documents dd JOIN dossiers d ON d.id=dd.dossier_id WHERE dd.id=? AND d.instance_id=? AND (d.is_private=FALSE OR d.primary_worker_id=? OR d.secondary_worker_id=?)', [id,requestUser.instanceId,requestUser.id,requestUser.id]);
      return Boolean(rows[0]);
    }
    const [rows] = await db.execute('SELECT id FROM clients WHERE id=? AND instance_id=?', [id,requestUser.instanceId]);
    return Boolean(rows[0]);
  };
  app.get('/api/category-assignments', user, async request => {
    const type = String(request.query?.entityType || '');
    if (!categoryTypes.has(type)) throw Object.assign(new Error('Invalid category entity type.'), { statusCode: 400 });
    let sql = `SELECT ca.category_id AS categoryId,ca.entity_id AS entityId FROM category_assignments ca JOIN categories c ON c.id=ca.category_id AND c.entity_type=ca.entity_type AND c.active=TRUE`;
    const values = [request.user.instanceId,type];
    if (type === 'email') {
      sql += ` JOIN email_messages m ON m.id=ca.entity_id JOIN mail_accounts a ON a.id=m.account_id WHERE c.instance_id=? AND ca.entity_type=? AND a.instance_id=? AND (${mailboxAssignmentSql('a')} OR ?='admin') AND ${mailboxPrivacySql('m')}`;
      values.push(request.user.instanceId,request.user.id,request.user.role,request.user.id,request.user.id);
    } else if (type === 'dossier') {
      sql += ' JOIN dossiers d ON d.id=ca.entity_id WHERE c.instance_id=? AND ca.entity_type=? AND d.instance_id=? AND (d.is_private=FALSE OR d.primary_worker_id=? OR d.secondary_worker_id=?)';
      values.push(request.user.instanceId,request.user.id,request.user.id);
    } else if (type === 'document') {
      sql += ' JOIN dossier_documents dd ON dd.id=ca.entity_id JOIN dossiers d ON d.id=dd.dossier_id WHERE c.instance_id=? AND ca.entity_type=? AND d.instance_id=? AND (d.is_private=FALSE OR d.primary_worker_id=? OR d.secondary_worker_id=?)';
      values.push(request.user.instanceId,request.user.id,request.user.id);
    } else sql += ' JOIN clients cl ON cl.id=ca.entity_id WHERE c.instance_id=? AND ca.entity_type=? AND cl.instance_id=?', values.push(request.user.instanceId);
    const [rows] = await db.execute(sql, values);
    return { assignments: rows };
  });
  app.post('/api/category-assignments', user, async request => {
    const type = String(request.body?.entityType || ''), entityId = required(request.body?.entityId, 'Entity ID', 36), categoryId = required(request.body?.categoryId, 'Category ID', 36);
    if (!categoryTypes.has(type)) throw Object.assign(new Error('Invalid category entity type.'), { statusCode: 400 });
    if (!await categoryEntityExists(type, entityId, request.user)) throw Object.assign(new Error('Item not found.'), { statusCode: 404 });
    const [categories] = await db.execute('SELECT id FROM categories WHERE id=? AND instance_id=? AND entity_type=? AND active=TRUE', [categoryId,request.user.instanceId,type]);
    if (!categories[0]) throw Object.assign(new Error('Category not found.'), { statusCode: 404 });
    await db.execute('INSERT IGNORE INTO category_assignments (category_id,entity_type,entity_id,assigned_by) VALUES (?,?,?,?)', [categoryId, type, entityId, request.user.id]);
    await audit(db, request.user.id, 'category.assigned', type, entityId, { categoryId });
    await broadcastCategorizedEntity(type, entityId, { kind: 'category.assigned', entityType: type, entityId });
    return { ok: true };
  });
  app.delete('/api/category-assignments/:categoryId', user, async request => {
    const type = String(request.query?.entityType || ''), entityId = required(request.query?.entityId, 'Entity ID', 36);
    if (!categoryTypes.has(type)) throw Object.assign(new Error('Invalid category entity type.'), { statusCode: 400 });
    if (!await categoryEntityExists(type, entityId, request.user)) throw Object.assign(new Error('Item not found.'), { statusCode: 404 });
    await db.execute('DELETE FROM category_assignments WHERE category_id=? AND entity_type=? AND entity_id=?', [request.params.categoryId, type, entityId]);
    await audit(db, request.user.id, 'category.removed', type, entityId, { categoryId: request.params.categoryId });
    await broadcastCategorizedEntity(type, entityId, { kind: 'category.removed', entityType: type, entityId });
    return { ok: true };
  });
  app.post('/api/users', admin, async request => {
    const id = randomUUID(), username = normalizeUsername(request.body?.username), displayName = required(request.body?.displayName, 'Display name', 120);
    validatePassword(request.body?.password);
    const role = request.body?.role === 'admin' ? 'admin' : 'user';
    try { await transaction(db,async connection => {
      await connection.execute('INSERT INTO users (id,username,display_name,password_hash,role) VALUES (?,?,?,?,?)', [id, username, displayName, await hashPassword(request.body.password), role]);
      await connection.execute("INSERT INTO instance_members (instance_id,user_id,role) VALUES ('00000000-0000-4000-8000-000000000001',?,?)",[id,request.user.instanceKey==='DEFAULT'?role:'user']);
      if(request.user.instanceKey!=='DEFAULT') await connection.execute('INSERT INTO instance_members (instance_id,user_id,role) VALUES (?,?,?)',[request.user.instanceId,id,role]);
    }); }
    catch (error) { if (error.code === 'ER_DUP_ENTRY') throw Object.assign(new Error('That username already exists.'), { statusCode: 409 }); throw error; }
    await audit(db, request.user.id, 'user.created', 'user', id, { username, role });
    broadcast({ kind: 'user.created', entityId: id });
    return { id, username, displayName, role };
  });
  app.patch('/api/users/:id', admin, async request => {
    const [rows] = await db.execute('SELECT u.id,u.username,u.display_name AS displayName,im.role,u.active,u.password_hash AS passwordHash FROM users u JOIN instance_members im ON im.user_id=u.id WHERE u.id=? AND im.instance_id=?', [request.params.id,request.user.instanceId]);
    const current = rows[0];
    if (!current) throw Object.assign(new Error('User not found.'), { statusCode: 404 });
    const body = request.body || {}, username = normalizeUsername(body.username), displayName = required(body.displayName, 'Display name', 120);
    const role = body.role === 'admin' ? 'admin' : 'user', active = body.active !== false;
    if (request.params.id === request.user.id && !active) throw Object.assign(new Error('You cannot disable your own account.'), { statusCode: 400 });
    if (current.role === 'admin' && current.active && (role !== 'admin' || !active)) {
      const [counts] = await db.execute("SELECT COUNT(*) AS count FROM instance_members im JOIN users u ON u.id=im.user_id WHERE im.instance_id=? AND im.role='admin' AND u.active=TRUE AND u.id<>?", [request.user.instanceId,request.params.id]);
      if (!Number(counts[0].count)) throw Object.assign(new Error('At least one active administrator is required.'), { statusCode: 400 });
    }
    let passwordHash = current.passwordHash, passwordChanged = false;
    if (body.password != null && body.password !== '') { validatePassword(body.password); passwordHash = await hashPassword(body.password); passwordChanged = true; }
    try { await transaction(db,async connection => { await connection.execute('UPDATE users SET username=?,display_name=?,active=?,password_hash=? WHERE id=?', [username, displayName, active, passwordHash, request.params.id]); await connection.execute('UPDATE instance_members SET role=? WHERE instance_id=? AND user_id=?',[role,request.user.instanceId,request.params.id]); }); }
    catch (error) { if (error.code === 'ER_DUP_ENTRY') throw Object.assign(new Error('That username already exists.'), { statusCode: 409 }); throw error; }
    if (passwordChanged || !active) await db.execute('DELETE FROM sessions WHERE user_id=?', [request.params.id]);
    await audit(db, request.user.id, 'user.updated', 'user', request.params.id, { username, role, active, passwordChanged });
    broadcast({ kind: 'user.updated', entityId: request.params.id });
    return { id: request.params.id, username, displayName, role, active };
  });
  app.post('/api/itsm/groups', admin, async request => {
    const id=randomUUID(),name=required(request.body?.name,'Group name',120),description=optional(request.body?.description,'Description',500);
    try{await db.execute('INSERT INTO access_groups (id,instance_id,name,description,created_by) VALUES (?,?,?,?,?)',[id,request.user.instanceId,name,description,request.user.id]);}
    catch(error){if(error.code==='ER_DUP_ENTRY')throw Object.assign(new Error('That group already exists.'),{statusCode:409});throw error;}
    await audit(db,request.user.id,'itsm_group.created','access_group',id,{name});broadcast({kind:'itsm_group.created',entityId:id});return{id};
  });
  app.patch('/api/itsm/groups/:id', admin, async request => {
    const name=required(request.body?.name,'Group name',120),description=optional(request.body?.description,'Description',500);
    try{const[result]=await db.execute('UPDATE access_groups SET name=?,description=? WHERE id=? AND instance_id=?',[name,description,request.params.id,request.user.instanceId]);if(!result.affectedRows)throw Object.assign(new Error('Group not found.'),{statusCode:404});}
    catch(error){if(error.code==='ER_DUP_ENTRY')throw Object.assign(new Error('That group already exists.'),{statusCode:409});throw error;}
    await audit(db,request.user.id,'itsm_group.updated','access_group',request.params.id,{name});broadcast({kind:'itsm_group.updated',entityId:request.params.id});return{id:request.params.id};
  });
  app.put('/api/itsm/users/:id/groups', admin, async request => {
    const groupIds=[...new Set((Array.isArray(request.body?.groupIds)?request.body.groupIds:[]).map(String).filter(Boolean))];
    const[users]=await db.execute('SELECT u.id FROM users u JOIN instance_members im ON im.user_id=u.id WHERE u.id=? AND im.instance_id=?',[request.params.id,request.user.instanceId]);if(!users[0])throw Object.assign(new Error('User not found.'),{statusCode:404});
    if(groupIds.length){const placeholders=groupIds.map(()=>'?').join(','),[groups]=await db.execute(`SELECT id FROM access_groups WHERE instance_id=? AND id IN (${placeholders})`,[request.user.instanceId,...groupIds]);if(groups.length!==groupIds.length)throw Object.assign(new Error('Choose valid operator groups.'),{statusCode:400});}
    await transaction(db,async connection=>{await connection.execute('DELETE agm FROM access_group_members agm JOIN access_groups g ON g.id=agm.group_id WHERE agm.user_id=? AND g.instance_id=?',[request.params.id,request.user.instanceId]);for(const groupId of groupIds)await connection.execute('INSERT INTO access_group_members (group_id,user_id) VALUES (?,?)',[groupId,request.params.id]);});
    await audit(db,request.user.id,'itsm_user_groups.updated','user',request.params.id,{groupIds});broadcast({kind:'itsm_user_groups.updated',entityId:request.params.id});return{ok:true};
  });
  app.put('/api/itsm/groups/:id/members', admin, async request => {
    const userIds=[...new Set((Array.isArray(request.body?.userIds)?request.body.userIds:[]).map(String).filter(Boolean))];
    const[groups]=await db.execute('SELECT id FROM access_groups WHERE id=? AND instance_id=?',[request.params.id,request.user.instanceId]);if(!groups[0])throw Object.assign(new Error('Group not found.'),{statusCode:404});
    if(userIds.length){const placeholders=userIds.map(()=>'?').join(','),[users]=await db.execute(`SELECT u.id FROM users u JOIN instance_members im ON im.user_id=u.id WHERE im.instance_id=? AND u.id IN (${placeholders})`,[request.user.instanceId,...userIds]);if(users.length!==userIds.length)throw Object.assign(new Error('Choose valid operators.'),{statusCode:400});}
    await transaction(db,async connection=>{await connection.execute('DELETE FROM access_group_members WHERE group_id=?',[request.params.id]);for(const userId of userIds)await connection.execute('INSERT INTO access_group_members (group_id,user_id) VALUES (?,?)',[request.params.id,userId]);});
    await audit(db,request.user.id,'itsm_group_members.updated','access_group',request.params.id,{userIds});broadcast({kind:'itsm_group_members.updated',entityId:request.params.id});return{ok:true};
  });

  const clientType=value=>{const type=String(value||'');if(!['company','natural_person'].includes(type))throw Object.assign(new Error('Choose whether the client is a company or a natural person.'),{statusCode:400});return type;};
  const clientKvkValues=(body,type)=>{if(type!=='company')return{kvkNumber:null,rsin:null,legalForm:null,tradeNames:null,sbiActivities:null,nonMailing:null,verified:false};const kvkNumber=String(body.kvkNumber||'').trim()?validateKvkNumber(body.kvkNumber):null,rsin=String(body.rsin||'').trim();if(rsin&&!/^\d{9}$/.test(rsin))throw Object.assign(new Error('An RSIN must contain exactly 9 digits.'),{statusCode:400});let tradeNames=jsonValue(body.tradeNames,[]),sbiActivities=jsonValue(body.sbiActivities,[]);if(!Array.isArray(tradeNames)||tradeNames.length>100)throw Object.assign(new Error('Invalid KvK trade names.'),{statusCode:400});tradeNames=tradeNames.map(value=>String(value).trim()).filter(Boolean).slice(0,100);if(tradeNames.some(value=>value.length>200))throw Object.assign(new Error('A KvK trade name is too long.'),{statusCode:400});if(!Array.isArray(sbiActivities)||sbiActivities.length>100)throw Object.assign(new Error('Invalid KvK SBI activities.'),{statusCode:400});sbiActivities=sbiActivities.map(item=>({code:String(item?.code||'').slice(0,10),description:String(item?.description||'').slice(0,500),main:Boolean(item?.main)}));return{kvkNumber,rsin:rsin||null,legalForm:optional(body.legalForm,'Legal form',200),tradeNames:tradeNames.length?tradeNames:null,sbiActivities:sbiActivities.length?sbiActivities:null,nonMailing:body.kvkNonMailing===''||body.kvkNonMailing==null?null:body.kvkNonMailing===true||body.kvkNonMailing==='true',verified:body.kvkVerified===true||body.kvkVerified==='true'};};
  app.get('/api/kvk/search',user,async request=>kvk.search(request.query?.q));
  app.get('/api/kvk/companies/:kvkNumber',user,async request=>kvk.profile(request.params.kvkNumber));
  app.get('/api/clients', user, async request => {
    const [rows] = await db.execute('SELECT id,client_type AS clientType,kvk_number AS kvkNumber,code,name,email,phone,address_text AS address,notes,created_at AS createdAt,updated_at AS updatedAt FROM clients WHERE instance_id=? ORDER BY name',[request.user.instanceId]);
    return { clients: rows };
  });
  app.post('/api/clients', user, async request => {
    const body = request.body || {}, id = randomUUID(), type=clientType(body.clientType),name = required(body.name, type==='natural_person'?'Person name':'Company name', 200),kvkData=clientKvkValues(body,type);
    const code = optional(body.code, 'Client code', 50), emailAddress = optional(body.email, 'E-mail address', 320), phone = optional(body.phone, 'Phone', 50);
    if (emailAddress && !/^[^\s@]+@[^\s@]+$/.test(emailAddress)) throw Object.assign(new Error('Use a valid e-mail address.'), { statusCode: 400 });
    try { await transaction(db,async connection=>{await connection.execute('INSERT INTO clients (id,instance_id,client_type,kvk_number,rsin,legal_form,trade_names_json,sbi_activities_json,kvk_non_mailing,kvk_verified_at,code,name,email,phone,address_text,notes,created_by) VALUES (?,?,?,?,?,?,?,?,?,IF(?,UTC_TIMESTAMP(6),NULL),?,?,?,?,?,?,?)', [id,request.user.instanceId,type,kvkData.kvkNumber,kvkData.rsin,kvkData.legalForm,kvkData.tradeNames?JSON.stringify(kvkData.tradeNames):null,kvkData.sbiActivities?JSON.stringify(kvkData.sbiActivities):null,kvkData.nonMailing,kvkData.verified,code,name,emailAddress,phone,optional(body.address,'Address',65535),optional(body.notes,'Notes',65535),request.user.id]);if(type==='natural_person')await connection.execute('INSERT INTO client_contacts (id,client_id,name,email,phone,notes,primary_marker,natural_person_marker,preferred_language,created_by) VALUES (?,?,?,?,?,?,?,?,?,?)',[randomUUID(),id,name,emailAddress,phone,optional(body.notes,'Notes',65535),1,1,'nl_NL',request.user.id]);}); }
    catch (error) { if (error.code === 'ER_DUP_ENTRY') throw Object.assign(new Error(error.message?.includes('clients_instance_kvk_uq')?'That KvK company already exists in this instance.':'That client code already exists.'), { statusCode: 409 }); throw error; }
    await audit(db, request.user.id, 'client.created', 'client', id, { name,clientType:type,kvkNumber:kvkData.kvkNumber });
    broadcast({ kind: 'client.created', entityId: id });
    return { id };
  });
  app.get('/api/clients/:id', user, async request => {
    const [clients] = await db.execute('SELECT id,client_type AS clientType,kvk_number AS kvkNumber,rsin,legal_form AS legalForm,trade_names_json AS tradeNames,sbi_activities_json AS sbiActivities,kvk_non_mailing AS kvkNonMailing,kvk_verified_at AS kvkVerifiedAt,code,name,email,phone,address_text AS address,notes,created_at AS createdAt,updated_at AS updatedAt FROM clients WHERE id=? AND instance_id=?', [request.params.id,request.user.instanceId]);
    if (!clients[0]) throw Object.assign(new Error('Client not found.'), { statusCode: 404 });
    const [contacts] = await db.execute('SELECT id,client_id AS clientId,name,job_title AS jobTitle,department,email,phone,mobile,notes,(primary_marker=1) AS isPrimary,(natural_person_marker=1) AS representsClient,itsm_portal_enabled AS portalEnabled,itsm_portal_manager AS portalManager,itsm_portal_infra_shop AS portalInfraShop,preferred_language AS preferredLanguage,created_at AS createdAt,updated_at AS updatedAt FROM client_contacts WHERE client_id=? ORDER BY primary_marker DESC,name', [request.params.id]);
    const [dossiers] = await db.execute(`SELECT d.id,d.reference,d.title,d.status,d.is_private AS private,d.description,d.opened_at AS openedAt,d.closed_at AS closedAt,d.client_id AS clientId,c.name AS clientName,d.parent_dossier_id AS parentDossierId,p.reference AS parentReference,d.sub_dossier_number AS subDossierNumber,d.primary_worker_id AS primaryWorkerId,pw.display_name AS primaryWorkerName,d.secondary_worker_id AS secondaryWorkerId,sw.display_name AS secondaryWorkerName,
      (SELECT COUNT(*) FROM dossier_messages dm WHERE dm.dossier_id=d.id) AS messageCount,
      (SELECT COUNT(*) FROM dossier_documents dd WHERE dd.dossier_id=d.id) AS documentCount,
      (SELECT COALESCE(SUM(te.duration_seconds),0) FROM time_entries te WHERE te.dossier_id=d.id) AS timeSeconds,
      (SELECT COALESCE(SUM(te.duration_seconds),0) FROM time_entries te WHERE te.dossier_id=d.id AND te.billable=TRUE) AS billableSeconds
      FROM dossiers d LEFT JOIN dossiers p ON p.id=d.parent_dossier_id LEFT JOIN clients c ON c.id=d.client_id LEFT JOIN users pw ON pw.id=d.primary_worker_id LEFT JOIN users sw ON sw.id=d.secondary_worker_id WHERE d.client_id=? AND d.instance_id=? AND (d.is_private=FALSE OR d.primary_worker_id=? OR d.secondary_worker_id=?) ORDER BY COALESCE(p.reference,d.reference) DESC,(d.parent_dossier_id IS NOT NULL),d.sub_dossier_number`, [request.params.id,request.user.instanceId,request.user.id,request.user.id]);
    return { client:{...clients[0],tradeNames:jsonValue(clients[0].tradeNames,[]),sbiActivities:jsonValue(clients[0].sbiActivities,[])}, contacts, dossiers };
  });
  app.patch('/api/clients/:id', user, async request => {
    const [rows] = await db.execute('SELECT id,client_type AS clientType,kvk_number AS kvkNumber,kvk_verified_at AS kvkVerifiedAt FROM clients WHERE id=? AND instance_id=?', [request.params.id,request.user.instanceId]);
    if (!rows[0]) throw Object.assign(new Error('Client not found.'), { statusCode: 404 });
    const body = request.body || {}, type=rows[0].clientType,name = required(body.name, type==='natural_person'?'Person name':'Company name', 200),kvkData=clientKvkValues(body,type);if(kvkData.kvkNumber!==rows[0].kvkNumber&&!kvkData.verified)Object.assign(kvkData,{rsin:null,legalForm:null,tradeNames:null,sbiActivities:null,nonMailing:null});const verifiedAt=kvkData.verified?new Date():kvkData.kvkNumber===rows[0].kvkNumber?rows[0].kvkVerifiedAt:null;
    const code = optional(body.code, 'Client code', 50), emailAddress = optional(body.email, 'E-mail address', 320), phone = optional(body.phone, 'Phone', 50);
    if (emailAddress && !/^[^\s@]+@[^\s@]+$/.test(emailAddress)) throw Object.assign(new Error('Use a valid e-mail address.'), { statusCode: 400 });
    const notes=optional(body.notes,'Notes',65535);
    try { await transaction(db,async connection=>{await connection.execute('UPDATE clients SET kvk_number=?,rsin=?,legal_form=?,trade_names_json=?,sbi_activities_json=?,kvk_non_mailing=?,kvk_verified_at=?,code=?,name=?,email=?,phone=?,address_text=?,notes=? WHERE id=? AND instance_id=?', [kvkData.kvkNumber,kvkData.rsin,kvkData.legalForm,kvkData.tradeNames?JSON.stringify(kvkData.tradeNames):null,kvkData.sbiActivities?JSON.stringify(kvkData.sbiActivities):null,kvkData.nonMailing,verifiedAt,code,name,emailAddress,phone,optional(body.address,'Address',65535),notes,request.params.id,request.user.instanceId]);if(type==='natural_person'){const[result]=await connection.execute('UPDATE client_contacts SET name=?,email=?,phone=?,notes=?,primary_marker=1 WHERE client_id=? AND natural_person_marker=1',[name,emailAddress,phone,notes,request.params.id]);if(!result.affectedRows)await connection.execute('INSERT INTO client_contacts (id,client_id,name,email,phone,notes,primary_marker,natural_person_marker,preferred_language,created_by) VALUES (?,?,?,?,?,?,?,?,?,?)',[randomUUID(),request.params.id,name,emailAddress,phone,notes,1,1,'nl_NL',request.user.id]);}}); }
    catch (error) { if (error.code === 'ER_DUP_ENTRY') throw Object.assign(new Error(error.message?.includes('clients_instance_kvk_uq')?'That KvK company already exists in this instance.':'That client code already exists.'), { statusCode: 409 }); throw error; }
    await audit(db, request.user.id, 'client.updated', 'client', request.params.id, { name,clientType:type,kvkNumber:kvkData.kvkNumber });
    broadcast({ kind: 'client.updated', entityId: request.params.id });
    return { id: request.params.id };
  });
  app.post('/api/clients/:id/contacts', user, async request => {
    const body = request.body || {}, id = randomUUID(), name = required(body.name, 'Contact name', 200);
    const emailAddress = optional(body.email, 'E-mail address', 320), isPrimary = body.isPrimary === true;
    if (emailAddress && !/^[^\s@]+@[^\s@]+$/.test(emailAddress)) throw Object.assign(new Error('Use a valid e-mail address.'), { statusCode: 400 });
    await transaction(db, async connection => {
      const [clients] = await connection.execute('SELECT id,client_type AS clientType FROM clients WHERE id=? AND instance_id=? FOR UPDATE', [request.params.id,request.user.instanceId]);
      if (!clients[0]) throw Object.assign(new Error('Client not found.'), { statusCode: 404 });
      if(clients[0].clientType==='natural_person')throw Object.assign(new Error('A natural person is already its own contact. Additional contacts cannot be added.'),{statusCode:409});
      if (isPrimary) await connection.execute('UPDATE client_contacts SET primary_marker=NULL WHERE client_id=?', [request.params.id]);
      await connection.execute('INSERT INTO client_contacts (id,client_id,name,job_title,department,email,phone,mobile,notes,primary_marker,preferred_language,created_by) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)', [id, request.params.id, name, optional(body.jobTitle, 'Job title', 150), optional(body.department, 'Department', 150), emailAddress, optional(body.phone, 'Phone', 50), optional(body.mobile, 'Mobile', 50), optional(body.notes, 'Notes', 65535), isPrimary ? 1 : null, optional(body.preferredLanguage, 'Preferred language', 12) || 'nl_NL', request.user.id]);
    });
    await audit(db, request.user.id, 'client_contact.created', 'client_contact', id, { clientId: request.params.id, name, isPrimary });
    broadcast({ kind: 'client_contact.created', entityId: request.params.id, contactId: id });
    return { id };
  });
  app.patch('/api/clients/:id/contacts/:contactId', user, async request => {
    const body = request.body || {}, name = required(body.name, 'Contact name', 200);
    const emailAddress = optional(body.email, 'E-mail address', 320), isPrimary = body.isPrimary === true;
    if (emailAddress && !/^[^\s@]+@[^\s@]+$/.test(emailAddress)) throw Object.assign(new Error('Use a valid e-mail address.'), { statusCode: 400 });
    await transaction(db, async connection => {
      const [clients] = await connection.execute('SELECT id,client_type AS clientType FROM clients WHERE id=? AND instance_id=? FOR UPDATE', [request.params.id,request.user.instanceId]);
      if (!clients[0]) throw Object.assign(new Error('Client not found.'), { statusCode: 404 });
      const [contacts] = await connection.execute('SELECT id,natural_person_marker AS naturalPersonMarker FROM client_contacts WHERE id=? AND client_id=?', [request.params.contactId, request.params.id]);
      if (!contacts[0]) throw Object.assign(new Error('Contact not found.'), { statusCode: 404 });
      if(clients[0].clientType==='natural_person'||contacts[0].naturalPersonMarker)throw Object.assign(new Error('Edit this natural person through the client card.'),{statusCode:409});
      if (isPrimary) await connection.execute('UPDATE client_contacts SET primary_marker=NULL WHERE client_id=?', [request.params.id]);
      await connection.execute('UPDATE client_contacts SET name=?,job_title=?,department=?,email=?,phone=?,mobile=?,notes=?,primary_marker=?,preferred_language=? WHERE id=? AND client_id=?', [name, optional(body.jobTitle, 'Job title', 150), optional(body.department, 'Department', 150), emailAddress, optional(body.phone, 'Phone', 50), optional(body.mobile, 'Mobile', 50), optional(body.notes, 'Notes', 65535), isPrimary ? 1 : null, optional(body.preferredLanguage, 'Preferred language', 12) || 'nl_NL', request.params.contactId, request.params.id]);
    });
    await audit(db, request.user.id, 'client_contact.updated', 'client_contact', request.params.contactId, { clientId: request.params.id, name, isPrimary });
    broadcast({ kind: 'client_contact.updated', entityId: request.params.id, contactId: request.params.contactId });
    return { id: request.params.contactId };
  });
  app.patch('/api/clients/:id/contacts/:contactId/portal', admin, async request => {
    const body=request.body||{},enabled=body.enabled===true,manager=enabled&&body.manager===true,infraShop=enabled&&body.infraShop===true;
    const[contacts]=await db.execute(`SELECT cc.id,cc.email,cc.itsm_portal_password_hash AS passwordHash FROM client_contacts cc JOIN clients c ON c.id=cc.client_id WHERE cc.id=? AND cc.client_id=? AND c.instance_id=?`,[request.params.contactId,request.params.id,request.user.instanceId]);
    if(!contacts[0])throw Object.assign(new Error('Contact not found.'),{statusCode:404});
    let passwordHash=null;if(body.password){validatePassword(String(body.password));passwordHash=await hashPassword(String(body.password));}
    if(enabled&&!contacts[0].email)throw Object.assign(new Error('Add an e-mail address to the contact before enabling portal access.'),{statusCode:400});
    if(enabled&&!contacts[0].passwordHash&&!passwordHash)throw Object.assign(new Error('Set an initial portal password.'),{statusCode:400});
    await db.execute(`UPDATE client_contacts SET itsm_portal_enabled=?,itsm_portal_manager=?,itsm_portal_infra_shop=?,itsm_portal_password_hash=COALESCE(?,itsm_portal_password_hash) WHERE id=?`,[enabled,manager,infraShop,passwordHash,request.params.contactId]);
    if(!enabled)await db.execute('DELETE FROM itsm_portal_sessions WHERE contact_id=?',[request.params.contactId]);
    await audit(db,request.user.id,'portal_contact.updated','client_contact',request.params.contactId,{enabled,manager,infraShop,passwordChanged:Boolean(passwordHash)});return{ok:true};
  });

  app.get('/api/dossier-party-roles', user, async request => {
    const[roles]=await db.execute(`SELECT id,name,description,color,active,sort_order AS sortOrder FROM dossier_party_roles WHERE instance_id=? ${request.user.role==='admin'?'':'AND active=TRUE'} ORDER BY sort_order,name`,[request.user.instanceId]);
    return{dossierPartyRoles:roles};
  });
  app.post('/api/dossier-party-roles', admin, async request => {
    const values=dossierPartyRoleValues(request.body),id=randomUUID();
    try{await db.execute('INSERT INTO dossier_party_roles (id,instance_id,name,description,color,active,sort_order) VALUES (?,?,?,?,?,?,?)',[id,request.user.instanceId,values.name,values.description,values.color,values.active,values.sortOrder]);}
    catch(error){if(error.code==='ER_DUP_ENTRY')throw Object.assign(new Error('That dossier party role already exists.'),{statusCode:409});throw error;}
    await audit(db,request.user.id,'dossier_party_role.created','dossier_party_role',id,{name:values.name});broadcast({kind:'dossier_party_roles.updated',entityId:id});return{id};
  });
  app.patch('/api/dossier-party-roles/:id', admin, async request => {
    const values=dossierPartyRoleValues(request.body);
    try{const[result]=await db.execute('UPDATE dossier_party_roles SET name=?,description=?,color=?,active=?,sort_order=? WHERE id=? AND instance_id=?',[values.name,values.description,values.color,values.active,values.sortOrder,request.params.id,request.user.instanceId]);if(!result.affectedRows)throw Object.assign(new Error('Dossier party role not found.'),{statusCode:404});}
    catch(error){if(error.code==='ER_DUP_ENTRY')throw Object.assign(new Error('That dossier party role already exists.'),{statusCode:409});throw error;}
    await audit(db,request.user.id,'dossier_party_role.updated','dossier_party_role',request.params.id,{name:values.name});broadcast({kind:'dossier_party_roles.updated',entityId:request.params.id});return{id:request.params.id};
  });
  app.get('/api/contact-directory', user, async request => {
    const[contacts]=await db.execute(`SELECT cc.id,cc.name,cc.job_title AS jobTitle,cc.email,cc.phone,cc.mobile,c.id AS clientId,c.name AS clientName
      FROM client_contacts cc JOIN clients c ON c.id=cc.client_id WHERE c.instance_id=? ORDER BY c.name,cc.name`,[request.user.instanceId]);
    return{contacts};
  });

  app.get('/api/dossier-lifecycle', user, async request => {
    const [statuses]=await db.execute(`SELECT id,status_key AS statusKey,name,description,color,lifecycle_phase AS lifecyclePhase,(initial_marker=1) AS initial,is_closed AS closed,is_archived AS archived,active,sort_order AS sortOrder
      FROM dossier_statuses WHERE instance_id=? ORDER BY sort_order,name`,[request.user.instanceId]);
    const [transitions]=await db.execute(`SELECT t.from_status_id AS fromStatusId,t.to_status_id AS toStatusId,t.requires_note AS requiresNote
      FROM dossier_status_transitions t JOIN dossier_statuses f ON f.id=t.from_status_id JOIN dossier_statuses target ON target.id=t.to_status_id
      WHERE f.instance_id=? AND target.instance_id=? AND (target.active=TRUE OR ?='admin')`,[request.user.instanceId,request.user.instanceId,request.user.role]);
    return { dossierStatuses:statuses,dossierTransitions:transitions };
  });
  app.post('/api/dossier-statuses', admin, async request => {
    const values=dossierStatusValues(request.body),statusKey=String(request.body?.statusKey||'').trim().toLowerCase();
    if(!/^[a-z][a-z0-9_]{1,39}$/.test(statusKey))throw Object.assign(new Error('Status key must contain 2–40 lowercase letters, numbers or underscores and start with a letter.'),{statusCode:400});
    const id=randomUUID();
    try{await transaction(db,async connection=>{if(values.initial)await connection.execute('UPDATE dossier_statuses SET initial_marker=NULL WHERE instance_id=?',[request.user.instanceId]);await connection.execute(`INSERT INTO dossier_statuses (id,instance_id,status_key,name,description,color,lifecycle_phase,initial_marker,is_closed,is_archived,active,sort_order) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,[id,request.user.instanceId,statusKey,values.name,values.description,values.color,values.lifecyclePhase,values.initial?1:null,values.closed,values.archived,values.active,values.sortOrder]);});}
    catch(error){if(error.code==='ER_DUP_ENTRY')throw Object.assign(new Error('That dossier status key or name already exists.'),{statusCode:409});throw error;}
    await audit(db,request.user.id,'dossier_status.created','dossier_status',id,{statusKey,name:values.name});broadcast({kind:'dossier_lifecycle.updated',entityId:id});return{id};
  });
  app.patch('/api/dossier-statuses/:id', admin, async request => {
    const values=dossierStatusValues(request.body);
    try{await transaction(db,async connection=>{const[rows]=await connection.execute('SELECT id,initial_marker AS initialMarker FROM dossier_statuses WHERE id=? AND instance_id=? FOR UPDATE',[request.params.id,request.user.instanceId]);if(!rows[0])throw Object.assign(new Error('Dossier status not found.'),{statusCode:404});if(rows[0].initialMarker&&!values.initial)throw Object.assign(new Error('Assign another initial status before removing this one.'),{statusCode:400});if(values.initial)await connection.execute('UPDATE dossier_statuses SET initial_marker=NULL WHERE instance_id=?',[request.user.instanceId]);const[result]=await connection.execute('UPDATE dossier_statuses SET name=?,description=?,color=?,lifecycle_phase=?,initial_marker=?,is_closed=?,is_archived=?,active=?,sort_order=? WHERE id=? AND instance_id=?',[values.name,values.description,values.color,values.lifecyclePhase,values.initial?1:null,values.closed,values.archived,values.active,values.sortOrder,request.params.id,request.user.instanceId]);if(!result.affectedRows)throw Object.assign(new Error('Dossier status not found.'),{statusCode:404});});}
    catch(error){if(error.code==='ER_DUP_ENTRY')throw Object.assign(new Error('That dossier status name already exists.'),{statusCode:409});throw error;}
    await audit(db,request.user.id,'dossier_status.updated','dossier_status',request.params.id,{name:values.name});broadcast({kind:'dossier_lifecycle.updated',entityId:request.params.id});return{id:request.params.id};
  });
  app.put('/api/dossier-statuses/:id/transitions', admin, async request => {
    const supplied=Array.isArray(request.body?.transitions)?request.body.transitions:[];if(supplied.length>100)throw Object.assign(new Error('Too many status transitions.'),{statusCode:400});
    const normalized=[],seen=new Set();for(const item of supplied){const toStatusId=required(item?.toStatusId,'Target status',36);if(toStatusId===request.params.id||seen.has(toStatusId))continue;seen.add(toStatusId);normalized.push({toStatusId,requiresNote:item?.requiresNote===true});}
    await transaction(db,async connection=>{const ids=[request.params.id,...normalized.map(item=>item.toStatusId)],placeholders=ids.map(()=>'?').join(',');const[statuses]=await connection.execute(`SELECT id FROM dossier_statuses WHERE instance_id=? AND id IN (${placeholders})`,[request.user.instanceId,...ids]);if(statuses.length!==ids.length)throw Object.assign(new Error('One or more lifecycle statuses are unavailable.'),{statusCode:400});await connection.execute('DELETE FROM dossier_status_transitions WHERE from_status_id=?',[request.params.id]);for(const item of normalized)await connection.execute('INSERT INTO dossier_status_transitions (from_status_id,to_status_id,requires_note) VALUES (?,?,?)',[request.params.id,item.toStatusId,item.requiresNote]);});
    await audit(db,request.user.id,'dossier_status.transitions_updated','dossier_status',request.params.id,{transitions:normalized});broadcast({kind:'dossier_lifecycle.updated',entityId:request.params.id});return{transitions:normalized};
  });

  app.get('/api/dossiers', user, async request => {
    const [rows] = await db.execute(`SELECT d.id,d.reference,d.title,d.status,d.is_private AS private,d.portal_access AS portalAccess,d.description,d.opened_at AS openedAt,d.closed_at AS closedAt,d.client_id AS clientId,c.name AS clientName,d.parent_dossier_id AS parentDossierId,p.reference AS parentReference,d.sub_dossier_number AS subDossierNumber,d.primary_worker_id AS primaryWorkerId,pw.display_name AS primaryWorkerName,d.secondary_worker_id AS secondaryWorkerId,sw.display_name AS secondaryWorkerName,
      (SELECT COUNT(*) FROM dossier_messages dm WHERE dm.dossier_id=d.id) AS messageCount,
      (SELECT COUNT(*) FROM dossier_documents dd WHERE dd.dossier_id=d.id) AS documentCount,
      (SELECT COALESCE(SUM(te.duration_seconds),0) FROM time_entries te WHERE te.dossier_id=d.id) AS timeSeconds,
      (SELECT COALESCE(SUM(te.duration_seconds),0) FROM time_entries te WHERE te.dossier_id=d.id AND te.billable=TRUE) AS billableSeconds
      FROM dossiers d LEFT JOIN dossiers p ON p.id=d.parent_dossier_id LEFT JOIN clients c ON c.id=d.client_id LEFT JOIN users pw ON pw.id=d.primary_worker_id LEFT JOIN users sw ON sw.id=d.secondary_worker_id WHERE d.instance_id=? AND (d.is_private=FALSE OR d.primary_worker_id=? OR d.secondary_worker_id=?) ORDER BY COALESCE(p.reference,d.reference) DESC,(d.parent_dossier_id IS NOT NULL),d.sub_dossier_number`, [request.user.instanceId,request.user.id,request.user.id]);
    return { dossiers: rows };
  });
  app.post('/api/dossiers', user, async request => {
    const body = request.body || {}, id = randomUUID(), title = required(body.title, 'Title', 240);
    const clientId = optional(body.clientId, 'Client ID', 36), parentDossierId=optional(body.parentDossierId,'Parent dossier ID',36),openedAt = dateOnly(body.openedAt || new Date().toISOString().slice(0, 10), 'Opened on');
    const { primaryWorkerId, secondaryWorkerId } = await dossierWorkers(body, request.user);
    const privateDossier = body.private === true || body.private === 'true',portalAccess=!privateDossier&&(body.portalAccess===true||body.portalAccess==='true');
    const customValues = await validateDossierCustomValues(body.customFields, request.user);
    if (privateDossier && !primaryWorkerId && !secondaryWorkerId) throw Object.assign(new Error('A private dossier requires at least one worker.'), { statusCode: 400 });
    if(portalAccess&&!clientId)throw Object.assign(new Error('Choose a client before sharing a dossier in the portal.'),{statusCode:400});
    if (clientId) { const [clients] = await db.execute('SELECT id FROM clients WHERE id=? AND instance_id=?', [clientId,request.user.instanceId]); if (!clients[0]) throw Object.assign(new Error('Choose a valid client.'), { statusCode: 400 }); }
    let reference,subDossierNumber=null,initialStatus;
    try {
      await transaction(db, async connection => {
        const[initialStatuses]=await connection.execute('SELECT status_key AS statusKey FROM dossier_statuses WHERE instance_id=? AND initial_marker=1 AND active=TRUE FOR UPDATE',[request.user.instanceId]);
        if(!initialStatuses[0])throw Object.assign(new Error('Configure one active initial dossier status before creating dossiers.'),{statusCode:409});initialStatus=initialStatuses[0].statusKey;
        if(parentDossierId){
          const[parents]=await connection.execute(`SELECT id,reference,parent_dossier_id AS parentDossierId FROM dossiers WHERE id=? AND instance_id=? AND (is_private=FALSE OR primary_worker_id=? OR secondary_worker_id=?) FOR UPDATE`,[parentDossierId,request.user.instanceId,request.user.id,request.user.id]);
          const parent=parents[0];
          if(!parent)throw Object.assign(new Error('Parent dossier not found or unavailable.'),{statusCode:404});
          if(parent.parentDossierId)throw Object.assign(new Error('Sub-dossiers cannot contain another level of sub-dossiers.'),{statusCode:400});
          if(parent.reference.length>77)throw Object.assign(new Error('This legacy dossier reference is too long to add a sub-dossier suffix.'),{statusCode:409});
          const[numbers]=await connection.execute('SELECT COALESCE(MAX(sub_dossier_number),0) AS lastValue FROM dossiers WHERE parent_dossier_id=?',[parentDossierId]);
          subDossierNumber=Number(numbers[0]?.lastValue||0)+1;
          while(subDossierNumber<=99){
            reference=`${parent.reference}.${String(subDossierNumber).padStart(2,'0')}`;
            const[conflicts]=await connection.execute('SELECT id FROM dossiers WHERE instance_id=? AND reference=? LIMIT 1',[request.user.instanceId,reference]);
            if(!conflicts[0])break;
            subDossierNumber+=1;
          }
          if(subDossierNumber>99)throw Object.assign(new Error('This dossier already has the maximum of 99 sub-dossiers.'),{statusCode:409});
        }else reference=await nextDossierReference(connection,request.user.instanceId,openedAt);
        await connection.execute('INSERT INTO dossiers (id,instance_id,reference,title,client_id,parent_dossier_id,sub_dossier_number,primary_worker_id,secondary_worker_id,is_private,portal_access,status,description,opened_at,created_by) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)', [id,request.user.instanceId,reference,title,clientId,parentDossierId,subDossierNumber,primaryWorkerId,secondaryWorkerId,privateDossier,portalAccess,initialStatus,optional(body.description,'Description',65535),openedAt,request.user.id]);
        await connection.execute('INSERT INTO dossier_status_history (id,dossier_id,to_status_key,changed_by,note) VALUES (?,?,?,?,?)',[randomUUID(),id,initialStatus,request.user.id,'Dossier created']);
        await saveDossierCustomValues(connection, id, customValues, request.user.id);
      });
    }
    catch (error) { if (error.code === 'ER_DUP_ENTRY') throw Object.assign(new Error('The generated dossier number already exists. Run the latest database migrations and try again.'), { statusCode: 409 }); throw error; }
    await audit(db, request.user.id, 'dossier.created', 'dossier', id, { reference,parentDossierId,subDossierNumber, primaryWorkerId, secondaryWorkerId, private: privateDossier, customFieldIds: customValues.filter(item => item.value != null).map(item => item.fieldId) });
    await broadcastDossier(id, { kind: 'dossier.created', entityId: id });
    return { id,reference };
  });
  app.patch('/api/dossiers/:id', user, async request => {
    await requireDossierAccess(request.params.id, request.user);
    const[existingDossiers]=await db.execute('SELECT reference,status,closed_at AS closedAt FROM dossiers WHERE id=? AND instance_id=?',[request.params.id,request.user.instanceId]);
    if(!existingDossiers[0])throw Object.assign(new Error('Dossier not found.'),{statusCode:404});
    const body = request.body || {}, reference = existingDossiers[0].reference, title = required(body.title, 'Title', 240);
    const clientId = optional(body.clientId, 'Client ID', 36), status = existingDossiers[0].status;
    const { primaryWorkerId, secondaryWorkerId } = await dossierWorkers(body, request.user);
    const privateDossier = body.private === true || body.private === 'true',portalAccess=!privateDossier&&(body.portalAccess===true||body.portalAccess==='true');
    const customValues = Object.hasOwn(body, 'customFields') ? await validateDossierCustomValues(body.customFields, request.user) : null;
    if (privateDossier && !primaryWorkerId && !secondaryWorkerId) throw Object.assign(new Error('A private dossier requires at least one worker.'), { statusCode: 400 });
    const openedAt = dateOnly(body.openedAt, 'Opened on'), closedAt = existingDossiers[0].closedAt;
    if(portalAccess&&!clientId)throw Object.assign(new Error('Choose a client before sharing a dossier in the portal.'),{statusCode:400});
    if (clientId) { const [clients] = await db.execute('SELECT id FROM clients WHERE id=? AND instance_id=?', [clientId,request.user.instanceId]); if (!clients[0]) throw Object.assign(new Error('Choose a valid client.'), { statusCode: 400 }); }
    try {
      await transaction(db, async connection => {
        await connection.execute('UPDATE dossiers SET reference=?,title=?,client_id=?,primary_worker_id=?,secondary_worker_id=?,is_private=?,portal_access=?,status=?,description=?,opened_at=?,closed_at=? WHERE id=? AND instance_id=?', [reference,title,clientId,primaryWorkerId,secondaryWorkerId,privateDossier,portalAccess,status,optional(body.description,'Description',65535),openedAt,closedAt,request.params.id,request.user.instanceId]);
        if (customValues) await saveDossierCustomValues(connection, request.params.id, customValues, request.user.id);
      });
    }
    catch (error) { if (error.code === 'ER_DUP_ENTRY') throw Object.assign(new Error('That dossier reference already exists.'), { statusCode: 409 }); throw error; }
    await audit(db, request.user.id, 'dossier.updated', 'dossier', request.params.id, { reference, status, primaryWorkerId, secondaryWorkerId, private: privateDossier, customFieldIds: customValues?.map(item => item.fieldId) || [] });
    await broadcastDossier(request.params.id, { kind: 'dossier.updated', entityId: request.params.id });
    return { id: request.params.id };
  });
  app.get('/api/dossiers/:id', user, async request => {
    const [dossiers] = await db.execute(`SELECT d.id,d.reference,d.title,d.status,d.is_private AS private,d.portal_access AS portalAccess,d.description,d.opened_at AS openedAt,d.closed_at AS closedAt,d.client_id AS clientId,c.name AS clientName,c.email AS clientEmail,d.parent_dossier_id AS parentDossierId,p.reference AS parentReference,p.title AS parentTitle,d.sub_dossier_number AS subDossierNumber,d.primary_worker_id AS primaryWorkerId,pw.display_name AS primaryWorkerName,d.secondary_worker_id AS secondaryWorkerId,sw.display_name AS secondaryWorkerName,d.created_at AS createdAt,d.updated_at AS updatedAt FROM dossiers d LEFT JOIN dossiers p ON p.id=d.parent_dossier_id AND (p.is_private=FALSE OR p.primary_worker_id=? OR p.secondary_worker_id=?) LEFT JOIN clients c ON c.id=d.client_id LEFT JOIN users pw ON pw.id=d.primary_worker_id LEFT JOIN users sw ON sw.id=d.secondary_worker_id WHERE d.id=? AND d.instance_id=? AND (d.is_private=FALSE OR d.primary_worker_id=? OR d.secondary_worker_id=?)`, [request.user.id,request.user.id,request.params.id,request.user.instanceId,request.user.id,request.user.id]);
    if (!dossiers[0]) throw Object.assign(new Error('Dossier not found.'), { statusCode: 404 });
    const [documents] = await db.execute(`SELECT dd.id,dd.folder_id AS folderId,dd.portal_access AS portalAccess,dd.original_name AS name,dd.content_type AS contentType,dd.size_bytes AS size,dd.revision,dd.created_at AS createdAt,dd.modified_at AS modifiedAt,u.display_name AS uploadedBy,COALESCE(mu.display_name,u.display_name) AS modifiedBy FROM dossier_documents dd JOIN users u ON u.id=dd.uploaded_by LEFT JOIN users mu ON mu.id=dd.modified_by WHERE dd.dossier_id=? ORDER BY dd.modified_at DESC`, [request.params.id]);
    const [documentFolders] = await db.execute(`SELECT f.id,f.parent_id AS parentId,f.name,f.created_at AS createdAt,u.display_name AS createdBy,
      (SELECT COUNT(*) FROM dossier_document_folders child WHERE child.parent_id=f.id) AS folderCount,
      (SELECT COUNT(*) FROM dossier_documents dd WHERE dd.folder_id=f.id) AS documentCount
      FROM dossier_document_folders f LEFT JOIN users u ON u.id=f.created_by WHERE f.dossier_id=? ORDER BY f.name`, [request.params.id]);
    const [customFields] = await db.execute(`SELECT f.id,f.name,f.description,f.field_type AS fieldType,f.is_required AS required,f.sort_order AS sortOrder,v.value_text AS value
      FROM dossier_custom_fields f LEFT JOIN dossier_custom_values v ON v.field_id=f.id AND v.dossier_id=? WHERE f.instance_id=? AND f.active=TRUE ORDER BY f.sort_order,f.name`, [request.params.id,request.user.instanceId]);
    const [portalComments] = await db.execute(`SELECT pc.id,pc.body,pc.created_at AS createdAt,COALESCE(cc.name,u.display_name,'Systeem') AS createdBy,
      (pc.created_by_contact_id IS NOT NULL) AS fromPortal FROM dossier_portal_comments pc
      LEFT JOIN client_contacts cc ON cc.id=pc.created_by_contact_id LEFT JOIN users u ON u.id=pc.created_by_user_id
      WHERE pc.dossier_id=? ORDER BY pc.created_at`, [request.params.id]);
    const[statusHistory]=await db.execute(`SELECT h.id,h.from_status_key AS fromStatusKey,h.to_status_key AS toStatusKey,h.note,h.changed_at AS changedAt,COALESCE(u.display_name,'System') AS changedBy
      FROM dossier_status_history h LEFT JOIN users u ON u.id=h.changed_by WHERE h.dossier_id=? ORDER BY h.changed_at DESC`,[request.params.id]);
    const[parties]=await db.execute(`SELECT dp.id,dp.contact_id AS contactId,dp.role_id AS roleId,dp.notes,dp.created_at AS createdAt,
      cc.name,cc.job_title AS jobTitle,cc.email,cc.phone,cc.mobile,c.id AS clientId,c.name AS clientName,
      r.name AS roleName,r.color AS roleColor,r.active AS roleActive
      FROM dossier_parties dp JOIN client_contacts cc ON cc.id=dp.contact_id JOIN clients c ON c.id=cc.client_id
      JOIN dossier_party_roles r ON r.id=dp.role_id WHERE dp.dossier_id=? ORDER BY r.sort_order,r.name,cc.name`,[request.params.id]);
    const[mailFolders]=await db.execute(`SELECT df.account_id AS accountId,a.label AS accountLabel,a.email_address AS emailAddress,df.root_path AS rootPath,df.folder_path AS folderPath,df.created_at AS createdAt
      FROM dossier_mail_folders df JOIN mail_accounts a ON a.id=df.account_id
      WHERE df.dossier_id=? AND a.instance_id=? AND a.enabled=TRUE AND (${mailboxAssignmentSql('a')} OR ?='admin')
      ORDER BY a.label,df.folder_path`,[request.params.id,request.user.instanceId,request.user.id,request.user.role]);
    return { dossier: dossiers[0], documents, documentFolders, customFields, portalComments,statusHistory,parties,mailFolders };
  });

  app.post('/api/dossiers/:id/mail-folders', user, async request => {
    await requireDossierAccess(request.params.id,request.user);
    const accountId=required(request.body?.accountId,'Mailbox',36),rootPath=required(request.body?.rootPath,'Parent folder',255);
    const[[dossiers],[accounts],[folders],[mappedRoots]]=await Promise.all([
      db.execute('SELECT id,reference,title FROM dossiers WHERE id=? AND instance_id=?',[request.params.id,request.user.instanceId]),
      db.execute(`SELECT a.* FROM mail_accounts a WHERE a.id=? AND a.instance_id=? AND a.enabled=TRUE AND (${mailboxAssignmentSql('a')} OR ?='admin')`,[accountId,request.user.instanceId,request.user.id,request.user.role]),
      db.execute('SELECT flags_json AS flags FROM mail_folders WHERE account_id=? AND path=?',[accountId,rootPath]),
      db.execute('SELECT dossier_id AS dossierId FROM dossier_mail_folders WHERE account_id=? AND folder_path=?',[accountId,rootPath])
    ]);
    const dossier=dossiers[0],account=accounts[0],folder=folders[0];
    if(!dossier)throw Object.assign(new Error('Dossier not found.'),{statusCode:404});
    if(!account)throw Object.assign(new Error('Enabled mailbox not found.'),{statusCode:404});
    if(!folder)throw Object.assign(new Error('IMAP folder not found. Synchronize the mailbox and try again.'),{statusCode:404});
    if(mappedRoots[0])throw Object.assign(new Error('Choose a normal mail folder, not a folder already linked to a dossier.'),{statusCode:400});
    if(jsonValue(folder.flags).some(flag=>String(flag).toLowerCase()==='\\noinferiors'))throw Object.assign(new Error('This IMAP folder does not allow subfolders.'),{statusCode:400});
    await db.execute(`INSERT INTO mail_dossier_roots (account_id,root_path,created_by) VALUES (?,?,?) ON DUPLICATE KEY UPDATE root_path=VALUES(root_path)`,[account.id,rootPath,request.user.id]);
    let result;
    try{result=await mail.createDossierFolder(account,rootPath,dossier);}
    catch(error){
      if(error.statusCode)throw error;
      request.log.warn({err:error,accountId:account.id,rootPath,dossierId:dossier.id},'Dossier mail folder creation failed');
      throw Object.assign(new Error('The IMAP server refused to create the dossier folder.'),{statusCode:502});
    }
    await audit(db,request.user.id,'dossier_mail_folder.created','dossier',dossier.id,{accountId:account.id,rootPath,folderPath:result.path,created:result.created});
    await broadcastDossier(dossier.id,{kind:'dossier_mail_folder.created',entityId:dossier.id,accountId:account.id,folderPath:result.path});
    broadcast({kind:'mail_dossier_folder.created',entityId:account.id,dossierId:dossier.id,folderPath:result.path});
    return result;
  });
  app.post('/api/dossiers/:id/parties', user, async request => {
    await requireDossierAccess(request.params.id,request.user);const id=randomUUID(),contactId=required(request.body?.contactId,'Contact',36),roleId=required(request.body?.roleId,'Role',36),notes=optional(request.body?.notes,'Notes',1000);
    const[[contacts],[roles]]=await Promise.all([db.execute('SELECT cc.id FROM client_contacts cc JOIN clients c ON c.id=cc.client_id WHERE cc.id=? AND c.instance_id=?',[contactId,request.user.instanceId]),db.execute('SELECT id FROM dossier_party_roles WHERE id=? AND instance_id=? AND active=TRUE',[roleId,request.user.instanceId])]);
    if(!contacts[0])throw Object.assign(new Error('Choose a contact from this instance.'),{statusCode:400});if(!roles[0])throw Object.assign(new Error('Choose an active dossier party role.'),{statusCode:400});
    try{await db.execute('INSERT INTO dossier_parties (id,dossier_id,contact_id,role_id,notes,created_by) VALUES (?,?,?,?,?,?)',[id,request.params.id,contactId,roleId,notes,request.user.id]);}
    catch(error){if(error.code==='ER_DUP_ENTRY')throw Object.assign(new Error('This person is already linked to the dossier.'),{statusCode:409});throw error;}
    await audit(db,request.user.id,'dossier_party.created','dossier_party',id,{dossierId:request.params.id,contactId,roleId});await broadcastDossier(request.params.id,{kind:'dossier_party.created',entityId:request.params.id,partyId:id});return{id};
  });
  app.patch('/api/dossiers/:id/parties/:partyId', user, async request => {
    await requireDossierAccess(request.params.id,request.user);const roleId=required(request.body?.roleId,'Role',36),notes=optional(request.body?.notes,'Notes',1000);
    const[roles]=await db.execute('SELECT id FROM dossier_party_roles WHERE id=? AND instance_id=? AND active=TRUE',[roleId,request.user.instanceId]);if(!roles[0])throw Object.assign(new Error('Choose an active dossier party role.'),{statusCode:400});
    const[result]=await db.execute('UPDATE dossier_parties SET role_id=?,notes=? WHERE id=? AND dossier_id=?',[roleId,notes,request.params.partyId,request.params.id]);if(!result.affectedRows)throw Object.assign(new Error('Linked person not found.'),{statusCode:404});
    await audit(db,request.user.id,'dossier_party.updated','dossier_party',request.params.partyId,{dossierId:request.params.id,roleId});await broadcastDossier(request.params.id,{kind:'dossier_party.updated',entityId:request.params.id,partyId:request.params.partyId});return{id:request.params.partyId};
  });
  app.delete('/api/dossiers/:id/parties/:partyId', user, async request => {
    await requireDossierAccess(request.params.id,request.user);const[result]=await db.execute('DELETE FROM dossier_parties WHERE id=? AND dossier_id=?',[request.params.partyId,request.params.id]);if(!result.affectedRows)throw Object.assign(new Error('Linked person not found.'),{statusCode:404});
    await audit(db,request.user.id,'dossier_party.deleted','dossier_party',request.params.partyId,{dossierId:request.params.id});await broadcastDossier(request.params.id,{kind:'dossier_party.deleted',entityId:request.params.id,partyId:request.params.partyId});return{ok:true};
  });
  app.post('/api/dossiers/:id/status', user, async request => {
    const targetStatusId=required(request.body?.targetStatusId,'Target status',36),note=optional(request.body?.note,'Lifecycle note',1000);let changed;
    await transaction(db,async connection=>{const[dossiers]=await connection.execute(`SELECT id,status FROM dossiers WHERE id=? AND instance_id=? AND (is_private=FALSE OR primary_worker_id=? OR secondary_worker_id=?) FOR UPDATE`,[request.params.id,request.user.instanceId,request.user.id,request.user.id]);const dossier=dossiers[0];if(!dossier)throw Object.assign(new Error('Dossier not found.'),{statusCode:404});
      const[targets]=await connection.execute(`SELECT target.status_key AS statusKey,target.name,target.is_closed AS closed,target.is_archived AS archived,t.requires_note AS requiresNote FROM dossier_statuses source JOIN dossier_status_transitions t ON t.from_status_id=source.id JOIN dossier_statuses target ON target.id=t.to_status_id WHERE source.instance_id=? AND source.status_key=? AND target.id=? AND target.instance_id=? AND target.active=TRUE`,[request.user.instanceId,dossier.status,targetStatusId,request.user.instanceId]);const target=targets[0];if(!target)throw Object.assign(new Error('That lifecycle transition is not allowed.'),{statusCode:409});if(target.requiresNote&&!note)throw Object.assign(new Error('A note is required for this lifecycle transition.'),{statusCode:400});
      await connection.execute('UPDATE dossiers SET status=?,closed_at=CASE WHEN ?=TRUE THEN COALESCE(closed_at,CURDATE()) ELSE NULL END WHERE id=?',[target.statusKey,target.closed,request.params.id]);await connection.execute('INSERT INTO dossier_status_history (id,dossier_id,from_status_key,to_status_key,changed_by,note) VALUES (?,?,?,?,?,?)',[randomUUID(),request.params.id,dossier.status,target.statusKey,request.user.id,note]);changed={fromStatus:dossier.status,toStatus:target.statusKey,name:target.name};});
    await audit(db,request.user.id,'dossier.status_changed','dossier',request.params.id,{...changed,note});await broadcastDossier(request.params.id,{kind:'dossier.status_changed',entityId:request.params.id});return changed;
  });
  app.post('/api/dossiers/:id/portal-comments', user, async request => {
    await requireDossierAccess(request.params.id, request.user);
    const id=randomUUID(),body=required(request.body?.body,'Comment',1048576);
    await db.execute('INSERT INTO dossier_portal_comments (id,dossier_id,body,created_by_user_id) VALUES (?,?,?,?)',[id,request.params.id,body,request.user.id]);
    await audit(db,request.user.id,'dossier.portal_comment.created','dossier',request.params.id,{commentId:id});
    await broadcastDossier(request.params.id,{kind:'dossier_portal_comment.created',entityId:request.params.id});
    return{id};
  });
  app.get('/api/dossiers/:id/notes', user, async request => {
    await requireDossierAccess(request.params.id, request.user);
    const [notes] = await db.execute(`SELECT n.id,n.title,n.body,n.created_by AS createdById,n.updated_by AS updatedById,
      n.created_at AS createdAt,n.updated_at AS updatedAt,
      COALESCE(cu.display_name,'Deleted user') AS createdBy,
      COALESCE(uu.display_name,cu.display_name,'Deleted user') AS updatedBy
      FROM dossier_notes n LEFT JOIN users cu ON cu.id=n.created_by LEFT JOIN users uu ON uu.id=n.updated_by
      WHERE n.dossier_id=? ORDER BY n.updated_at DESC,n.created_at DESC`, [request.params.id]);
    return { notes };
  });
  app.post('/api/dossiers/:id/notes', user, async request => {
    await requireDossierAccess(request.params.id, request.user);
    const id = randomUUID(), title = required(request.body?.title, 'Note title', 240), body = required(request.body?.body, 'Note', 1048576);
    await db.execute('INSERT INTO dossier_notes (id,dossier_id,title,body,created_by,updated_by) VALUES (?,?,?,?,?,?)', [id,request.params.id,title,body,request.user.id,request.user.id]);
    await audit(db, request.user.id, 'dossier_note.created', 'dossier_note', id, { dossierId:request.params.id, title });
    await broadcastDossier(request.params.id, { kind:'dossier_note.created', entityId:request.params.id, noteId:id });
    return { id };
  });
  app.patch('/api/dossiers/:id/notes/:noteId', user, async request => {
    await requireDossierAccess(request.params.id, request.user);
    const title = required(request.body?.title, 'Note title', 240), body = required(request.body?.body, 'Note', 1048576);
    const [result] = await db.execute('UPDATE dossier_notes SET title=?,body=?,updated_by=? WHERE id=? AND dossier_id=?', [title,body,request.user.id,request.params.noteId,request.params.id]);
    if (!result.affectedRows) throw Object.assign(new Error('Note not found.'), { statusCode:404 });
    await audit(db, request.user.id, 'dossier_note.updated', 'dossier_note', request.params.noteId, { dossierId:request.params.id, title });
    await broadcastDossier(request.params.id, { kind:'dossier_note.updated', entityId:request.params.id, noteId:request.params.noteId });
    return { id:request.params.noteId };
  });
  app.delete('/api/dossiers/:id/notes/:noteId', user, async request => {
    await requireDossierAccess(request.params.id, request.user);
    const [result] = await db.execute('DELETE FROM dossier_notes WHERE id=? AND dossier_id=?', [request.params.noteId,request.params.id]);
    if (!result.affectedRows) throw Object.assign(new Error('Note not found.'), { statusCode:404 });
    await audit(db, request.user.id, 'dossier_note.deleted', 'dossier_note', request.params.noteId, { dossierId:request.params.id });
    await broadcastDossier(request.params.id, { kind:'dossier_note.deleted', entityId:request.params.id, noteId:request.params.noteId });
    return { ok:true };
  });
  const dossierTaskValues=body=>{
    const priority=String(body?.priority||'normal');if(!['low','normal','high','urgent'].includes(priority))throw Object.assign(new Error('Choose a valid task priority.'),{statusCode:400});
    return{title:required(body?.title,'Task title',240),description:optional(body?.description,'Task notes',65535),priority,dueOn:dateOnly(body?.dueOn,'Due date',false),assignedTo:optional(body?.assignedTo,'Assignee',36)};
  };
  const validateDossierTaskAssignee=async(assignedTo,requestUser)=>{
    if(!assignedTo)return;
    const[users]=await db.execute('SELECT u.id FROM instance_members im JOIN users u ON u.id=im.user_id WHERE im.instance_id=? AND u.id=? AND u.active=TRUE',[requestUser.instanceId,assignedTo]);
    if(!users[0])throw Object.assign(new Error('Choose an active user from this instance.'),{statusCode:400});
  };
  app.get('/api/dossiers/:id/tasks', user, async request=>{
    await requireDossierAccess(request.params.id,request.user);
    const[tasks]=await db.execute(`SELECT t.id,t.title,t.description,t.priority,t.due_on AS dueOn,t.assigned_to AS assignedTo,a.display_name AS assignedToName,
      t.completed,t.completed_at AS completedAt,cb.display_name AS completedBy,t.sort_order AS sortOrder,t.created_at AS createdAt,t.updated_at AS updatedAt
      FROM dossier_tasks t LEFT JOIN users a ON a.id=t.assigned_to LEFT JOIN users cb ON cb.id=t.completed_by
      WHERE t.dossier_id=? ORDER BY t.completed,t.sort_order,COALESCE(t.due_on,'9999-12-31'),t.created_at`,[request.params.id]);
    return{tasks};
  });
  app.post('/api/dossiers/:id/tasks', user, async request=>{
    await requireDossierAccess(request.params.id,request.user);const values=dossierTaskValues(request.body);await validateDossierTaskAssignee(values.assignedTo,request.user);const id=randomUUID();
    const[orderRows]=await db.execute('SELECT COALESCE(MAX(sort_order),0)+10 AS nextOrder FROM dossier_tasks WHERE dossier_id=?',[request.params.id]);
    await db.execute('INSERT INTO dossier_tasks (id,dossier_id,title,description,priority,due_on,assigned_to,sort_order,created_by) VALUES (?,?,?,?,?,?,?,?,?)',[id,request.params.id,values.title,values.description,values.priority,values.dueOn,values.assignedTo,Number(orderRows[0]?.nextOrder||10),request.user.id]);
    await audit(db,request.user.id,'dossier_task.created','dossier_task',id,{dossierId:request.params.id,title:values.title});await broadcastDossier(request.params.id,{kind:'dossier_task.created',entityId:request.params.id,taskId:id});return{id};
  });
  app.patch('/api/dossiers/:id/tasks/:taskId', user, async request=>{
    await requireDossierAccess(request.params.id,request.user);const values=dossierTaskValues(request.body);await validateDossierTaskAssignee(values.assignedTo,request.user);
    const[result]=await db.execute('UPDATE dossier_tasks SET title=?,description=?,priority=?,due_on=?,assigned_to=? WHERE id=? AND dossier_id=?',[values.title,values.description,values.priority,values.dueOn,values.assignedTo,request.params.taskId,request.params.id]);if(!result.affectedRows)throw Object.assign(new Error('Task not found.'),{statusCode:404});
    await audit(db,request.user.id,'dossier_task.updated','dossier_task',request.params.taskId,{dossierId:request.params.id,title:values.title});await broadcastDossier(request.params.id,{kind:'dossier_task.updated',entityId:request.params.id,taskId:request.params.taskId});return{id:request.params.taskId};
  });
  app.post('/api/dossiers/:id/tasks/:taskId/complete', user, async request=>{
    await requireDossierAccess(request.params.id,request.user);const completed=request.body?.completed===true;
    const[result]=await db.execute('UPDATE dossier_tasks SET completed=?,completed_at=IF(?=TRUE,CURRENT_TIMESTAMP(6),NULL),completed_by=IF(?=TRUE,?,NULL) WHERE id=? AND dossier_id=?',[completed,completed,completed,request.user.id,request.params.taskId,request.params.id]);if(!result.affectedRows)throw Object.assign(new Error('Task not found.'),{statusCode:404});
    await audit(db,request.user.id,completed?'dossier_task.completed':'dossier_task.reopened','dossier_task',request.params.taskId,{dossierId:request.params.id});await broadcastDossier(request.params.id,{kind:completed?'dossier_task.completed':'dossier_task.reopened',entityId:request.params.id,taskId:request.params.taskId});return{completed};
  });
  app.delete('/api/dossiers/:id/tasks/:taskId', user, async request=>{
    await requireDossierAccess(request.params.id,request.user);const[result]=await db.execute('DELETE FROM dossier_tasks WHERE id=? AND dossier_id=?',[request.params.taskId,request.params.id]);if(!result.affectedRows)throw Object.assign(new Error('Task not found.'),{statusCode:404});
    await audit(db,request.user.id,'dossier_task.deleted','dossier_task',request.params.taskId,{dossierId:request.params.id});await broadcastDossier(request.params.id,{kind:'dossier_task.deleted',entityId:request.params.id,taskId:request.params.taskId});return{ok:true};
  });
  app.get('/api/dossiers/:id/calendar', user, async request => {
    await requireDossierAccess(request.params.id, request.user);
    const [entries] = await db.execute(`SELECT ce.id,ce.owner_user_id AS ownerUserId,ou.display_name AS ownerName,ce.dossier_id AS dossierId,
      d.reference AS dossierReference,d.title AS dossierTitle,ce.entry_type AS entryType,ce.title,ce.description,ce.location,
      ce.starts_at AS startsAt,ce.ends_at AS endsAt,ce.all_day AS allDay,ce.reminder_minutes AS reminderMinutes,
      ce.completed_at AS completedAt,ce.created_at AS createdAt,ce.updated_at AS updatedAt,
      IF(ce.owner_user_id=? OR cs.permission='edit',TRUE,FALSE) AS canEdit
      FROM calendar_entries ce JOIN users ou ON ou.id=ce.owner_user_id JOIN dossiers d ON d.id=ce.dossier_id
      LEFT JOIN calendar_shares cs ON cs.instance_id=ce.instance_id AND cs.owner_user_id=ce.owner_user_id AND cs.shared_with_user_id=?
      WHERE ce.dossier_id=? AND ce.instance_id=? ORDER BY ce.starts_at DESC,ce.title`,
      [request.user.id,request.user.id,request.params.id,request.user.instanceId]);
    return { entries };
  });
  app.post('/api/dossiers/:id/document-folders', user, async request => {
    await requireDossierAccess(request.params.id, request.user);
    const name = required(request.body?.name, 'Folder name', 200);
    if (/[/\\\0\r\n]/.test(name) || name === '.' || name === '..') throw Object.assign(new Error('Folder names cannot contain slashes or control characters.'), { statusCode: 400 });
    const parentId = optional(request.body?.parentId, 'Parent folder ID', 36);
    await documentFolder(request.params.id, parentId);
    const [existing] = await db.execute('SELECT id FROM dossier_document_folders WHERE dossier_id=? AND parent_id <=> ? AND LOWER(name)=LOWER(?)', [request.params.id, parentId, name]);
    if (existing[0]) throw Object.assign(new Error('A folder with that name already exists here.'), { statusCode: 409 });
    const id = randomUUID();
    await db.execute('INSERT INTO dossier_document_folders (id,dossier_id,parent_id,name,created_by) VALUES (?,?,?,?,?)', [id, request.params.id, parentId, name, request.user.id]);
    await audit(db, request.user.id, 'document_folder.created', 'dossier', request.params.id, { folderId:id, parentId, name });
    await broadcastDossier(request.params.id, { kind:'document_folder.created', entityId:request.params.id, folderId:id });
    return { id, name, parentId };
  });
  app.post('/api/dossiers/:id/documents', { ...user, bodyLimit: 10 * 1024 * 1024 }, async request => {
    await requireDossierAccess(request.params.id, request.user);
    let name, content, contentType, action, folderId;
    if (request.isMultipart()) {
      folderId = optional(request.query?.folderId, 'Folder ID', 36);
      const part = await request.file();
      if (!part) throw Object.assign(new Error('Choose a file to upload.'), { statusCode: 400 });
      name = required(part.filename, 'File name', 255);
      content = await part.toBuffer();
      contentType = String(part.mimetype || 'application/octet-stream').slice(0, 150);
      action = 'document.uploaded';
    } else if (request.body?.templateId) {
      folderId = optional(request.body?.folderId, 'Folder ID', 36);
      const resolved=await resolveTemplateVariables(request.body.templateId,request.params.id,request.user,request.body.values&&typeof request.body.values==='object'?request.body.values:{}),template=resolved.template;
      const baseName = required(request.body?.name || template.name, 'Document name', 250).replace(/[\\/]/g,'-');
      name = baseName.toLowerCase().endsWith(`.${template.extension}`) ? baseName : `${baseName}.${template.extension}`;
      content = await fillOfficeTemplate(template.content,template.extension,resolved.values); contentType = template.contentType; action = 'document.created_from_template';
    } else {
      folderId = optional(request.body?.folderId, 'Folder ID', 36);
      const extension = String(request.body?.type || '').toLowerCase();
      const baseName = required(request.body?.name, 'Document name', 250).replace(/[\\/]/g, '-');
      if (!documentTypes[extension]) throw Object.assign(new Error('Choose a DOCX, XLSX or PPTX document type.'), { statusCode: 400 });
      name = baseName.toLowerCase().endsWith(`.${extension}`) ? baseName : `${baseName}.${extension}`;
      ({ content, contentType } = await createBlankDocument(extension));
      action = 'document.created';
    }
    await documentFolder(request.params.id, folderId);
    if (!content.length) throw Object.assign(new Error('The selected file is empty.'), { statusCode: 400 });
    const id = randomUUID();
    await transaction(db,async connection=>{
      await connection.execute('INSERT INTO dossier_documents (id,dossier_id,folder_id,original_name,content_type,size_bytes,content,uploaded_by,modified_by) VALUES (?,?,?,?,?,?,?,?,?)', [id, request.params.id, folderId, name, contentType, content.length, content, request.user.id, request.user.id]);
      await connection.execute('INSERT INTO dossier_document_versions (document_id,revision,original_name,content_type,size_bytes,content,created_by) VALUES (?,1,?,?,?,?,?)',[id,name,contentType,content.length,content,request.user.id]);
    });
    await audit(db, request.user.id, action, 'dossier', request.params.id, { documentId: id, folderId, name, size: content.length });
    await broadcastDossier(request.params.id, { kind: action, entityId: request.params.id });
    return { id, name, size: content.length };
  });
  app.patch('/api/dossiers/:id/documents/:documentId/location', user, async request => {
    await requireDossierAccess(request.params.id, request.user);
    const folderId = optional(request.body?.folderId, 'Folder ID', 36);
    await documentFolder(request.params.id, folderId);
    const [documents] = await db.execute('SELECT id,original_name AS name,folder_id AS folderId FROM dossier_documents WHERE id=? AND dossier_id=?', [request.params.documentId, request.params.id]);
    if (!documents[0]) throw Object.assign(new Error('File not found.'), { statusCode: 404 });
    await db.execute('UPDATE dossier_documents SET folder_id=? WHERE id=? AND dossier_id=?', [folderId, request.params.documentId, request.params.id]);
    await audit(db, request.user.id, 'document.moved', 'dossier', request.params.id, { documentId:request.params.documentId, fromFolderId:documents[0].folderId, folderId, name:documents[0].name });
    await broadcastDossier(request.params.id, { kind:'document.moved', entityId:request.params.id, documentId:request.params.documentId });
    return { id:request.params.documentId, folderId };
  });
  app.post('/api/dossiers/:id/documents/:documentId/convert-to-pdf', user, async request => {
    await requireDossierAccess(request.params.id,request.user);
    const[documents]=await db.execute('SELECT folder_id AS folderId,original_name AS name,content FROM dossier_documents WHERE id=? AND dossier_id=?',[request.params.documentId,request.params.id]);
    const source=documents[0];if(!source)throw Object.assign(new Error('File not found.'),{statusCode:404});
    const extension=path.extname(source.name).slice(1).toLowerCase();
    if(!pdfConvertibleExtensions.has(extension))throw Object.assign(new Error('Only Word, spreadsheet and presentation documents can be converted to PDF.'),{statusCode:400});
    const converted=await convertDocumentToPdf({content:source.content,name:source.name,converterPath:config.documentPdfConverterPath,timeoutMs:config.documentPdfConversionTimeoutMs});
    const id=randomUUID();
    await transaction(db,async connection=>{
      await connection.execute('INSERT INTO dossier_documents (id,dossier_id,folder_id,original_name,content_type,size_bytes,content,uploaded_by,modified_by) VALUES (?,?,?,?,?,?,?,?,?)',[id,request.params.id,source.folderId,converted.name,converted.contentType,converted.content.length,converted.content,request.user.id,request.user.id]);
      await connection.execute('INSERT INTO dossier_document_versions (document_id,revision,original_name,content_type,size_bytes,content,created_by) VALUES (?,1,?,?,?,?,?)',[id,converted.name,converted.contentType,converted.content.length,converted.content,request.user.id]);
    });
    await audit(db,request.user.id,'document.converted_to_pdf','dossier',request.params.id,{sourceDocumentId:request.params.documentId,documentId:id,folderId:source.folderId,name:converted.name,size:converted.content.length});
    await broadcastDossier(request.params.id,{kind:'document.converted_to_pdf',entityId:request.params.id,documentId:id});
    return{id,name:converted.name,size:converted.content.length};
  });
  app.patch('/api/dossiers/:id/documents/:documentId/portal', user, async request => {
    const dossier=await requireDossierAccess(request.params.id,request.user);
    if(dossier.private&&request.body?.visible===true)throw Object.assign(new Error('Files in a private dossier cannot be exposed in the portal.'),{statusCode:400});
    const[result]=await db.execute('UPDATE dossier_documents SET portal_access=? WHERE id=? AND dossier_id=?',[request.body?.visible===true,request.params.documentId,request.params.id]);
    if(!result.affectedRows)throw Object.assign(new Error('File not found.'),{statusCode:404});
    await audit(db,request.user.id,'document.portal_visibility','dossier',request.params.id,{documentId:request.params.documentId,visible:request.body?.visible===true});
    await broadcastDossier(request.params.id,{kind:'document.updated',entityId:request.params.id,documentId:request.params.documentId});return{ok:true};
  });
  app.delete('/api/dossiers/:id/documents/:documentId', user, async request => {
    await requireDossierAccess(request.params.id, request.user);
    const deleted = await transaction(db, async connection => {
      const [documents] = await connection.execute('SELECT original_name AS name,folder_id AS folderId,size_bytes AS size FROM dossier_documents WHERE id=? AND dossier_id=? FOR UPDATE', [request.params.documentId, request.params.id]);
      const document = documents[0];
      if (!document) throw Object.assign(new Error('File not found.'), { statusCode: 404 });
      await connection.execute("DELETE FROM category_assignments WHERE entity_type='document' AND entity_id=?", [request.params.documentId]);
      await connection.execute('DELETE FROM dossier_documents WHERE id=? AND dossier_id=?', [request.params.documentId, request.params.id]);
      return document;
    });
    await audit(db, request.user.id, 'document.deleted', 'dossier', request.params.id, { documentId:request.params.documentId, folderId:deleted.folderId, name:deleted.name, size:deleted.size });
    await broadcastDossier(request.params.id, { kind:'document.deleted', entityId:request.params.id, documentId:request.params.documentId });
    return { ok:true };
  });
  app.get('/api/dossiers/:id/documents/:documentId', user, async (request, reply) => {
    await requireDossierAccess(request.params.id, request.user);
    const [rows] = await db.execute('SELECT original_name AS name,content_type AS contentType,content,revision FROM dossier_documents WHERE id=? AND dossier_id=?', [request.params.documentId, request.params.id]);
    const document = rows[0];
    if (!document) throw Object.assign(new Error('File not found.'), { statusCode: 404 });
    const fallback = document.name.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
    const contentType = document.contentType || 'application/octet-stream';
    const safeInlineType = /^(?:image\/(?:avif|gif|jpeg|png|webp)|application\/pdf|text\/plain)(?:;|$)/i.test(contentType);
    const disposition = request.query?.preview === 'true' && safeInlineType ? 'inline' : 'attachment';
    reply.header('content-type', contentType);
    reply.header('x-content-type-options', 'nosniff');
    reply.header('content-disposition', `${disposition}; filename="${fallback}"; filename*=UTF-8''${encodeURIComponent(document.name)}`);
    reply.header('etag', `"${document.revision}"`);
    return reply.send(document.content);
  });
  app.get('/api/dossiers/:id/documents/:documentId/versions', user, async request => {
    await requireDossierAccess(request.params.id,request.user);
    const[documents]=await db.execute('SELECT revision FROM dossier_documents WHERE id=? AND dossier_id=?',[request.params.documentId,request.params.id]);
    if(!documents[0])throw Object.assign(new Error('File not found.'),{statusCode:404});
    const[versions]=await db.execute(`SELECT dv.revision,dv.original_name AS name,dv.content_type AS contentType,dv.size_bytes AS size,dv.created_at AS createdAt,u.display_name AS createdBy
      FROM dossier_document_versions dv LEFT JOIN users u ON u.id=dv.created_by
      WHERE dv.document_id=? ORDER BY dv.revision DESC`,[request.params.documentId]);
    return{currentRevision:Number(documents[0].revision),versions:versions.map(version=>({...version,current:Number(version.revision)===Number(documents[0].revision)}))};
  });
  app.get('/api/dossiers/:id/documents/:documentId/versions/:revision', user, async (request,reply) => {
    await requireDossierAccess(request.params.id,request.user);
    const revision=Number(request.params.revision);
    if(!Number.isInteger(revision)||revision<1)throw Object.assign(new Error('Choose a valid document revision.'),{statusCode:400});
    const[versions]=await db.execute(`SELECT dv.original_name AS name,dv.content_type AS contentType,dv.content
      FROM dossier_document_versions dv JOIN dossier_documents dd ON dd.id=dv.document_id
      WHERE dv.document_id=? AND dv.revision=? AND dd.dossier_id=?`,[request.params.documentId,revision,request.params.id]);
    const version=versions[0];if(!version)throw Object.assign(new Error('Document version not found.'),{statusCode:404});
    const fallback=version.name.replace(/[^\x20-\x7e]/g,'_').replace(/["\\]/g,'_'),contentType=version.contentType||'application/octet-stream';
    const safeInlineType=/^(?:image\/(?:avif|gif|jpeg|png|webp)|application\/pdf|text\/plain)(?:;|$)/i.test(contentType),disposition=request.query?.preview==='true'&&safeInlineType?'inline':'attachment';
    reply.header('content-type',contentType).header('x-content-type-options','nosniff').header('content-disposition',`${disposition}; filename="${fallback}"; filename*=UTF-8''${encodeURIComponent(version.name)}`);
    return reply.send(version.content);
  });
  app.post('/api/dossiers/:id/documents/:documentId/versions/:revision/restore', user, async request => {
    await requireDossierAccess(request.params.id,request.user);
    const targetRevision=Number(request.params.revision),expectedRevision=Number(request.body?.expectedRevision);
    if(!Number.isInteger(targetRevision)||targetRevision<1)throw Object.assign(new Error('Choose a valid document revision.'),{statusCode:400});
    if(!Number.isInteger(expectedRevision)||expectedRevision<1)throw Object.assign(new Error('A valid current revision is required.'),{statusCode:428});
    const restored=await transaction(db,async connection=>{
      const[documents]=await connection.execute('SELECT original_name AS name,content_type AS contentType,size_bytes AS size,content,revision FROM dossier_documents WHERE id=? AND dossier_id=? FOR UPDATE',[request.params.documentId,request.params.id]);
      const document=documents[0];if(!document)throw Object.assign(new Error('File not found.'),{statusCode:404});
      if(Number(document.revision)!==expectedRevision)throw Object.assign(new Error('This document changed while version history was open. Reopen Versions and try again.'),{statusCode:409});
      const[versions]=await connection.execute('SELECT content_type AS contentType,size_bytes AS size,content FROM dossier_document_versions WHERE document_id=? AND revision=?',[request.params.documentId,targetRevision]);
      const version=versions[0];if(!version)throw Object.assign(new Error('Document version not found.'),{statusCode:404});
      await connection.execute('INSERT IGNORE INTO dossier_document_versions (document_id,revision,original_name,content_type,size_bytes,content,created_by) VALUES (?,?,?,?,?,?,?)',[request.params.documentId,document.revision,document.name,document.contentType,document.size,document.content,request.user.id]);
      const revision=Number(document.revision)+1;
      await connection.execute('UPDATE dossier_documents SET content_type=?,content=?,size_bytes=?,revision=?,modified_by=?,modified_at=UTC_TIMESTAMP(6) WHERE id=?',[version.contentType,version.content,version.size,revision,request.user.id,request.params.documentId]);
      await connection.execute('INSERT INTO dossier_document_versions (document_id,revision,original_name,content_type,size_bytes,content,created_by) VALUES (?,?,?,?,?,?,?)',[request.params.documentId,revision,document.name,version.contentType,version.size,version.content,request.user.id]);
      return{name:document.name,revision,size:Number(version.size)};
    });
    await audit(db,request.user.id,'document.version_restored','dossier',request.params.id,{documentId:request.params.documentId,name:restored.name,fromRevision:targetRevision,revision:restored.revision,size:restored.size});
    await broadcastDossier(request.params.id,{kind:'document.version_restored',entityId:request.params.id,documentId:request.params.documentId});
    return{ok:true,revision:restored.revision,size:restored.size};
  });
  app.put('/api/dossiers/:id/documents/:documentId', { ...user, bodyLimit: 10 * 1024 * 1024 }, async request => {
    await requireDossierAccess(request.params.id, request.user);
    const content = request.body;
    if (!Buffer.isBuffer(content) || !content.length) throw Object.assign(new Error('The saved document is empty.'), { statusCode: 400 });
    const expectedRevision = Number(String(request.headers['if-match'] || '').replace(/^W\//, '').replaceAll('"', ''));
    if (!Number.isInteger(expectedRevision) || expectedRevision < 1) throw Object.assign(new Error('A valid document revision is required.'), { statusCode: 428 });
    const result = await transaction(db, async connection => {
      const [rows] = await connection.execute('SELECT original_name AS name,content_type AS contentType,size_bytes AS size,content,revision FROM dossier_documents WHERE id=? AND dossier_id=? FOR UPDATE', [request.params.documentId, request.params.id]);
      const document = rows[0];
      if (!document) throw Object.assign(new Error('File not found.'), { statusCode: 404 });
      if (document.revision !== expectedRevision) throw Object.assign(new Error('This document was changed elsewhere. Reopen it before saving again.'), { statusCode: 409 });
      const revision = document.revision + 1;
      await connection.execute('INSERT IGNORE INTO dossier_document_versions (document_id,revision,original_name,content_type,size_bytes,content,created_by) VALUES (?,?,?,?,?,?,?)',[request.params.documentId,document.revision,document.name,document.contentType,document.size,document.content,request.user.id]);
      await connection.execute('UPDATE dossier_documents SET content=?,size_bytes=?,revision=?,modified_by=?,modified_at=UTC_TIMESTAMP(6) WHERE id=?', [content, content.length, revision, request.user.id, request.params.documentId]);
      await connection.execute('INSERT INTO dossier_document_versions (document_id,revision,original_name,content_type,size_bytes,content,created_by) VALUES (?,?,?,?,?,?,?)',[request.params.documentId,revision,document.name,document.contentType,content.length,content,request.user.id]);
      return { name: document.name, revision };
    });
    await audit(db, request.user.id, 'document.saved', 'dossier', request.params.id, { documentId: request.params.documentId, name: result.name, size: content.length, revision: result.revision });
    await broadcastDossier(request.params.id, { kind: 'document.saved', entityId: request.params.id });
    return { ok: true, revision: result.revision, size: content.length };
  });
  app.get('/api/dossiers/:id/messages', user, async request => {
    await requireDossierAccess(request.params.id, request.user);
    const [rows] = await db.execute(`SELECT m.id,m.account_id AS accountId,m.mailbox,m.subject,m.from_json AS sender,m.to_json AS recipients,m.sent_at AS sentAt,m.received_at AS receivedAt,m.text_body AS textBody,m.html_body AS htmlBody,a.label AS accountLabel FROM dossier_messages dm JOIN email_messages m ON m.id=dm.message_id JOIN mail_accounts a ON a.id=m.account_id WHERE dm.dossier_id=? AND a.instance_id=? ORDER BY COALESCE(m.received_at,m.sent_at) DESC`, [request.params.id,request.user.instanceId]);
    return { messages: rows.map(row => ({ ...row, textBody: plainMessageBody(row), sender: jsonValue(row.sender), recipients: jsonValue(row.recipients), htmlBody: undefined })) };
  });
  app.get('/api/dossiers/:id/messages/:messageId', user, async request => {
    await requireDossierAccess(request.params.id, request.user);
    const [rows] = await db.execute(`SELECT m.id,m.account_id AS accountId,m.mailbox,m.subject,m.from_json AS sender,m.to_json AS recipients,m.cc_json AS cc,m.sent_at AS sentAt,m.received_at AS receivedAt,m.text_body AS textBody,m.html_body AS htmlBody,a.label AS accountLabel FROM dossier_messages dm JOIN email_messages m ON m.id=dm.message_id JOIN mail_accounts a ON a.id=m.account_id WHERE dm.dossier_id=? AND m.id=? AND a.instance_id=?`, [request.params.id,request.params.messageId,request.user.instanceId]);
    const row = rows[0];
    if (!row) throw Object.assign(new Error('Archived message not found.'), { statusCode:404 });
    return { message:{ ...row, textBody:plainMessageBody(row), htmlBody:row.htmlBody ? sanitizeMailHtml(row.htmlBody) : null, sender:jsonValue(row.sender), recipients:jsonValue(row.recipients), cc:jsonValue(row.cc) } };
  });
  app.post('/api/dossiers/:id/messages/:messageId', user, async request => {
    await requireDossierAccess(request.params.id, request.user);
    if (!await categoryEntityExists('email',request.params.messageId,request.user)) throw Object.assign(new Error('Message not found.'),{statusCode:404});
    await db.execute('INSERT IGNORE INTO dossier_messages (dossier_id,message_id,linked_by) VALUES (?,?,?)', [request.params.id, request.params.messageId, request.user.id]);
    await audit(db, request.user.id, 'message.linked', 'dossier', request.params.id, { messageId: request.params.messageId });
    await broadcastDossier(request.params.id, { kind: 'message.linked', entityId: request.params.id });
    return { ok: true };
  });
  app.post('/api/mail-accounts/:id/send-email', user, async request => {
    const [accounts] = await db.execute(`SELECT a.* FROM mail_accounts a WHERE a.id=? AND a.instance_id=? AND ${mailboxAssignmentSql('a')} AND a.enabled=TRUE`, [request.params.id,request.user.instanceId,request.user.id]);
    const account=accounts[0];
    if(!account)throw Object.assign(new Error('Choose one of your enabled mailboxes.'),{statusCode:403});
    const to=emailList(request.body?.to,'To',true),cc=emailList(request.body?.cc,'Cc'),bcc=emailList(request.body?.bcc,'Bcc');
    const subject=required(request.body?.subject,'Subject',500),html=sanitizeMailHtml(request.body?.html);
    const text=String(request.body?.text||'').trim()||textFromMailHtml(html);
    if((!html&&!text)||html.length>1000000||text.length>1000000)throw Object.assign(new Error('Message is required and must be at most 1,000,000 characters.'),{statusCode:400});
    const sent=await mail.sendFromAccount(account,{to,cc,bcc,subject,text,html:html||undefined});
    const id=randomUUID(),sentAt=sent.sentAt.toISOString().slice(0,23).replace('T',' ');
    await db.execute(`INSERT IGNORE INTO email_messages (id,account_id,mailbox,uid_validity,message_uid,internet_message_id,subject,from_json,to_json,cc_json,bcc_json,sent_at,received_at,text_body,html_body,flags_json,raw_message)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,[id,account.id,sent.mailbox,sent.uidValidity,sent.messageUid,sent.messageId,subject,JSON.stringify([{name:account.label,address:account.email_address}]),JSON.stringify(to.map(address=>({name:'',address}))),JSON.stringify(cc.map(address=>({name:'',address}))),JSON.stringify(bcc.map(address=>({name:'',address}))),sentAt,sentAt,text,html||null,JSON.stringify(['\\Seen']),sent.raw]);
    await audit(db,request.user.id,'message.sent','mail_account',account.id,{messageId:id,to,cc,bccCount:bcc.length,subject});broadcast({kind:'message.sent',entityId:id,accountId:account.id});
    return{id,messageId:sent.messageId};
  });
  app.post('/api/dossiers/:id/send-email', user, async request => {
    const [dossiers] = await db.execute('SELECT id,reference,title FROM dossiers WHERE id=? AND instance_id=? AND (is_private=FALSE OR primary_worker_id=? OR secondary_worker_id=?)', [request.params.id,request.user.instanceId,request.user.id,request.user.id]);
    if (!dossiers[0]) throw Object.assign(new Error('Dossier not found.'), { statusCode: 404 });
    const [accounts] = await db.execute(`SELECT a.* FROM mail_accounts a WHERE a.id=? AND a.instance_id=? AND ${mailboxAssignmentSql('a')} AND a.enabled=TRUE`, [request.body?.accountId,request.user.instanceId,request.user.id]);
    const account = accounts[0];
    if (!account) throw Object.assign(new Error('Choose one of your enabled mailboxes.'), { statusCode: 403 });
    const to = emailList(request.body?.to, 'To', true), cc = emailList(request.body?.cc, 'Cc'), bcc = emailList(request.body?.bcc, 'Bcc');
    const subject = required(request.body?.subject, 'Subject', 500);
    const html = sanitizeMailHtml(request.body?.html);
    const suppliedText = String(request.body?.text || '').trim();
    const text = suppliedText || textFromMailHtml(html);
    if ((!html && !text) || html.length > 1000000 || text.length > 1000000) throw Object.assign(new Error('Message is required and must be at most 1,000,000 characters.'), { statusCode: 400 });
    const sent = await mail.sendFromAccount(account, { to, cc, bcc, subject, text, html: html || undefined });
    const messageId = randomUUID();
    const sentAt = sent.sentAt.toISOString().slice(0, 23).replace('T', ' ');
    const archivedMessageId = await transaction(db, async connection => {
      await connection.execute(
        `INSERT IGNORE INTO email_messages (id,account_id,mailbox,uid_validity,message_uid,internet_message_id,subject,from_json,to_json,cc_json,bcc_json,sent_at,received_at,text_body,html_body,flags_json,raw_message)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        [messageId, account.id, sent.mailbox, sent.uidValidity, sent.messageUid, sent.messageId, subject, JSON.stringify([{ name: account.label, address: account.email_address }]), JSON.stringify(to.map(address => ({ name: '', address }))), JSON.stringify(cc.map(address => ({ name: '', address }))), JSON.stringify(bcc.map(address => ({ name: '', address }))), sentAt, sentAt, text, html || null, JSON.stringify(['\\Seen']), sent.raw]
      );
      const [stored] = await connection.execute('SELECT id FROM email_messages WHERE account_id=? AND mailbox=? AND uid_validity=? AND message_uid=?', [account.id, sent.mailbox, sent.uidValidity, sent.messageUid]);
      const storedId = stored[0]?.id || messageId;
      await connection.execute('INSERT IGNORE INTO dossier_messages (dossier_id,message_id,linked_by) VALUES (?,?,?)', [request.params.id, storedId, request.user.id]);
      return storedId;
    });
    await audit(db, request.user.id, 'message.sent', 'dossier', request.params.id, { messageId: archivedMessageId, accountId: account.id, to, cc, bccCount: bcc.length, subject });
    await broadcastDossier(request.params.id, { kind: 'message.sent', entityId: request.params.id, messageId: archivedMessageId });
    return { id: archivedMessageId, messageId: sent.messageId };
  });
  app.get('/api/dossiers/:id/budget', user, async request => {
    await requireDossierAccess(request.params.id,request.user);
    const [[budgets],[lines],[timeRows]]=await Promise.all([
      db.execute(`SELECT currency,total_amount AS totalAmount,time_budget_minutes AS timeBudgetMinutes,hourly_rate AS hourlyRate,notes,
        created_at AS createdAt,updated_at AS updatedAt FROM dossier_budgets WHERE dossier_id=?`,[request.params.id]),
      db.execute(`SELECT id,category,description,budgeted_amount AS budgetedAmount,actual_amount AS actualAmount,notes,sort_order AS sortOrder,
        created_at AS createdAt,updated_at AS updatedAt FROM dossier_budget_lines WHERE dossier_id=? ORDER BY sort_order,description`,[request.params.id]),
      db.execute(`SELECT COALESCE(SUM(CASE WHEN billable=TRUE THEN CASE WHEN active_marker=1
        THEN GREATEST(1,TIMESTAMPDIFF(SECOND,started_at,UTC_TIMESTAMP(6))) ELSE duration_seconds END ELSE 0 END),0) AS billableSeconds
        FROM time_entries WHERE dossier_id=?`,[request.params.id])
    ]);
    const stored=budgets[0],budget={
      configured:Boolean(stored),currency:stored?.currency||'EUR',totalAmount:Number(stored?.totalAmount||0),
      timeBudgetMinutes:Number(stored?.timeBudgetMinutes||0),hourlyRate:Number(stored?.hourlyRate||0),notes:stored?.notes||'',
      createdAt:stored?.createdAt||null,updatedAt:stored?.updatedAt||null
    };
    const normalizedLines=lines.map(line=>({ ...line,budgetedAmount:Number(line.budgetedAmount||0),actualAmount:Number(line.actualAmount||0),sortOrder:Number(line.sortOrder||0) }));
    const billableSeconds=Number(timeRows[0]?.billableSeconds||0),billableTimeCost=Math.round((billableSeconds/3600)*budget.hourlyRate*100)/100;
    const lineBudgetTotal=normalizedLines.reduce((sum,line)=>sum+line.budgetedAmount,0),lineActualTotal=normalizedLines.reduce((sum,line)=>sum+line.actualAmount,0);
    const actualTotal=Math.round((billableTimeCost+lineActualTotal)*100)/100,remainingAmount=Math.round((budget.totalAmount-actualTotal)*100)/100;
    return { budget,lines:normalizedLines,summary:{ billableSeconds,billableTimeCost,lineBudgetTotal,lineActualTotal,actualTotal,remainingAmount,
      financialUsagePercent:budget.totalAmount>0?Math.round((actualTotal/budget.totalAmount)*1000)/10:0,
      timeUsagePercent:budget.timeBudgetMinutes>0?Math.round(((billableSeconds/60)/budget.timeBudgetMinutes)*1000)/10:0,
      remainingTimeMinutes:Math.round(budget.timeBudgetMinutes-(billableSeconds/60)) } };
  });
  app.put('/api/dossiers/:id/budget', user, async request => {
    await requireDossierAccess(request.params.id,request.user);
    const body=request.body||{},currency=String(body.currency||'').trim().toUpperCase();
    if(!/^[A-Z]{3}$/.test(currency))throw Object.assign(new Error('Currency must be a three-letter ISO code.'),{statusCode:400});
    const totalAmount=nonNegativeAmount(body.totalAmount,'Total budget'),timeBudgetMinutes=budgetMinutes(body.timeBudgetHours),hourlyRate=nonNegativeAmount(body.hourlyRate,'Hourly rate'),notes=optional(body.notes,'Budget notes',65535);
    await db.execute(`INSERT INTO dossier_budgets (dossier_id,currency,total_amount,time_budget_minutes,hourly_rate,notes,created_by,updated_by)
      VALUES (?,?,?,?,?,?,?,?) ON DUPLICATE KEY UPDATE currency=VALUES(currency),total_amount=VALUES(total_amount),time_budget_minutes=VALUES(time_budget_minutes),
      hourly_rate=VALUES(hourly_rate),notes=VALUES(notes),updated_by=VALUES(updated_by)`,[request.params.id,currency,totalAmount,timeBudgetMinutes,hourlyRate,notes,request.user.id,request.user.id]);
    await audit(db,request.user.id,'dossier_budget.updated','dossier',request.params.id,{currency,totalAmount:Number(totalAmount),timeBudgetMinutes,hourlyRate:Number(hourlyRate)});
    await broadcastDossier(request.params.id,{kind:'dossier_budget.updated',entityId:request.params.id});
    return { ok:true };
  });
  const dossierBudgetLinePayload=body=>{
    const sortOrder=Number(body.sortOrder||0);
    if(!Number.isInteger(sortOrder)||sortOrder < -1000000||sortOrder > 1000000)throw Object.assign(new Error('Sort order must be a whole number between -1,000,000 and 1,000,000.'),{statusCode:400});
    return { category:optional(body.category,'Budget category',100),description:required(body.description,'Budget line description',240),
      budgetedAmount:nonNegativeAmount(body.budgetedAmount,'Budgeted amount'),actualAmount:nonNegativeAmount(body.actualAmount,'Actual amount'),
      notes:optional(body.notes,'Budget line notes',65535),sortOrder };
  };
  app.post('/api/dossiers/:id/budget-lines', user, async request => {
    await requireDossierAccess(request.params.id,request.user);
    const id=randomUUID(),line=dossierBudgetLinePayload(request.body||{});
    await db.execute(`INSERT INTO dossier_budget_lines (id,dossier_id,category,description,budgeted_amount,actual_amount,notes,sort_order,created_by,updated_by)
      VALUES (?,?,?,?,?,?,?,?,?,?)`,[id,request.params.id,line.category,line.description,line.budgetedAmount,line.actualAmount,line.notes,line.sortOrder,request.user.id,request.user.id]);
    await audit(db,request.user.id,'dossier_budget_line.created','dossier',request.params.id,{budgetLineId:id,description:line.description});
    await broadcastDossier(request.params.id,{kind:'dossier_budget_line.created',entityId:request.params.id,budgetLineId:id});
    return { id };
  });
  app.patch('/api/dossiers/:id/budget-lines/:lineId', user, async request => {
    await requireDossierAccess(request.params.id,request.user);
    const line=dossierBudgetLinePayload(request.body||{}),[result]=await db.execute(`UPDATE dossier_budget_lines SET category=?,description=?,budgeted_amount=?,actual_amount=?,notes=?,sort_order=?,updated_by=?
      WHERE id=? AND dossier_id=?`,[line.category,line.description,line.budgetedAmount,line.actualAmount,line.notes,line.sortOrder,request.user.id,request.params.lineId,request.params.id]);
    if(!result.affectedRows)throw Object.assign(new Error('Budget line not found.'),{statusCode:404});
    await audit(db,request.user.id,'dossier_budget_line.updated','dossier',request.params.id,{budgetLineId:request.params.lineId,description:line.description});
    await broadcastDossier(request.params.id,{kind:'dossier_budget_line.updated',entityId:request.params.id,budgetLineId:request.params.lineId});
    return { id:request.params.lineId };
  });
  app.delete('/api/dossiers/:id/budget-lines/:lineId', user, async request => {
    await requireDossierAccess(request.params.id,request.user);
    const[result]=await db.execute('DELETE FROM dossier_budget_lines WHERE id=? AND dossier_id=?',[request.params.lineId,request.params.id]);
    if(!result.affectedRows)throw Object.assign(new Error('Budget line not found.'),{statusCode:404});
    await audit(db,request.user.id,'dossier_budget_line.deleted','dossier',request.params.id,{budgetLineId:request.params.lineId});
    await broadcastDossier(request.params.id,{kind:'dossier_budget_line.deleted',entityId:request.params.id,budgetLineId:request.params.lineId});
    return { ok:true };
  });
  const commercialCurrency=value=>{const currency=String(value||'EUR').trim().toUpperCase();if(!/^[A-Z]{3}$/.test(currency))throw Object.assign(new Error('Currency must be a three-letter ISO code.'),{statusCode:400});return currency;};
  const commercialScope=async({clientId,dossierId},requestUser,executor=db)=>{
    const dossier=dossierId?await requireDossierAccess(dossierId,requestUser,executor):null,resolvedClientId=clientId||dossier?.clientId;
    if(!resolvedClientId)throw Object.assign(new Error('Choose a client.'),{statusCode:400});
    if(dossier&&dossier.clientId!==resolvedClientId)throw Object.assign(new Error('The dossier must belong to the selected client.'),{statusCode:400});
    const[clients]=await executor.execute('SELECT id FROM clients WHERE id=? AND instance_id=?',[resolvedClientId,requestUser.instanceId]);
    if(!clients[0])throw Object.assign(new Error('Client not found.'),{statusCode:404});
    return{clientId:resolvedClientId,dossierId:dossierId||null};
  };
  const commercialLines=value=>{
    if(!Array.isArray(value)||!value.length||value.length>100)throw Object.assign(new Error('Add between 1 and 100 document lines.'),{statusCode:400});
    let subtotal=0,taxAmount=0;
    const lines=value.map((item,index)=>{const description=required(item?.description,`Line ${index+1} description`,500),quantity=Number(item?.quantity),unitPrice=Number(item?.unitPrice),taxRate=Number(item?.taxRate||0);
      if(!Number.isFinite(quantity)||quantity<=0||quantity>1000000000)throw Object.assign(new Error(`Line ${index+1} quantity must be greater than zero.`),{statusCode:400});
      if(!Number.isFinite(unitPrice)||unitPrice<0||unitPrice>9999999999999.99)throw Object.assign(new Error(`Line ${index+1} unit price must be non-negative.`),{statusCode:400});
      if(!Number.isFinite(taxRate)||taxRate<0||taxRate>100)throw Object.assign(new Error(`Line ${index+1} tax rate must be between 0 and 100.`),{statusCode:400});
      const lineSubtotal=Math.round(quantity*unitPrice*100)/100,lineTax=Math.round(lineSubtotal*taxRate)/100,lineTotal=Math.round((lineSubtotal+lineTax)*100)/100;subtotal+=lineSubtotal;taxAmount+=lineTax;
      return{description,quantity:quantity.toFixed(3),unitPrice:unitPrice.toFixed(2),taxRate:taxRate.toFixed(4),lineSubtotal:lineSubtotal.toFixed(2),lineTax:lineTax.toFixed(2),lineTotal:lineTotal.toFixed(2),sortOrder:index};});
    subtotal=Math.round(subtotal*100)/100;taxAmount=Math.round(taxAmount*100)/100;return{lines,subtotal:subtotal.toFixed(2),taxAmount:taxAmount.toFixed(2),totalAmount:(subtotal+taxAmount).toFixed(2)};
  };
  const commercialDocumentValues=async(body,kind,requestUser)=>{
    const scope=await commercialScope({clientId:optional(body.clientId,'Client ID',36),dossierId:optional(body.dossierId,'Dossier ID',36)},requestUser);
    const statuses=kind==='quote'?new Set(['draft','sent','accepted','rejected','expired','cancelled']):new Set(['draft','sent','partially_paid','paid','overdue','cancelled']),status=String(body.status||'draft');
    if(!statuses.has(status))throw Object.assign(new Error(`Choose a valid ${kind} status.`),{statusCode:400});
    const issueDate=dateOnly(body.issueDate,'Issue date'),secondaryDate=dateOnly(kind==='quote'?body.expiryDate:body.dueDate,kind==='quote'?'Expiry date':'Due date',false);
    if(secondaryDate&&secondaryDate<issueDate)throw Object.assign(new Error(`${kind==='quote'?'Expiry':'Due'} date cannot be before the issue date.`),{statusCode:400});
    return{...scope,status,issueDate,secondaryDate,currency:commercialCurrency(body.currency),subject:required(body.subject,'Subject',240),notes:optional(body.notes,'Notes',65535),terms:optional(body.terms,'Terms',65535),...commercialLines(body.lines)};
  };
  const insertCommercialLines=async(connection,table,parentColumn,parentId,lines)=>{for(const line of lines)await connection.execute(`INSERT INTO ${table} (id,${parentColumn},description,quantity,unit_price,tax_rate,line_subtotal,line_tax,line_total,sort_order) VALUES (?,?,?,?,?,?,?,?,?,?)`,[randomUUID(),parentId,line.description,line.quantity,line.unitPrice,line.taxRate,line.lineSubtotal,line.lineTax,line.lineTotal,line.sortOrder]);};
  const commercialSnapshot=async({clientId,dossierId},requestUser)=>{
    const scope=await commercialScope({clientId,dossierId},requestUser),privateSql='(d.id IS NULL OR d.is_private=FALSE OR d.primary_worker_id=? OR d.secondary_worker_id=?)';
    const scopeSql=dossierId?'dossier_id':'client_id',scopeValue=dossierId||scope.clientId;
    const rateWhere=dossierId?'((ar.scope_type=\'client\' AND ar.client_id=?) OR (ar.scope_type=\'dossier\' AND ar.dossier_id=?))':'ar.scope_type=\'client\' AND ar.client_id=?',rateValues=dossierId?[scope.clientId,dossierId]:[scope.clientId];
    const [[rates],[quotes],[quoteLines],[invoices],[invoiceLines],[transactions]]=await Promise.all([
      db.execute(`SELECT ar.id,ar.scope_type AS scopeType,ar.client_id AS clientId,ar.dossier_id AS dossierId,ar.registration_type_id AS registrationTypeId,rt.name AS registrationType,ar.name,ar.currency,ar.hourly_rate AS hourlyRate,ar.valid_from AS validFrom,ar.valid_until AS validUntil,ar.active,ar.notes,ar.created_at AS createdAt,ar.updated_at AS updatedAt FROM agreed_rates ar LEFT JOIN time_registration_types rt ON rt.id=ar.registration_type_id WHERE ar.instance_id=? AND ${rateWhere} ORDER BY ar.scope_type DESC,ar.active DESC,ar.name`,[requestUser.instanceId,...rateValues]),
      db.execute(`SELECT q.id,q.quote_number AS number,q.client_id AS clientId,q.dossier_id AS dossierId,d.reference AS dossierReference,q.status,q.issue_date AS issueDate,q.expiry_date AS expiryDate,q.currency,q.subject,q.notes,q.terms,q.subtotal,q.tax_amount AS taxAmount,q.total_amount AS totalAmount,q.created_at AS createdAt,q.updated_at AS updatedAt FROM quotes q LEFT JOIN dossiers d ON d.id=q.dossier_id WHERE q.instance_id=? AND q.${scopeSql}=? AND ${privateSql} ORDER BY q.issue_date DESC,q.quote_number DESC`,[requestUser.instanceId,scopeValue,requestUser.id,requestUser.id]),
      db.execute(`SELECT ql.id,ql.quote_id AS documentId,ql.description,ql.quantity,ql.unit_price AS unitPrice,ql.tax_rate AS taxRate,ql.line_subtotal AS lineSubtotal,ql.line_tax AS lineTax,ql.line_total AS lineTotal,ql.sort_order AS sortOrder FROM quote_lines ql JOIN quotes q ON q.id=ql.quote_id LEFT JOIN dossiers d ON d.id=q.dossier_id WHERE q.instance_id=? AND q.${scopeSql}=? AND ${privateSql} ORDER BY ql.sort_order`,[requestUser.instanceId,scopeValue,requestUser.id,requestUser.id]),
      db.execute(`SELECT i.id,i.invoice_number AS number,i.quote_id AS quoteId,i.client_id AS clientId,i.dossier_id AS dossierId,d.reference AS dossierReference,i.status,i.issue_date AS issueDate,i.due_date AS dueDate,i.currency,i.subject,i.notes,i.terms,i.subtotal,i.tax_amount AS taxAmount,i.total_amount AS totalAmount,COALESCE((SELECT SUM(CASE WHEN t.transaction_type IN ('payment','credit') THEN t.amount WHEN t.transaction_type='refund' THEN -t.amount ELSE 0 END) FROM commercial_transactions t WHERE t.invoice_id=i.id),0) AS paidAmount,i.created_at AS createdAt,i.updated_at AS updatedAt FROM invoices i LEFT JOIN dossiers d ON d.id=i.dossier_id WHERE i.instance_id=? AND i.${scopeSql}=? AND ${privateSql} ORDER BY i.issue_date DESC,i.invoice_number DESC`,[requestUser.instanceId,scopeValue,requestUser.id,requestUser.id]),
      db.execute(`SELECT il.id,il.invoice_id AS documentId,il.description,il.quantity,il.unit_price AS unitPrice,il.tax_rate AS taxRate,il.line_subtotal AS lineSubtotal,il.line_tax AS lineTax,il.line_total AS lineTotal,il.sort_order AS sortOrder FROM invoice_lines il JOIN invoices i ON i.id=il.invoice_id LEFT JOIN dossiers d ON d.id=i.dossier_id WHERE i.instance_id=? AND i.${scopeSql}=? AND ${privateSql} ORDER BY il.sort_order`,[requestUser.instanceId,scopeValue,requestUser.id,requestUser.id]),
      db.execute(`SELECT t.id,t.invoice_id AS invoiceId,i.invoice_number AS invoiceNumber,t.client_id AS clientId,t.dossier_id AS dossierId,d.reference AS dossierReference,t.transaction_type AS transactionType,t.transaction_date AS transactionDate,t.currency,t.amount,t.reference,t.description,t.created_at AS createdAt,t.updated_at AS updatedAt FROM commercial_transactions t LEFT JOIN invoices i ON i.id=t.invoice_id LEFT JOIN dossiers d ON d.id=t.dossier_id WHERE t.instance_id=? AND t.${scopeSql}=? AND ${privateSql} ORDER BY t.transaction_date DESC,t.created_at DESC`,[requestUser.instanceId,scopeValue,requestUser.id,requestUser.id])
    ]);
    const attach=(documents,lines)=>documents.map(document=>{const normalized={...document,subtotal:Number(document.subtotal),taxAmount:Number(document.taxAmount),totalAmount:Number(document.totalAmount),lines:lines.filter(line=>line.documentId===document.id).map(line=>({...line,quantity:Number(line.quantity),unitPrice:Number(line.unitPrice),taxRate:Number(line.taxRate),lineSubtotal:Number(line.lineSubtotal),lineTax:Number(line.lineTax),lineTotal:Number(line.lineTotal)}))};if('paidAmount'in normalized){normalized.paidAmount=Number(normalized.paidAmount);normalized.outstandingAmount=Math.round((normalized.totalAmount-normalized.paidAmount)*100)/100;}return normalized;});
    return{rates:rates.map(rate=>({...rate,hourlyRate:Number(rate.hourlyRate),inherited:Boolean(dossierId&&rate.scopeType==='client')})),quotes:attach(quotes,quoteLines),invoices:attach(invoices,invoiceLines),transactions:transactions.map(item=>({...item,amount:Number(item.amount)}))};
  };
  app.get('/api/dossiers/:id/commercial',user,async request=>commercialSnapshot({dossierId:request.params.id},request.user));
  app.get('/api/clients/:id/commercial',user,async request=>commercialSnapshot({clientId:request.params.id},request.user));
  const agreedRateValues=async(body,requestUser)=>{const scopeType=body.scopeType==='dossier'?'dossier':body.scopeType==='client'?'client':null;if(!scopeType)throw Object.assign(new Error('Choose client or dossier rate scope.'),{statusCode:400});
    const scope=await commercialScope({clientId:scopeType==='client'?optional(body.clientId,'Client ID',36):null,dossierId:scopeType==='dossier'?optional(body.dossierId,'Dossier ID',36):null},requestUser),registrationTypeId=optional(body.registrationTypeId,'Registration type ID',36);
    if(registrationTypeId){const[types]=await db.execute('SELECT id FROM time_registration_types WHERE id=? AND instance_id=?',[registrationTypeId,requestUser.instanceId]);if(!types[0])throw Object.assign(new Error('Registration type not found.'),{statusCode:404});}
    const validFrom=dateOnly(body.validFrom,'Valid from',false),validUntil=dateOnly(body.validUntil,'Valid until',false);if(validFrom&&validUntil&&validUntil<validFrom)throw Object.assign(new Error('Valid until cannot be before valid from.'),{statusCode:400});
    return{scopeType,clientId:scopeType==='client'?scope.clientId:null,dossierId:scopeType==='dossier'?scope.dossierId:null,registrationTypeId,name:required(body.name,'Rate name',160),currency:commercialCurrency(body.currency),hourlyRate:nonNegativeAmount(body.hourlyRate,'Hourly rate'),validFrom,validUntil,active:body.active!==false,notes:optional(body.notes,'Rate notes',65535)};};
  app.post('/api/agreed-rates',user,async request=>{const rate=await agreedRateValues(request.body||{},request.user),id=randomUUID();await db.execute('INSERT INTO agreed_rates (id,instance_id,scope_type,client_id,dossier_id,registration_type_id,name,currency,hourly_rate,valid_from,valid_until,active,notes,created_by,updated_by) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',[id,request.user.instanceId,rate.scopeType,rate.clientId,rate.dossierId,rate.registrationTypeId,rate.name,rate.currency,rate.hourlyRate,rate.validFrom,rate.validUntil,rate.active,rate.notes,request.user.id,request.user.id]);await audit(db,request.user.id,'agreed_rate.created','agreed_rate',id,{scopeType:rate.scopeType,name:rate.name});if(rate.dossierId)await broadcastDossier(rate.dossierId,{kind:'agreed_rate.created',entityId:rate.dossierId});else broadcast({kind:'agreed_rate.created',entityId:rate.clientId});return{id};});
  app.patch('/api/agreed-rates/:id',user,async request=>{const[currentRows]=await db.execute('SELECT client_id AS clientId,dossier_id AS dossierId FROM agreed_rates WHERE id=? AND instance_id=?',[request.params.id,request.user.instanceId]);if(!currentRows[0])throw Object.assign(new Error('Agreed rate not found.'),{statusCode:404});await commercialScope(currentRows[0],request.user);const rate=await agreedRateValues(request.body||{},request.user),[result]=await db.execute('UPDATE agreed_rates SET scope_type=?,client_id=?,dossier_id=?,registration_type_id=?,name=?,currency=?,hourly_rate=?,valid_from=?,valid_until=?,active=?,notes=?,updated_by=? WHERE id=? AND instance_id=?',[rate.scopeType,rate.clientId,rate.dossierId,rate.registrationTypeId,rate.name,rate.currency,rate.hourlyRate,rate.validFrom,rate.validUntil,rate.active,rate.notes,request.user.id,request.params.id,request.user.instanceId]);if(!result.affectedRows)throw Object.assign(new Error('Agreed rate not found.'),{statusCode:404});await audit(db,request.user.id,'agreed_rate.updated','agreed_rate',request.params.id,{name:rate.name});if(rate.dossierId)await broadcastDossier(rate.dossierId,{kind:'agreed_rate.updated',entityId:rate.dossierId});else broadcast({kind:'agreed_rate.updated',entityId:rate.clientId});return{id:request.params.id};});
  app.delete('/api/agreed-rates/:id',user,async request=>{const[rows]=await db.execute('SELECT client_id AS clientId,dossier_id AS dossierId FROM agreed_rates WHERE id=? AND instance_id=?',[request.params.id,request.user.instanceId]);if(!rows[0])throw Object.assign(new Error('Agreed rate not found.'),{statusCode:404});await commercialScope(rows[0],request.user);await db.execute('DELETE FROM agreed_rates WHERE id=?',[request.params.id]);await audit(db,request.user.id,'agreed_rate.deleted','agreed_rate',request.params.id,{});if(rows[0].dossierId)await broadcastDossier(rows[0].dossierId,{kind:'agreed_rate.deleted',entityId:rows[0].dossierId});else broadcast({kind:'agreed_rate.deleted',entityId:rows[0].clientId});return{ok:true};});
  const createCommercialDocument=kind=>async request=>{const values=await commercialDocumentValues(request.body||{},kind,request.user),id=randomUUID(),table=kind==='quote'?'quotes':'invoices',lineTable=kind==='quote'?'quote_lines':'invoice_lines',parentColumn=kind==='quote'?'quote_id':'invoice_id',numberColumn=kind==='quote'?'quote_number':'invoice_number',dateColumn=kind==='quote'?'expiry_date':'due_date';let number;
    await transaction(db,async connection=>{number=await nextCommercialNumber(connection,request.user.instanceId,kind,values.issueDate);await connection.execute(`INSERT INTO ${table} (id,instance_id,${numberColumn},client_id,dossier_id,status,issue_date,${dateColumn},currency,subject,notes,terms,subtotal,tax_amount,total_amount,created_by,updated_by) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,[id,request.user.instanceId,number,values.clientId,values.dossierId,values.status,values.issueDate,values.secondaryDate,values.currency,values.subject,values.notes,values.terms,values.subtotal,values.taxAmount,values.totalAmount,request.user.id,request.user.id]);await insertCommercialLines(connection,lineTable,parentColumn,id,values.lines);});await audit(db,request.user.id,`${kind}.created`,kind,id,{number,totalAmount:Number(values.totalAmount)});if(values.dossierId)await broadcastDossier(values.dossierId,{kind:`${kind}.created`,entityId:values.dossierId,documentId:id});else broadcast({kind:`${kind}.created`,entityId:values.clientId,documentId:id});return{id,number};};
  const updateCommercialDocument=kind=>async request=>{const table=kind==='quote'?'quotes':'invoices',lineTable=kind==='quote'?'quote_lines':'invoice_lines',parentColumn=kind==='quote'?'quote_id':'invoice_id',dateColumn=kind==='quote'?'expiry_date':'due_date',[rows]=await db.execute(`SELECT client_id AS clientId,dossier_id AS dossierId FROM ${table} WHERE id=? AND instance_id=?`,[request.params.id,request.user.instanceId]);if(!rows[0])throw Object.assign(new Error(`${kind} not found.`),{statusCode:404});await commercialScope(rows[0],request.user);const values=await commercialDocumentValues(request.body||{},kind,request.user);
    await transaction(db,async connection=>{await connection.execute(`UPDATE ${table} SET client_id=?,dossier_id=?,status=?,issue_date=?,${dateColumn}=?,currency=?,subject=?,notes=?,terms=?,subtotal=?,tax_amount=?,total_amount=?,updated_by=? WHERE id=? AND instance_id=?`,[values.clientId,values.dossierId,values.status,values.issueDate,values.secondaryDate,values.currency,values.subject,values.notes,values.terms,values.subtotal,values.taxAmount,values.totalAmount,request.user.id,request.params.id,request.user.instanceId]);await connection.execute(`DELETE FROM ${lineTable} WHERE ${parentColumn}=?`,[request.params.id]);await insertCommercialLines(connection,lineTable,parentColumn,request.params.id,values.lines);});await audit(db,request.user.id,`${kind}.updated`,kind,request.params.id,{totalAmount:Number(values.totalAmount)});if(values.dossierId)await broadcastDossier(values.dossierId,{kind:`${kind}.updated`,entityId:values.dossierId,documentId:request.params.id});else broadcast({kind:`${kind}.updated`,entityId:values.clientId,documentId:request.params.id});return{id:request.params.id};};
  app.post('/api/quotes',user,createCommercialDocument('quote'));app.patch('/api/quotes/:id',user,updateCommercialDocument('quote'));
  app.post('/api/invoices',user,createCommercialDocument('invoice'));app.patch('/api/invoices/:id',user,updateCommercialDocument('invoice'));
  const deleteCommercialDocument=kind=>async request=>{const table=kind==='quote'?'quotes':'invoices',[rows]=await db.execute(`SELECT client_id AS clientId,dossier_id AS dossierId,status FROM ${table} WHERE id=? AND instance_id=?`,[request.params.id,request.user.instanceId]);const document=rows[0];if(!document)throw Object.assign(new Error(`${kind} not found.`),{statusCode:404});await commercialScope(document,request.user);if(document.status!=='draft')throw Object.assign(new Error(`Only a draft ${kind} can be deleted.`),{statusCode:409});if(kind==='invoice'){const[transactions]=await db.execute('SELECT id FROM commercial_transactions WHERE invoice_id=? LIMIT 1',[request.params.id]);if(transactions[0])throw Object.assign(new Error('Remove linked transactions before deleting this invoice.'),{statusCode:409});}await db.execute(`DELETE FROM ${table} WHERE id=?`,[request.params.id]);await audit(db,request.user.id,`${kind}.deleted`,kind,request.params.id,{});if(document.dossierId)await broadcastDossier(document.dossierId,{kind:`${kind}.deleted`,entityId:document.dossierId,documentId:request.params.id});else broadcast({kind:`${kind}.deleted`,entityId:document.clientId,documentId:request.params.id});return{ok:true};};
  app.delete('/api/quotes/:id',user,deleteCommercialDocument('quote'));app.delete('/api/invoices/:id',user,deleteCommercialDocument('invoice'));
  app.post('/api/quotes/:id/convert-to-invoice',user,async request=>{const[quotes]=await db.execute('SELECT id,client_id AS clientId,dossier_id AS dossierId,status,issue_date AS issueDate,expiry_date AS expiryDate,currency,subject,notes,terms,subtotal,tax_amount AS taxAmount,total_amount AS totalAmount FROM quotes WHERE id=? AND instance_id=?',[request.params.id,request.user.instanceId]);const quote=quotes[0];if(!quote)throw Object.assign(new Error('Quote not found.'),{statusCode:404});await commercialScope(quote,request.user);if(quote.status!=='accepted')throw Object.assign(new Error('Only an accepted quote can be converted to an invoice.'),{statusCode:409});const[lines]=await db.execute('SELECT description,quantity,unit_price AS unitPrice,tax_rate AS taxRate,line_subtotal AS lineSubtotal,line_tax AS lineTax,line_total AS lineTotal,sort_order AS sortOrder FROM quote_lines WHERE quote_id=? ORDER BY sort_order',[quote.id]);const id=randomUUID(),issueDate=dateOnly(request.body?.issueDate||new Date().toISOString().slice(0,10),'Issue date'),dueDate=dateOnly(request.body?.dueDate,'Due date',false);if(dueDate&&dueDate<issueDate)throw Object.assign(new Error('Due date cannot be before the issue date.'),{statusCode:400});let number;await transaction(db,async connection=>{number=await nextCommercialNumber(connection,request.user.instanceId,'invoice',issueDate);await connection.execute(`INSERT INTO invoices (id,instance_id,invoice_number,quote_id,client_id,dossier_id,status,issue_date,due_date,currency,subject,notes,terms,subtotal,tax_amount,total_amount,created_by,updated_by) VALUES (?,?,?,?,?,?,'draft',?,?,?,?,?,?,?,?,?,?,?)`,[id,request.user.instanceId,number,quote.id,quote.clientId,quote.dossierId,issueDate,dueDate,quote.currency,quote.subject,quote.notes,quote.terms,quote.subtotal,quote.taxAmount,quote.totalAmount,request.user.id,request.user.id]);await insertCommercialLines(connection,'invoice_lines','invoice_id',id,lines.map(line=>({...line,quantity:Number(line.quantity).toFixed(3),unitPrice:Number(line.unitPrice).toFixed(2),taxRate:Number(line.taxRate).toFixed(4),lineSubtotal:Number(line.lineSubtotal).toFixed(2),lineTax:Number(line.lineTax).toFixed(2),lineTotal:Number(line.lineTotal).toFixed(2)})));});await audit(db,request.user.id,'quote.converted','quote',quote.id,{invoiceId:id,invoiceNumber:number});if(quote.dossierId)await broadcastDossier(quote.dossierId,{kind:'invoice.created',entityId:quote.dossierId,documentId:id});else broadcast({kind:'invoice.created',entityId:quote.clientId,documentId:id});return{id,number};});
  const commercialTransactionValues=async(body,requestUser)=>{const scope=await commercialScope({clientId:optional(body.clientId,'Client ID',36),dossierId:optional(body.dossierId,'Dossier ID',36)},requestUser),transactionType=String(body.transactionType||'');if(!new Set(['payment','refund','credit','expense']).has(transactionType))throw Object.assign(new Error('Choose a valid transaction type.'),{statusCode:400});const invoiceId=optional(body.invoiceId,'Invoice ID',36),currency=commercialCurrency(body.currency);if(invoiceId){const[invoices]=await db.execute('SELECT client_id AS clientId,dossier_id AS dossierId,currency FROM invoices WHERE id=? AND instance_id=?',[invoiceId,requestUser.instanceId]);const invoice=invoices[0];if(!invoice||invoice.clientId!==scope.clientId||String(invoice.dossierId||'')!==String(scope.dossierId||'')||invoice.currency!==currency)throw Object.assign(new Error('Choose an invoice matching this client, dossier and currency.'),{statusCode:400});}return{...scope,invoiceId,transactionType,transactionDate:dateOnly(body.transactionDate,'Transaction date'),currency,amount:nonNegativeAmount(body.amount,'Transaction amount'),reference:optional(body.reference,'Transaction reference',160),description:required(body.description,'Transaction description',500)};};
  app.post('/api/commercial-transactions',user,async request=>{const value=await commercialTransactionValues(request.body||{},request.user);if(Number(value.amount)<=0)throw Object.assign(new Error('Transaction amount must be greater than zero.'),{statusCode:400});const id=randomUUID();await db.execute('INSERT INTO commercial_transactions (id,instance_id,invoice_id,client_id,dossier_id,transaction_type,transaction_date,currency,amount,reference,description,created_by,updated_by) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)',[id,request.user.instanceId,value.invoiceId,value.clientId,value.dossierId,value.transactionType,value.transactionDate,value.currency,value.amount,value.reference,value.description,request.user.id,request.user.id]);await audit(db,request.user.id,'commercial_transaction.created','commercial_transaction',id,{amount:Number(value.amount),type:value.transactionType});if(value.dossierId)await broadcastDossier(value.dossierId,{kind:'commercial_transaction.created',entityId:value.dossierId,transactionId:id});else broadcast({kind:'commercial_transaction.created',entityId:value.clientId,transactionId:id});return{id};});
  app.patch('/api/commercial-transactions/:id',user,async request=>{const[rows]=await db.execute('SELECT client_id AS clientId,dossier_id AS dossierId FROM commercial_transactions WHERE id=? AND instance_id=?',[request.params.id,request.user.instanceId]);if(!rows[0])throw Object.assign(new Error('Transaction not found.'),{statusCode:404});await commercialScope(rows[0],request.user);const value=await commercialTransactionValues(request.body||{},request.user);if(Number(value.amount)<=0)throw Object.assign(new Error('Transaction amount must be greater than zero.'),{statusCode:400});await db.execute('UPDATE commercial_transactions SET invoice_id=?,client_id=?,dossier_id=?,transaction_type=?,transaction_date=?,currency=?,amount=?,reference=?,description=?,updated_by=? WHERE id=? AND instance_id=?',[value.invoiceId,value.clientId,value.dossierId,value.transactionType,value.transactionDate,value.currency,value.amount,value.reference,value.description,request.user.id,request.params.id,request.user.instanceId]);await audit(db,request.user.id,'commercial_transaction.updated','commercial_transaction',request.params.id,{amount:Number(value.amount),type:value.transactionType});if(value.dossierId)await broadcastDossier(value.dossierId,{kind:'commercial_transaction.updated',entityId:value.dossierId,transactionId:request.params.id});else broadcast({kind:'commercial_transaction.updated',entityId:value.clientId,transactionId:request.params.id});return{id:request.params.id};});
  app.delete('/api/commercial-transactions/:id',user,async request=>{const[rows]=await db.execute('SELECT client_id AS clientId,dossier_id AS dossierId FROM commercial_transactions WHERE id=? AND instance_id=?',[request.params.id,request.user.instanceId]);if(!rows[0])throw Object.assign(new Error('Transaction not found.'),{statusCode:404});await commercialScope(rows[0],request.user);await db.execute('DELETE FROM commercial_transactions WHERE id=?',[request.params.id]);await audit(db,request.user.id,'commercial_transaction.deleted','commercial_transaction',request.params.id,{});if(rows[0].dossierId)await broadcastDossier(rows[0].dossierId,{kind:'commercial_transaction.deleted',entityId:rows[0].dossierId});else broadcast({kind:'commercial_transaction.deleted',entityId:rows[0].clientId});return{ok:true};});
  app.get('/api/dossiers/:id/time-entries', user, async request => {
    await requireDossierAccess(request.params.id, request.user);
    const [entries] = await db.execute(`SELECT te.id,te.user_id AS userId,u.display_name AS userName,te.registration_type_id AS registrationTypeId,rt.name AS registrationType,te.billable,te.description,te.started_at AS startedAt,te.ended_at AS endedAt,te.duration_seconds AS durationSeconds,te.active_marker AS active FROM time_entries te JOIN users u ON u.id=te.user_id LEFT JOIN time_registration_types rt ON rt.id=te.registration_type_id WHERE te.dossier_id=? ORDER BY te.started_at DESC`, [request.params.id]);
    const totalSeconds = entries.reduce((sum, entry) => sum + Number(entry.durationSeconds || 0), 0);
    const billableSeconds = entries.reduce((sum, entry) => sum + (entry.billable ? Number(entry.durationSeconds || 0) : 0), 0);
    return { entries, totalSeconds, billableSeconds };
  });
  app.get('/api/time-report', user, async request => {
    const [entries] = await db.execute(`SELECT te.id,te.dossier_id AS dossierId,d.reference,d.title,te.registration_type_id AS registrationTypeId,rt.name AS registrationType,te.billable,te.description,te.started_at AS startedAt,te.ended_at AS endedAt,CASE WHEN te.active_marker=1 THEN GREATEST(1,TIMESTAMPDIFF(SECOND,te.started_at,UTC_TIMESTAMP(6))) ELSE te.duration_seconds END AS durationSeconds,te.active_marker AS active
      FROM time_entries te
      JOIN dossiers d ON d.id=te.dossier_id
      LEFT JOIN time_registration_types rt ON rt.id=te.registration_type_id
      WHERE te.user_id=? AND d.instance_id=? AND (d.is_private=FALSE OR d.primary_worker_id=? OR d.secondary_worker_id=?)
      ORDER BY te.started_at DESC`, [request.user.id,request.user.instanceId,request.user.id,request.user.id]);
    const dossiers = new Map();
    let totalSeconds = 0, billableSeconds = 0, runningCount = 0;
    for (const entry of entries) {
      const durationSeconds = Number(entry.durationSeconds || 0);
      entry.durationSeconds = durationSeconds;
      totalSeconds += durationSeconds;
      if (entry.billable) billableSeconds += durationSeconds;
      if (entry.active) runningCount += 1;
      const summary = dossiers.get(entry.dossierId) || { id: entry.dossierId, reference: entry.reference, title: entry.title, entryCount: 0, totalSeconds: 0, billableSeconds: 0, lastEntryAt: entry.startedAt };
      summary.entryCount += 1;
      summary.totalSeconds += durationSeconds;
      if (entry.billable) summary.billableSeconds += durationSeconds;
      dossiers.set(entry.dossierId, summary);
    }
    return { entries, dossiers: [...dossiers.values()], totalSeconds, billableSeconds, runningCount };
  });
  app.get('/api/reporting/catalog', user, async () => ({ datasets:publicReportCatalog() }));
  app.post('/api/reporting/run', user, async request => executeReport(db,request.user,request.body || {}));
  app.get('/api/saved-reports', user, async request => {
    const [rows]=await db.execute(`SELECT id,name,description,definition_json AS definition,created_at AS createdAt,updated_at AS updatedAt
      FROM saved_reports WHERE instance_id=? AND owner_user_id=? ORDER BY name`,[request.user.instanceId,request.user.id]);
    return { reports:rows.map(row=>({ ...row,definition:jsonValue(row.definition,{}) })) };
  });
  app.post('/api/saved-reports', user, async request => {
    const id=randomUUID(),name=required(request.body?.name,'Report name',160),description=optional(request.body?.description,'Description',500),definition=normalizeReportDefinition(request.body?.definition || {});
    try { await db.execute('INSERT INTO saved_reports (id,instance_id,owner_user_id,name,description,definition_json) VALUES (?,?,?,?,?,?)',[id,request.user.instanceId,request.user.id,name,description,JSON.stringify(definition)]); }
    catch(error) { if(error.code==='ER_DUP_ENTRY')throw Object.assign(new Error('You already have a saved report with that name.'),{statusCode:409}); throw error; }
    await audit(db,request.user.id,'saved_report.created','saved_report',id,{name,dataset:definition.dataset});
    return { id };
  });
  app.patch('/api/saved-reports/:id', user, async request => {
    const name=required(request.body?.name,'Report name',160),description=optional(request.body?.description,'Description',500),definition=normalizeReportDefinition(request.body?.definition || {});
    try { const[result]=await db.execute('UPDATE saved_reports SET name=?,description=?,definition_json=? WHERE id=? AND instance_id=? AND owner_user_id=?',[name,description,JSON.stringify(definition),request.params.id,request.user.instanceId,request.user.id]); if(!result.affectedRows)throw Object.assign(new Error('Saved report not found.'),{statusCode:404}); }
    catch(error) { if(error.code==='ER_DUP_ENTRY')throw Object.assign(new Error('You already have a saved report with that name.'),{statusCode:409}); throw error; }
    await audit(db,request.user.id,'saved_report.updated','saved_report',request.params.id,{name,dataset:definition.dataset});
    return { id:request.params.id };
  });
  app.delete('/api/saved-reports/:id', user, async request => {
    const[result]=await db.execute('DELETE FROM saved_reports WHERE id=? AND instance_id=? AND owner_user_id=?',[request.params.id,request.user.instanceId,request.user.id]);
    if(!result.affectedRows)throw Object.assign(new Error('Saved report not found.'),{statusCode:404});
    await audit(db,request.user.id,'saved_report.deleted','saved_report',request.params.id,{});
    return { ok:true };
  });
  app.post('/api/dossiers/:id/time-entries/start', user, async request => {
    await requireDossierAccess(request.params.id, request.user);
    const description = String(request.body?.description || '').trim();
    if (description.length > 500) throw Object.assign(new Error('Description must be at most 500 characters.'), { statusCode: 400 });
    const registrationTypeId = request.body?.registrationTypeId || null;
    let defaultBillable = true;
    if (registrationTypeId) {
      const [types] = await db.execute('SELECT default_billable AS defaultBillable FROM time_registration_types WHERE id=? AND instance_id=? AND active=TRUE', [registrationTypeId,request.user.instanceId]);
      if (!types[0]) throw Object.assign(new Error('Registration type not found.'), { statusCode: 404 });
      defaultBillable = Boolean(types[0].defaultBillable);
    }
    const billable = typeof request.body?.billable === 'boolean' ? request.body.billable : defaultBillable;
    const id = randomUUID();
    try { await db.execute('INSERT INTO time_entries (id,instance_id,dossier_id,user_id,registration_type_id,description,started_at,billable,active_marker) VALUES (?,?,?,?,?,?,UTC_TIMESTAMP(6),?,1)', [id,request.user.instanceId,request.params.id,request.user.id,registrationTypeId,description||null,billable]); }
    catch (error) { if (error.code === 'ER_DUP_ENTRY') throw Object.assign(new Error('You already have a running timer. Stop it before starting another.'), { statusCode: 409 }); throw error; }
    await audit(db, request.user.id, 'time.started', 'dossier', request.params.id, { timeEntryId: id, registrationTypeId, billable });
    await broadcastDossier(request.params.id, { kind: 'time.started', entityId: request.params.id });
    return { id };
  });
  app.post('/api/time-entries/:id/stop', user, async request => {
    const [rows] = await db.execute('SELECT te.id,te.dossier_id AS dossierId,te.user_id AS userId FROM time_entries te JOIN dossiers d ON d.id=te.dossier_id WHERE te.id=? AND d.instance_id=? AND te.active_marker=1 AND (d.is_private=FALSE OR d.primary_worker_id=? OR d.secondary_worker_id=?)', [request.params.id,request.user.instanceId,request.user.id,request.user.id]);
    const entry = rows[0];
    if (!entry || (entry.userId !== request.user.id && request.user.role !== 'admin')) throw Object.assign(new Error('Running timer not found.'), { statusCode: 404 });
    await db.execute('UPDATE time_entries SET ended_at=UTC_TIMESTAMP(6),duration_seconds=GREATEST(1,TIMESTAMPDIFF(SECOND,started_at,UTC_TIMESTAMP(6))),active_marker=NULL WHERE id=? AND active_marker=1', [request.params.id]);
    await audit(db, request.user.id, 'time.stopped', 'dossier', entry.dossierId, { timeEntryId: entry.id });
    await broadcastDossier(entry.dossierId, { kind: 'time.stopped', entityId: entry.dossierId });
    return { ok: true };
  });
  app.post('/api/dossiers/:id/time-entries', user, async request => {
    await requireDossierAccess(request.params.id, request.user);
    const minutes = Number(request.body?.minutes);
    if (!Number.isInteger(minutes) || minutes < 1 || minutes > 10080) throw Object.assign(new Error('Duration must be between 1 and 10,080 minutes.'), { statusCode: 400 });
    const description = String(request.body?.description || '').trim();
    if (description.length > 500) throw Object.assign(new Error('Description must be at most 500 characters.'), { statusCode: 400 });
    const registrationTypeId = request.body?.registrationTypeId || null;
    let defaultBillable = true;
    if (registrationTypeId) {
      const [types] = await db.execute('SELECT default_billable AS defaultBillable FROM time_registration_types WHERE id=? AND instance_id=? AND active=TRUE', [registrationTypeId,request.user.instanceId]);
      if (!types[0]) throw Object.assign(new Error('Registration type not found.'), { statusCode: 404 });
      defaultBillable = Boolean(types[0].defaultBillable);
    }
    const billable = typeof request.body?.billable === 'boolean' ? request.body.billable : defaultBillable;
    const startedAt = sqlDateTime(request.body?.startedAt), durationSeconds = minutes * 60, id = randomUUID();
    await db.execute('INSERT INTO time_entries (id,instance_id,dossier_id,user_id,registration_type_id,description,started_at,ended_at,duration_seconds,billable,active_marker) VALUES (?,?,?,?,?,?,?,DATE_ADD(?,INTERVAL ? SECOND),?,?,NULL)', [id,request.user.instanceId,request.params.id,request.user.id,registrationTypeId,description||null,startedAt,startedAt,durationSeconds,durationSeconds,billable]);
    await audit(db, request.user.id, 'time.registered', 'dossier', request.params.id, { timeEntryId: id, durationSeconds, registrationTypeId, billable });
    await broadcastDossier(request.params.id, { kind: 'time.registered', entityId: request.params.id });
    return { id };
  });

  app.get('/api/mailboxes', user, async request => {
    const [accounts] = await db.execute(`SELECT a.id,a.label,a.email_address AS emailAddress,a.last_sync_at AS lastSyncAt,a.last_error AS lastError FROM mail_accounts a WHERE a.instance_id=? AND a.enabled=TRUE AND (${mailboxAssignmentSql('a')} OR ?='admin') ORDER BY a.label,a.email_address`, [request.user.instanceId,request.user.id,request.user.role]);
    if (!accounts.length) return { mailboxes: [] };
    const ids = accounts.map(account => account.id);
    const placeholders = ids.map(() => '?').join(',');
    const [assignments] = await db.execute(`SELECT mau.account_id AS accountId,mau.user_id AS userId,u.display_name AS userName FROM mail_account_users mau JOIN users u ON u.id=mau.user_id WHERE mau.account_id IN (${placeholders}) ORDER BY u.display_name`, ids);
    const [folders] = await db.execute(`SELECT f.account_id AS accountId,f.path,f.name,f.parent_path AS parentPath,f.delimiter,f.special_use AS specialUse,f.flags_json AS flags,f.selectable,f.subscribed,f.message_count AS messageCount,f.unseen_count AS unseenCount,
      (r.root_path IS NOT NULL) AS dossierRoot,df.dossier_id AS dossierId,d.reference AS dossierReference,d.title AS dossierTitle
      FROM mail_folders f
      LEFT JOIN mail_dossier_roots r ON r.account_id=f.account_id AND r.root_path=f.path
      LEFT JOIN dossier_mail_folders df ON df.account_id=f.account_id AND df.folder_path=f.path
      LEFT JOIN dossiers d ON d.id=df.dossier_id
      WHERE f.account_id IN (${placeholders}) ORDER BY f.account_id,f.path`, ids);
    const [hiddenMappings] = await db.execute(`SELECT df.account_id AS accountId,df.folder_path AS folderPath FROM dossier_mail_folders df JOIN dossiers d ON d.id=df.dossier_id WHERE df.account_id IN (${placeholders}) AND d.is_private=TRUE AND (d.primary_worker_id IS NULL OR d.primary_worker_id<>?) AND (d.secondary_worker_id IS NULL OR d.secondary_worker_id<>?)`, [...ids, request.user.id, request.user.id]);
    const visibleFolders = folders.filter(folder => !hiddenMappings.some(mapping => mapping.accountId === folder.accountId && (folder.path === mapping.folderPath || folder.path.startsWith(`${mapping.folderPath}${folder.delimiter || '/'}`))));
    return { mailboxes: accounts.map(account => {
      const assigned = assignments.filter(item => item.accountId === account.id);
      return { ...account, assignedUserIds:assigned.map(item => item.userId), userNames:assigned.map(item => item.userName).join(', '), canSend:assigned.some(item => item.userId === request.user.id), folders:visibleFolders.filter(folder => folder.accountId === account.id).map(folder => ({ ...folder, flags:jsonValue(folder.flags) })) };
    }) };
  });

  app.post('/api/mailboxes/:id/folders', user, async request => {
    const [rows] = await db.execute(`SELECT a.* FROM mail_accounts a WHERE a.id=? AND a.instance_id=? AND a.enabled=TRUE AND (${mailboxAssignmentSql('a')} OR ?='admin')`, [request.params.id,request.user.instanceId,request.user.id,request.user.role]);
    const account = rows[0];
    if (!account) throw Object.assign(new Error('Enabled mailbox not found.'), { statusCode: 404 });
    const name = required(request.body?.name, 'Folder name', 200);
    if (/[\0\r\n]/.test(name) || name === '.' || name === '..') throw Object.assign(new Error('Use a valid folder name without control characters.'), { statusCode: 400 });
    const parentPath = String(request.body?.parentPath || '').trim();
    if (parentPath.length > 255) throw Object.assign(new Error('The parent folder path is too long.'), { statusCode: 400 });
    let created;
    try { created = await mail.createFolder(account, parentPath || null, name); }
    catch (error) {
      if (error.statusCode) throw error;
      request.log.warn({ err: error, accountId: account.id }, 'IMAP folder creation failed');
      throw Object.assign(new Error('The IMAP server refused to create that folder.'), { statusCode: 502 });
    }
    if (!created.created) throw Object.assign(new Error('That IMAP folder already exists.'), { statusCode: 409 });
    await audit(db, request.user.id, 'mail_folder.created', 'mail_account', account.id, { path: created.path, parentPath: parentPath || null });
    broadcast({ kind: 'mail_folder.created', entityId: account.id, path: created.path });
    return { path: created.path };
  });

  app.post('/api/mailboxes/:id/dossier-roots', user, async request => {
    const [rows] = await db.execute(`SELECT a.* FROM mail_accounts a WHERE a.id=? AND a.instance_id=? AND a.enabled=TRUE AND (${mailboxAssignmentSql('a')} OR ?='admin')`, [request.params.id,request.user.instanceId,request.user.id,request.user.role]);
    const account = rows[0];
    if (!account) throw Object.assign(new Error('Enabled mailbox not found.'), { statusCode: 404 });
    const rootPath = required(request.body?.rootPath, 'IMAP folder', 255);
    const [folders] = await db.execute('SELECT flags_json AS flags FROM mail_folders WHERE account_id=? AND path=?', [account.id, rootPath]);
    if (!folders[0]) throw Object.assign(new Error('IMAP folder not found. Synchronize the mailbox and try again.'), { statusCode: 404 });
    if (jsonValue(folders[0].flags).some(flag => String(flag).toLowerCase() === '\\noinferiors')) throw Object.assign(new Error('This IMAP folder does not allow subfolders.'), { statusCode: 400 });
    await db.execute(`INSERT INTO mail_dossier_roots (account_id,root_path,created_by) VALUES (?,?,?) ON DUPLICATE KEY UPDATE root_path=VALUES(root_path)`, [account.id, rootPath, request.user.id]);
    let result;
    try { result = await mail.syncDossierRoot(account, rootPath); }
    catch (error) {
      if (error.statusCode) throw error;
      request.log.warn({ err: error, accountId: account.id, rootPath }, 'Dossier folder synchronization failed');
      throw Object.assign(new Error('The IMAP server refused to synchronize the dossier folders.'), { statusCode: 502 });
    }
    await audit(db, request.user.id, 'mail_dossier_root.synced', 'mail_account', account.id, { rootPath, created: result.created });
    broadcast({ kind: 'mail_dossier_root.synced', entityId: account.id, rootPath });
    return result;
  });

  app.post('/api/messages/:id/archive-to-dossier-folder', user, async request => {
    const [messages] = await db.execute(`SELECT m.id AS messageId,m.account_id AS accountId,m.mailbox,m.uid_validity AS uidValidity,m.message_uid AS messageUid,a.* FROM email_messages m JOIN mail_accounts a ON a.id=m.account_id WHERE m.id=? AND a.instance_id=? AND a.enabled=TRUE AND (${mailboxAssignmentSql('a')} OR ?='admin') AND ${mailboxPrivacySql('m')}`, [request.params.id,request.user.instanceId,request.user.id,request.user.role,request.user.id,request.user.id]);
    const message = messages[0];
    if (!message) throw Object.assign(new Error('Message not found.'), { statusCode: 404 });
    const accountId = required(request.body?.accountId, 'Mailbox', 36), folderPath = required(request.body?.folderPath, 'Dossier folder', 255);
    if (accountId !== message.accountId) throw Object.assign(new Error('Messages can only be moved within the same IMAP mailbox.'), { statusCode: 400 });
    const [targets] = await db.execute(`SELECT df.dossier_id AS dossierId,d.reference FROM dossier_mail_folders df JOIN dossiers d ON d.id=df.dossier_id WHERE df.account_id=? AND df.folder_path=? AND d.instance_id=? AND (d.is_private=FALSE OR d.primary_worker_id=? OR d.secondary_worker_id=?)`, [accountId,folderPath,request.user.instanceId,request.user.id,request.user.id]);
    const target = targets[0];
    if (!target) throw Object.assign(new Error('That folder is not mapped to a dossier.'), { statusCode: 400 });
    let moved = null;
    if (message.mailbox !== folderPath) {
      if (message.uidValidity === 'smtp') throw Object.assign(new Error('This sent message has no confirmed IMAP UID and cannot be moved yet. Synchronize the mailbox first.'), { statusCode: 409 });
      try { moved = await mail.moveMessage(message, message.mailbox, message.messageUid, folderPath); }
      catch (error) {
        request.log.warn({ err: error, messageId: message.messageId, folderPath }, 'IMAP message move failed');
        throw Object.assign(new Error('The IMAP server refused to move that message.'), { statusCode: 502 });
      }
    }
    const archivedMessageId = await transaction(db, async connection => {
      let storedId = message.messageId;
      if (moved?.uid) {
        const [existing] = await connection.execute('SELECT id FROM email_messages WHERE account_id=? AND mailbox=? AND uid_validity=? AND message_uid=?', [accountId, folderPath, moved.uidValidity, moved.uid]);
        if (existing[0]) storedId = existing[0].id;
        else await connection.execute('UPDATE email_messages SET mailbox=?,uid_validity=?,message_uid=? WHERE id=?', [folderPath, moved.uidValidity, moved.uid, message.messageId]);
      }
      await connection.execute('INSERT IGNORE INTO dossier_messages (dossier_id,message_id,linked_by) VALUES (?,?,?)', [target.dossierId, storedId, request.user.id]);
      if (message.mailbox !== folderPath) {
        await connection.execute('UPDATE mail_folders SET message_count=GREATEST(0,message_count-1) WHERE account_id=? AND path=?', [accountId, message.mailbox]);
        await connection.execute('UPDATE mail_folders SET message_count=message_count+1 WHERE account_id=? AND path=?', [accountId, folderPath]);
      }
      return storedId;
    });
    await audit(db, request.user.id, 'message.archived_by_folder', 'dossier', target.dossierId, { messageId: archivedMessageId, accountId, folderPath, moved: message.mailbox !== folderPath });
    await broadcastDossier(target.dossierId, { kind: 'message.archived_by_folder', entityId: target.dossierId, messageId: archivedMessageId });
    return { dossierId: target.dossierId, reference: target.reference };
  });

  app.patch('/api/messages/:id/location', user, async request => {
    const [messages] = await db.execute(`SELECT m.id AS messageId,m.account_id AS accountId,m.mailbox,m.uid_validity AS uidValidity,m.message_uid AS messageUid,m.internet_message_id AS internetMessageId,SHA2(m.raw_message,256) AS rawHash,m.flags_json AS flags,a.* FROM email_messages m JOIN mail_accounts a ON a.id=m.account_id WHERE m.id=? AND a.instance_id=? AND a.enabled=TRUE AND (${mailboxAssignmentSql('a')} OR ?='admin') AND ${mailboxPrivacySql('m')}`, [request.params.id,request.user.instanceId,request.user.id,request.user.role,request.user.id,request.user.id]);
    const message = messages[0];
    if (!message) throw Object.assign(new Error('Message not found.'), { statusCode: 404 });
    const folderPath = required(request.body?.folderPath, 'Destination folder', 255);
    if (folderPath === message.mailbox) return { id: message.messageId, mailbox: folderPath };
    const [folders] = await db.execute('SELECT path FROM mail_folders WHERE account_id=? AND path=? AND selectable=TRUE', [message.accountId, folderPath]);
    if (!folders[0]) throw Object.assign(new Error('Destination IMAP folder not found. Synchronize the mailbox and try again.'), { statusCode: 404 });
    if (message.uidValidity === 'smtp') throw Object.assign(new Error('This sent message has no confirmed IMAP UID and cannot be moved yet. Synchronize the mailbox first.'), { statusCode: 409 });
    let moved, countsSynced = false;
    try {
      moved = await mail.moveMessage(message, message.mailbox, message.messageUid, folderPath);
      if (!moved.uid) {
        await mail.syncAccount(message);
        countsSynced = true;
        const [synced] = await db.execute('SELECT uid_validity AS uidValidity,message_uid AS uid FROM email_messages WHERE account_id=? AND mailbox=? AND SHA2(raw_message,256)=? ORDER BY archived_at DESC LIMIT 1', [message.accountId, folderPath, message.rawHash]);
        moved = synced[0] || moved;
      }
    } catch (error) {
      request.log.warn({ err: error, messageId: message.messageId, folderPath }, 'IMAP message move failed');
      throw Object.assign(new Error('The IMAP server refused to move that message.'), { statusCode: 502 });
    }
    if (!moved.uid) throw Object.assign(new Error('The message was moved, but the IMAP server did not report its new identity. Synchronize the mailbox to refresh it.'), { statusCode: 409 });
    const wasUnread = !jsonValue(message.flags).includes('\\Seen');
    const storedId = await transaction(db, async connection => {
      const [existing] = await connection.execute('SELECT id FROM email_messages WHERE account_id=? AND mailbox=? AND uid_validity=? AND message_uid=?', [message.accountId, folderPath, moved.uidValidity, moved.uid]);
      const destinationId = existing[0]?.id || message.messageId;
      if (destinationId !== message.messageId) {
        await connection.execute('INSERT IGNORE INTO dossier_messages (dossier_id,message_id,linked_by) SELECT dossier_id,?,linked_by FROM dossier_messages WHERE message_id=?', [destinationId, message.messageId]);
        await connection.execute("INSERT IGNORE INTO category_assignments (category_id,entity_type,entity_id,assigned_by) SELECT category_id,'email',?,assigned_by FROM category_assignments WHERE entity_type='email' AND entity_id=?", [destinationId, message.messageId]);
        await connection.execute("DELETE FROM category_assignments WHERE entity_type='email' AND entity_id=?", [message.messageId]);
        await connection.execute('DELETE FROM email_messages WHERE id=?', [message.messageId]);
      } else {
        await connection.execute('UPDATE email_messages SET mailbox=?,uid_validity=?,message_uid=? WHERE id=?', [folderPath, moved.uidValidity, moved.uid, message.messageId]);
      }
      if (!countsSynced) {
        await connection.execute('UPDATE mail_folders SET message_count=GREATEST(0,message_count-1),unseen_count=GREATEST(0,unseen_count-?) WHERE account_id=? AND path=?', [wasUnread ? 1 : 0, message.accountId, message.mailbox]);
        await connection.execute('UPDATE mail_folders SET message_count=message_count+1,unseen_count=unseen_count+? WHERE account_id=? AND path=?', [wasUnread ? 1 : 0, message.accountId, folderPath]);
      }
      return destinationId;
    });
    await audit(db, request.user.id, 'message.moved', 'email', storedId, { from: message.mailbox, to: folderPath, accountId: message.accountId });
    broadcast({ kind: 'message.moved', entityId: storedId, accountId: message.accountId, mailbox: folderPath });
    return { id: storedId, mailbox: folderPath };
  });

  app.patch('/api/messages/:id/read-state', user, async request => {
    if (typeof request.body?.read !== 'boolean') throw Object.assign(new Error('Read state must be true or false.'), { statusCode: 400 });
    const [rows] = await db.execute(`SELECT m.id AS messageId,m.account_id AS accountId,m.mailbox,m.uid_validity AS uidValidity,m.message_uid AS messageUid,m.flags_json AS flags,a.* FROM email_messages m JOIN mail_accounts a ON a.id=m.account_id WHERE m.id=? AND a.instance_id=? AND a.enabled=TRUE AND (${mailboxAssignmentSql('a')} OR ?='admin') AND ${mailboxPrivacySql('m')}`, [request.params.id,request.user.instanceId,request.user.id,request.user.role,request.user.id,request.user.id]);
    const message = rows[0];
    if (!message) throw Object.assign(new Error('Message not found.'), { statusCode: 404 });
    const flags = new Set(jsonValue(message.flags)), wasRead = flags.has('\\Seen'), read = request.body.read;
    if (wasRead === read) return { ok: true, read };
    if (message.uidValidity !== 'smtp') {
      try { await mail.setSeen(message, message.mailbox, message.messageUid, read); }
      catch (error) {
        request.log.warn({ err: error, messageId: message.messageId, read }, 'IMAP read-state update failed');
        throw Object.assign(new Error('The IMAP server refused to update the read state.'), { statusCode: 502 });
      }
    }
    if (read) flags.add('\\Seen'); else flags.delete('\\Seen');
    await transaction(db, async connection => {
      await connection.execute('UPDATE email_messages SET flags_json=? WHERE id=?', [JSON.stringify([...flags]), message.messageId]);
      await connection.execute(`UPDATE mail_folders SET unseen_count=${read ? 'GREATEST(0,unseen_count-1)' : 'unseen_count+1'} WHERE account_id=? AND path=?`, [message.accountId, message.mailbox]);
    });
    await audit(db, request.user.id, read ? 'message.read' : 'message.unread', 'email', message.messageId, { accountId: message.accountId, mailbox: message.mailbox });
    broadcast({ kind: read ? 'message.read' : 'message.unread', entityId: message.messageId });
    return { ok: true, read };
  });

  app.delete('/api/messages/:id', user, async request => {
    const [rows] = await db.execute(`SELECT m.id AS messageId,m.account_id AS accountId,m.mailbox,m.uid_validity AS uidValidity,m.message_uid AS messageUid,m.flags_json AS flags,a.* FROM email_messages m JOIN mail_accounts a ON a.id=m.account_id WHERE m.id=? AND a.instance_id=? AND a.enabled=TRUE AND (${mailboxAssignmentSql('a')} OR ?='admin') AND ${mailboxPrivacySql('m')}`, [request.params.id,request.user.instanceId,request.user.id,request.user.role,request.user.id,request.user.id]);
    const message = rows[0];
    if (!message) throw Object.assign(new Error('Message not found.'), { statusCode: 404 });
    if (message.uidValidity === 'smtp') throw Object.assign(new Error('This sent message has no confirmed IMAP UID and cannot be deleted yet. Synchronize the mailbox first.'), { statusCode: 409 });
    try { await mail.deleteMessage(message, message.mailbox, message.messageUid); }
    catch (error) {
      request.log.warn({ err: error, messageId: message.messageId }, 'IMAP message deletion failed');
      throw Object.assign(new Error('The IMAP server refused to delete that message.'), { statusCode: 502 });
    }
    const wasUnread = !jsonValue(message.flags).includes('\\Seen');
    await transaction(db, async connection => {
      await connection.execute("DELETE FROM category_assignments WHERE entity_type='email' AND entity_id=?", [message.messageId]);
      await connection.execute('DELETE FROM email_messages WHERE id=?', [message.messageId]);
      await connection.execute('UPDATE mail_folders SET message_count=GREATEST(0,message_count-1),unseen_count=GREATEST(0,unseen_count-?) WHERE account_id=? AND path=?', [wasUnread ? 1 : 0, message.accountId, message.mailbox]);
    });
    await audit(db, request.user.id, 'message.deleted', 'email', message.messageId, { accountId: message.accountId, mailbox: message.mailbox });
    broadcast({ kind: 'message.deleted', entityId: message.messageId, accountId: message.accountId, mailbox: message.mailbox });
    return { ok: true };
  });

  app.get('/api/messages', user, async request => {
    const limit = Math.min(Math.max(Number(request.query?.limit) || 100, 1), 250);
    const accountId = String(request.query?.accountId || ''), mailbox = String(request.query?.mailbox || '');
    const [rows] = await db.query(`SELECT m.id,m.account_id AS accountId,m.mailbox,m.subject,m.from_json AS sender,m.to_json AS recipients,m.sent_at AS sentAt,m.received_at AS receivedAt,m.text_body AS textBody,m.html_body AS htmlBody,m.flags_json AS flags,a.label AS accountLabel FROM email_messages m JOIN mail_accounts a ON a.id=m.account_id WHERE a.instance_id=? AND (${mailboxAssignmentSql('a')} OR ?='admin') AND (?='' OR a.id=?) AND (?='' OR m.mailbox=?) AND ${mailboxPrivacySql('m')} ORDER BY COALESCE(m.received_at,m.sent_at,m.archived_at) DESC LIMIT ?`, [request.user.instanceId,request.user.id,request.user.role,accountId,accountId,mailbox,mailbox,request.user.id,request.user.id,limit]);
    return { messages: rows.map(row => ({ ...row, textBody: plainMessageBody(row), sender: jsonValue(row.sender), recipients: jsonValue(row.recipients), flags: jsonValue(row.flags), htmlBody: undefined })) };
  });
  app.get('/api/messages/:id', user, async request => {
    const [rows] = await db.execute(`SELECT m.id,m.account_id AS accountId,m.mailbox,m.subject,m.from_json AS sender,m.to_json AS recipients,m.cc_json AS cc,CASE WHEN ${mailboxAssignmentSql('a')} THEN m.bcc_json ELSE NULL END AS bcc,m.sent_at AS sentAt,m.received_at AS receivedAt,m.text_body AS textBody,m.html_body AS htmlBody,m.flags_json AS flags,a.label AS accountLabel,a.email_address AS accountAddress FROM email_messages m JOIN mail_accounts a ON a.id=m.account_id WHERE m.id=? AND a.instance_id=? AND (${mailboxAssignmentSql('a')} OR ?='admin') AND ${mailboxPrivacySql('m')}`, [request.user.id,request.params.id,request.user.instanceId,request.user.id,request.user.role,request.user.id,request.user.id]);
    const row = rows[0];
    if (!row) throw Object.assign(new Error('Message not found.'), { statusCode: 404 });
    return { message: { ...row, textBody: plainMessageBody(row), htmlBody: row.htmlBody ? sanitizeMailHtml(row.htmlBody) : null, sender: jsonValue(row.sender), recipients: jsonValue(row.recipients), cc: jsonValue(row.cc), bcc: jsonValue(row.bcc), flags: jsonValue(row.flags) } };
  });
  app.post('/api/messages/:id/send', user, async request => {
    const [rows] = await db.execute(`SELECT m.id AS originalId,m.internet_message_id AS internetMessageId,m.raw_message AS rawMessage,a.* FROM email_messages m JOIN mail_accounts a ON a.id=m.account_id WHERE m.id=? AND a.instance_id=? AND ${mailboxAssignmentSql('a')} AND a.enabled=TRUE AND ${mailboxPrivacySql('m')}`, [request.params.id,request.user.instanceId,request.user.id,request.user.id,request.user.id]);
    const original = rows[0];
    if (!original) throw Object.assign(new Error('Message or enabled sending mailbox not found.'), { statusCode: 404 });
    const mode = String(request.body?.mode || '');
    if (mode !== 'reply' && mode !== 'forward') throw Object.assign(new Error('Choose reply or forward.'), { statusCode: 400 });
    const to = emailList(request.body?.to, 'To', true), cc = emailList(request.body?.cc, 'Cc'), bcc = emailList(request.body?.bcc, 'Bcc');
    const subject = required(request.body?.subject, 'Subject', 500);
    const html = sanitizeMailHtml(request.body?.html);
    const suppliedText = String(request.body?.text || '').trim(), text = suppliedText || textFromMailHtml(html);
    if ((!html && !text) || html.length > 1000000 || text.length > 1000000) throw Object.assign(new Error('Message is required and must be at most 1,000,000 characters.'), { statusCode: 400 });
    let parsedOriginal = null;
    if (mode === 'forward' && original.rawMessage) parsedOriginal = await simpleParser(original.rawMessage, { skipImageLinks: true });
    const originalMessageId = original.internetMessageId || parsedOriginal?.messageId || null;
    const previousReferences = Array.isArray(parsedOriginal?.references) ? parsedOriginal.references : parsedOriginal?.references ? [parsedOriginal.references] : [];
    const references = mode === 'reply' && originalMessageId ? [...new Set([...previousReferences, originalMessageId])] : [];
    const attachments = mode === 'forward' ? (parsedOriginal?.attachments || []).map(attachment => ({
      filename: attachment.filename || 'attachment', content: attachment.content, contentType: attachment.contentType || undefined,
      contentDisposition: attachment.contentDisposition || 'attachment', cid: attachment.cid || undefined
    })) : [];
    const attachmentBytes = attachments.reduce((total, attachment) => total + attachment.content.length, 0);
    if (attachmentBytes > 25 * 1024 * 1024) throw Object.assign(new Error('The original attachments exceed the 25 MiB forwarding limit.'), { statusCode: 413 });
    const sent = await mail.sendFromAccount(original, { to, cc, bcc, subject, text, html: html || undefined, inReplyTo: mode === 'reply' ? originalMessageId : null, references, attachments });
    const messageId = randomUUID(), sentAt = sent.sentAt.toISOString().slice(0, 23).replace('T', ' ');
    const archivedMessageId = await transaction(db, async connection => {
      await connection.execute(
        `INSERT IGNORE INTO email_messages (id,account_id,mailbox,uid_validity,message_uid,internet_message_id,subject,from_json,to_json,cc_json,bcc_json,sent_at,received_at,text_body,html_body,flags_json,raw_message)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        [messageId, original.id, sent.mailbox, sent.uidValidity, sent.messageUid, sent.messageId, subject, JSON.stringify([{ name: original.label, address: original.email_address }]), JSON.stringify(to.map(address => ({ name: '', address }))), JSON.stringify(cc.map(address => ({ name: '', address }))), JSON.stringify(bcc.map(address => ({ name: '', address }))), sentAt, sentAt, text, html || null, JSON.stringify(['\\Seen']), sent.raw]
      );
      const [stored] = await connection.execute('SELECT id FROM email_messages WHERE account_id=? AND mailbox=? AND uid_validity=? AND message_uid=?', [original.id, sent.mailbox, sent.uidValidity, sent.messageUid]);
      const storedId = stored[0]?.id || messageId;
      await connection.execute('INSERT IGNORE INTO dossier_messages (dossier_id,message_id,linked_by) SELECT dm.dossier_id,?,? FROM dossier_messages dm JOIN dossiers d ON d.id=dm.dossier_id WHERE dm.message_id=? AND (d.is_private=FALSE OR d.primary_worker_id=? OR d.secondary_worker_id=?)', [storedId, request.user.id, original.originalId, request.user.id, request.user.id]);
      return storedId;
    });
    const action = mode === 'reply' ? 'message.replied' : 'message.forwarded';
    await audit(db, request.user.id, action, 'email', original.originalId, { messageId: archivedMessageId, accountId: original.id, to, cc, bccCount: bcc.length, subject, attachments: attachments.length });
    broadcast({ kind: action, entityId: original.originalId, messageId: archivedMessageId });
    return { id: archivedMessageId, messageId: sent.messageId };
  });
  app.post('/api/messages/:id/read', user, async request => {
    const [rows] = await db.execute(`SELECT m.id AS messageId,m.account_id AS accountId,m.mailbox,m.uid_validity AS uidValidity,m.message_uid AS messageUid,m.flags_json AS flags,a.username,a.secret_encrypted,a.imap_host,a.imap_port,a.imap_secure FROM email_messages m JOIN mail_accounts a ON a.id=m.account_id WHERE m.id=? AND a.instance_id=? AND (${mailboxAssignmentSql('a')} OR ?='admin') AND ${mailboxPrivacySql('m')}`, [request.params.id,request.user.instanceId,request.user.id,request.user.role,request.user.id,request.user.id]);
    const message = rows[0];
    if (!message) throw Object.assign(new Error('Message not found.'), { statusCode: 404 });
    const flags = new Set(jsonValue(message.flags));
    if (!flags.has('\\Seen')) {
      if (message.uidValidity !== 'smtp') await mail.markSeen({ ...message, id: message.accountId }, message.mailbox, message.messageUid);
      flags.add('\\Seen');
      await db.execute('UPDATE email_messages SET flags_json=? WHERE id=?', [JSON.stringify([...flags]), message.messageId]);
      await db.execute('UPDATE mail_folders SET unseen_count=GREATEST(0,unseen_count-1) WHERE account_id=? AND path=?', [message.accountId, message.mailbox]);
      broadcast({ kind: 'message.read', entityId: message.messageId });
    }
    return { ok: true };
  });

  app.get('/api/mail-accounts', admin, async request => {
    const [rows] = await db.execute(`SELECT a.id,a.label,a.email_address AS emailAddress,a.username,a.imap_host AS imapHost,a.imap_port AS imapPort,a.imap_secure AS imapSecure,a.smtp_host AS smtpHost,a.smtp_port AS smtpPort,a.smtp_secure AS smtpSecure,a.enabled,a.last_sync_at AS lastSyncAt,a.last_error AS lastError FROM mail_accounts a WHERE a.instance_id=? ORDER BY a.label,a.email_address`,[request.user.instanceId]);
    const [assignments] = await db.execute(`SELECT mau.account_id AS accountId,mau.user_id AS userId,u.display_name AS userName FROM mail_account_users mau JOIN mail_accounts a ON a.id=mau.account_id JOIN users u ON u.id=mau.user_id WHERE a.instance_id=? ORDER BY u.display_name`,[request.user.instanceId]);
    return { accounts:rows.map(account => {
      const assigned=assignments.filter(item => item.accountId === account.id);
      return { ...account,assignedUserIds:assigned.map(item => item.userId),userNames:assigned.map(item => item.userName).join(', ') };
    }) };
  });
  app.post('/api/mail-accounts', admin, async request => {
    const body = request.body || {}, id = randomUUID(), password = required(body.password, 'Password', 4096);
    const requestedUserIds=Array.isArray(body.userIds)?body.userIds:(body.userId?[body.userId]:[]);
    const userIds=[...new Set(requestedUserIds.map(value=>required(value,'Assigned user',36)))];
    if(!userIds.length) throw Object.assign(new Error('Assign the mailbox to at least one user.'),{statusCode:400});
    const memberPlaceholders=userIds.map(()=>'?').join(',');
    const [members]=await db.execute(`SELECT user_id AS userId FROM instance_members WHERE instance_id=? AND user_id IN (${memberPlaceholders})`,[request.user.instanceId,...userIds]);
    if(members.length!==userIds.length) throw Object.assign(new Error('Every assigned user must belong to the active instance.'),{statusCode:400});
    const account = {
      id, label: required(body.label, 'Label', 120), emailAddress: email(body.emailAddress), username: required(body.username, 'Mail username', 320),
      imapHost: required(body.imapHost, 'IMAP host'), imapPort: port(body.imapPort || 993), imapSecure: body.imapSecure !== false,
      smtpHost: required(body.smtpHost, 'SMTP host'), smtpPort: port(body.smtpPort || 465), smtpSecure: body.smtpSecure !== false
    };
    await transaction(db,async connection=>{
      await connection.execute(`INSERT INTO mail_accounts (id,instance_id,user_id,label,email_address,username,secret_encrypted,imap_host,imap_port,imap_secure,smtp_host,smtp_port,smtp_secure) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`, [id,request.user.instanceId,userIds[0],account.label,account.emailAddress,account.username,encryptSecret(config.masterKey,id,'password',password),account.imapHost,account.imapPort,account.imapSecure,account.smtpHost,account.smtpPort,account.smtpSecure]);
      for(const userId of userIds) await connection.execute('INSERT INTO mail_account_users (account_id,user_id) VALUES (?,?)',[id,userId]);
    });
    await audit(db, request.user.id, 'mail_account.created', 'mail_account', id, { label: account.label, userIds });
    broadcast({ kind: 'mail_account.created', entityId: id });
    return { id };
  });
  app.patch('/api/mail-accounts/:id', admin, async request => {
    const [rows] = await db.execute('SELECT * FROM mail_accounts WHERE id=? AND instance_id=?', [request.params.id,request.user.instanceId]);
    const current = rows[0];
    if (!current) throw Object.assign(new Error('Mail account not found.'), { statusCode: 404 });
    const body = request.body || {};
    const requestedUserIds=Array.isArray(body.userIds)?body.userIds:(body.userId?[body.userId]:[]);
    const userIds=[...new Set(requestedUserIds.map(value=>required(value,'Assigned user',36)))];
    if(!userIds.length) throw Object.assign(new Error('Assign the mailbox to at least one user.'),{statusCode:400});
    const memberPlaceholders=userIds.map(()=>'?').join(',');
    const [members]=await db.execute(`SELECT user_id AS userId FROM instance_members WHERE instance_id=? AND user_id IN (${memberPlaceholders})`,[request.user.instanceId,...userIds]);
    if(members.length!==userIds.length) throw Object.assign(new Error('Every assigned user must belong to the active instance.'),{statusCode:400});
    const account = {
      label: required(body.label, 'Label', 120), emailAddress: email(body.emailAddress), username: required(body.username, 'Mail username', 320),
      imapHost: required(body.imapHost, 'IMAP host'), imapPort: port(body.imapPort), imapSecure: body.imapSecure !== false,
      smtpHost: required(body.smtpHost, 'SMTP host'), smtpPort: port(body.smtpPort), smtpSecure: body.smtpSecure !== false,
      enabled: body.enabled !== false
    };
    const secret = body.password ? encryptSecret(config.masterKey, request.params.id, 'password', required(body.password, 'Password', 4096)) : current.secret_encrypted;
    await transaction(db,async connection=>{
      await connection.execute(`UPDATE mail_accounts SET user_id=?,label=?,email_address=?,username=?,secret_encrypted=?,imap_host=?,imap_port=?,imap_secure=?,smtp_host=?,smtp_port=?,smtp_secure=?,enabled=?,last_error=NULL WHERE id=? AND instance_id=?`, [userIds[0],account.label,account.emailAddress,account.username,secret,account.imapHost,account.imapPort,account.imapSecure,account.smtpHost,account.smtpPort,account.smtpSecure,account.enabled,request.params.id,request.user.instanceId]);
      await connection.execute('DELETE FROM mail_account_users WHERE account_id=?',[request.params.id]);
      for(const userId of userIds) await connection.execute('INSERT INTO mail_account_users (account_id,user_id) VALUES (?,?)',[request.params.id,userId]);
    });
    await audit(db, request.user.id, 'mail_account.updated', 'mail_account', request.params.id, { label: account.label, userIds, passwordChanged: Boolean(body.password), enabled: account.enabled });
    broadcast({ kind: 'mail_account.updated', entityId: request.params.id });
    return { id: request.params.id };
  });
  app.post('/api/mail-accounts/:id/test', admin, async request => {
    const [rows] = await db.execute('SELECT * FROM mail_accounts WHERE id=? AND instance_id=?', [request.params.id,request.user.instanceId]);
    if (!rows[0]) throw Object.assign(new Error('Mail account not found.'), { statusCode: 404 });
    await mail.testAccount(rows[0]);
    return { ok: true };
  });
  app.post('/api/mail-accounts/:id/sync', admin, async request => {
    const [rows] = await db.execute('SELECT * FROM mail_accounts WHERE id=? AND instance_id=?', [request.params.id,request.user.instanceId]);
    if (!rows[0]) throw Object.assign(new Error('Mail account not found.'), { statusCode: 404 });
    await mail.syncAccount(rows[0]);
    return { ok: true };
  });

  app.get('/*', async (request, reply) => {
    const pathname=request.url.split('?')[0];
    if(pathname==='/portal')return reply.sendFile('portal.html');
    if (pathname.startsWith('/itsm')) return reply.code(404).send({ error: 'ITSM resource not found.' });
    if (pathname.startsWith('/portal')) return reply.code(404).send({ error: 'Portal resource not found.' });
    return reply.sendFile('index.html');
  });
  app.addHook('preClose', async () => {
    for (const client of eventClients.keys()) client.end();
    eventClients.clear();
  });
  return { app, mail };
}

