-- Demo inbox, contacts and board cards. Needs 0001_demo_content.sql first. Safe to re-run (fixed UUIDs, DO NOTHING).

INSERT INTO messages (message_uuid, site_key, form_uuid, name, email, body, status_code, country_code, is_test, created_at_utc)
SELECT v.column1, s.site_key, '019a0000-0000-7000-8000-000000000501', v.column2, v.column3, v.column4, v.column5, v.column6, v.column7, v.column8
FROM (VALUES
  ('019a0000-0000-7000-8000-000000000701', 'Ana Example', 'ana@example.com', 'Hi! Do you take commissions in December?', 'new', 'US', 0, '2026-11-20T15:04:00.000Z'),
  ('019a0000-0000-7000-8000-000000000702', 'Luis Ejemplo', 'luis@example.org', 'Hola, ¿tienen disponibilidad en enero?', 'read', 'MX', 0, '2026-11-18T10:30:00.000Z'),
  ('019a0000-0000-7000-8000-000000000703', 'Preview Tester', 'test@example.net', 'Sent from a preview host.', 'new', NULL, 1, '2026-11-21T08:00:00.000Z')
) v JOIN site_catalog s ON s.site_code = 'main'
WHERE true ON CONFLICT (message_uuid) DO NOTHING;

INSERT INTO signups (signup_uuid, site_key, email, utm_source, country_code, created_at_utc)
SELECT v.column1, s.site_key, v.column2, v.column3, v.column4, v.column5
FROM (VALUES
  ('019a0000-0000-7000-8000-000000000711', 'ana@example.com', 'instagram', 'US', '2026-11-19T12:00:00.000Z'),
  ('019a0000-0000-7000-8000-000000000712', 'kim@example.com', NULL, 'CA', '2026-11-22T12:00:00.000Z')
) v JOIN site_catalog s ON s.site_code = 'main'
WHERE true ON CONFLICT (signup_uuid) DO NOTHING;

INSERT INTO contact (contact_uuid, display_name, lifecycle_code, notes, modified_by, created_at_utc)
VALUES
  ('019a0000-0000-7000-8000-000000000721', 'Ana Example', 'lead', 'Asked about December commissions.', 'seed:demo', '2026-11-19T12:00:00.000Z'),
  ('019a0000-0000-7000-8000-000000000722', 'Kim Sample', 'subscriber', '', 'seed:demo', '2026-11-22T12:00:00.000Z')
ON CONFLICT (contact_uuid) DO NOTHING;

INSERT INTO contact_identity (contact_key, original_contact_key, channel_code, value_raw, value_normalized, is_primary, source_code)
SELECT c.contact_key, c.contact_key, v.column2, v.column3, v.column4, 1, v.column5
FROM (VALUES
  ('019a0000-0000-7000-8000-000000000721', 'email', 'Ana@Example.com', 'ana@example.com', 'signup'),
  ('019a0000-0000-7000-8000-000000000721', 'instagram', '@ana.example', 'ana.example', 'manual'),
  ('019a0000-0000-7000-8000-000000000722', 'email', 'kim@example.com', 'kim@example.com', 'signup')
) v JOIN contact c ON c.contact_uuid = v.column1
WHERE true ON CONFLICT (channel_code, value_normalized) DO NOTHING;

-- Consent and touches only once per contact (append-only tables; guarded by NOT EXISTS).
INSERT INTO contact_consent_log (contact_key, channel_code, basis_code, source_text, site_key, created_by, created_at_utc)
SELECT c.contact_key, 'email', 'form_opt_in', 'signup form (demo)', g.site_key, 'seed:demo', g.created_at_utc
FROM signups g JOIN contact_identity i ON i.channel_code = 'email' AND i.value_normalized = g.email JOIN contact c ON c.contact_key = i.contact_key
WHERE g.signup_uuid IN ('019a0000-0000-7000-8000-000000000711', '019a0000-0000-7000-8000-000000000712')
  AND NOT EXISTS (SELECT 1 FROM contact_consent_log x WHERE x.contact_key = c.contact_key AND x.created_by = 'seed:demo');

INSERT INTO contact_touch_log (contact_key, touch_code, source_table, source_key, site_key, occurred_at_utc)
SELECT i.contact_key, 'signup', 'signups', g.signup_key, g.site_key, g.created_at_utc
FROM signups g JOIN contact_identity i ON i.channel_code = 'email' AND i.value_normalized = g.email
WHERE g.signup_uuid IN ('019a0000-0000-7000-8000-000000000711', '019a0000-0000-7000-8000-000000000712')
ON CONFLICT (source_table, source_key) DO NOTHING;
INSERT INTO contact_touch_log (contact_key, touch_code, source_table, source_key, site_key, occurred_at_utc)
SELECT i.contact_key, 'message', 'messages', m.message_key, m.site_key, m.created_at_utc
FROM messages m JOIN contact_identity i ON i.channel_code = 'email' AND i.value_normalized = m.email
WHERE m.message_uuid = '019a0000-0000-7000-8000-000000000701'
ON CONFLICT (source_table, source_key) DO NOTHING;

INSERT INTO board_cards (board_card_uuid, site_key, stage_code, title, notes, platform_code, content_item_key, sort_order, modified_by)
SELECT v.column1, s.site_key, v.column2, v.column3, v.column4, v.column5, (SELECT content_item_key FROM content_item WHERE content_item_uuid = v.column6), v.column7, 'seed:demo'
FROM (VALUES
  ('019a0000-0000-7000-8000-000000000801', 'idea', 'Behind-the-scenes post', '', 'instagram', NULL, 1),
  ('019a0000-0000-7000-8000-000000000802', 'drafting', 'Second post', 'Assistant draft waiting for review.', 'site', '019a0000-0000-7000-8000-000000000105', 1),
  ('019a0000-0000-7000-8000-000000000803', 'posted', 'Hello, world', '', 'site', '019a0000-0000-7000-8000-000000000104', 1)
) v JOIN site_catalog s ON s.site_code = 'main'
WHERE true ON CONFLICT (board_card_uuid) DO NOTHING;
