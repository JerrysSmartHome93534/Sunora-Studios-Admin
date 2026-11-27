# UPGRADING -- taking template fixes into a site, and releasing the template

Every site repo is a clone of the template repo (`tools/new-site.mjs` clones at a release tag and names the remote
`template`). A template release is a git tag `vX.Y.Z`; a site takes it with an ordinary merge. Git keeps the site's
own changes, brings in the template's, and stops only where both changed the same lines.

## Take a template release (in a site repo)
```bash
git fetch template --tags
git log --oneline HEAD..v1.1.0          # what is coming
less CHANGELOG.md                       # after the merge, read the new release's "Upgrade notes"
git checkout -b upgrade/tpl-v1.1.0
git merge v1.1.0                        # resolve any conflicts, keeping the site's intent
npm install && node tools/config-apply.mjs --config ../site.config.jsonc
npm test && npm run check && npm run build && npm run deps:gate
```
Then:
1. Do whatever the release's **Upgrade notes** say (new config keys, new migrations, secrets).
2. Set `"template": { "version": "1.1.0" }` in `../site.config.jsonc` and the version in `../.claude/.tpl_version`.
   The admin About panel then shows "Template v1.1.0".
3. Run the site locally (`tools/dev-up.sh`) and the browser suites, then merge `upgrade/tpl-v1.1.0` into `main`.
4. New migrations go to the remote database the usual way: backup first (`tools/backup-d1.sh`), then
   `wrangler d1 migrations apply --remote`. `deploy.sh` refuses while any are pending.

Skipping releases is fine: merging `v1.3.0` straight from `v1.0.0` brings everything in between. Read each skipped
release's notes.

### Conflicts
- **`package.json` / `package-lock.json`:** take the template's versions unless the site pinned something on purpose,
  then `npm install` to rebuild the lockfile.
- **`messages/*.json`:** keep both sides' keys; then `node tools/i18n-add.mjs` with an empty file to recompile.
- **Generated files** (`workers/admin/wrangler.jsonc`, `apps/site/wrangler.jsonc`, `docs/SCHEMA.md`): take either
  side, then re-run `config-apply` / `npm run schema:doc`.
- **Code the site changed:** read both sides; keep the site's behaviour and the template's fix. If the template fix
  can't apply to the site's version, note it in the site's commit.

### What the merge does not carry
Only `01_git_repo/` is in git (the rules in `standards/` included). Files in the site folder around it (`CLAUDE.md`,
`site.config.jsonc` comments, `07_testing/`, brand notes) are not merged. When a release's notes list changes to those, copy them by hand from the
template folder.

### Where the template lives
The `template` remote points at the template repo's path on JDEV
(`/srv/shared/01_Projects/03_Websites/_tpl_admin/01_git_repo`). If the template moves (for example to Gitea), point
each site at it with `git remote set-url template <new url>`.

## Deploy a site from GitHub
With the repo's Actions secret `CLOUDFLARE_API_TOKEN` (Workers Scripts Edit, D1 Edit, Account Settings Read; zone:
Workers Routes Edit, DNS Edit, Zone Read) and variable `CLOUDFLARE_ACCOUNT_ID`: Actions → **deploy** → Run workflow,
with the site's config and state paths. It runs `tools/deploy-ci.sh`, the same gates on JDEV:
`CLOUDFLARE_API_TOKEN=… CLOUDFLARE_ACCOUNT_ID=… tools/deploy-ci.sh <config> <state>`. A failed health check stops it;
roll back with `npx wrangler rollback`. The D1 restore point is printed in the job summary.

## Release the template (in `_tpl_admin/01_git_repo`)
1. Finish and verify the change on a branch: `npm test && npm run check && npm run build`, browser suites.
2. `npm run version:set -- X.Y.Z --config config/demo.site.config.jsonc --demo`; set `template.version` to `X.Y.Z` in both
   `config/demo.site.config.jsonc` and `../site.config.jsonc`, and in `../.claude/.tpl_version`.
3. Add a `CHANGELOG.md` entry: what changed, and **Upgrade notes** for sites (config keys, migrations, secrets,
   files outside the repo that changed). Write a note even when nothing is needed ("No action needed").
4. Commit, merge to `main`, then tag: `git tag -a vX.Y.Z -m "_tpl_admin X.Y.Z"`. Tags are never moved or deleted.
5. Sites take it with the steps above, when each site is ready.
6. GitHub copy (private `JR91387/website_admin_module_template`, snapshot only), on Jerry's word: clone its `main` into a
   scratch folder, replace the tree with `git archive vX.Y.Z` (keep `LICENSE`, `PRIVACY.md`, `THIRD_PARTY_NOTICES.md` and
   the README banner), one commit, `/github-approve-push`, normal push (never force).

### Rules that keep merges easy for every site
- Migrations: template `0001`–`0999`, sites `1000+` (`docs/ADAPTING.md` §3). Never edit a released migration.
- New config keys are optional with a default (`packages/core/src/config.ts`), so a site's existing config keeps
  loading after the merge. A key that must be filled is called out in the Upgrade notes.
- Renaming or moving files breaks sites that changed them; prefer adding over moving, and list any move in the notes.

Versions: `MAJOR.MINOR.PATCH`. PATCH = fixes, no action for sites. MINOR = new features or config keys, sites may need
small steps. MAJOR = a change sites must work through (listed in full in the notes).
