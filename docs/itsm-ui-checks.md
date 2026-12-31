# ITSM UI checks

The December 2026 control audit compares Themis ITSM with the local original in `../ITSM/secure`, including `include/style.css`, `nav`, module menus, card forms, settings and asset editors.

Themis keeps the original module names, blue navigation buttons, colored icon rail, dashboard cards and counters, tables, preview panels and card tabs. Its page navigation uses buttons and retained DOM nodes so open cards can preserve drafts.

| Area | Behavior covered |
| --- | --- |
| Shared controls | Consistent normal, primary, danger, close, selected, disabled and focus styles; explicit button types; bounded vector icons |
| Navigation | Same-window return to Themis; module menus and list views; keyboard-accessible tabs; nested editors return to their parent; open drafts are never evicted by a tab limit |
| Dashboard | Each counter retains its incident line, change phase/type or UBM layer and ownership filter |
| Record forms | Create/save/cancel all nine record types; Enter saves; empty required fields do not prevent cancel; preserve hidden metadata and parent links |
| Incident actions | Escalate, de-escalate, promote to major, link cards, and create a derived change or problem |
| Change actions | Approve/reject requests, select simple/extended types, and create activities with inherited client/contact/dossier and parent |
| Event and UBM actions | Event acknowledgement/closure, source-linked incident creation, next-layer UBM drafts and derived changes |
| Comments and links | Empty-input feedback, add/edit/delete actions, retry after failures, active-tab retention, and preservation of unsaved task fields |
| Caller card | Change client/person after opening; automatic natural-person contact; caller-specific drafts without leaking the previous caller into sidebar creation |
| Supporting data | Company/person cards, contacts, operator/group membership tabs, portal access on natural-person clients, and read-only operator/group forms for non-administrators |
| Settings | All settings screens and configuration editors; category/subcategory and template/activity navigation; preservation of metadata and table filters; protection against overlapping renders |
| API tokens and mail actions | One-time token result, revoke/retry, manual mail-rule retries and IMAP-import button recovery |
| Asset Management | Type selection, custom-field saves, configuration and connection lists, asset editor tabs, configuration creation/join/removal and source-prefilled connection creation |
| Live refresh | Update record details and related lists while preserving named task fields, unsubmitted comments, open tabs and the selected ticket panel; defer detail replacement during comment editing or pending file selection |
| Layout | Fixed shell with content scrolling; desktop and narrow-window bounds; no oversized icons or shrinking sidebar buttons |

## Running the checks

```sh
npm test
npm run test:itsm-ui
```

`scripts/test-itsm-ui.cjs` runs real Chromium DOM interactions, computed-style checks, keyboard input, HTTP requests, failure/retry cases and server-sent events against isolated fixtures. It uses the repository's Electron dependency and requires no extra browser download. Its output includes the screenshot directory under the system temporary directory.

`apps/server/test/itsm-workflows.test.js` drives the actual Fastify routes with a mock database. It covers instance-scoped source links, event conversion, parent validation, change rejection, event closure, knowledge deletion and transactional asset-configuration membership updates, including SQL placeholder counts.

These checks do not contact a production database or external IMAP/SMTP server. They verify the implemented controls and route contracts; they are not a claim of exhaustive parity with every behavior of the original PHP application or every production data combination. Real mail delivery and database integration should also be checked against a staging installation.

The UI changes require a server restart and an ITSM page reload. No additional database migration is introduced by this audit.
