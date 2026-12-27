# Architecture

The first release is a modular monolith. This keeps transactions, deployment and backups straightforward while the domain is still developing.

```text
Electron client / browser
          |
       HTTPS API
          |
 Node.js server + mail worker
          |
    MySQL / MariaDB
```

## Domain boundaries

- **Identity:** local accounts, roles and server-side sessions.
- **Mail:** external IMAP/SMTP account metadata, encrypted secrets, mailbox cursors and immutable raw message archives.
- **CRM:** clients and contact details.
- **Dossiers:** case files connected to clients and e-mails through explicit many-to-many links.
- **Audit:** append-only records for security-sensitive mutations.

External account passwords are encrypted with AES-256-GCM. The key stays outside the database in `DOMINO_MASTER_KEY`; the account UUID and field name are authenticated as associated data. Password hashes use scrypt with per-user salts. Session tokens are random and only their SHA-256 digests are stored.

## Next milestones

1. Dossier permissions and teams.
2. Attachment extraction, virus scanning and object/file storage policy.
3. Full-text search with MariaDB/MySQL-specific indexes.
4. SMTP compose/reply UI, drafts and signatures.
5. OAuth2 mail accounts and credential rotation.
6. Retention policies, legal holds, export and restore drills.
7. CalDAV/calendar, tasks, replication/offline cache and plugins.

