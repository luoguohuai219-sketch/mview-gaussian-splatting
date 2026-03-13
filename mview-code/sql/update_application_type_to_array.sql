-- 将 application_type 改为支持多个应用场景
-- 从单个值改为 JSON 数组

USE 3d_album;

-- 1. 添加新的 JSON 字段
ALTER TABLE banana_pro_templates 
ADD COLUMN application_types TEXT 
COMMENT '应用场景数组（JSON）：["banana_pro", "ai_creation", "banana_edit", "ai_portrait"]' 
AFTER application_type;

-- 2. 迁移现有数据（将单个值转为数组）
UPDATE banana_pro_templates 
SET application_types = JSON_ARRAY(application_type)
WHERE application_type IS NOT NULL;

-- 3. 对于没有 application_type 的，设置为默认值
UPDATE banana_pro_templates 
SET application_types = JSON_ARRAY('banana_pro')
WHERE application_type IS NULL OR application_type = '';

-- 4. 添加索引（虚拟列用于索引）
ALTER TABLE banana_pro_templates 
ADD COLUMN application_types_indexed VARCHAR(255) 
GENERATED ALWAYS AS (application_types) VIRTUAL;

-- 注释：暂时保留旧字段 application_type 以便回滚，稍后可以删除

SELECT '✅ 应用场景字段已更新为支持多个场景' AS status;
