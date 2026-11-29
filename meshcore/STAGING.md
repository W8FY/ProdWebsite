# MeshCore on Stablepoint cPanel

The working staging hostname is `meshcore-stage.w8fy.org`. The instructions below cover new installations and maintenance of that separate application. See the [repository setup guide](../docs/meshcore-cpanel-setup.txt) for the working layout and access checks. The local bundles contain source, public styling assets, and locked dependency manifests. They contain no credentials, databases, original export, or production records.

## Hosting inventory and checks

The repository records Stablepoint cPanel, the home directory `/home/vwarc`, and Passenger running Swap Shop at `https://w8fy.org/swap-api`. The Swap Shop runbook records outbound mail at `mail.w8fy.org:465`. Confirm the current account home, an available Node 24.15+ release, the approved staging domain and DNS target, and the selected sender’s SMTP settings in the panel. Production Hugo uploads target `/public_html/` and allow deletions there. Give staging a document root outside that FTP tree. If Stablepoint restricts the root to `public_html`, request a separate cPanel account or a supported document root outside that tree before proceeding. Keep existing DNS records, website files, mailbox settings, the Swap Shop app, and its cron job intact.

## Domain and files

1. In **Domains → Create a New Domain**, enter the approved hostname, uncheck **Share document root**, and use `meshcore-stage-web` relative to `/home/vwarc`. Confirm the resulting path is `/home/vwarc/meshcore-stage-web`. If DNS is external, add only the staging host record using the target confirmed by Stablepoint. In **SSL/TLS Status**, verify a trusted certificate covers the staging hostname. Enable **Force HTTPS Redirect** for this hostname only, or ask Stablepoint to configure it if the control is unavailable.
2. In **File Manager**, create `/home/vwarc/meshcore-stage` and `/home/vwarc/meshcore-stage-data`. Set both to mode `0700` and retain the data directory outside the app and every document root. Extract `meshcore-staging-private.zip` inside `/home/vwarc/meshcore-stage`, which must then contain `meshcore/`, `swap-shop/`, and `hugo/`. The `swap-shop/` folder in this bundle contains only dependency manifests and is separate from the live Swap Shop. Extract `meshcore-staging-web.zip` in the staging document root. It contains only shared appearance assets, a staging landing link, and a robots file. The overview and workshop shell stay in the private Hugo directory.

## Node app and private settings

In **Software → Setup Node.js App → Create Application**, use the following. If saving the app starts Passenger automatically, its startup will fail closed until the private settings, dependencies, and staging database are in place.

| cPanel field | Value |
|---|---|
| Node.js version | 24.x, at least 24.15 |
| Application mode | Production, for Passenger. MeshCore mode is set separately below. |
| Application root | `meshcore-stage/meshcore` |
| Application URL | Approved staging hostname, path `/meshcore` |
| Application startup file | `app.cjs` |
| Passenger log file, if offered | `/home/vwarc/meshcore-stage-data/passenger.log` |

Set these on the new application only. Leave `PORT` unset.

| Environment variable | Value |
|---|---|
| `MESHCORE_MODE` | `staging` |
| `MESHCORE_OWNER_EMAIL` | `ka8zge@w8fy.org` |
| `MESHCORE_ORIGIN` | `https://meshcore-stage.w8fy.org` with no path or trailing slash. |
| `MESHCORE_PUBLIC_TRACKER` | `true` for the approved staging public tracker. See [PUBLIC-VIEW.md](PUBLIC-VIEW.md) for approval and access checks. |
| `MESHCORE_DB` | `/home/vwarc/meshcore-stage-data/staging.sqlite` |
| `MESHCORE_BUILT_SITE` | `/home/vwarc/meshcore-stage/hugo` |
| `MESHCORE_AUTH_KEY` | Generate privately in the activated cPanel Terminal with `node -p "require('node:crypto').randomBytes(32).toString('hex')"`. Enter the 64 hex characters in cPanel. |
| `SMTP_HOST`, `SMTP_PORT` | In **Email Accounts → Connect Devices** for the staging sender, read the secure outgoing settings. `mail.w8fy.org` and `465` are recorded for Swap Shop and can be used here if confirmed for the staging sender. The app also supports port `587` with required STARTTLS. |
| `SMTP_USER`, `SMTP_FROM` | Full address of the dedicated or separately authorized staging sender. Use the same address for both unless the provider authorizes a different From address. The owner address is the delivery recipient. |
| `SMTP_PASS` | Staging sender’s mailbox password or provider-issued SMTP secret. Enter it privately on the host. |

Use a unique staging authentication key and a staging sender credential. Keep secrets and one-time codes out of chat, source, command arguments, screenshots, and web files.

In **Terminal**, run the activation command shown on this new Node app’s page. Use its actual path, which cPanel supplies. Then run:

```sh
umask 077
cd /home/vwarc/meshcore-stage
node --version
npm ci --omit=dev --prefix /home/vwarc/meshcore-stage/swap-shop
cd /home/vwarc/meshcore-stage/swap-shop
node -e "require('node:sqlite'); require('sharp'); require('nodemailer'); console.log('Dependencies ready')"
cd /home/vwarc/meshcore-stage
node meshcore/production-cli.mjs initialize-staging /home/vwarc/meshcore-stage-data/staging.sqlite
node meshcore/production-cli.mjs backup-staging /home/vwarc/meshcore-stage-data/staging.sqlite
```

Initialization seeds six synthetic node records. It needs no original export and refuses to overwrite a file. Staging rejects the production SQLite database and restores only staging-marked JSON exports. Backups go to `/home/vwarc/meshcore-stage-data/backups/`. Use the same staging database path on restart.

Ask Stablepoint to confirm that Passenger passes the full `/meshcore/...` request path and original Host header, that protected routes bypass proxy caching, and that this app runs with one worker. Confirm request limits for individual images up to 5 MiB and restore files up to 72 MiB. Shared proxy peers may share email rate limits. Use **Restart** on the staging application only. The menu and footer render on staging. Unrelated W8FY pages aren't mirrored to this host.

## Hosted acceptance

1. Open `https://<staging-host>/meshcore/` and confirm the page and its styling load. Confirm HTTP redirects to HTTPS, `/_meshcore-shell.html` is inaccessible, and a private window opening `/meshcore/admin` reaches sign-in. Signed-out requests for project data, private photo files, and exports should receive HTTP 401.
2. Request one code for `ka8zge@w8fy.org`. Check inbox, spam and cPanel mail delivery records if delayed. Enter the code yourself in the browser. Confirm it works once. Confirm the session cookie in browser DevTools has `Secure`, `HttpOnly`, `SameSite=Strict`, `Path=/`, and no Domain attribute. Do not record the cookie value. Verify logout and session expiry deny subsequent private requests. A separate, unapproved address should receive no code and acquire no editing access.
3. In N01, use synthetic measurements of 50 mA and 80% usable, and verify 48 hours and 2 days. Upload a non-sensitive build photo and a placement photo. On a second device, sign in, verify both persist with captions, and confirm N02 has no photos. Exercise download, enlargement, removal, and a rejected oversized or invalid image. Confirm private photo URLs fail when signed out.
4. Export a staging JSON backup, make another synthetic edit, and restore the export. Confirm the prior values and images return and a pre-restore SQLite backup appears. Use **Cron Jobs** to schedule the staging backup command with the staging app’s actual Node activation command. Verify a scheduled backup exists and restore a copy to a distinct private staging file during an approved test window. Reopen it and check photos, revisions, and sign-in before relying on the backup.
5. On a physical phone, open the W8FY menu and tracker, use the photo picker, and check the form and galleries for horizontal overflow. On the overview, pan and zoom the FWA Mesh iframe, then test **Open full map**. If framing or live data fails, record the browser error and confirm the external link still works.

Share only the staging URL and non-secret test results when it is ready for verification.
