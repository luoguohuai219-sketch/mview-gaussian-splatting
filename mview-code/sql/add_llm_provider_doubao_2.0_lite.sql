-- 豆包 2.0 Lite 接入（火山方舟）
-- 与 volcengine（豆包 1.8）共用同一 base_url 与鉴权方式，仅 model_name / 接入点不同
-- 执行后需在管理后台「LLM 服务商」中为 volcengine-2.0-lite 配置 API Key（可与 volcengine 共用）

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
  'volcengine-2.0-lite',
  '豆包 2.0 Lite（火山引擎）',
  'volcengine',
  NULL,
  'https://ark.cn-beijing.volces.com/api/v3',
  'doubao-seed-2.0-lite',
  2,
  1,
  '火山引擎豆包大模型 2.0 Lite，能力优于 1.8，输入 0.6 元/百万 tokens、输出 3.6 元/百万。可与 volcengine 共用 API Key。若使用自定义接入点，请将 model_name 改为接入点 ID。'
)
ON DUPLICATE KEY UPDATE
  provider_name = VALUES(provider_name),
  base_url = VALUES(base_url),
  model_name = VALUES(model_name),
  description = VALUES(description);

-- 在「AI模型管理」中让豆包大模型(doubao-seed)显示 2.0 Lite 供应商
INSERT INTO ai_model_api_mapping (model_key, provider_key, provider_type, priority, enabled) VALUES
  ('doubao-seed', 'volcengine-2.0-lite', 'chat', 2, 1)
ON DUPLICATE KEY UPDATE
  priority = VALUES(priority),
  enabled = VALUES(enabled);
