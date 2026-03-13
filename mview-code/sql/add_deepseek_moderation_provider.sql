-- 内容审核专用 DeepSeek 配置（与智能体/LLM 的 deepseek、deepseek-v3 完全独立）
-- 用途：内容审核被拦截时解释原因、给修改建议、生成合规改写；智能体消息两步过滤的第二步
-- 不共用智能体对话的 DeepSeek 配置，更换任一方供应商互不影响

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
  'deepseek-moderation',
  'DeepSeek 内容审核',
  'openai',
  NULL,
  'https://api.deepseek.com',
  'deepseek-chat',
  0,
  0,
  '内容审核专用，与智能体 DeepSeek 独立。API Key 需在管理后台填写或设置 DEEPSEEK_MODERATION_API_KEY'
)
ON DUPLICATE KEY UPDATE
  provider_name = VALUES(provider_name),
  base_url = VALUES(base_url),
  model_name = VALUES(model_name),
  description = VALUES(description);
