-- 0013 collection purge: a collection prefix change (config-apply writes it straight to D1, no admin request) now
-- queues the cache purge the admin API would have queued, so cached pages never keep serving the old paths.

DROP TRIGGER collection_prefix_change;
-- A new prefix moves every entry of the collection (each published one gets its 301 from content_item_path_redirect),
-- redirects the old index page in every locale of the site, and queues a purge of the collection and the whole site
-- (cached entry pages and menus hold the old paths) for the site Worker's edge cache.
CREATE TRIGGER collection_prefix_change AFTER UPDATE OF path_prefix ON collection WHEN OLD.path_prefix IS NOT NEW.path_prefix BEGIN
  UPDATE content_item SET path = substr(path, 1, length(path) - length(OLD.path_prefix) - length(slug) - 1) || NEW.path_prefix || slug || '/', modified_by = NEW.modified_by
    WHERE collection_key = NEW.collection_key;
  UPDATE site_redirect SET deleted_at_utc = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), modified_by = NEW.modified_by
    WHERE site_key = NEW.site_key AND deleted_at_utc IS NULL AND from_path IN (
      SELECT CASE WHEN l.is_default = 1 THEN '' ELSE '/' || l.locale_code END || NEW.path_prefix FROM site_locale l WHERE l.site_key = NEW.site_key);
  INSERT INTO site_redirect (site_redirect_uuid, site_key, from_path, to_path_or_url, http_status, source_code, modified_by)
  SELECT substr(h, 1, 8) || '-' || substr(h, 9, 4) || '-7' || substr(lower(hex(randomblob(2))), 2) || '-'
      || substr('89ab', 1 + (random() & 3), 1) || substr(lower(hex(randomblob(2))), 2) || '-' || lower(hex(randomblob(6))),
    NEW.site_key, lp || OLD.path_prefix, lp || NEW.path_prefix, 301, 'auto', NEW.modified_by
  FROM (SELECT CASE WHEN l.is_default = 1 THEN '' ELSE '/' || l.locale_code END AS lp FROM site_locale l WHERE l.site_key = NEW.site_key),
    (SELECT printf('%012x', CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)) AS h)
  WHERE NOT EXISTS (SELECT 1 FROM site_redirect r WHERE r.site_key = NEW.site_key AND r.from_path = lp || OLD.path_prefix AND r.deleted_at_utc IS NULL);
  INSERT INTO purge_job (purge_job_uuid, site_key, cache_tags_json, created_by)
  SELECT lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-7' || substr(lower(hex(randomblob(2))), 2) || '-'
      || substr('89ab', 1 + (random() & 3), 1) || substr(lower(hex(randomblob(2))), 2) || '-' || lower(hex(randomblob(6))),
    NEW.site_key, json_array('collection:' || NEW.collection_code, 'site:' || s.site_code), NEW.modified_by
  FROM site_catalog s WHERE s.site_key = NEW.site_key;
END;
