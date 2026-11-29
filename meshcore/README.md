# W8FY MeshCore local review

Revision 0.8 of the handoff drives the overview, six-node tracker and owner workshop. The normal W8FY Hugo build links from the homepage and main menu to the hosted MeshCore overview, which links to the public tracker. The MeshCore overview and workshop shell remain drafts for the private staging build. The Node application is deployed separately from Hugo.

## Run the review

Use Node 24, Hugo and the dependencies already locked in `swap-shop/package-lock.json`.

```powershell
npm --prefix swap-shop ci
$build = Join-Path ([IO.Path]::GetTempPath()) 'w8fy-meshcore-hugo-review'
hugo --buildDrafts --destination "$build" --baseURL http://127.0.0.1:4178/
node meshcore/preview.mjs "$build" 4178
node --test meshcore/tests/workshop.test.mjs
```

To run the isolated desktop and phone-viewport browser checks, set `HUGO_PREVIEW_DIR` to the Hugo draft build and run `node meshcore/tests/browser.mjs`. Use Playwright Chromium or set `MESHCORE_CHROMIUM` to a compatible Chromium executable. To include the Bootstrap layout and mobile collapse checks while offline, point `MESHCORE_BOOTSTRAP_CSS` to a local copy of the stylesheet pinned in the W8FY headers. The tests verify its integrity. The browser checks exercise the iframe markup and responsive sizing. They do not contact the map provider.

The running server prints the local home URL and the path to its generated review sign-in details. Open the [local MeshCore overview](http://127.0.0.1:4178/meshcore/) for the draft. Use `review-owner` at [the owner page](http://127.0.0.1:4178/admin), and `review-visitor` at [the read-only tracker](http://127.0.0.1:4178/meshcore/tracker/). Fixture sessions expire in 30 minutes. Pass the printed review data directory to retain the same test records and sign-in details when restarting, as in `node meshcore/preview.mjs "$build" 4178 "$fixtureDirectory"`.

The review listener binds to loopback. It uses a dedicated SQLite fixture outside the served site. Every saved change advances the revision and retains the previous record state. Pictures and the records that reference them are committed in the same transaction. The JSON export keeps originals and revision history. A restore validates the backup, makes a separate SQLite backup of the current fixture, and clears restored visitor approvals. The importer supports this workspace's backup format.

Review photo limits are 5 MiB and 32 megapixels per original, 10 active photos per node and gallery, and 30 MiB across current and recoverable photos. Restore requests accept JSON up to 72 MiB. Derivatives omit source container metadata. Originals, names, uploader information and other private metadata require owner authorization. Review the visible scene and caption before approving a picture.

## Production preparation

See [PRODUCTION.md](PRODUCTION.md) for the prepared owner-only service, source-archive preservation, initialization and backup commands, cPanel routing, private configuration and pending hosted checks. The sole approved new owner is **ka8zge@w8fy.org**. Nothing in this package deploys or migrates automatically.

The 28 November 2026 original export contains 33 baseline records and their original history. Local migration checks use this file only in isolated temporary databases. Set `MESHCORE_TEST_ORIGINAL` to its absolute private path and run `node --test --test-isolation=none meshcore/tests/production.test.mjs meshcore/tests/workshop.test.mjs`. The browser suite also exercises the production email-code screen with mocked delivery when that variable is set.

Keep both MeshCore Hugo pages as drafts when reviewing the public tracker links. The existing FTP workflow deploys on a push to `main`. Review the feature branch in a pull request before merging.
