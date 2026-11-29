# MeshCore production preparation — W8FY

Prepared for review; no hosted service, real mailbox, live database, migration or deployment has been configured by this package.

Use the [isolated cPanel staging runbook](STAGING.md) for hosted acceptance with synthetic data. Reserve the original export initialization below for an approved production cutover or an offline migration rehearsal in a disposable local directory.

## Confirmed owner and original data

The new workshop has exactly one owner: **ka8zge@w8fy.org**. Mailbox control is verified by an eight-digit, single-use email code. Codes expire after ten minutes and five incorrect attempts; server-side sessions expire after one hour and survive process restarts. Logout revokes the current session. Review accounts and their cookies cannot sign in to the production service. SMTP codes and mailbox passwords must never appear in logs, source, exported data or browser storage.

The existing site’s authenticated export from 28 November 2026 contains 33 baseline records and 33 corresponding history entries. The export contains no later revisions or embedded photos. Initialization keeps the exact source bytes and checksum in the private SQLite file. The owner can download them under **Access & history** or at `/meshcore/api/source.json`. Check the existing site’s attachments and library for separately stored originals before cutover.

Reviewed export SHA256:

`a49cecad2c2d0d95af177f37726ecf2bf03c9f97acc471fe5960652aeb4b20c6`

Initialization copies the radio and solar-panel SKU/supplier/link into the six-node plan. The active battery and omitted cutoff follow the owner's newer instructions. Other original proposals, notes, RF evidence, questions and initial history remain intact in the original source archive. They are not falsely assigned to an individual node or marked as completed. An export with later revisions or a different baseline is rejected for manual mapping. Current project edits, images and revisions continue using the tracker schema; the original archive is independently retained.

## Hosting and paths

Use the existing W8FY Node 24/cPanel capability, subject to the hosting administrator confirming routing, private persistent disk, backups and SMTP. This is a separate service from Swap Shop; do not reuse or change its database, administrator list or sessions. The current repository supplies shared pinned `sharp` and `nodemailer` dependencies via the sibling `swap-shop/package.json`. Preserve that sibling relationship when packaging, or separately package those exact pinned dependencies before hosting.

Suggested private application layout, pending host confirmation:

- `/home/vwarc/meshcore/`: MeshCore source, outside public_html.
- `/home/vwarc/swap-shop/`: existing dependency package and installed dependencies; no changes to that service.
- `/home/vwarc/meshcore-private/project.sqlite`: new authoritative database only after approved cutover.
- `/home/vwarc/meshcore-private/backups/`: verified SQLite backups.
- A private Hugo draft build containing `/meshcore/index.html` and `/_meshcore-shell.html`. Keep the current W8FY layout and menu. Avoid enabling all unrelated drafts in a production frontend build.

For Passenger, use `app.cjs`, Node 24.15+ and application URL `/meshcore`. Set the build path to the approved private Hugo output. Use `/meshcore/admin` on the host and `/admin` for the local review. Ask the host to verify that full `/meshcore/...` request paths and the public Host header reach Node. The service handles the MeshCore mount while the main W8FY site continues serving the shared CSS, logo, menu destinations, and footer links. Keep the internal shell and private Hugo build outside the FTP document root.

By default, the tracker remains private and accessible only to the owner, preserving the existing audience. No public access or extra viewer account is enabled by this package. Adding a public read-only snapshot later requires an approved sharing decision and separate acceptance checks.

The service binds to loopback outside Passenger. Use HTTPS at the frontend. Configure the proxy to bypass caching for `/meshcore/api/`, `/meshcore/admin`, `/meshcore/sign-in/` and `/meshcore/tracker/`. Do not trust arbitrary forwarding headers. Rate limits use the actual socket peer; if Passenger shares one peer, limits apply collectively. Use a single MeshCore application worker until cross-worker image-resource limits are implemented and hosted behavior verified.

## Private environment configuration

Set these in cPanel or an environment file outside the repository and all web roots. Do not paste secrets into chat.

| Variable | Value |
| --- | --- |
| MESHCORE_OWNER_EMAIL | ka8zge@w8fy.org (other owners are rejected) |
| MESHCORE_ORIGIN | Actual HTTPS origin, e.g. https://w8fy.org; use an isolated HTTPS staging origin first |
| MESHCORE_DB | Absolute private database path |
| MESHCORE_BUILT_SITE | Absolute path to the approved private Hugo build |
| MESHCORE_AUTH_KEY | Unique random 32-byte secret encoded as 64 hex characters |
| SMTP_HOST | Actual secure outgoing mail host confirmed in cPanel |
| SMTP_PORT | 465 (implicit TLS) or 587 (STARTTLS required) |
| SMTP_USER | Approved sending mailbox; do not change the owner email to match it |
| SMTP_PASS | Sending mailbox secret, entered on the host only |
| SMTP_FROM | Verified sender address |

Generate the auth secret locally on the server and enter it privately. Leave PORT unset in Passenger. Changing the owner secret invalidates existing sessions. There is no default password, owner registration or fallback to local-review authentication. Missing configuration, HTTP origins and uninitialized/corrupt databases prevent service startup.

## Controlled initialization and backups

After cutover approval, create the private database directory (permissions 700) and retain the original export outside the repository (permissions 600). The initializer never overwrites an existing database. Use the separate staging initializer for hosted testing.

```sh
node meshcore/production-cli.mjs initialize /PRIVATE/PATH/project.sqlite /PRIVATE/PATH/meshcore-project-handoff-original.json a49cecad2c2d0d95af177f37726ecf2bf03c9f97acc471fe5960652aeb4b20c6
node meshcore/production-cli.mjs backup /PRIVATE/PATH/project.sqlite
```

The exact source bytes and hash are kept inside SQLite along with project records, photos and audit history. Database backups therefore include them all. A backup is integrity-checked and opened as a project before reporting success. Store regular copies off-host securely; backup files also contain sensitive authentication state and require private handling. No destructive retention policy is installed by this package.

The workshop JSON export/restore handles current records, media and project history. For the original archive, download the source JSON separately or use the complete SQLite backup. A workshop JSON restore retains the original source archive in the target database. For a complete SQLite restore, stop the isolated staging service and follow the host’s SQLite restore procedure using a verified backup and a distinct private database path. Reopen the backup, verify the original download and photo retrieval, and sign in with the approved owner before accepting the restored service.

Before cutover, re-export the old site, compare its checksum and review any changes. Back up and reconcile all originals, establish the W8FY store as the single writer, and retain the old site as an archive. Do not allow two unsynchronized editable live copies. This package does not change the old site or implement live synchronization with it.

## Verification completed and remaining

Local automated checks cover initialization/archive preservation, refusal to overwrite a database, backup reopening, fixed-battery/runtime and purchasing behavior, node/media isolation, revision conflicts, restore, production configuration, secure-cookie attributes, one-time code use/expiry/attempt limits, session persistence/expiry/logout, unauthorized requests, review-login rejection, cross-origin rejection, owner-only source download, SMTP failure handling and persistent rate limits. Test email delivery is mocked: no real codes were sent.

Before release, verify actual SMTP delivery to ka8zge@w8fy.org, HTTPS secure-cookie behavior, Passenger routing/Host/headers and permissions, scheduled backups and full isolated restore, real phone and second-device edits, invalid/oversized photos and resource use, a signed-in non-owner, and the external map through the target host. Confirm the owner can download the old archive. Do not remove the page's draft flag, push main, change FTP deployment, or deploy until the owner approves the reviewed result.
