-- 0014 collection retire: a collection removed from site.config.jsonc is retired by config-apply (deleted_at_utc set,
-- never deleted). Its entries stay (still editable and still served at their paths); its index page answers 404.
-- Retiring queues the same cache purge as a prefix change, so the cached index page and menus stop showing it.
CREATE TRIGGER collection_retire_purge AFTER UPDATE OF deleted_at_utc ON collection
WHEN OLD.deleted_at_utc IS NULL AND NEW.deleted_at_utc IS NOT NULL BEGIN
  INSERT INTO purge_job (purge_job_uuid, site_key, cache_tags_json, created_by)
  SELECT lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-7' || substr(lower(hex(randomblob(2))), 2) || '-'
      || substr('89ab', 1 + (random() & 3), 1) || substr(lower(hex(randomblob(2))), 2) || '-' || lower(hex(randomblob(6))),
    NEW.site_key, json_array('collection:' || NEW.collection_code, 'site:' || s.site_code), NEW.modified_by
  FROM site_catalog s WHERE s.site_key = NEW.site_key;
END;
