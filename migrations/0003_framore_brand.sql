-- Rebrand to Framore: name, logo and the Classic / Blush colours, applied
-- only while the settings still carry the old starter brand (so anything the
-- owner has already changed in admin is left alone).
UPDATE settings
SET data = json_set(
      data,
      '$.brand_name', 'Framore',
      '$.logo', CASE WHEN COALESCE(json_extract(data, '$.logo'), '') = '' THEN '/brand/framore-logo.webp' ELSE json_extract(data, '$.logo') END,
      '$.colors', json('{"primary":"#b81d24","primary_hover":"#961820","tint":"#fbeaea","background":"#ffffff"}'),
      '$.colors_blush', json('{"primary":"#d6365a","primary_hover":"#b92a4b","tint":"#ffe3e8","background":"#fff5f6"}'),
      '$.default_look', 'classic'
    ),
    updated_at = '2026-12-05T00:00:00.000Z'
WHERE id = 'site' AND json_extract(data, '$.brand_name') = 'PhotoFram';
