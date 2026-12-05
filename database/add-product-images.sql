USE syakila_shop;

SET @image_path_exists = (
  SELECT COUNT(*)
  FROM information_schema.columns
  WHERE table_schema = DATABASE()
    AND table_name = 'products'
    AND column_name = 'image_path'
);

SET @image_path_migration = IF(
  @image_path_exists = 0,
  'ALTER TABLE products ADD COLUMN image_path VARCHAR(255) NULL AFTER description',
  'SELECT ''Kolom foto produk sudah tersedia'' AS status'
);

PREPARE add_product_image_column FROM @image_path_migration;
EXECUTE add_product_image_column;
DEALLOCATE PREPARE add_product_image_column;
