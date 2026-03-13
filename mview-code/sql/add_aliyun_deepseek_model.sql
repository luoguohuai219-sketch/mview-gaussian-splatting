-- 阿里云百炼 DeepSeek-V3.2 模型（管理后台「AI模型API管理」中显示在「阿里云」分组下）
-- 执行前请确保已存在表：ai_model_definition、llm_provider_config、ai_model_api_mapping
-- 若不存在，请先执行 sql/add_ai_model_management.sql 和 sql/add_llm_provider_config.sql
-- API 密钥请在执行后于管理后台「AI模型API管理」→ 阿里云 → DeepSeek-V3.2 → 供应商 中填写

USE 3d_album;

-- 1. 模型定义（与通义千问同属「阿里云」，列表会归入同一分组）
INSERT INTO ai_model_definition (model_key, model_name, model_type, vendor, vendor_name, description, enabled)
VALUES ('deepseek-v3', 'DeepSeek-V3.2', 'chat', 'alibaba', '阿里云', '阿里云百炼 DeepSeek-V3.2 对话模型（OpenAI 兼容接口）', 1)
ON DUPLICATE KEY UPDATE
  model_name = VALUES(model_name),
  vendor = VALUES(vendor),
  vendor_name = VALUES(vendor_name),
  description = VALUES(description),
  enabled = VALUES(enabled);

-- 2. 供应商配置（api_key 留空，需在管理后台填写或运行 node scripts/setup-aliyun-deepseek-v3.js <API密钥>）
INSERT INTO llm_provider_config
(provider_key, provider_name, provider_type, api_key, api_keys, base_url, base_urls, model_name, model_names, priority, enabled, description)
VALUES
('aliyun-deepseek', '阿里百炼 DeepSeek', 'aliyun', NULL, NULL, 'https://dashscope.aliyuncs.com/compatible-mode/v1', JSON_ARRAY('https://dashscope.aliyuncs.com/compatible-mode/v1'), 'deepseek-v3.2', JSON_ARRAY('deepseek-v3.2', 'deepseek-v3.1'), 5, 1, '阿里云百炼 DeepSeek-V3.2。接口：https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions。官网：https://bailian.console.aliyun.com')
ON DUPLICATE KEY UPDATE
  provider_name = VALUES(provider_name),
  base_url = VALUES(base_url),
  base_urls = VALUES(base_urls),
  model_name = VALUES(model_name),
  model_names = VALUES(model_names),
  description = VALUES(description),
  enabled = 1;

-- 3. 模型-供应商关联
INSERT INTO ai_model_api_mapping (model_key, provider_key, provider_type, priority, enabled)
VALUES ('deepseek-v3', 'aliyun-deepseek', 'chat', 1, 1)
ON DUPLICATE KEY UPDATE provider_key = VALUES(provider_key), priority = VALUES(priority), enabled = 1;
