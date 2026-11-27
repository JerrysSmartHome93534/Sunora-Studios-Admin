-- 0002 analytics: daily rollups of Cloudflare Web Analytics (RUM) and the visits dataset (standards/KPIS.md).
-- Written only by the admin Worker's cron, a day at a time (re-pulled days are upserts). Keyed by site_code so the
-- rollup code needs no joins. Composite primary keys, WITHOUT ROWID: no extra index writes.

-- Which sites the RUM pull covers: a view over site_catalog, so the site tag lives in one place (site.config.jsonc).
CREATE VIEW analytics_sites AS
  SELECT site_code, host_primary AS host, rum_site_tag AS site_tag FROM site_catalog WHERE rum_site_tag IS NOT NULL;

-- Views and visits per day, site, path and referrer host from production hosts. Low-volume paths fold into '(other)'.
CREATE TABLE analytics_daily (
  date TEXT NOT NULL CHECK (date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  site_code TEXT NOT NULL,
  path TEXT NOT NULL,
  referer_host TEXT NOT NULL,
  views INTEGER NOT NULL CHECK (views >= 0),
  visits INTEGER NOT NULL CHECK (visits >= 0),
  PRIMARY KEY (date, site_code, path, referer_host)
) STRICT, WITHOUT ROWID;

-- Same shape as analytics_daily for preview and dev hosts (test traffic), kept apart so reports never mix them.
CREATE TABLE analytics_daily_dev (
  date TEXT NOT NULL CHECK (date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  site_code TEXT NOT NULL,
  path TEXT NOT NULL,
  referer_host TEXT NOT NULL,
  views INTEGER NOT NULL CHECK (views >= 0),
  visits INTEGER NOT NULL CHECK (visits >= 0),
  PRIMARY KEY (date, site_code, path, referer_host)
) STRICT, WITHOUT ROWID;

-- Breakdowns per day: device, screen band, browser, OS, language, colour scheme, referrer host, path.
CREATE TABLE visit_daily_dim (
  date TEXT NOT NULL CHECK (date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  site_code TEXT NOT NULL,
  dimension_code TEXT NOT NULL CHECK (dimension_code IN ('device', 'screen_band', 'browser', 'os', 'country', 'lang', 'scheme', 'referrer_host', 'path')),
  value TEXT NOT NULL,
  views INTEGER NOT NULL CHECK (views >= 0),
  PRIMARY KEY (date, site_code, dimension_code, value)
) STRICT, WITHOUT ROWID;

-- Core Web Vitals p75 per day and site; a day counts as rolled up once its row exists. NULL = not measured that day.
CREATE TABLE visit_daily_vitals (
  date TEXT NOT NULL CHECK (date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  site_code TEXT NOT NULL,
  views INTEGER NOT NULL CHECK (views >= 0),
  lcp_p75_ms REAL,
  inp_p75_ms REAL,
  cls_p75 REAL,
  fcp_p75_ms REAL,
  ttfb_p75_ms REAL,
  PRIMARY KEY (date, site_code)
) STRICT, WITHOUT ROWID;

-- The day's busiest paths with their own LCP p75.
CREATE TABLE visit_daily_path_vitals (
  date TEXT NOT NULL CHECK (date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  site_code TEXT NOT NULL,
  path TEXT NOT NULL,
  views INTEGER NOT NULL CHECK (views >= 0),
  lcp_p75_ms REAL,
  PRIMARY KEY (date, site_code, path)
) STRICT, WITHOUT ROWID;
