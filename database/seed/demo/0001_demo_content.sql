-- Demo content for local runs and UI phases. Needs the migrations plus the demo site seed
-- (database/seed/0000_site_catalog.sql from `npm run config:demo`: sites main (en, es) and talent (en)).
-- Fixed UUIDs; every INSERT is ON CONFLICT DO NOTHING on its uuid, so the file is safe to re-run.
-- Never applied to a remote database, except the template's own live demo (tpladmin, config/tpladmin.site.config.jsonc), which loads it on purpose.

-- Pages and blog entries, main/en
INSERT INTO content_item (content_item_uuid, site_key, locale_code, translation_uuid, content_kind_code, parent_content_item_key, sort_order, slug, path, title, summary, blocks_json, seo_title, seo_description, status_code, published_at_utc, modified_by)
SELECT '019a0000-0000-7000-8000-000000000101', site_key, 'en', '019a0000-0000-7000-8000-000000000101', 'home', NULL, 0, '', '/', 'Welcome', 'The demo home page.',
  '[{"type":"heading","level":1,"text":"Welcome"},{"type":"rich_text","html":"<p>This is the demo site.</p>"},{"type":"snippet","snippet_uuid":"019a0000-0000-7000-8000-000000000301"}]',
  'Demo home', 'A demo site built from the template.', 'published', '2026-11-01T12:00:00.000Z', 'seed:demo'
FROM site_catalog WHERE site_code = 'main' ON CONFLICT (content_item_uuid) DO NOTHING;

INSERT INTO content_item (content_item_uuid, site_key, locale_code, translation_uuid, content_kind_code, parent_content_item_key, sort_order, slug, path, title, summary, blocks_json, status_code, published_at_utc, first_published_at_utc, modified_by)
SELECT '019a0000-0000-7000-8000-000000000102', site_key, 'en', '019a0000-0000-7000-8000-000000000102', 'page',
  (SELECT content_item_key FROM content_item WHERE content_item_uuid = '019a0000-0000-7000-8000-000000000101'), 1, 'about', '/about/', 'About us', 'Who we are.',
  '[{"type":"rich_text","html":"<p>We make things for the web.</p>"}]', 'published', '2026-11-02T12:00:00.000Z', '2026-11-02T12:00:00.000Z', 'seed:demo'
FROM site_catalog WHERE site_code = 'main' ON CONFLICT (content_item_uuid) DO NOTHING;

INSERT INTO content_item (content_item_uuid, site_key, locale_code, translation_uuid, content_kind_code, parent_content_item_key, sort_order, slug, path, title, summary, blocks_json, status_code, modified_by)
SELECT '019a0000-0000-7000-8000-000000000103', site_key, 'en', '019a0000-0000-7000-8000-000000000103', 'page',
  (SELECT content_item_key FROM content_item WHERE content_item_uuid = '019a0000-0000-7000-8000-000000000101'), 2, 'contact', '/contact/', 'Contact', 'Write to us.',
  '[{"type":"form","form_uuid":"019a0000-0000-7000-8000-000000000501"}]', 'draft', 'seed:demo'
FROM site_catalog WHERE site_code = 'main' ON CONFLICT (content_item_uuid) DO NOTHING;

INSERT INTO content_item (content_item_uuid, site_key, locale_code, translation_uuid, content_kind_code, collection_key, manual_position, slug, path, title, summary, fields_json, blocks_json, status_code, published_at_utc, first_published_at_utc, is_featured, modified_by)
SELECT '019a0000-0000-7000-8000-000000000104', site_key, 'en', '019a0000-0000-7000-8000-000000000104', 'entry', (SELECT collection_key FROM collection WHERE collection_code = 'blog'), 1, 'hello-world', '/blog/hello-world/', 'Hello, world', 'Our first post.',
  '{"cover_image":"019a0000-0000-7000-8000-000000000601"}',
  '[{"type":"rich_text","html":"<p>Fresh coffee and a new café website.</p>"},{"type":"image","media_uuid":"019a0000-0000-7000-8000-000000000601"}]',
  'published', '2026-11-10T09:00:00.000Z', '2026-11-10T09:00:00.000Z', 1, 'seed:demo'
FROM site_catalog WHERE site_code = 'main' ON CONFLICT (content_item_uuid) DO NOTHING;

-- A draft Claude wrote through MCP: shows the assistant badge.
INSERT INTO content_item (content_item_uuid, site_key, locale_code, translation_uuid, content_kind_code, collection_key, manual_position, slug, path, title, summary, blocks_json, status_code, assistant_touched, modified_by)
SELECT '019a0000-0000-7000-8000-000000000105', site_key, 'en', '019a0000-0000-7000-8000-000000000105', 'entry', (SELECT collection_key FROM collection WHERE collection_code = 'blog'), 2, 'second-post', '/blog/second-post/', 'Second post', 'Drafted by the assistant.',
  '[{"type":"rich_text","html":"<p>Draft text.</p>"}]', 'draft', 1, 'assistant:claude'
FROM site_catalog WHERE site_code = 'main' ON CONFLICT (content_item_uuid) DO NOTHING;

-- main/es translations (same translation_uuid as the English item)
INSERT INTO content_item (content_item_uuid, site_key, locale_code, translation_uuid, content_kind_code, slug, path, title, summary, blocks_json, status_code, published_at_utc, modified_by)
SELECT '019a0000-0000-7000-8000-000000000111', site_key, 'es', '019a0000-0000-7000-8000-000000000101', 'home', '', '/es/', 'Bienvenidos', 'La página de inicio.',
  '[{"type":"heading","level":1,"text":"Bienvenidos"},{"type":"snippet","snippet_uuid":"019a0000-0000-7000-8000-000000000302"}]', 'published', '2026-11-03T12:00:00.000Z', 'seed:demo'
FROM site_catalog WHERE site_code = 'main' ON CONFLICT (content_item_uuid) DO NOTHING;

INSERT INTO content_item (content_item_uuid, site_key, locale_code, translation_uuid, content_kind_code, parent_content_item_key, slug, path, title, summary, blocks_json, status_code, published_at_utc, first_published_at_utc, modified_by)
SELECT '019a0000-0000-7000-8000-000000000112', site_key, 'es', '019a0000-0000-7000-8000-000000000102', 'page',
  (SELECT content_item_key FROM content_item WHERE content_item_uuid = '019a0000-0000-7000-8000-000000000111'), 'acerca', '/es/acerca/', 'Acerca de nosotros', 'Quiénes somos.',
  '[{"type":"rich_text","html":"<p>Hacemos cosas para la web.</p>"}]', 'published', '2026-11-03T12:00:00.000Z', '2026-11-03T12:00:00.000Z', 'seed:demo'
FROM site_catalog WHERE site_code = 'main' ON CONFLICT (content_item_uuid) DO NOTHING;

INSERT INTO content_item (content_item_uuid, site_key, locale_code, translation_uuid, content_kind_code, collection_key, manual_position, slug, path, title, summary, blocks_json, status_code, modified_by)
SELECT '019a0000-0000-7000-8000-000000000114', site_key, 'es', '019a0000-0000-7000-8000-000000000104', 'entry', (SELECT collection_key FROM collection WHERE collection_code = 'blog'), 1, 'hola-mundo', '/es/blog/hola-mundo/', 'Hola, mundo', 'Nuestra primera entrada.',
  '[{"type":"rich_text","html":"<p>Café recién hecho.</p>"}]', 'draft', 'seed:demo'
FROM site_catalog WHERE site_code = 'main' ON CONFLICT (content_item_uuid) DO NOTHING;

-- talent/en
INSERT INTO content_item (content_item_uuid, site_key, locale_code, translation_uuid, content_kind_code, slug, path, title, summary, status_code, published_at_utc, modified_by)
SELECT '019a0000-0000-7000-8000-000000000201', site_key, 'en', '019a0000-0000-7000-8000-000000000201', 'home', '', '/', 'Talent', 'The talent site home.', 'published', '2026-11-01T12:00:00.000Z', 'seed:demo'
FROM site_catalog WHERE site_code = 'talent' ON CONFLICT (content_item_uuid) DO NOTHING;

INSERT INTO content_item (content_item_uuid, site_key, locale_code, translation_uuid, content_kind_code, collection_key, manual_position, slug, path, title, summary, fields_json, status_code, published_at_utc, first_published_at_utc, modified_by)
SELECT '019a0000-0000-7000-8000-000000000202', site_key, 'en', '019a0000-0000-7000-8000-000000000202', 'entry', (SELECT collection_key FROM collection WHERE collection_code = 'projects'), 1, 'demo-reel', '/projects/demo-reel/', 'Demo reel', 'Selected work.',
  '{"client":"Example Co","year":2026}', 'published', '2026-11-05T12:00:00.000Z', '2026-11-05T12:00:00.000Z', 'seed:demo'
FROM site_catalog WHERE site_code = 'talent' ON CONFLICT (content_item_uuid) DO NOTHING;

INSERT INTO content_item (content_item_uuid, site_key, locale_code, translation_uuid, content_kind_code, collection_key, manual_position, slug, path, title, summary, status_code, publish_at_utc, modified_by)
SELECT '019a0000-0000-7000-8000-000000000203', site_key, 'en', '019a0000-0000-7000-8000-000000000203', 'entry', (SELECT collection_key FROM collection WHERE collection_code = 'talent_blog'), 1, 'open-studio', '/blog/open-studio/', 'Open studio', 'Scheduled to publish.',
  'draft', '2026-12-01T15:00:00.000Z', 'seed:demo'
FROM site_catalog WHERE site_code = 'talent' ON CONFLICT (content_item_uuid) DO NOTHING;

-- More entries: talent projects (curated, drag order), main portfolio (grid), publications and presentations (by year)
INSERT INTO content_item (content_item_uuid, site_key, locale_code, translation_uuid, content_kind_code, collection_key, manual_position, slug, path, title, summary, fields_json, status_code, published_at_utc, first_published_at_utc, modified_by)
SELECT v.column1, s.site_key, 'en', v.column1, 'entry', c.collection_key, v.column3, v.column4, c.path_prefix || v.column4 || '/', v.column5, v.column6, v.column7, 'published', v.column8, v.column8, 'seed:demo'
FROM (VALUES
  ('019a0000-0000-7000-8000-000000000204', 'projects', 2, 'brand-refresh', 'Brand refresh', 'A new look for a small studio.', '{"client":"North Studio","year":2025}', '2026-11-06T12:00:00.000Z'),
  ('019a0000-0000-7000-8000-000000000205', 'projects', 3, 'short-film', 'Short film', 'Ten minutes, one location.', '{"role":"Director","year":2024}', '2026-11-07T12:00:00.000Z'),
  ('019a0000-0000-7000-8000-000000000121', 'portfolio', 1, 'cafe-identity', 'Café identity', 'Logo and menus for a café.', '{"cover_image":"019a0000-0000-7000-8000-000000000601","client":"Corner Café","year":2026}', '2026-11-08T12:00:00.000Z'),
  ('019a0000-0000-7000-8000-000000000131', 'publications', 1, 'colour-on-small-screens', 'Colour on small screens', 'How contrast holds up on phones.', '{"venue":"Journal of Web Craft","year":2025,"doi":"10.1000/jwc.2025.7"}', '2026-11-09T12:00:00.000Z'),
  ('019a0000-0000-7000-8000-000000000132', 'publications', 2, 'notes-on-type', 'Notes on type', 'A short essay on reading comfort.', '{"venue":"Type Quarterly","year":2024,"external_url":"https://example.com/notes-on-type"}', '2026-11-09T12:00:00.000Z'),
  ('019a0000-0000-7000-8000-000000000141', 'presentations', 1, 'building-small-sites', 'Building small sites', 'A talk about doing less.', '{"event_name":"Web Days","event_date":"2027-03-14","location":"Austin"}', '2026-11-10T12:00:00.000Z'),
  ('019a0000-0000-7000-8000-000000000142', 'presentations', 2, 'design-for-reading', 'Design for reading', 'Slides and notes from the spring meetup.', '{"event_name":"Spring Meetup","event_date":"2026-05-20","location":"Online","slides_url":"https://example.com/slides"}', '2026-11-10T12:00:00.000Z')
) v JOIN collection c ON c.collection_code = v.column2 JOIN site_catalog s ON s.site_key = c.site_key
WHERE true ON CONFLICT (content_item_uuid) DO NOTHING;

-- Snippets: one call-to-action in both main locales
INSERT INTO snippet (snippet_uuid, site_key, locale_code, translation_uuid, display, blocks_json, modified_by)
SELECT '019a0000-0000-7000-8000-000000000301', site_key, 'en', '019a0000-0000-7000-8000-000000000301', 'Call to action',
  '[{"type":"button","label":"Get in touch","href":"/contact/"}]', 'seed:demo'
FROM site_catalog WHERE site_code = 'main' ON CONFLICT (snippet_uuid) DO NOTHING;
INSERT INTO snippet (snippet_uuid, site_key, locale_code, translation_uuid, display, blocks_json, modified_by)
SELECT '019a0000-0000-7000-8000-000000000302', site_key, 'es', '019a0000-0000-7000-8000-000000000301', 'Llamada a la acción',
  '[{"type":"button","label":"Contáctanos","href":"/es/contacto/"}]', 'seed:demo'
FROM site_catalog WHERE site_code = 'main' ON CONFLICT (snippet_uuid) DO NOTHING;
INSERT INTO snippet_usage (snippet_key, content_item_key)
SELECT s.snippet_key, c.content_item_key FROM snippet s, content_item c
WHERE (s.snippet_uuid, c.content_item_uuid) IN (VALUES ('019a0000-0000-7000-8000-000000000301', '019a0000-0000-7000-8000-000000000101'), ('019a0000-0000-7000-8000-000000000302', '019a0000-0000-7000-8000-000000000111'))
ON CONFLICT DO NOTHING;

-- Tags, author
INSERT INTO tag (tag_uuid, site_key, collection_key, locale_code, slug, display, modified_by)
SELECT '019a0000-0000-7000-8000-000000000401', site_key, collection_key, 'en', 'news', 'News', 'seed:demo' FROM collection WHERE collection_code = 'blog' ON CONFLICT (tag_uuid) DO NOTHING;
INSERT INTO tag (tag_uuid, site_key, collection_key, locale_code, slug, display, modified_by)
SELECT '019a0000-0000-7000-8000-000000000402', site_key, collection_key, 'es', 'noticias', 'Noticias', 'seed:demo' FROM collection WHERE collection_code = 'blog' ON CONFLICT (tag_uuid) DO NOTHING;
INSERT INTO content_tag (content_item_key, tag_key)
SELECT c.content_item_key, t.tag_key FROM content_item c, tag t
WHERE c.content_item_uuid = '019a0000-0000-7000-8000-000000000104' AND t.tag_uuid = '019a0000-0000-7000-8000-000000000401' ON CONFLICT DO NOTHING;

INSERT INTO author (author_uuid, site_key, slug, display_name, bio_json, modified_by)
SELECT '019a0000-0000-7000-8000-000000000411', site_key, 'sam-demo', 'Sam Demo', '{"en":"Writes the demo posts.","es":"Escribe las entradas de prueba."}', 'seed:demo'
FROM site_catalog WHERE site_code = 'main' ON CONFLICT (author_uuid) DO NOTHING;
INSERT INTO content_author (content_item_key, author_key, sort_order)
SELECT c.content_item_key, a.author_key, 0 FROM content_item c, author a
WHERE c.content_item_uuid = '019a0000-0000-7000-8000-000000000104' AND a.author_uuid = '019a0000-0000-7000-8000-000000000411' ON CONFLICT DO NOTHING;

-- Menus: header in en and es, footer in en
INSERT INTO menu (menu_uuid, site_key, locale_code, menu_code, display, modified_by)
SELECT '019a0000-0000-7000-8000-000000000421', site_key, 'en', 'header', 'Header', 'seed:demo' FROM site_catalog WHERE site_code = 'main' ON CONFLICT (menu_uuid) DO NOTHING;
INSERT INTO menu (menu_uuid, site_key, locale_code, menu_code, display, modified_by)
SELECT '019a0000-0000-7000-8000-000000000422', site_key, 'es', 'header', 'Cabecera', 'seed:demo' FROM site_catalog WHERE site_code = 'main' ON CONFLICT (menu_uuid) DO NOTHING;
INSERT INTO menu (menu_uuid, site_key, locale_code, menu_code, display, modified_by)
SELECT '019a0000-0000-7000-8000-000000000423', site_key, 'en', 'footer', 'Footer', 'seed:demo' FROM site_catalog WHERE site_code = 'main' ON CONFLICT (menu_uuid) DO NOTHING;

INSERT INTO menu_item (menu_item_uuid, menu_key, sort_order, label, content_item_uuid, external_url, is_new_tab, modified_by)
SELECT v.column1, m.menu_key, v.column3, v.column4, v.column5, v.column6, v.column7, 'seed:demo'
FROM (VALUES
  ('019a0000-0000-7000-8000-000000000431', '019a0000-0000-7000-8000-000000000421', 1, 'About', '019a0000-0000-7000-8000-000000000102', NULL, 0),
  ('019a0000-0000-7000-8000-000000000432', '019a0000-0000-7000-8000-000000000421', 2, 'Blog post', '019a0000-0000-7000-8000-000000000104', NULL, 0),
  ('019a0000-0000-7000-8000-000000000433', '019a0000-0000-7000-8000-000000000422', 1, 'Acerca', '019a0000-0000-7000-8000-000000000112', NULL, 0),
  ('019a0000-0000-7000-8000-000000000434', '019a0000-0000-7000-8000-000000000423', 1, 'Instagram', NULL, 'https://www.instagram.com/example', 1)
) v JOIN menu m ON m.menu_uuid = v.column2
WHERE true ON CONFLICT (menu_item_uuid) DO NOTHING;

-- Contact form on main
INSERT INTO form_definition (form_definition_uuid, site_key, form_code, display, fields_json, settings_json, modified_by)
SELECT '019a0000-0000-7000-8000-000000000501', site_key, 'contact', 'Contact',
  '[{"name":"name","type":"text","label_json":{"en":"Name","es":"Nombre"},"required":true},{"name":"email","type":"email","label_json":{"en":"Email","es":"Correo"},"required":true},{"name":"body","type":"textarea","label_json":{"en":"Message","es":"Mensaje"},"required":true}]',
  '{"success_json":{"en":"Thanks, we will reply soon.","es":"Gracias, responderemos pronto."}}', 'seed:demo'
FROM site_catalog WHERE site_code = 'main' ON CONFLICT (form_definition_uuid) DO NOTHING;

-- Media: one image (used by the post) and one document
INSERT INTO media (media_uuid, mime_type, original_filename, size_bytes, width_px, height_px, alt_json, caption_json, variants_json, modified_by)
VALUES ('019a0000-0000-7000-8000-000000000601', 'image/jpeg', 'coffee.jpg', 245000, 2400, 1600, '{"en":"A cup of coffee on a desk","es":"Una taza de café sobre un escritorio"}', '{}',
  '[{"code":"w640","width_px":640,"height_px":427,"mime_type":"image/webp","size_bytes":30000},{"code":"w1280","width_px":1280,"height_px":853,"mime_type":"image/webp","size_bytes":90000}]', 'seed:demo')
ON CONFLICT (media_uuid) DO NOTHING;
INSERT INTO media (media_uuid, is_document, mime_type, original_filename, size_bytes, alt_json, modified_by)
VALUES ('019a0000-0000-7000-8000-000000000602', 1, 'application/pdf', 'price-list.pdf', 81000, '{"en":"Price list (PDF)"}', 'seed:demo')
ON CONFLICT (media_uuid) DO NOTHING;
INSERT INTO media_usage (media_key, content_item_key, version_number)
SELECT m.media_key, c.content_item_key, 1 FROM media m, content_item c
WHERE m.media_uuid = '019a0000-0000-7000-8000-000000000601' AND c.content_item_uuid = '019a0000-0000-7000-8000-000000000104' ON CONFLICT DO NOTHING;

-- Search index for the published items (what Publish would have written)
INSERT INTO search_index (rowid, content_item_uuid, site_code, locale_code, title, summary, body)
SELECT c.content_item_key, c.content_item_uuid, s.site_code, c.locale_code, c.title, c.summary,
  COALESCE((SELECT group_concat(COALESCE(b.value ->> '$.text', b.value ->> '$.html', ''), ' ') FROM json_each(c.blocks_json) b), '')
FROM content_item c JOIN site_catalog s ON s.site_key = c.site_key
WHERE c.status_code = 'published' AND c.deleted_at_utc IS NULL AND c.modified_by = 'seed:demo'
  AND NOT EXISTS (SELECT 1 FROM search_index x WHERE x.rowid = c.content_item_key);
