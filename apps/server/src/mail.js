import { randomUUID } from 'node:crypto';
import { ImapFlow } from 'imapflow';
import { simpleParser } from 'mailparser';
import nodemailer from 'nodemailer';
import { decryptSecret } from './security.js';

const addressList = value => value?.value?.map(item => ({ name: item.name || '', address: item.address || '' })) || [];
const sqlDate = value => value instanceof Date && !Number.isNaN(value.valueOf()) ? value.toISOString().slice(0, 23).replace('T', ' ') : null;
const folderFlags = folder => [...(folder.flags || [])].map(String);
const folderParent = folder => {
  if (!folder.delimiter || !folder.path.includes(folder.delimiter)) return null;
  return folder.path.slice(0, folder.path.lastIndexOf(folder.delimiter));
};
const dossierFolderName = (dossier, delimiter) => `${dossier.reference} - ${dossier.title}`
  .replace(/[\0\r\n]/g, ' ')
  .replaceAll(delimiter, '-')
  .replace(/\s+/g, ' ')
  .trim()
  .slice(0, 180);

export const fetchMessagesByUid = (client, range, query) => client.fetch(range, query, { uid: true });

export function mailService(db, config, logger, onChange = () => {}) {
  const credentials = account => ({ user: account.username, pass: decryptSecret(config.masterKey, account.id, 'password', account.secret_encrypted) });
  const tlsOptions = rejectUnauthorized => ({
    rejectUnauthorized,
    minVersion: 'TLSv1.2',
    ...(config.mailTlsCa ? { ca: config.mailTlsCa } : {})
  });
  const imapOptions = (account, auth) => ({
    host: account.imap_host,
    port: account.imap_port,
    secure: Boolean(account.imap_secure),
    doSTARTTLS: !account.imap_secure,
    auth,
    tls: tlsOptions(config.imapTlsRejectUnauthorized),
    logger: false,
    connectionTimeout: 30000,
    greetingTimeout: 30000,
    socketTimeout: 300000
  });
  const smtpOptions = (account, auth) => ({
    host: account.smtp_host,
    port: account.smtp_port,
    secure: Boolean(account.smtp_secure),
    requireTLS: !account.smtp_secure,
    ignoreTLS: false,
    auth,
    tls: tlsOptions(config.smtpTlsRejectUnauthorized),
    connectionTimeout: 30000,
    greetingTimeout: 30000,
    socketTimeout: 300000
  });

  async function testAccount(account) {
    const auth = credentials(account);
    const imap = new ImapFlow(imapOptions(account, auth));
    try { await imap.connect(); }
    finally { if (imap.usable) await imap.logout().catch(() => {}); }
    const smtp = nodemailer.createTransport(smtpOptions(account, auth));
    try { await smtp.verify(); }
    finally { smtp.close(); }
  }

  async function setSeen(account, mailbox, uid, seen) {
    const client = new ImapFlow(imapOptions(account, credentials(account)));
    try {
      await client.connect();
      const lock = await client.getMailboxLock(mailbox);
      try {
        const method = seen ? 'messageFlagsAdd' : 'messageFlagsRemove';
        const updated = await client[method](Number(uid), ['\\Seen'], { uid: true });
        if (!updated) throw new Error('The IMAP server did not update the message flags.');
      }
      finally { lock.release(); }
    } finally { if (client.usable) await client.logout().catch(() => {}); }
  }

  const markSeen = (account, mailbox, uid) => setSeen(account, mailbox, uid, true);

  async function deleteMessage(account, mailbox, uid) {
    const client = new ImapFlow(imapOptions(account, credentials(account)));
    try {
      await client.connect();
      const lock = await client.getMailboxLock(mailbox);
      try {
        const deleted = await client.messageDelete(Number(uid), { uid: true });
        if (!deleted) throw new Error('The IMAP server did not delete the message.');
      }
      finally { lock.release(); }
    } finally { if (client.usable) await client.logout().catch(() => {}); }
  }

  async function createFolder(account, parentPath, name) {
    const client = new ImapFlow(imapOptions(account, credentials(account)));
    let result;
    try {
      await client.connect();
      const folders = await client.list();
      let requestedPath = [name];
      if (parentPath) {
        const parent = folders.find(folder => folder.path === parentPath);
        if (!parent) throw Object.assign(new Error('The parent folder no longer exists on the IMAP server.'), { statusCode: 409 });
        const flags = folderFlags(parent).map(flag => flag.toLowerCase());
        if (flags.includes('\\noinferiors')) throw Object.assign(new Error('The selected IMAP folder does not allow subfolders.'), { statusCode: 400 });
        if (!parent.delimiter) throw Object.assign(new Error('The IMAP server did not provide a hierarchy delimiter for this folder.'), { statusCode: 502 });
        if (name.includes(parent.delimiter)) throw Object.assign(new Error(`Folder names below this folder may not contain “${parent.delimiter}”.`), { statusCode: 400 });
        requestedPath = `${parent.path}${parent.delimiter}${name}`;
      }
      result = await client.mailboxCreate(requestedPath);
    } finally { if (client.usable) await client.logout().catch(() => {}); }
    await syncAccount(account);
    return result;
  }

  async function syncDossierRoot(account, rootPath, refreshMailbox = true) {
    const client = new ImapFlow(imapOptions(account, credentials(account)));
    let created = 0;
    try {
      await client.connect();
      const folders = await client.list();
      const root = folders.find(folder => folder.path === rootPath);
      if (!root) throw Object.assign(new Error('The dossier root folder no longer exists on the IMAP server.'), { statusCode: 409 });
      const flags = folderFlags(root).map(flag => flag.toLowerCase());
      if (flags.includes('\\noinferiors')) throw Object.assign(new Error('The selected IMAP folder does not allow dossier subfolders.'), { statusCode: 400 });
      if (!root.delimiter) throw Object.assign(new Error('The IMAP server did not provide a hierarchy delimiter for this folder.'), { statusCode: 502 });
      const [mapped] = await db.execute(`SELECT df.dossier_id AS dossierId,df.folder_path AS folderPath,d.reference,d.title
        FROM dossier_mail_folders df JOIN dossiers d ON d.id=df.dossier_id
        WHERE df.account_id=? AND df.root_path=? AND d.instance_id=? ORDER BY d.reference`, [account.id, rootPath, account.instance_id]);
      const known = new Set(folders.map(folder => folder.path));
      for (const dossier of mapped) {
        let folderPath = dossier.folderPath;
        if (folderPath.length > 255) throw Object.assign(new Error(`The generated folder path for dossier ${dossier.reference} is too long.`), { statusCode: 400 });
        if (!known.has(folderPath)) {
          const result = await client.mailboxCreate(folderPath);
          folderPath = result.path || folderPath;
          if (result.created) created += 1;
          known.add(folderPath);
        }
        if (folderPath !== dossier.folderPath) await db.execute('UPDATE dossier_mail_folders SET folder_path=? WHERE account_id=? AND root_path=? AND dossier_id=?', [folderPath, account.id, rootPath, dossier.dossierId]);
      }
      await db.execute('UPDATE mail_dossier_roots SET last_sync_at=UTC_TIMESTAMP(6),last_error=NULL WHERE account_id=? AND root_path=?', [account.id, rootPath]);
    } catch (error) {
      await db.execute('UPDATE mail_dossier_roots SET last_error=? WHERE account_id=? AND root_path=?', [String(error.message).slice(0, 4000), account.id, rootPath]).catch(() => {});
      throw error;
    } finally { if (client.usable) await client.logout().catch(() => {}); }
    if (refreshMailbox) await syncAccount(account);
    return { created };
  }

  async function createDossierFolder(account, rootPath, dossier, refreshMailbox = true) {
    const client = new ImapFlow(imapOptions(account, credentials(account)));
    let folderPath;
    let created = false;
    try {
      await client.connect();
      const folders = await client.list();
      const root = folders.find(folder => folder.path === rootPath);
      if (!root) throw Object.assign(new Error('The selected parent folder no longer exists on the IMAP server.'), { statusCode: 409 });
      const flags = folderFlags(root).map(flag => flag.toLowerCase());
      if (flags.includes('\\noinferiors')) throw Object.assign(new Error('The selected IMAP folder does not allow dossier subfolders.'), { statusCode: 400 });
      if (!root.delimiter) throw Object.assign(new Error('The IMAP server did not provide a hierarchy delimiter for this folder.'), { statusCode: 502 });

      const [existing] = await db.execute('SELECT folder_path AS folderPath FROM dossier_mail_folders WHERE account_id=? AND root_path=? AND dossier_id=?', [account.id, rootPath, dossier.id]);
      folderPath = existing[0]?.folderPath || `${root.path}${root.delimiter}${dossierFolderName(dossier, root.delimiter)}`;
      if (folderPath.length > 255) throw Object.assign(new Error(`The generated folder path for dossier ${dossier.reference} is too long.`), { statusCode: 400 });
      const [conflicts] = await db.execute('SELECT dossier_id AS dossierId FROM dossier_mail_folders WHERE account_id=? AND folder_path=? AND dossier_id<>?', [account.id, folderPath, dossier.id]);
      if (conflicts[0]) throw Object.assign(new Error('That IMAP folder is already linked to another dossier.'), { statusCode: 409 });

      if (!folders.some(folder => folder.path === folderPath)) {
        const result = await client.mailboxCreate(folderPath);
        folderPath = result.path || folderPath;
        created = Boolean(result.created);
      }
      await db.execute(
        `INSERT INTO dossier_mail_folders (account_id,root_path,dossier_id,folder_path) VALUES (?,?,?,?)
         ON DUPLICATE KEY UPDATE folder_path=VALUES(folder_path)`,
        [account.id, rootPath, dossier.id, folderPath]
      );
      await db.execute('UPDATE mail_dossier_roots SET last_sync_at=UTC_TIMESTAMP(6),last_error=NULL WHERE account_id=? AND root_path=?', [account.id, rootPath]);
    } catch (error) {
      await db.execute('UPDATE mail_dossier_roots SET last_error=? WHERE account_id=? AND root_path=?', [String(error.message).slice(0, 4000), account.id, rootPath]).catch(() => {});
      throw error;
    } finally { if (client.usable) await client.logout().catch(() => {}); }
    if (refreshMailbox) await syncAccount(account);
    return { created, path:folderPath };
  }

  async function syncDossierRoots(refreshMailbox = true) {
    const [roots] = await db.query(`SELECT r.root_path AS rootPath,a.* FROM mail_dossier_roots r JOIN mail_accounts a ON a.id=r.account_id WHERE a.enabled=TRUE`);
    for (const root of roots) await syncDossierRoot(root, root.rootPath, refreshMailbox).catch(error => logger.error({ err: error, accountId: root.id, rootPath: root.rootPath }, 'Dossier folder synchronization failed'));
  }

  async function moveMessage(account, sourceMailbox, uid, destination) {
    const client = new ImapFlow(imapOptions(account, credentials(account)));
    try {
      await client.connect();
      const lock = await client.getMailboxLock(sourceMailbox);
      let moved;
      try { moved = await client.messageMove(Number(uid), destination, { uid: true }); }
      finally { lock.release(); }
      if (!moved) throw new Error('The IMAP server did not move the message.');
      const targetUid = moved.uidMap?.get(Number(uid)) ?? moved.uidMap?.get(String(uid));
      const targetLock = await client.getMailboxLock(destination);
      try { return { uid: targetUid ? String(targetUid) : null, uidValidity: String(client.mailbox.uidValidity) }; }
      finally { targetLock.release(); }
    } finally { if (client.usable) await client.logout().catch(() => {}); }
  }

  async function sendFromAccount(account, message) {
    const transport = nodemailer.createTransport(smtpOptions(account, credentials(account)));
    try {
      const sentAt = new Date();
      const options = {
        from: { address: account.email_address, name: account.label },
        to: message.to,
        cc: message.cc?.length ? message.cc : undefined,
        bcc: message.bcc?.length ? message.bcc : undefined,
        subject: message.subject,
        text: message.text,
        html: message.html,
        inReplyTo: message.inReplyTo || undefined,
        references: message.references?.length ? message.references : undefined,
        attachments: message.attachments?.length ? message.attachments : undefined,
        date: sentAt
      };
      const composer = nodemailer.createTransport({ streamTransport: true, buffer: true, newline: 'unix' });
      const composed = await composer.sendMail(options);
      composer.close();
      const raw = Buffer.isBuffer(composed.message) ? composed.message : Buffer.from(composed.message);
      const messageId = composed.messageId || `<${randomUUID()}@domino.local>`;
      await transport.sendMail({
        envelope: { from: account.email_address, to: [...message.to, ...(message.cc || []), ...(message.bcc || [])] },
        raw
      });
      const [folders] = await db.execute('SELECT path,special_use AS specialUse FROM mail_folders WHERE account_id=?', [account.id]);
      const mailbox = folders.find(folder => String(folder.specialUse || '').toLowerCase() === '\\sent')?.path || 'Sent';
      let uidValidity = 'smtp';
      let messageUid = (BigInt(Date.now()) * 1000n + BigInt(Math.floor(Math.random() * 1000))).toString();
      const imap = new ImapFlow(imapOptions(account, credentials(account)));
      try {
        await imap.connect();
        const appended = await imap.append(mailbox, raw, ['\\Seen'], sentAt);
        if (appended?.uidValidity && appended?.uid) {
          uidValidity = String(appended.uidValidity);
          messageUid = String(appended.uid);
        }
      } catch (error) {
        logger.warn({ err: error, accountId: account.id, mailbox }, 'Message was sent but could not be copied to the IMAP Sent folder');
      } finally { if (imap.usable) await imap.logout().catch(() => {}); }
      return { messageId, sentAt, raw, mailbox, uidValidity, messageUid };
    } finally { transport.close(); }
  }

  async function syncFolder(client, account, folder) {
    const flags = folderFlags(folder);
    const selectable = !flags.some(flag => flag.toLowerCase() === '\\noselect');
    await db.execute(
      `INSERT INTO mail_folders (account_id,path,name,parent_path,delimiter,special_use,flags_json,selectable,subscribed)
       VALUES (?,?,?,?,?,?,?,?,?)
       ON DUPLICATE KEY UPDATE name=VALUES(name),parent_path=VALUES(parent_path),delimiter=VALUES(delimiter),special_use=VALUES(special_use),flags_json=VALUES(flags_json),selectable=VALUES(selectable),subscribed=VALUES(subscribed)`,
      [account.id, folder.path, folder.name || folder.path, folderParent(folder), folder.delimiter || null, folder.specialUse || null, JSON.stringify(flags), selectable, Boolean(folder.subscribed)]
    );
    if (!selectable) return;
    const lock = await client.getMailboxLock(folder.path);
    try {
      const uidValidity = String(client.mailbox.uidValidity);
      const [cursorRows] = await db.execute('SELECT uid_validity,last_uid FROM mailbox_cursors WHERE account_id=? AND mailbox=?', [account.id, folder.path]);
      const cursor = cursorRows[0];
      const lastUid = cursor?.uid_validity === uidValidity ? Number(cursor.last_uid) : 0;
      let newest = lastUid;
      const firstUid = lastUid + 1;
      const uidNext = Number(client.mailbox.uidNext || 1);
      if (firstUid < uidNext) {
        for await (const message of fetchMessagesByUid(client, `${firstUid}:*`, { uid: true, source: true, flags: true, internalDate: true })) {
          if (message.uid <= lastUid || !message.source) continue;
          const parsed = await simpleParser(message.source, { skipImageLinks: true });
          await db.execute(
            `INSERT IGNORE INTO email_messages
             (id,account_id,mailbox,uid_validity,message_uid,internet_message_id,subject,from_json,to_json,cc_json,bcc_json,sent_at,received_at,text_body,html_body,flags_json,raw_message)
             VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
            [randomUUID(), account.id, folder.path, uidValidity, message.uid, parsed.messageId || null, parsed.subject || '', JSON.stringify(addressList(parsed.from)), JSON.stringify(addressList(parsed.to)), JSON.stringify(addressList(parsed.cc)), JSON.stringify(addressList(parsed.bcc)), sqlDate(parsed.date), sqlDate(message.internalDate), parsed.text || null, typeof parsed.html === 'string' ? parsed.html : null, JSON.stringify([...message.flags]), message.source]
          );
          newest = Math.max(newest, message.uid);
        }
      }
      await db.execute(
        `INSERT INTO mailbox_cursors (account_id,mailbox,uid_validity,last_uid) VALUES (?,?,?,?)
         ON DUPLICATE KEY UPDATE uid_validity=VALUES(uid_validity),last_uid=VALUES(last_uid)`,
        [account.id, folder.path, uidValidity, newest]
      );
      await db.execute('UPDATE mail_folders SET message_count=?,unseen_count=? WHERE account_id=? AND path=?', [Number(client.mailbox.exists || 0), Number(client.mailbox.unseen || 0), account.id, folder.path]);
    } finally { lock.release(); }
  }

  async function syncAccount(account) {
    const client = new ImapFlow(imapOptions(account, credentials(account)));
    try {
      await client.connect();
      const folders = await client.list();
      for (const folder of folders) await syncFolder(client, account, folder);
      await db.execute('UPDATE mail_accounts SET last_sync_at=UTC_TIMESTAMP(6),last_error=NULL WHERE id=?', [account.id]);
      onChange({ kind:'mail.synced',accountId:account.id,instanceId:account.instance_id });
    } catch (error) {
      await db.execute('UPDATE mail_accounts SET last_error=? WHERE id=?', [String(error.message).slice(0, 4000), account.id]);
      throw error;
    } finally { if (client.usable) await client.logout().catch(() => {}); }
  }

  async function syncAll() {
    await syncDossierRoots(false);
    const [accounts] = await db.query('SELECT * FROM mail_accounts WHERE enabled=TRUE');
    for (const account of accounts) await syncAccount(account).catch(error => logger.error({ err: error, accountId: account.id }, 'Mail synchronization failed'));
  }

  return { createFolder, createDossierFolder, deleteMessage, moveMessage, syncDossierRoot, syncDossierRoots, testAccount, markSeen, setSeen, sendFromAccount, syncAccount, syncAll };
}

export function startMailWorker(service, config, logger) {
  if (!config.mailSyncEnabled) return () => {};
  let running = false;
  const run = async () => {
    if (running) return;
    running = true;
    try { await service.syncAll(); } catch (error) { logger.error({ err: error }, 'Mail synchronization cycle failed'); } finally { running = false; }
  };
  const timer = setInterval(run, config.mailSyncIntervalSeconds * 1000);
  timer.unref();
  run();
  return () => clearInterval(timer);
}

