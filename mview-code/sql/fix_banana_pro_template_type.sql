-- 修复：将已分配给 Banana Pro 的提示词模板的 type 设为 'template'
-- 原因：管理后台此前未传 type，默认存为 'scene'，Banana Pro 端按 type='template' 筛选导致看不到
-- 执行一次即可

UPDATE banana_pro_templates
SET type = 'template'
WHERE (
  application_type = 'banana_pro'
  OR (application_types IS NOT NULL AND application_types != '' AND JSON_CONTAINS(application_types, JSON_QUOTE('banana_pro')))
)
AND (type IS NULL OR type = '' OR type = 'scene');
