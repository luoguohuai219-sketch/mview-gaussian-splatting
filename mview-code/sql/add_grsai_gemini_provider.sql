-- GrsAI Gemini-3-Pro 对话模型配置
-- 按 https://grsai.com/dashboard/documents/chat 教程接入
-- 接口与 OpenAI API 格式兼容，支持 gemini-3-pro、gemini-2.5-pro 等模型

USE 3d_album;

-- 插入 GrsAI 对话模型配置
-- 注意：api_key 需在管理后台配置，或从 banana_pro_api_config 同步
INSERT INTO llm_provider_config (
  provider_key,
  provider_name,
  provider_type,
  api_key,
  api_keys,
  base_url,
  base_urls,
  model_name,
  model_names,
  priority,
  enabled,
  description
) VALUES (
  'grsai',
  'Gemini-3-Pro',
  'grsai',
  NULL,  -- 需在管理后台配置，或运行 scripts/setup-grsai-gemini.js 从 Banana Pro 配置同步
  NULL,
  'https://grsaiapi.com',
  JSON_ARRAY('https://grsaiapi.com', 'https://grsai.dakka.com.cn'),
  'gemini-3-pro',
  JSON_ARRAY('gemini-3-pro', 'gemini-2.5-pro', 'gemini-2.5-flash', 'gemini-2.5-flash-lite', 'gpt-4o-mini', 'nano-banana-fast'),
  50,  -- 优先级（豆包通常为1，GrsAI 可设为 50 作为备选）
  1,
  'GrsAI 聚合平台，支持 Gemini-3-Pro 等模型。与 Banana Pro 共用同一 API 密钥。官网：https://grsai.ai，文档：https://grsai.com/dashboard/documents/chat'
)
ON DUPLICATE KEY UPDATE
  provider_name = VALUES(provider_name),
  provider_type = VALUES(provider_type),
  base_url = VALUES(base_url),
  base_urls = VALUES(base_urls),
  model_name = VALUES(model_name),
  model_names = VALUES(model_names),
  description = VALUES(description),
  updated_at = CURRENT_TIMESTAMP;
