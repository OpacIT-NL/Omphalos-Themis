# Domino Suite

Domino is a plain Node.js application suite for CRM records, dossiers and long-term e-mail archiving. Its desktop workspace takes visual and interaction cues from Lotus/IBM/HCL Notes without copying their assets.

## First milestone

- MySQL 8.0 or MariaDB 10.6+ storage
- Local users with administrator and regular-user roles
- Encrypted IMAP/SMTP credentials assigned to users
- CRM clients and dossiers
- Raw RFC 822 e-mail archive with dossier links
- Browser admin/workspace UI and Electron Linux desktop shell
- TTY-safe administrator CLI based on the Omphalos Phidias CLI conventions

## Run locally

Install Node.js 22.13+ and a MySQL or MariaDB server. Create an empty database and database user, then:

```sh
cp .env.example .env
npm install
npm run key:generate
# Paste the printed value into DOMINO_MASTER_KEY in .env
npm run db:migrate
npm run admin:create
npm start
```

Open `http://127.0.0.1:3100`. For the Linux desktop client, keep the server running and use `npm run desktop`.

Do not commit `.env` or the master key. A lost master key makes stored mail-account secrets unrecoverable. Production should terminate TLS in a reverse proxy, set `COOKIE_SECURE=true`, and bind the Node server to a private interface.

## Layout

- `apps/server` — HTTP API, web workspace, mail worker and operator CLI
- `apps/desktop` — Electron client for Linux
- `docs/architecture.md` — boundaries and planned follow-up work

