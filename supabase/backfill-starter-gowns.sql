-- One-time, rerunnable rollout for existing retailers. Run explicitly, never
-- during startup. Keep the bundled filenames in sync with starterGowns.ts.
-- An existing SKU always wins, including a sample a shop chose to hide.
WITH locations AS (
  SELECT o.id AS organization_id, array_agg(v.id ORDER BY v.id) AS shop_ids
  FROM aislework.organizations o
  JOIN aislework.venues v ON v.organization_id = o.id
  GROUP BY o.id
), samples(sku, style_name, silhouette, neckline, fabric, color, filename) AS (
  VALUES
    ('GL-SAMPLE-01', 'Linden', 'A-line', 'Square', 'Satin with floral lace appliqué', 'Ivory', 'linden.jpg'),
    ('GL-SAMPLE-02', 'Faye', 'Sheath', 'One shoulder', 'Draped crepe', 'White', 'faye.webp')
), inserted AS (
  INSERT INTO aislework.dresses
    (organization_id, shop_ids, sku, style_name, silhouette, neckline, fabric, color, sleeve, designer, status)
  SELECT l.organization_id, l.shop_ids, s.sku, s.style_name, s.silhouette, s.neckline,
         s.fabric, s.color, 'Sleeveless', 'Glimpse sample', 'special_order'
  FROM locations l CROSS JOIN samples s
  WHERE NOT EXISTS (
    SELECT 1 FROM aislework.dresses d WHERE d.organization_id = l.organization_id AND d.sku = s.sku
  )
  ON CONFLICT (organization_id, sku) DO NOTHING
  RETURNING id, sku, organization_id
), added AS (
  INSERT INTO aislework.dress_media (dress_id, coverage, object_key)
  SELECT d.id, 'front', '/objects/starter-gowns/' || d.id || '/' || s.filename
  FROM inserted d JOIN samples s USING (sku)
  RETURNING dress_id
)
SELECT count(DISTINCT organization_id) AS shops_updated, count(*) AS gowns_added,
       (SELECT count(*) FROM added) AS front_photos_added
FROM inserted;
