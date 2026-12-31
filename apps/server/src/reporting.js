const badRequest = message => Object.assign(new Error(message), { statusCode:400 });

const commonColumns = {
  clientName:{ label:'Client',type:'text' }, dossierReference:{ label:'Dossier',type:'text' },
  createdAt:{ label:'Created',type:'date' }, updatedAt:{ label:'Updated',type:'date' }
};
const dataset = (label, columns, defaults, extra = {}) => ({ label,columns:{ ...columns },defaultColumns:defaults,...extra });

export const reportCatalog = {
  time:dataset('Registered time', {
    startedAt:{label:'Started',type:'date'},endedAt:{label:'Ended',type:'date'},userName:{label:'Worker',type:'text'},registrationType:{label:'Registration type',type:'text'},billable:{label:'Billable',type:'boolean'},active:{label:'Running',type:'boolean'},description:{label:'Description',type:'text'},durationSeconds:{label:'Duration',type:'duration'},dossierReference:commonColumns.dossierReference,dossierTitle:{label:'Dossier title',type:'text'},clientName:commonColumns.clientName
  }, ['startedAt','userName','dossierReference','registrationType','billable','description','durationSeconds'], { filterIds:['clientId','dossierId','userId','billable'],valueField:'durationSeconds',valueType:'duration',valueLabel:'Duration' }),
  dossiers:dataset('Dossiers', {
    reference:{label:'Reference',type:'text'},parentReference:{label:'Parent dossier',type:'text'},title:{label:'Title',type:'text'},status:{label:'Status',type:'text'},private:{label:'Private',type:'boolean'},clientName:commonColumns.clientName,primaryWorker:{label:'Primary worker',type:'text'},secondaryWorker:{label:'Secondary worker',type:'text'},openedAt:{label:'Opened',type:'date'},closedAt:{label:'Closed',type:'date'},documentCount:{label:'Files',type:'number'},messageCount:{label:'Archived mail',type:'number'},timeSeconds:{label:'Registered time',type:'duration'},billableSeconds:{label:'Billable time',type:'duration'},updatedAt:commonColumns.updatedAt
  }, ['reference','title','clientName','status','primaryWorker','documentCount','messageCount','timeSeconds','updatedAt'], { filterIds:['clientId','userId','status'],valueField:'timeSeconds',valueType:'duration',valueLabel:'Registered time' }),
  budgets:dataset('Dossier budgets', {
    dossierReference:commonColumns.dossierReference,dossierTitle:{label:'Dossier title',type:'text'},clientName:commonColumns.clientName,currency:{label:'Currency',type:'text'},
    totalAmount:{label:'Total budget',type:'number'},timeBudgetHours:{label:'Planned hours',type:'number'},hourlyRate:{label:'Hourly rate',type:'number'},billableHours:{label:'Billable hours',type:'number'},
    billableTimeCost:{label:'Billable time cost',type:'number'},lineBudgetTotal:{label:'Cost lines budgeted',type:'number'},lineActualTotal:{label:'Other actual costs',type:'number'},actualTotal:{label:'Total actual cost',type:'number'},remainingAmount:{label:'Remaining budget',type:'number'},updatedAt:commonColumns.updatedAt
  }, ['dossierReference','dossierTitle','clientName','currency','totalAmount','actualTotal','remainingAmount','billableHours','updatedAt'], { filterIds:['clientId','dossierId','userId'],valueField:'totalAmount',valueType:'number',valueLabel:'Total budget' }),
  quotes:dataset('Quotes', {
    number:{label:'Quote number',type:'text'},subject:{label:'Subject',type:'text'},status:{label:'Status',type:'text'},issueDate:{label:'Issue date',type:'date'},expiryDate:{label:'Expiry date',type:'date'},clientName:commonColumns.clientName,dossierReference:commonColumns.dossierReference,currency:{label:'Currency',type:'text'},subtotal:{label:'Subtotal',type:'number'},taxAmount:{label:'Tax',type:'number'},totalAmount:{label:'Total',type:'number'},createdAt:commonColumns.createdAt,updatedAt:commonColumns.updatedAt
  }, ['number','subject','clientName','dossierReference','status','issueDate','expiryDate','currency','totalAmount'], { filterIds:['clientId','dossierId','status'],valueField:'totalAmount',valueType:'number',valueLabel:'Quote value' }),
  invoices:dataset('Invoices', {
    number:{label:'Invoice number',type:'text'},subject:{label:'Subject',type:'text'},status:{label:'Status',type:'text'},issueDate:{label:'Issue date',type:'date'},dueDate:{label:'Due date',type:'date'},clientName:commonColumns.clientName,dossierReference:commonColumns.dossierReference,currency:{label:'Currency',type:'text'},subtotal:{label:'Subtotal',type:'number'},taxAmount:{label:'Tax',type:'number'},totalAmount:{label:'Total',type:'number'},paidAmount:{label:'Paid',type:'number'},outstandingAmount:{label:'Outstanding',type:'number'},createdAt:commonColumns.createdAt,updatedAt:commonColumns.updatedAt
  }, ['number','subject','clientName','dossierReference','status','issueDate','dueDate','currency','totalAmount','paidAmount','outstandingAmount'], { filterIds:['clientId','dossierId','status'],valueField:'totalAmount',valueType:'number',valueLabel:'Invoice value' }),
  transactions:dataset('Commercial transactions', {
    transactionDate:{label:'Date',type:'date'},transactionType:{label:'Type',type:'text'},invoiceNumber:{label:'Invoice',type:'text'},clientName:commonColumns.clientName,dossierReference:commonColumns.dossierReference,currency:{label:'Currency',type:'text'},amount:{label:'Amount',type:'number'},reference:{label:'Reference',type:'text'},description:{label:'Description',type:'text'},createdAt:commonColumns.createdAt
  }, ['transactionDate','transactionType','invoiceNumber','clientName','dossierReference','reference','description','currency','amount'], { filterIds:['clientId','dossierId'],valueField:'amount',valueType:'number',valueLabel:'Transaction value' }),
  agreed_rates:dataset('Agreed rates', {
    name:{label:'Rate',type:'text'},scopeType:{label:'Scope',type:'text'},clientName:commonColumns.clientName,dossierReference:commonColumns.dossierReference,registrationType:{label:'Registration type',type:'text'},currency:{label:'Currency',type:'text'},hourlyRate:{label:'Hourly rate',type:'number'},validFrom:{label:'Valid from',type:'date'},validUntil:{label:'Valid until',type:'date'},active:{label:'Active',type:'boolean'},createdAt:commonColumns.createdAt,updatedAt:commonColumns.updatedAt
  }, ['name','scopeType','clientName','dossierReference','registrationType','currency','hourlyRate','validFrom','validUntil','active'], { filterIds:['clientId','dossierId'],valueField:'hourlyRate',valueType:'number',valueLabel:'Combined hourly rates' }),
  clients:dataset('Clients', {
    code:{label:'Code',type:'text'},name:{label:'Client',type:'text'},email:{label:'E-mail',type:'text'},phone:{label:'Phone',type:'text'},contactCount:{label:'Contacts',type:'number'},dossierCount:{label:'Dossiers',type:'number'},openDossierCount:{label:'Open dossiers',type:'number'},timeSeconds:{label:'Registered time',type:'duration'},createdAt:commonColumns.createdAt,updatedAt:commonColumns.updatedAt
  }, ['code','name','contactCount','dossierCount','openDossierCount','timeSeconds','updatedAt'], { filterIds:[],valueField:'dossierCount',valueType:'number',valueLabel:'Dossiers' }),
  documents:dataset('Dossier files', {
    name:{label:'File',type:'text'},folder:{label:'Folder',type:'text'},contentType:{label:'Content type',type:'text'},size:{label:'Size',type:'bytes'},revision:{label:'Revision',type:'number'},uploadedBy:{label:'Uploaded by',type:'text'},dossierReference:commonColumns.dossierReference,dossierTitle:{label:'Dossier title',type:'text'},clientName:commonColumns.clientName,createdAt:commonColumns.createdAt,modifiedAt:{label:'Modified',type:'date'}
  }, ['name','folder','dossierReference','clientName','size','revision','modifiedAt'], { filterIds:['clientId','dossierId'],valueField:'size',valueType:'bytes',valueLabel:'Storage' }),
  mail:dataset('E-mail archive', {
    subject:{label:'Subject',type:'text'},accountLabel:{label:'Mailbox account',type:'text'},mailbox:{label:'Folder',type:'text'},sender:{label:'Sender',type:'text'},messageDate:{label:'Message date',type:'date'},archivedAt:{label:'Archived',type:'date'},dossierCount:{label:'Linked dossiers',type:'number'}
  }, ['messageDate','accountLabel','mailbox','sender','subject','dossierCount'], { filterIds:[],valueField:'dossierCount',valueType:'number',valueLabel:'Dossier links' }),
  calendar:dataset('Calendar', {
    title:{label:'Title',type:'text'},entryType:{label:'Type',type:'text'},startsAt:{label:'Starts',type:'date'},endsAt:{label:'Ends',type:'date'},allDay:{label:'All day',type:'boolean'},completed:{label:'Completed',type:'boolean'},ownerName:{label:'Calendar owner',type:'text'},location:{label:'Location',type:'text'},dossierReference:commonColumns.dossierReference
  }, ['startsAt','entryType','title','ownerName','dossierReference','location','completed'], { filterIds:['dossierId','userId'] }),
  incidents:null,changes:null,change_activities:null,problems:null,events:null,operations:null,ubm:null,knowledge:null,
  assets:dataset('ITSM assets', {
    objectId:{label:'Object ID',type:'text'},assetType:{label:'Asset type',type:'text'},status:{label:'Status',type:'text'},active:{label:'Active',type:'boolean'},archived:{label:'Archived',type:'boolean'},clientName:commonColumns.clientName,contactName:{label:'Contact',type:'text'},purchasePrice:{label:'Purchase price',type:'number'},startDate:{label:'Start date',type:'date'},endDate:{label:'End date',type:'date'},createdAt:commonColumns.createdAt,updatedAt:commonColumns.updatedAt
  }, ['objectId','assetType','clientName','contactName','status','active','startDate','endDate','updatedAt'], { filterIds:['clientId','status'],valueField:'purchasePrice',valueType:'number',valueLabel:'Purchase value' })
};

const itsmLabels = { incidents:'Incidents',changes:'Changes',change_activities:'Change activities',problems:'Problems',events:'Events',operations:'Operations',ubm:'UBM work',knowledge:'Knowledge articles' };
const itsmColumns = {
  recordNumber:{label:'Number',type:'text'},title:{label:'Title',type:'text'},status:{label:'Status',type:'text'},priority:{label:'Priority',type:'text'},impact:{label:'Impact',type:'text'},urgency:{label:'Urgency',type:'text'},closed:{label:'Closed',type:'boolean'},clientName:commonColumns.clientName,contactName:{label:'Contact',type:'text'},dossierReference:commonColumns.dossierReference,assignedUser:{label:'Assigned user',type:'text'},assignedGroup:{label:'Assigned group',type:'text'},createdAt:commonColumns.createdAt,updatedAt:commonColumns.updatedAt
};
for (const [id,label] of Object.entries(itsmLabels)) reportCatalog[id] = dataset(label, itsmColumns, ['recordNumber','title','clientName','status','priority','assignedUser','closed','updatedAt'], { filterIds:['clientId','dossierId','userId','status','closed'] });

export const publicReportCatalog = () => Object.entries(reportCatalog).map(([id,item]) => ({ id,label:item.label,columns:Object.entries(item.columns).map(([columnId,column]) => ({ id:columnId,...column })),defaultColumns:item.defaultColumns,filterIds:item.filterIds || [],valueField:item.valueField || null,valueType:item.valueType || 'number',valueLabel:item.valueLabel || 'Records' }));

const cleanDate = (value, label) => {
  const text = String(value || '').trim();
  if (!text) return '';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text) || Number.isNaN(Date.parse(`${text}T00:00:00Z`))) throw badRequest(`${label} must be a valid date.`);
  return text;
};
export function normalizeReportDefinition(input = {}) {
  const datasetId = String(input.dataset || 'time');
  const spec = reportCatalog[datasetId];
  if (!spec) throw badRequest('Choose a valid report dataset.');
  const requested = Array.isArray(input.columns) ? input.columns.map(String) : [];
  const columns = [...new Set(requested.length ? requested : spec.defaultColumns)];
  if (!columns.length || columns.length > 30 || columns.some(id => !spec.columns[id])) throw badRequest('Choose valid report columns.');
  const groupBy = String(input.groupBy || '');
  if (groupBy && !spec.columns[groupBy]) throw badRequest('Choose a valid grouping column.');
  const sortBy = String(input.sortBy || columns[0]);
  if (!spec.columns[sortBy]) throw badRequest('Choose a valid sort column.');
  const limit = Number(input.limit || 1000);
  if (!Number.isInteger(limit) || limit < 1 || limit > 5000) throw badRequest('Row limit must be between 1 and 5,000.');
  const search = String(input.search || '').trim().slice(0,120);
  const filters = {};
  for (const id of ['clientId','dossierId','userId','status','billable','closed']) {
    const value = input.filters?.[id];
    if (spec.filterIds?.includes(id) && value !== undefined && value !== null && String(value) !== '') filters[id] = String(value).slice(0,120);
  }
  return { dataset:datasetId,from:cleanDate(input.from,'From'),to:cleanDate(input.to,'To'),search,filters,columns,groupBy,sortBy,sortDirection:input.sortDirection === 'asc' ? 'asc' : 'desc',limit };
}

const itsmTypes = { incidents:'incident',changes:'change',change_activities:'change_activity',problems:'problem',events:'event',operations:'operation',ubm:'ubm',knowledge:'knowledge' };
function reportQuery(definition, user) {
  const privateDossier = '(d.is_private=FALSE OR d.primary_worker_id=? OR d.secondary_worker_id=?)';
  const date = (expression, values, where) => { if (definition.from) { where.push(`${expression}>=?`); values.push(definition.from); } if (definition.to) { where.push(`${expression}<DATE_ADD(?,INTERVAL 1 DAY)`); values.push(definition.to); } };
  const values = [], where = [];
  let sql;
  if (definition.dataset === 'time') {
    where.push('te.instance_id=?',privateDossier); values.push(user.instanceId,user.id,user.id); date('te.started_at',values,where);
    sql=`SELECT te.id,te.user_id AS userId,u.display_name AS userName,te.registration_type_id AS registrationTypeId,rt.name AS registrationType,te.billable,te.active_marker=1 AS active,te.description,te.started_at AS startedAt,te.ended_at AS endedAt,CASE WHEN te.active_marker=1 THEN GREATEST(1,TIMESTAMPDIFF(SECOND,te.started_at,UTC_TIMESTAMP(6))) ELSE te.duration_seconds END AS durationSeconds,d.id AS dossierId,d.reference AS dossierReference,d.title AS dossierTitle,d.client_id AS clientId,c.name AS clientName FROM time_entries te JOIN dossiers d ON d.id=te.dossier_id JOIN users u ON u.id=te.user_id LEFT JOIN time_registration_types rt ON rt.id=te.registration_type_id LEFT JOIN clients c ON c.id=d.client_id WHERE ${where.join(' AND ')}`;
  } else if (definition.dataset === 'dossiers') {
    where.push('d.instance_id=?',privateDossier); values.push(user.instanceId,user.id,user.id); date('d.opened_at',values,where);
    sql=`SELECT d.id,d.reference,parent.reference AS parentReference,d.title,d.status,d.is_private AS private,d.client_id AS clientId,c.name AS clientName,d.primary_worker_id AS userId,d.secondary_worker_id AS secondaryWorkerId,pw.display_name AS primaryWorker,sw.display_name AS secondaryWorker,d.opened_at AS openedAt,d.closed_at AS closedAt,d.updated_at AS updatedAt,(SELECT COUNT(*) FROM dossier_documents dd WHERE dd.dossier_id=d.id) AS documentCount,(SELECT COUNT(*) FROM dossier_messages dm WHERE dm.dossier_id=d.id) AS messageCount,(SELECT COALESCE(SUM(te.duration_seconds),0) FROM time_entries te WHERE te.dossier_id=d.id) AS timeSeconds,(SELECT COALESCE(SUM(te.duration_seconds),0) FROM time_entries te WHERE te.dossier_id=d.id AND te.billable=TRUE) AS billableSeconds FROM dossiers d LEFT JOIN dossiers parent ON parent.id=d.parent_dossier_id LEFT JOIN clients c ON c.id=d.client_id LEFT JOIN users pw ON pw.id=d.primary_worker_id LEFT JOIN users sw ON sw.id=d.secondary_worker_id WHERE ${where.join(' AND ')}`;
  } else if (definition.dataset === 'budgets') {
    where.push('d.instance_id=?',privateDossier); values.push(user.instanceId,user.id,user.id); date('b.updated_at',values,where);
    const billableSeconds=`(SELECT COALESCE(SUM(CASE WHEN te.active_marker=1 THEN GREATEST(1,TIMESTAMPDIFF(SECOND,te.started_at,UTC_TIMESTAMP(6))) ELSE te.duration_seconds END),0) FROM time_entries te WHERE te.dossier_id=d.id AND te.billable=TRUE)`;
    const lineBudget=`(SELECT COALESCE(SUM(bl.budgeted_amount),0) FROM dossier_budget_lines bl WHERE bl.dossier_id=d.id)`,lineActual=`(SELECT COALESCE(SUM(bl.actual_amount),0) FROM dossier_budget_lines bl WHERE bl.dossier_id=d.id)`;
    const timeCost=`ROUND((${billableSeconds}/3600)*b.hourly_rate,2)`,actual=`(${timeCost}+${lineActual})`;
    sql=`SELECT b.dossier_id AS id,d.id AS dossierId,d.reference AS dossierReference,d.title AS dossierTitle,d.client_id AS clientId,c.name AS clientName,d.primary_worker_id AS userId,d.secondary_worker_id AS secondaryWorkerId,b.currency,b.total_amount AS totalAmount,b.time_budget_minutes/60 AS timeBudgetHours,b.hourly_rate AS hourlyRate,${billableSeconds}/3600 AS billableHours,${timeCost} AS billableTimeCost,${lineBudget} AS lineBudgetTotal,${lineActual} AS lineActualTotal,${actual} AS actualTotal,b.total_amount-${actual} AS remainingAmount,b.updated_at AS updatedAt FROM dossier_budgets b JOIN dossiers d ON d.id=b.dossier_id LEFT JOIN clients c ON c.id=d.client_id WHERE ${where.join(' AND ')}`;
  } else if (definition.dataset === 'quotes') {
    where.push('q.instance_id=?','(d.id IS NULL OR '+privateDossier+')'); values.push(user.instanceId,user.id,user.id); date('q.issue_date',values,where);
    sql=`SELECT q.id,q.quote_number AS number,q.subject,q.status,q.issue_date AS issueDate,q.expiry_date AS expiryDate,q.client_id AS clientId,c.name AS clientName,q.dossier_id AS dossierId,d.reference AS dossierReference,q.currency,q.subtotal,q.tax_amount AS taxAmount,q.total_amount AS totalAmount,q.created_at AS createdAt,q.updated_at AS updatedAt FROM quotes q JOIN clients c ON c.id=q.client_id LEFT JOIN dossiers d ON d.id=q.dossier_id WHERE ${where.join(' AND ')}`;
  } else if (definition.dataset === 'invoices') {
    where.push('i.instance_id=?','(d.id IS NULL OR '+privateDossier+')'); values.push(user.instanceId,user.id,user.id); date('i.issue_date',values,where);
    const paid=`COALESCE((SELECT SUM(CASE WHEN t.transaction_type IN ('payment','credit') THEN t.amount WHEN t.transaction_type='refund' THEN -t.amount ELSE 0 END) FROM commercial_transactions t WHERE t.invoice_id=i.id),0)`;
    sql=`SELECT i.id,i.invoice_number AS number,i.subject,i.status,i.issue_date AS issueDate,i.due_date AS dueDate,i.client_id AS clientId,c.name AS clientName,i.dossier_id AS dossierId,d.reference AS dossierReference,i.currency,i.subtotal,i.tax_amount AS taxAmount,i.total_amount AS totalAmount,${paid} AS paidAmount,i.total_amount-${paid} AS outstandingAmount,i.created_at AS createdAt,i.updated_at AS updatedAt FROM invoices i JOIN clients c ON c.id=i.client_id LEFT JOIN dossiers d ON d.id=i.dossier_id WHERE ${where.join(' AND ')}`;
  } else if (definition.dataset === 'transactions') {
    where.push('t.instance_id=?','(d.id IS NULL OR '+privateDossier+')'); values.push(user.instanceId,user.id,user.id); date('t.transaction_date',values,where);
    sql=`SELECT t.id,t.transaction_date AS transactionDate,t.transaction_type AS transactionType,t.invoice_id AS invoiceId,i.invoice_number AS invoiceNumber,t.client_id AS clientId,c.name AS clientName,t.dossier_id AS dossierId,d.reference AS dossierReference,t.currency,t.amount,t.reference,t.description,t.created_at AS createdAt FROM commercial_transactions t JOIN clients c ON c.id=t.client_id LEFT JOIN invoices i ON i.id=t.invoice_id LEFT JOIN dossiers d ON d.id=t.dossier_id WHERE ${where.join(' AND ')}`;
  } else if (definition.dataset === 'agreed_rates') {
    where.push('ar.instance_id=?','(d.id IS NULL OR '+privateDossier+')'); values.push(user.instanceId,user.id,user.id); date('ar.created_at',values,where);
    sql=`SELECT ar.id,ar.name,ar.scope_type AS scopeType,COALESCE(ar.client_id,d.client_id) AS clientId,c.name AS clientName,ar.dossier_id AS dossierId,d.reference AS dossierReference,rt.name AS registrationType,ar.currency,ar.hourly_rate AS hourlyRate,ar.valid_from AS validFrom,ar.valid_until AS validUntil,ar.active,ar.created_at AS createdAt,ar.updated_at AS updatedAt FROM agreed_rates ar LEFT JOIN dossiers d ON d.id=ar.dossier_id LEFT JOIN clients c ON c.id=COALESCE(ar.client_id,d.client_id) LEFT JOIN time_registration_types rt ON rt.id=ar.registration_type_id WHERE ${where.join(' AND ')}`;
  } else if (definition.dataset === 'clients') {
    where.push('c.instance_id=?'); values.push(user.instanceId); date('c.created_at',values,where);
    sql=`SELECT c.id,c.code,c.name,c.email,c.phone,c.created_at AS createdAt,c.updated_at AS updatedAt,(SELECT COUNT(*) FROM client_contacts cc WHERE cc.client_id=c.id) AS contactCount,(SELECT COUNT(*) FROM dossiers d WHERE d.client_id=c.id AND ${privateDossier}) AS dossierCount,(SELECT COUNT(*) FROM dossiers d WHERE d.client_id=c.id AND d.status IN ('open','on_hold') AND ${privateDossier}) AS openDossierCount,(SELECT COALESCE(SUM(te.duration_seconds),0) FROM time_entries te JOIN dossiers d ON d.id=te.dossier_id WHERE d.client_id=c.id AND ${privateDossier}) AS timeSeconds FROM clients c WHERE ${where.join(' AND ')}`;
    values.splice(0,0,user.id,user.id,user.id,user.id,user.id,user.id);
  } else if (definition.dataset === 'documents') {
    where.push('d.instance_id=?',privateDossier); values.push(user.instanceId,user.id,user.id); date('dd.modified_at',values,where);
    sql=`SELECT dd.id,dd.original_name AS name,df.name AS folder,dd.content_type AS contentType,dd.size_bytes AS size,dd.revision,u.display_name AS uploadedBy,dd.created_at AS createdAt,dd.modified_at AS modifiedAt,d.id AS dossierId,d.reference AS dossierReference,d.title AS dossierTitle,d.client_id AS clientId,c.name AS clientName FROM dossier_documents dd JOIN dossiers d ON d.id=dd.dossier_id LEFT JOIN dossier_document_folders df ON df.id=dd.folder_id LEFT JOIN users u ON u.id=dd.uploaded_by LEFT JOIN clients c ON c.id=d.client_id WHERE ${where.join(' AND ')}`;
  } else if (definition.dataset === 'mail') {
    where.push('a.instance_id=?','(EXISTS (SELECT 1 FROM mail_account_users mau WHERE mau.account_id=a.id AND mau.user_id=?) OR ?=\'admin\')',`NOT EXISTS (SELECT 1 FROM dossier_messages dm JOIN dossiers d ON d.id=dm.dossier_id WHERE dm.message_id=m.id AND d.is_private=TRUE AND (d.primary_worker_id IS NULL OR d.primary_worker_id<>?) AND (d.secondary_worker_id IS NULL OR d.secondary_worker_id<>?))`); values.push(user.instanceId,user.id,user.role,user.id,user.id); date('COALESCE(m.received_at,m.sent_at,m.archived_at)',values,where);
    sql=`SELECT m.id,m.subject,a.label AS accountLabel,m.mailbox,COALESCE(JSON_UNQUOTE(JSON_EXTRACT(m.from_json,'$[0].address')),'') AS sender,COALESCE(m.received_at,m.sent_at) AS messageDate,m.archived_at AS archivedAt,(SELECT COUNT(*) FROM dossier_messages dm WHERE dm.message_id=m.id) AS dossierCount FROM email_messages m JOIN mail_accounts a ON a.id=m.account_id WHERE ${where.join(' AND ')}`;
  } else if (definition.dataset === 'calendar') {
    where.push('ce.instance_id=?','(ce.owner_user_id=? OR EXISTS (SELECT 1 FROM calendar_shares cs WHERE cs.instance_id=ce.instance_id AND cs.owner_user_id=ce.owner_user_id AND cs.shared_with_user_id=?))','(ce.dossier_id IS NULL OR '+privateDossier+')'); values.push(user.instanceId,user.id,user.id,user.id,user.id); date('ce.starts_at',values,where);
    sql=`SELECT ce.id,ce.title,ce.entry_type AS entryType,ce.starts_at AS startsAt,ce.ends_at AS endsAt,ce.all_day AS allDay,ce.completed_at IS NOT NULL AS completed,ce.owner_user_id AS userId,u.display_name AS ownerName,ce.location,ce.dossier_id AS dossierId,d.reference AS dossierReference FROM calendar_entries ce JOIN users u ON u.id=ce.owner_user_id LEFT JOIN dossiers d ON d.id=ce.dossier_id WHERE ${where.join(' AND ')}`;
  } else if (itsmTypes[definition.dataset]) {
    where.push('r.instance_id=?','r.record_type=?','(r.dossier_id IS NULL OR '+privateDossier+')'); values.push(user.instanceId,itsmTypes[definition.dataset],user.id,user.id); date('r.created_at',values,where);
    sql=`SELECT r.id,r.record_number AS recordNumber,r.title,r.status,r.priority,r.impact,r.urgency,r.closed,r.client_id AS clientId,c.name AS clientName,r.contact_id AS contactId,cc.name AS contactName,r.dossier_id AS dossierId,d.reference AS dossierReference,r.assigned_user_id AS userId,u.display_name AS assignedUser,g.name AS assignedGroup,r.created_at AS createdAt,r.updated_at AS updatedAt FROM itsm_records r LEFT JOIN clients c ON c.id=r.client_id LEFT JOIN client_contacts cc ON cc.id=r.contact_id LEFT JOIN dossiers d ON d.id=r.dossier_id LEFT JOIN users u ON u.id=r.assigned_user_id LEFT JOIN access_groups g ON g.id=r.assigned_group_id WHERE ${where.join(' AND ')}`;
  } else {
    where.push('a.instance_id=?'); values.push(user.instanceId); date('a.created_at',values,where);
    sql=`SELECT a.id,a.object_id AS objectId,t.name AS assetType,a.status,a.active,a.archived,a.client_id AS clientId,c.name AS clientName,a.contact_id AS contactId,cc.name AS contactName,a.purchase_price AS purchasePrice,a.start_date AS startDate,a.end_date AS endDate,a.created_at AS createdAt,a.updated_at AS updatedAt FROM itsm_assets a LEFT JOIN itsm_configuration t ON t.id=a.asset_type_id LEFT JOIN clients c ON c.id=a.client_id LEFT JOIN client_contacts cc ON cc.id=a.contact_id WHERE ${where.join(' AND ')}`;
  }
  return { sql:`${sql} LIMIT 5001`,values };
}

const compare = (a,b) => a == null ? (b == null ? 0 : -1) : b == null ? 1 : (typeof a === 'number' && typeof b === 'number' ? a-b : String(a).localeCompare(String(b),undefined,{numeric:true,sensitivity:'base'}));
export function shapeReportRows(rows, definition) {
  const spec=reportCatalog[definition.dataset], filters=definition.filters || {};
  let filtered=rows.filter(row => {
    if (filters.clientId && String(row.clientId||'') !== filters.clientId) return false;
    if (filters.dossierId && String(row.dossierId||'') !== filters.dossierId) return false;
    if (filters.userId && String(row.userId||'') !== filters.userId && String(row.secondaryWorkerId||'') !== filters.userId) return false;
    if (filters.status && String(row.status||'').toLowerCase() !== filters.status.toLowerCase()) return false;
    if (filters.billable && String(Boolean(row.billable)) !== filters.billable) return false;
    if (filters.closed && String(Boolean(row.closed)) !== filters.closed) return false;
    if (definition.search && !Object.values(row).some(value => String(value ?? '').toLowerCase().includes(definition.search.toLowerCase()))) return false;
    return true;
  });
  filtered.sort((a,b) => compare(a[definition.sortBy],b[definition.sortBy]) * (definition.sortDirection === 'asc' ? 1 : -1));
  const totalRows=filtered.length,truncated=rows.length>5000 || totalRows>definition.limit,visible=filtered.slice(0,definition.limit);
  const groups=[];
  if (definition.groupBy) {
    const grouped=new Map();
    for (const row of filtered) { const label=String(row[definition.groupBy] ?? 'Unspecified'); const current=grouped.get(label)||{label,count:0,value:0}; current.count+=1; current.value+=Number(spec.valueField ? row[spec.valueField] : 1)||0; grouped.set(label,current); }
    groups.push(...[...grouped.values()].sort((a,b) => b.value-a.value || b.count-a.count).slice(0,50));
  }
  const valueTotal=filtered.reduce((sum,row) => sum+(Number(spec.valueField ? row[spec.valueField] : 1)||0),0);
  const summary=[{label:'Records',value:totalRows,type:'number'},{label:spec.valueLabel || 'Total',value:valueTotal,type:spec.valueType || 'number'}];
  if (definition.dataset === 'time') summary.push({label:'Billable time',value:filtered.reduce((sum,row)=>sum+(row.billable?Number(row.durationSeconds)||0:0),0),type:'duration'});
  if (definition.dataset === 'dossiers') summary.push({label:'Open / on hold',value:filtered.filter(row=>['open','on_hold'].includes(row.status)).length,type:'number'});
  if (itsmTypes[definition.dataset]) summary.push({label:'Open',value:filtered.filter(row=>!row.closed).length,type:'number'});
  return { rows:visible.map(row=>Object.fromEntries(definition.columns.map(id=>[id,row[id]]))),summary,groups,totalRows,truncated };
}

export async function executeReport(db, user, input) {
  const definition=normalizeReportDefinition(input),query=reportQuery(definition,user),[rows]=await db.execute(query.sql,query.values);
  return { definition,dataset:{ id:definition.dataset,...publicReportCatalog().find(item=>item.id===definition.dataset) },...shapeReportRows(rows,definition) };
}
