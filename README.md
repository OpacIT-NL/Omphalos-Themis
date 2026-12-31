# Themis Suite

Themis is a plain Node.js application suite for CRM records, dossiers and long-term e-mail archiving. Its desktop workspace takes visual and interaction cues from Lotus/IBM/HCL Notes without copying their assets.

## First milestone

- MySQL 8.0 or MariaDB 10.6+ storage
- Editable local users with administrator and regular-user roles
- Multiple isolated instances in one database, with `DEFAULT` login, many-to-many user memberships and top-bar switching
- Editable, encrypted IMAP/SMTP accounts that can be shared with multiple users
- CRM clients classified as companies or natural persons; companies can have employee contacts while a natural person automatically acts as its own Themis and ITSM contact
- Optional Kamer van Koophandel Handelsregister lookup for company names, addresses, KvK/RSIN numbers, legal forms, trade names and SBI activities
- Dossiers with automatic monthly numbers such as `2026.12.0001`, numbered sub-dossiers from `.01` through `.99`, configurable lifecycle statuses and authenticated file storage
- Additional dossier parties linked from CRM contacts with administrator-defined roles and dossier-specific notes
- Per-dossier task checklists with assignees, priorities, deadlines and completion history
- Separate system-wide category sets for e-mail, files, dossiers and clients
- Nested dossier file folders with breadcrumbs, current-folder picker or drag-and-drop uploads, file moves, and cross-folder filename/category search
- Per-dossier time registration with live timers, manual entries, work types and billable totals
- Per-dossier financial and time budgets with hourly-rate costing, planned/actual cost lines, live usage and remaining-budget indicators
- Client-default and dossier-specific agreed rates, numbered quotes, invoices, payments, credits, refunds and expenses
- Custom report builder for time, dossiers, budgets, commercial records, CRM, files, mail, calendar and ITSM, with personal saved definitions, filters, grouping, summaries and CSV export
- Multi-mailbox IMAP folder trees with server-side folder creation, collapsible subfolders, opt-in per-dossier e-mail folders, drag-to-archive, and an Outlook-style message list and reading pane
- Rich HTML SMTP compose from dossiers with a plain-text fallback, automatic Sent-folder storage and dossier-linked raw RFC 822 archives
- Sanitized HTML reading for incoming and sent mail; scripts, active content and remote tracking images are blocked
- Creation of blank or variable-driven DOCX, XLSX and PPTX dossier files with ONLYOFFICE Desktop editing, PDF conversion, immutable version history and non-destructive restoration
- Browser admin/workspace UI and Electron Linux desktop shell
- Integrated ITSM workspace that opens in the current Themis window and provides a direct return button
- Client self-service portal for shared dossiers/files, ITSM incidents and changes, public knowledge, news, assigned assets and InfraShop requests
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
node server.js
```

Open `http://127.0.0.1:3100`. For the Linux desktop client, keep the server running and use `npm run desktop`.

The client portal is available at `http://127.0.0.1:3100/portal` (use the public HTTPS address in production). An instance administrator enables portal access and sets the initial password from a client card’s contact list. Dossiers and individual files are never exposed automatically: enable **Client portal** on the dossier, then use **Share in portal** for each file. ITSM cards require **Public portal access**; comments marked internal and attachments not explicitly shared remain staff-only. Portal contacts can submit incidents and changes, follow public conversations, view assigned assets and knowledge, and use InfraShop when that permission is enabled.

`npm start` remains available and launches the same root `server.js` entry point.

## Installable releases

Version tags such as `v0.2.0` trigger the GitHub Actions release workflow. A successful tagged build creates a GitHub Release containing an installable Debian package, a single-file Flatpak bundle, a self-contained server ZIP and `SHA256SUMS.txt`. The package version is taken from the tag.

Install the Debian desktop package with `sudo apt install ./Themis-<version>-amd64.deb`, or install the Flatpak for the current user with `flatpak install --user ./Themis-<version>-x86_64.flatpak`. Start **Themis** from the desktop application menu afterward; `npm run desktop` is only for development.

Installed desktop applications retain the compatibility configuration paths `~/.config/Domino/.env` for the Debian package and `~/.var/app/nl.domino.desktop/config/Domino/.env` for the Flatpak. The internal `DOMINO_*` environment-variable names and `nl.domino.desktop` application ID are intentionally unchanged. When `DOMINO_SERVER_URL` is not configured, Themis opens a connection screen and saves the chosen address to that file. Remote servers must use HTTPS; HTTP is accepted only for a loopback development server. The Flatpak is granted the narrow host-launch permission needed to open the workstation's existing ONLYOFFICE installation; it does not receive general home-directory access.

The server ZIP includes production dependencies, migrations, administrative scripts, public assets, `.env.example` and the `node server.js` launcher. It requires Node.js 22.13+ and MySQL 8.0 or MariaDB 10.6+, but does not require cloning the repository or running `npm install`. Follow its included `INSTALL.md`.

Do not commit `.env` or the master key. A lost master key makes stored mail-account secrets unrecoverable.

## ONLYOFFICE dossier editing

Install ONLYOFFICE Desktop Editors on each Linux workstation that needs to edit dossier documents. Themis detects the usual `/opt/onlyoffice/desktopeditors/DesktopEditors` installation automatically. If the executable is elsewhere, set `ONLYOFFICE_DESKTOP_PATH` in `.env`.

Themis's Electron shell runs natively through Wayland when the desktop session is Wayland. ONLYOFFICE is launched using the best platform its installed build actually provides: native Qt Wayland when available, otherwise its bundled XCB platform through XWayland. When Themis itself is running inside a Flatpak development runtime, the XCB editor is launched on the host with `flatpak-spawn`; this preserves access to the host XWayland socket while the authenticated working file remains watched and saved by Themis. `ONLYOFFICE_QT_PLATFORM` can explicitly override platform detection, and `ONLYOFFICE_DISPLAY` selects a nonstandard or remote X11 display outside Flatpak.

In a dossier, use **New document** to create a blank DOCX, XLSX or PPTX file. Clicking a file in the Electron desktop client opens an authenticated working copy in ONLYOFFICE. Each stable save is uploaded to Themis automatically; the database copy remains authoritative. Revision checks reject a save if another editor has already changed that version, preventing a silent last-writer overwrite. Keep Themis open while editing so it can synchronize saves. In an ordinary browser, clicking the file downloads it instead.

Administrators can build guided document templates under **Settings → Templates**:

1. Upload a DOCX, XLSX or PPTX template and choose **Variables**.
2. Add each variable’s key, title, description, help text, input type, required state and optional automatic source. Input types include text, long text, number, date, select list, radio choices and yes/no. Sources include dossier, client, current-user and dossier custom-field data.
3. Download and install **Themis Template Variables** in ONLYOFFICE Desktop Editors, export the template’s plugin catalog from Themis, and import that JSON catalog in the plugin panel.
4. Choose a variable in the plugin and insert its `{{variable.key}}` placeholder. **Open template** from Themis opens the managed template in ONLYOFFICE and saves changes back with revision checks.

When a user creates a dossier document from the template, Themis fills every available source automatically. Remaining values appear in a guided form using the configured control, description and help text. The generated document becomes a normal dossier-linked file; the source template is not modified. Apply migration `037_document_template_variables.sql` with `npm run db:migrate` before using this feature.

Every created, uploaded, edited or restored dossier document is retained as an immutable version snapshot. Use **Versions** on the selected file, or **Version history…** from its context menu, to see who saved each revision and when, download or preview an older revision, or restore it. A restoration creates a new revision and never removes the intervening history. Run migration `036_document_versions.sql` through `npm run db:migrate` before using version history.

Word, spreadsheet and presentation files have a **Convert to PDF** action in the file preview and context menu. Conversion runs on the Themis server and stores the PDF as a new version-controlled file in the source folder. Install LibreOffice on the server (`sudo apt install libreoffice` on Debian/Ubuntu). Themis uses `libreoffice` from `PATH` by default; set `DOCUMENT_PDF_CONVERTER_PATH=/usr/bin/libreoffice` when the executable is elsewhere. `DOCUMENT_PDF_CONVERSION_TIMEOUT_SECONDS` defaults to 120 seconds.

## Secure connections

Local development may use HTTP only on `localhost`, `127.0.0.1` or `::1`. The desktop client rejects plain HTTP for every remote host and never accepts invalid TLS certificates.

For native HTTPS, set `TLS_KEY_FILE` and `TLS_CERT_FILE` to a private key and full-chain certificate. Alternatively, terminate HTTPS at a trusted reverse proxy, set `TRUST_PROXY=true`, set `DOMINO_PUBLIC_URL` to the public `https://` URL, and keep Node bound to a private interface. Production startup fails when neither arrangement is configured, and secure cookies cannot be disabled in production.

Database TLS is enabled automatically whenever the database hostname is not loopback. Set `DATABASE_TLS_CA_FILE` when MySQL/MariaDB uses a private certificate authority. Only set `DATABASE_TLS=false` for a database reached through local loopback; never use it across a LAN or the internet. `DATABASE_TLS_ALLOW_UNTRUSTED=true` keeps encryption but disables CA and hostname authentication for only the database connection.

IMAP and SMTP always use TLS 1.2 or newer. Account settings select either implicit TLS (normally IMAP 993 and SMTP 465) or mandatory STARTTLS (normally IMAP 143 and SMTP 587); there is no plaintext fallback. Set `MAIL_TLS_CA_FILE` when the mail servers use a private CA. `IMAP_TLS_ALLOW_UNTRUSTED=true` and `SMTP_TLS_ALLOW_UNTRUSTED=true` independently disable certificate authentication for those connections.

The desktop client has its own independent exception: `DOMINO_SERVER_TLS_ALLOW_UNTRUSTED=true` accepts an invalid HTTPS certificate only for the configured `DOMINO_SERVER_URL` origin. All four `*_ALLOW_UNTRUSTED` options default to `false`; each weakens protection against impersonation and man-in-the-middle attacks and should only be used on a network you trust.

## Layout

- `apps/server` — HTTP API, web workspace, mail worker and operator CLI
- `apps/desktop` — Electron client for Linux
- `docs/architecture.md` — boundaries and planned follow-up work

## ITSM regression checks

Run `npm test` for the desktop and server tests. Run `npm run test:itsm-ui` for the ITSM interaction checks in the installed Electron/Chromium browser. The browser suite uses its own temporary profile and in-memory API fixtures; it does not connect to your database, mailboxes or running server. It prints a temporary directory containing desktop and narrow-window screenshots. See [ITSM UI checks](docs/itsm-ui-checks.md) for the comparison scope and verification details.

Dossier files are currently stored directly in MySQL/MariaDB and limited to 10 MiB per file. Document saves retain revision, last-editor and modification-time metadata. Run `npm run db:migrate` after each update to apply newly added tables.

Dossier lifecycle statuses are managed per instance under **Settings → Dossier lifecycle**. Administrators choose the initial status, phase, color, closed/archive behavior and permitted outgoing transitions; transitions can require a note. Status changes use the dossier’s **Change status** action and are retained in its immutable lifecycle history. Run migration `030_dossier_lifecycle.sql` through `npm run db:migrate` before using this feature.

Additional people can be linked from any CRM client contact to a dossier’s **People and other parties** section. Their relationship to that dossier is described by an instance-wide customizable role and optional dossier-specific notes. Administrators manage the available roles under **Settings → Dossier party roles**. Run migration `031_dossier_parties.sql` through `npm run db:migrate` before using this feature.

## Kamer van Koophandel lookup

Company client forms can search the official KvK Handelsregister by company name or eight-digit KvK number. Choosing a result imports the registered name, visiting address, KvK number, RSIN, legal form, trade names, SBI activities and non-mailing indicator. The API key remains on the Themis server and is never returned to the browser. Natural-person clients do not expose this lookup.

Request an API subscription and key through the [official KvK Developer Portal](https://developers.kvk.nl/nl/apis), then configure:

```dotenv
KVK_API_KEY=your-production-api-key
KVK_API_ENVIRONMENT=production
KVK_API_TIMEOUT_SECONDS=10
```

For the official fictitious-data test environment, set `KVK_API_ENVIRONMENT=test` and use KvK’s published test key. Run `npm run db:migrate` to apply `038_kvk_company_lookup.sql`, then restart Themis. Each KvK number can be linked to only one client within an instance.

Every dossier has a separate **Tasks** tab. Checklist tasks support optional notes, an active instance user as assignee, priority, due date, completion and reopening. Completed tasks retain who completed them and when. Run migration `032_dossier_tasks.sql` through `npm run db:migrate` before using this feature.

The **Budget** tab combines a dossier-wide financial ceiling and planned billable hours with an hourly rate and planned/actual non-time cost lines. Billable time registrations are costed live at the dossier rate, while the dashboard shows total actual cost, remaining budget and overrun indicators. Budget data is also available in the customizable report builder. Run migration `034_dossier_budgets.sql` through `npm run db:migrate` before using this feature.

The client card and each dossier’s **Commercial** tab provide agreed hourly rates, quotes, invoices and transactions. Client rates appear as inherited defaults inside linked dossiers; dossier-specific rates can override those defaults. Quotes and invoices receive instance-scoped yearly numbers, preserve line quantities/prices/tax snapshots, and accepted quotes can be converted to draft invoices. Payments, credits and refunds calculate each invoice’s paid and outstanding balance, while expenses can be recorded without an invoice. All four record types are available in the report builder. Run migration `035_commercial_documents.sql` through `npm run db:migrate` before using this feature.

## Instances

Migration `019_instances.sql` places all existing data and users in the automatically created `DEFAULT` instance. Users always sign in to `DEFAULT`, then select any other assigned instance from the top bar. An instance administrator can create instances and manage memberships under **Settings → Instances**. Roles are membership-specific, so the same user may be an administrator in one instance and a regular user in another. All instances share the same MySQL/MariaDB database while their clients, dossiers, files, mail, templates, categories, time entries, ACL and ITSM data remain separated.

