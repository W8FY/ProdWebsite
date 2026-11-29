# Public progress viewing

The owner has requested anonymous read-only node progress and owner-only editing.

Public viewing is off by default. Set `MESHCORE_PUBLIC_TRACKER` to the exact value
`true` on the MeshCore staging application to enable it after installing this
update. Keep the existing database, authentication key, owner email and SMTP
settings. No data migration or database initialization is needed.

With this enabled, `/meshcore/tracker/` and `/meshcore/api/visitor` allow signed-out
visitors. Only approved status, checklist completion counts, runtime measurements
and approved gallery derivatives are returned. Locations, serial numbers, notes,
private photos, original images, purchasing, history, exports and the original
source archive remain owner-only. All mutations still require the existing owner
session and same-origin checks. The owner remains ka8zge@w8fy.org.

In the owner workshop, select a node and use **Access & history** to approve its
saved status/progress and runtime. Pictures retain their individual approval
controls. Changes to status or checklist progress clear status/progress approval;
approve again after reviewing the edit. Measurements retain the existing runtime
approval behavior. Nodes with no approval show a pending-approval message.

Deployment from Visual Studio Code:

1. Review and apply the supplied patch against the current project; preserve
   unrelated local changes. Run `node --test meshcore/tests/public-tracker.test.mjs
   meshcore/tests/workshop.test.mjs meshcore/tests/production.test.mjs`.
2. Back up the current staging application files. Upload only the changed runtime
   files to `/home/vwarc/meshcore-stage/meshcore`: `server.mjs`, `production.mjs`,
   `project.mjs`, `records.mjs`, and `web/workshop.mjs`. Retain the existing startup
   file, dependencies, database and private environment values.
3. Add `MESHCORE_PUBLIC_TRACKER=true` to the staging application's environment,
   save, and restart only MeshCore staging.
4. The owner reviews and approves the desired sample status, progress, runtime and
   photos. In a private browser window, verify all six node selectors, approved
   progress, approved photos, and the owner sign-in link. Private and unapproved
   fields must not appear. Confirm the owner can edit and that signing out returns
   to the tracker without granting editing rights.
5. Verify anonymous requests to the project, history, export, source, upload and
   restore routes remain denied; original and unapproved media remain unavailable.
   Never include secret values, cookies, codes or session-bearing URLs in output.

Rollback: set `MESHCORE_PUBLIC_TRACKER=false`, save and restart MeshCore staging.
Do not change the live W8FY website, Swap Shop, main branch or homepage link as
part of this staging update.

Local verification: 8 tests passed, 0 failed. Four existing original-export tests
were skipped because no original export was supplied to this test run. The new
public/private route tests ran in both modes and verified the access boundaries.
Hosted checks must still be completed after deployment.
