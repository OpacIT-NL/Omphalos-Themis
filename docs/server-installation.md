# Themis server installation

The release archive contains the complete server application and its production Node.js dependencies. Install Node.js 22.13 or newer and MySQL 8.0 or MariaDB 10.6 or newer on the server.

1. Extract the archive and enter its directory.
2. Copy `.env.example` to `.env` and configure the database, TLS and mail settings.
3. Generate `DOMINO_MASTER_KEY` with `npm run key:generate` and store it in `.env`.
4. Create the configured database, then run `npm run db:migrate`.
5. Create the first administrator with `npm run admin:create`.
6. Start the service with `node server.js`.

The first account is added to the built-in `DEFAULT` instance. Additional instances and cross-instance user memberships are managed after sign-in under **Settings → Instances**. Every login begins in `DEFAULT`; assigned instances can then be selected from the top bar.

Run Themis under a dedicated operating-system account and a service manager such as systemd. Keep `.env`, TLS keys and database backups outside source control. For production, use native HTTPS or an explicitly trusted HTTPS reverse proxy as described in `README.md`.

# Optional document-to-PDF conversion

Install LibreOffice on the server to enable **Convert to PDF** for Word, spreadsheet and presentation dossier files:

```sh
sudo apt install libreoffice
```

Themis invokes `libreoffice` from `PATH` without a shell. If it is installed elsewhere, configure its exact executable and restart Themis:

```dotenv
DOCUMENT_PDF_CONVERTER_PATH=/usr/bin/libreoffice
DOCUMENT_PDF_CONVERSION_TIMEOUT_SECONDS=120
```

Document-template variables require no extra server service. Run `npm run db:migrate` to apply migration `037_document_template_variables.sql`. Administrators can then download the packaged OnlyOffice plugin and export a template-specific variable catalog from **Settings → Templates**.

# Optional KvK Handelsregister lookup

Set `KVK_API_KEY` to a key from the official KvK Developer Portal to enable company lookup in CRM client forms. `KVK_API_ENVIRONMENT` accepts `production` (the default) or `test`; `KVK_API_TIMEOUT_SECONDS` defaults to 10. The key is used only by the Node.js server. Apply migration `038_kvk_company_lookup.sql` with `npm run db:migrate` and restart the service.

