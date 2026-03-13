-- 豆包 2.0 Pro 接入（火山方舟 Responses API）
-- 使用 /api/v3/responses 端点，请求体为 input 数组（input_text / input_image）
-- 执行后需在管理后台「LLM 服务商」中为 volcengine-2.0-pro 配置 API Key（可与豆包 Lite/1.8 共用同一 Key）

USE 3d_album;

INSERT INTO llm_provider_config (
  provider_key,
  provider_name,
  provider_type,
  api_key,
  base_url,
  model_name,
  priority,
  enabled,
  description
) VALUES (
  'volcengine-2.0-pro',
  '豆包 2.0 Pro（火山引擎）',
  'volcengine',
  NULL,
  'https://ark.cn-beijing.volces.com/api/v3',
  'doubao-seed-2-0-pro-260215',
  1,
  1,
  '火山引擎豆包大模型 2.0 Pro，走 Responses API（/api/v3/responses），支持多模态。可与豆包 Lite/1.8 共用 API Key，需在控制台开通 Doubao-Seed-2.0-pro 并填入 Key。'
)
ON DUPLICATE KEY UPDATE
  provider_name = VALUES(provider_name),
  base_url = VALUES(base_url),
  model_name = VALUES(model_name),
  description = VALUES(description);

-- 在「AI模型管理」中关联豆包大模型
INSERT INTO ai_model_api_mapping (model_key, provider_key, provider_type, priority, enabled) VALUES
  ('doubao-seed', 'volcengine-2.0-pro', 'chat', 1, 1)
ON DUPLICATE KEY UPDATE
  priority = VALUES(priority),
  enabled = VALUES(enabled);
