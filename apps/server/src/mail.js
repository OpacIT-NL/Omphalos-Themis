import { randomUUID } from 'node:crypto';
import { ImapFlow } from 'imapflow';
import { simpleParser } from 'mailparser';
import nodemailer from 'nodemailer';
import { decryptSecret } from './security.js';

const addressList = value => value?.value?.map(item => ({ name: item.name || '', address: item.address || '' })) || [];
const sqlDate = value => value instanceof Date && !Number.isNaN(value.valueOf()) ? value.toISOString().slice(0, 23).replace('T', ' ') : null;

export function mailService(db, config, logger) {
  const credentials = account => ({ user: account.username, pass: decryptSecret(config.masterKey, account.id, 'password', account.secret_encrypted) });

  async function testAccount(account) {
    const auth = credentials(account);
    const imap = new ImapFlow({ host: account.imap_host, port: account.imap_port, secure: Boolean(account.imap_secure), auth, logger: false });
    await imap.connect();
    await imap.logout();
    const smtp = nodemailer.createTransport({ host: account.smtp_host, port: account.smtp_port, secure: Boolean(account.smtp_secure), auth });
    await smtp.verify();
  }

  async function syncAccount(account) {
    const client = new ImapFlow({ host: account.imap_host, port: account.imap_port, secure: Boolean(account.imap_secure), auth: credentials(account), logger: false });
    try {
      await client.connect();
      const lock = await client.getMailboxLock('INBOX');
      try {
        const uidValidity = String(client.mailbox.uidValidity);
        const [cursorRows] = await db.execute('SELECT uid_validity,last_uid FROM mailbox_cursors WHERE account_id=? AND mailbox=?', [account.id, 'INBOX']);
        const cursor = cursorRows[0];
        const lastUid = cursor?.uid_validity === uidValidity ? Number(cursor.last_uid) : 0;
        let newest = lastUid;
        for await (const message of client.fetch(`${lastUid + 1}:*`, { uid: true, source: true, flags: true, internalDate: true })) {
          if (message.uid <= lastUid || !message.source) continue;
          const parsed = await simpleParser(message.source, { skipImageLinks: true, skipHtmlToText: true });
          await db.execute(
            `INSERT IGNORE INTO email_messages
             (id,account_id,mailbox,uid_validity,message_uid,internet_message_id,subject,from_json,to_json,cc_json,sent_at,received_at,text_body,html_body,flags_json,raw_message)
             VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
            [randomUUID(), account.id, 'INBOX', uidValidity, message.uid, parsed.messageId || null, parsed.subject || '', JSON.stringify(addressList(parsed.from)), JSON.stringify(addressList(parsed.to)), JSON.stringify(addressList(parsed.cc)), sqlDate(parsed.date), sqlDate(message.internalDate), parsed.text || null, typeof parsed.html === 'string' ? parsed.html : null, JSON.stringify([...message.flags]), message.source]
          );
          newest = Math.max(newest, message.uid);
        }
        await db.execute(
          `INSERT INTO mailbox_cursors (account_id,mailbox,uid_validity,last_uid) VALUES (?,?,?,?)
           ON DUPLICATE KEY UPDATE uid_validity=VALUES(uid_validity),last_uid=VALUES(last_uid)`,
          [account.id, 'INBOX', uidValidity, newest]
        );
      } finally { lock.release(); }
      await db.execute('UPDATE mail_accounts SET last_sync_at=UTC_TIMESTAMP(6),last_error=NULL WHERE id=?', [account.id]);
    } catch (error) {
      await db.execute('UPDATE mail_accounts SET last_error=? WHERE id=?', [String(error.message).slice(0, 4000), account.id]);
      throw error;
    } finally { if (client.usable) await client.logout().catch(() => {}); }
  }

  async function syncAll() {
    const [accounts] = await db.query('SELECT * FROM mail_accounts WHERE enabled=TRUE');
    for (const account of accounts) await syncAccount(account).catch(error => logger.error({ err: error, accountId: account.id }, 'Mail synchronization failed'));
  }

  return { testAccount, syncAccount, syncAll };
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

