-- 将 DeepSeek 内容审核 关联到 aliyun-deepseek（与 DeepSeek-V3.2 共用供应商）
-- 执行后无需单独配置「DeepSeek 内容审核」，使用 aliyun-deepseek 的 API Key 即可

USE 3d_album;

UPDATE ai_model_api_mapping
SET provider_key = 'aliyun-deepseek', priority = 1, enabled = 1
WHERE model_key = 'deepseek-moderation';
