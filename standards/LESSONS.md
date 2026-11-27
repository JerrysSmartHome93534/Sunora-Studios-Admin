# LESSONS -- mistakes already paid for; do not repeat

| Lesson | What happened | Template answer |
|---|---|---|
| One home for site facts | Armando listed its sites in 5 files; they drifted (`analytics.ts` still had 'portfolio') | `site.config.jsonc` |
| Register domains on day one | NB `.org` never redirected, got indexed; NB dev hosts did not resolve for weeks | `domains` + resolve check in deploy |
| One packager | NB had two packagers that had to stay identical | One build + one deploy script |
| No hand-publishing | NB `www` needed a click; `main` merged but not live | CI deploys after green tests |
| Backups find their own tables | NB backup with a hard-coded table list captured nothing new for three checkpoints | Back up from `sqlite_master` |
| Choose email early | NB admin alerts were never sent | `email.provider` decided at setup; outbox until then |
| Admin MFA | NB v4 never had it | Access in front by default |
| Tests vs Access | NB browser tests broke the day Access went on | Service token set up with Access |
| Free limits are shared | 2026-09-17: one backfill + table rebuild blocked D1 writes account-wide until 00:00 UTC | `cf-free-budget` gate, per-writer meters |
| 5 crons per account | NB needed several schedules | One cron, dispatch by hour |
| Label sample screens | NB `supabase` and `email` sections stayed sample-only, unmarked at first | `SampleZone` banner, `data` flag per section |
| Public exposure by bypass | Armando's `/public` Access bypass was too wide | Bypass only `/public/health` |
| Domain moves at go-live | Armando deploy detached domains it should not have | Detach only from the holding Worker, with rollback |
| Release log noise | NB packaging check wrote a release row every run | Only the deploy writes `release` |
| Pin toolchain majors | NB Dependabot proposed a TypeScript major SvelteKit rejected | Pin; group updates |
