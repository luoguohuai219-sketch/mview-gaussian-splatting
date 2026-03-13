-- 添加 Nano Banana Fast 和 Nano Banana Pro 为独立可配置模型
-- 参考：https://grsai.ai/zh/dashboard/models
-- 用户可在「模型使用管理」中为不同场景（AI手办生成、AI创作广场、banana pro）分别选择模型

USE 3d_album;

-- 1. 添加模型定义
INSERT INTO ai_model_definition (model_key, model_name, model_type, vendor, vendor_name, description, enabled) VALUES
  ('nano-banana-fast', 'Nano Banana Fast', 'image_generation', 'google', 'Google', 'GrsAI Nano Banana Fast，￥0.022/张，稳定性好、成本低', 1),
  ('nano-banana-pro', 'Nano Banana Pro', 'image_generation', 'google', 'Google', 'GrsAI Nano Banana Pro，￥0.09/张，人物转手办主体一致性强', 1)
ON DUPLICATE KEY UPDATE 
  model_name = VALUES(model_name),
  description = VALUES(description);

-- 2. 关联 GrsAI 供应商（extra_config 指定 GrsAI API 的 model 参数）
-- nano-banana-fast → GrsAI model: nano-banana-fast
-- nano-banana-pro  → GrsAI model: nano-banana（GrsAI API 中 Pro 的模型名为 nano-banana）
INSERT INTO ai_model_api_mapping (model_key, provider_key, provider_type, priority, extra_config, enabled) VALUES
  ('nano-banana-fast', 'grsai', 'image_generation', 1, '{"model": "nano-banana-fast"}', 1),
  ('nano-banana-pro', 'grsai', 'image_generation', 1, '{"model": "nano-banana"}', 1)
ON DUPLICATE KEY UPDATE 
  extra_config = VALUES(extra_config),
  enabled = VALUES(enabled);

-- 3. 为三个场景设置默认模型（用户可在管理界面自行调整）
-- 先移除旧的 banana-pro 关联，再添加 nano-banana-fast 作为默认
DELETE FROM ai_function_model_mapping 
WHERE function_key IN ('ai_figure_generation', 'ai_creation_plaza', 'banana_pro') 
  AND model_key = 'banana-pro';

INSERT INTO ai_function_model_mapping (function_key, model_key, priority, enabled) VALUES
  ('ai_figure_generation', 'nano-banana-fast', 1, 1),
  ('ai_creation_plaza', 'nano-banana-fast', 1, 1),
  ('banana_pro', 'nano-banana-fast', 1, 1)
ON DUPLICATE KEY UPDATE 
  priority = VALUES(priority),
  enabled = VALUES(enabled);

SELECT 'nano-banana-fast 和 nano-banana-pro 已添加；三场景默认 nano-banana-fast，可在管理界面调整' AS result;
