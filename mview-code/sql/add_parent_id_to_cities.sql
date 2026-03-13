-- 为cities表添加parent_id字段，支持区县数据
-- 如果字段已存在，则跳过

-- 检查并添加parent_id字段
SET @db_name = DATABASE();
SET @table_name = 'cities';
SET @column_name = 'parent_id';

-- 检查字段是否存在
SELECT COUNT(*) INTO @column_exists
FROM INFORMATION_SCHEMA.COLUMNS
WHERE TABLE_SCHEMA = @db_name
  AND TABLE_NAME = @table_name
  AND COLUMN_NAME = @column_name;

-- 如果字段不存在，则添加
SET @sql = IF(@column_exists = 0,
  'ALTER TABLE cities ADD COLUMN parent_id INT COMMENT ''父级城市ID（用于区县关联，NULL表示是城市，有值表示是区县）'', ADD INDEX idx_parent_id (parent_id)',
  'SELECT ''parent_id字段已存在，跳过添加'' AS message'
);

PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;
