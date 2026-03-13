-- 添加应用场景字段，区分不同的使用场景
-- AI创作广场的三个模块：AI创作、香蕉P图、AI写真

USE 3d_album;

-- 添加应用场景类型字段
ALTER TABLE banana_pro_templates 
ADD COLUMN IF NOT EXISTS application_type VARCHAR(50) DEFAULT 'banana_pro' 
COMMENT '应用场景：banana_pro=Banana Pro模板区, ai_creation=AI创作, banana_edit=香蕉P图, ai_portrait=AI写真' 
AFTER type;

-- 添加索引
CREATE INDEX IF NOT EXISTS idx_application_type ON banana_pro_templates(application_type);

-- 验证
SELECT 
  COUNT(*) as total,
  application_type,
  type
FROM banana_pro_templates
GROUP BY application_type, type;

SELECT '✅ 应用场景字段添加完成！' AS status;
