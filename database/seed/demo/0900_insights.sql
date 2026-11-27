-- Demo insights: 60 days of traffic (analytics_daily) and 30 days of page speed and breakdowns (visit_daily_*) for the
-- two demo sites, plus assistant tool calls (mcp_tool_call), job runs, releases, nightly table snapshots, purge jobs and
-- audit entries, so every dashboard chart has something to draw. Needs 0000_site_catalog.sql first.
-- Dates are relative to the day it is applied (date('now', ...)); every number is plain arithmetic on the day index, so two
-- runs on the same day give identical rows. Safe to re-run: INSERT OR IGNORE on primary keys / fixed keys.
-- Deliberately left out: day 12 ago in analytics_daily, so the Data health "rollup gaps" list has one entry.

-- ---- traffic: 2 sites x 4 pages x 4 referrers x 59 days (day 12 skipped); the last 30 days run about a third higher than the 30 before ----
WITH RECURSIVE d(i) AS (SELECT 0 UNION ALL SELECT i + 1 FROM d WHERE i < 59),
  s(site, sw) AS (VALUES ('main', 10), ('talent', 6)),
  p(path, pw) AS (VALUES ('/', 10), ('/about/', 4), ('/portfolio/', 6), ('/contact/', 3)),
  r(ref, rw) AS (VALUES ('', 5), ('google.com', 8), ('instagram.com', 4), ('main.localhost', 2)),
  x AS (
    SELECT date('now', '-' || d.i || ' day') AS day, d.i AS i, s.site AS site, s.sw AS sw, p.path AS path, p.pw AS pw, r.ref AS ref, r.rw AS rw
    FROM d, s, p, r WHERE d.i <> 12
  ),
  v AS (
    SELECT day, site, path, ref,
      MAX(1, (sw * pw * rw / 12 + ((i * 7 + sw * 3 + pw * 5 + rw * 11) % 9))
             * (CASE WHEN strftime('%w', day) IN ('0', '6') THEN 2 ELSE 3 END)
             * (CASE WHEN i < 30 THEN 4 ELSE 3 END) / 9) AS views
    FROM x
  )
INSERT OR IGNORE INTO analytics_daily (date, site_code, path, referer_host, views, visits)
SELECT day, site, path, ref, views, MAX(1, views * 3 / 4) FROM v;

-- ---- page speed: p75 per day, complete days only (1..30 days ago) ----
WITH RECURSIVE d(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM d WHERE i < 30),
  s(site, sw) AS (VALUES ('main', 10), ('talent', 6))
INSERT OR IGNORE INTO visit_daily_vitals (date, site_code, views, lcp_p75_ms, inp_p75_ms, cls_p75, fcp_p75_ms, ttfb_p75_ms)
SELECT date('now', '-' || d.i || ' day'), s.site, 60 + s.sw * 8 + (d.i * 5) % 17,
  2100 + ((d.i * 37 + s.sw * 53) % 1400),
  120 + ((d.i * 11 + s.sw) % 90),
  ROUND(0.05 + ((d.i + s.sw) % 6) * 0.012, 3),
  1300 + ((d.i * 29 + s.sw * 7) % 700),
  380 + ((d.i * 13 + s.sw * 3) % 380)
FROM d, s;

-- ---- breakdowns: device, browser, os, country per day and site ----
WITH RECURSIVE d(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM d WHERE i < 30),
  s(site, sw) AS (VALUES ('main', 10), ('talent', 6)),
  k(dim, val, w) AS (VALUES
    ('device', 'mobile', 6), ('device', 'desktop', 5), ('device', 'tablet', 1),
    ('browser', 'chrome', 6), ('browser', 'safari', 5), ('browser', 'firefox', 2), ('browser', 'edge', 2),
    ('os', 'ios', 5), ('os', 'windows', 4), ('os', 'android', 4), ('os', 'macos', 3), ('os', 'linux', 1),
    ('country', 'united states', 8), ('country', 'mexico', 4), ('country', 'canada', 3), ('country', 'united kingdom', 2), ('country', 'germany', 1), ('country', 'spain', 1))
INSERT OR IGNORE INTO visit_daily_dim (date, site_code, dimension_code, value, views)
SELECT date('now', '-' || d.i || ' day'), s.site, k.dim, k.val, MAX(1, k.w * s.sw / 2 + (d.i * 3 + k.w * 5) % 7)
FROM d, s, k;

-- ---- busiest pages with their own LCP ----
WITH RECURSIVE d(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM d WHERE i < 30),
  s(site, sw) AS (VALUES ('main', 10), ('talent', 6)),
  p(path, pw, lcp) AS (VALUES ('/', 10, 2300), ('/about/', 4, 1900), ('/portfolio/', 6, 3600), ('/contact/', 3, 4300))
INSERT OR IGNORE INTO visit_daily_path_vitals (date, site_code, path, views, lcp_p75_ms)
SELECT date('now', '-' || d.i || ' day'), s.site, p.path, MAX(1, p.pw * s.sw / 3 + (d.i * 5) % 6), p.lcp + (d.i * 41) % 300
FROM d, s, p;

-- ---- assistant tool calls: 30 days, 6 tools; an occasional error / denied call ----
WITH RECURSIVE d(i) AS (SELECT 0 UNION ALL SELECT i + 1 FROM d WHERE i < 29),
  t(ti, tool) AS (VALUES (0, 'search_content'), (1, 'get_page'), (2, 'list_posts'), (3, 'create_draft'), (4, 'update_draft'), (5, 'list_media')),
  c(k) AS (VALUES (0), (1), (2), (3), (4), (5))
INSERT OR IGNORE INTO mcp_tool_call (mcp_tool_call_key, tool_code, actor, status_code, duration_ms, bytes_out, at_utc)
SELECT 90000 + d.i * 100 + t.ti * 10 + c.k, t.tool, 'demo-assistant',
  CASE WHEN (d.i * 5 + t.ti * 3 + c.k) % 23 = 0 THEN 'error' WHEN (d.i + t.ti * 7 + c.k) % 41 = 0 THEN 'denied' ELSE 'ok' END,
  40 + t.ti * 60 + ((d.i * 37 + c.k * 101 + t.ti * 13) % 450) + CASE WHEN c.k = 5 THEN 900 ELSE 0 END,
  500 + t.ti * 300 + (d.i * 17) % 400,
  strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-' || d.i || ' day', '-' || (c.k * 37 + t.ti * 5) || ' minutes')
FROM d, t, c
WHERE c.k < 1 + ((d.i + t.ti) % 5);

-- ---- job runs: the daily jobs for 14 days, one failing analytics pull ----
WITH RECURSIVE d(i) AS (SELECT 0 UNION ALL SELECT i + 1 FROM d WHERE i < 13),
  j(ji, job, rows) AS (VALUES (0, 'analytics_pull', 240), (1, 'visits_rollup', 90), (2, 'table_snapshot', 24), (3, 'purge_retry', 3))
INSERT OR IGNORE INTO job_run (job_run_key, job_code, status_code, rows_written, detail_text, started_at_utc, finished_at_utc)
SELECT 91000 + d.i * 10 + j.ji, j.job,
  CASE WHEN j.job = 'analytics_pull' AND d.i = 4 THEN 'error' WHEN j.job = 'purge_retry' AND d.i % 3 <> 0 THEN 'skipped' ELSE 'ok' END,
  CASE WHEN j.job = 'analytics_pull' AND d.i = 4 THEN 0 WHEN j.job = 'purge_retry' AND d.i % 3 <> 0 THEN 0 ELSE j.rows + (d.i * 7) % 20 END,
  CASE WHEN j.job = 'analytics_pull' AND d.i = 4 THEN 'cloudflare_unavailable' WHEN j.job = 'purge_retry' AND d.i % 3 <> 0 THEN 'nothing pending' ELSE '' END,
  strftime('%Y-%m-%dT03:%M:00.000Z', 'now', '-' || d.i || ' day', '+' || (j.ji * 2) || ' minutes'),
  strftime('%Y-%m-%dT03:%M:00.000Z', 'now', '-' || d.i || ' day', '+' || (j.ji * 2) || ' minutes', '+' || (4 + (d.i * 3 + j.ji) % 9) || ' seconds')
FROM d, j;

-- ---- nightly table row counts for 14 days (growth lines) ----
WITH RECURSIVE d(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM d WHERE i < 14),
  t(name, base, step) AS (VALUES ('analytics_daily', 1200, 24), ('audit_log', 300, 9), ('mcp_tool_call', 150, 6), ('visit_daily_dim', 800, 36), ('messages', 20, 1), ('content_item', 8, 0), ('job_run', 40, 4))
INSERT OR IGNORE INTO table_count_snapshot (snapshot_date, table_name, row_count)
SELECT date('now', '-' || d.i || ' day'), t.name, MAX(0, t.base + (14 - d.i) * t.step)
FROM d, t;

-- ---- releases ----
INSERT OR IGNORE INTO release (release_key, worker_code, version_text, git_sha, deployed_by, notes, deployed_at_utc) VALUES
  (9001, 'admin', '0.1.0', '3f9a1c2', 'demo@example.test', 'First console build.', strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-21 day')),
  (9002, 'site', '0.1.0', '8b21d4e', 'demo@example.test', 'Public site, first render.', strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-14 day')),
  (9003, 'admin', '0.2.0', 'c07e55a', 'demo@example.test', 'Inbox and contacts.', strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-6 day')),
  (9004, 'admin', '0.3.0', 'e4410bd', 'demo@example.test', 'Dashboards.', strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-1 day'));

-- ---- cache purges: one waiting, one given up ----
INSERT OR IGNORE INTO purge_job (purge_job_uuid, site_key, cache_tags_json, status_code, attempts, last_error, created_by)
SELECT v.column1, s.site_key, v.column2, v.column3, v.column4, v.column5, 'seed:demo'
FROM (VALUES
  ('019a0000-0000-7000-8000-000000000901', '["page:home"]', 'pending', 1, 'timeout'),
  ('019a0000-0000-7000-8000-000000000902', '["post:hello"]', 'failed', 5, 'zone not found')
) v JOIN site_catalog s ON s.site_code = 'main';

-- ---- audit entries ----
WITH RECURSIVE d(i) AS (SELECT 0 UNION ALL SELECT i + 1 FROM d WHERE i < 39),
  a(ai, actor, action, tbl) AS (VALUES (0, 'demo@example.test', 'content.update', 'content_item'), (1, 'demo-assistant', 'content.draft', 'content_item'), (2, 'demo@example.test', 'media.upload', 'media_version'), (3, 'system:analytics', 'analytics.refresh', NULL))
INSERT OR IGNORE INTO audit_log (audit_log_key, at_utc, actor, action_code, table_name, detail_json)
SELECT 92000 + d.i * 10 + a.ai, strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-' || (d.i * 11 + a.ai * 3) || ' hours'), a.actor, a.action, a.tbl, json_object('n', d.i)
FROM d, a WHERE (d.i + a.ai) % 2 = 0;

-- ---- this project's own D1 write meter: 76% of the day's allowance, so the Budget screen shows the 70% warning ----
INSERT INTO meta (meta_code, value_text) VALUES ('writes_date', date('now')), ('writes_today', '38000')
ON CONFLICT (meta_code) DO UPDATE SET value_text = excluded.value_text;
