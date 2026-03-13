-- 为智能体添加应用场景字段
-- 支持每个智能体设置多个应用场景

-- 检查并添加application_types字段
SET @col_exists = 0;
SELECT COUNT(*) INTO @col_exists 
FROM INFORMATION_SCHEMA.COLUMNS 
WHERE TABLE_SCHEMA = DATABASE() 
AND TABLE_NAME = 'ai_agents' 
AND COLUMN_NAME = 'application_types';

SET @sql_add_col = IF(@col_exists = 0,
  'ALTER TABLE ai_agents ADD COLUMN application_types TEXT COMMENT "应用场景数组（JSON）"',
  'SELECT "application_types字段已存在" AS message');
PREPARE stmt FROM @sql_add_col;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;
