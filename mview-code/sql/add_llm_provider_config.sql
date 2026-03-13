-- LLM服务商配置表（支持多个AI模型服务商）
-- 用于管理OpenAI、Claude、火山引擎、百度文心、阿里通义等

USE 3d_album;

-- 创建LLM服务商配置表
CREATE TABLE IF NOT EXISTS llm_provider_config (
  id INT PRIMARY KEY AUTO_INCREMENT,
  provider_key VARCHAR(50) UNIQUE NOT NULL COMMENT '服务商标识（如：volcengine、openai、claude、baidu、aliyun）',
  provider_name VARCHAR(100) NOT NULL COMMENT '服务商名称（如：火山引擎、OpenAI、Claude、百度文心、阿里通义）',
  provider_type VARCHAR(50) NOT NULL COMMENT '服务商类型（volcengine、openai、claude、baidu、aliyun等）',
  api_key VARCHAR(500) COMMENT 'API密钥（单个）',
  api_keys JSON COMMENT 'API密钥数组（多个，用于故障切换）',
  base_url VARCHAR(500) COMMENT 'API基础URL（单个）',
  base_urls JSON COMMENT 'API基础URL数组（多个，用于故障切换）',
  model_name VARCHAR(100) COMMENT '默认模型名称（如：doubao-seed-1-8-251228、gpt-4、claude-3等）',
  model_names JSON COMMENT '可用模型列表（JSON数组）',
  extra_config JSON COMMENT '额外配置（JSON对象，存储服务商特定的配置）',
  priority INT DEFAULT 100 COMMENT '优先级（数字越小优先级越高，用于故障切换）',
  enabled TINYINT DEFAULT 1 COMMENT '是否启用：1=启用，0=禁用',
  description TEXT COMMENT '配置说明',
  created_by BIGINT COMMENT '创建者ID',
  updated_by BIGINT COMMENT '更新者ID',
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_provider_key (provider_key),
  INDEX idx_provider_type (provider_type),
  INDEX idx_enabled (enabled),
  INDEX idx_priority (priority)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='LLM服务商配置表（支持多个AI模型服务商）';

-- 插入默认配置示例（火山引擎）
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
  'volcengine',
  '火山引擎豆包大模型',
  'volcengine',
  NULL, -- 需要用户配置
  'https://ark.cn-beijing.volces.com/api/v3',
  'doubao-seed-1-8-251228',
  1, -- 最高优先级
  1,
  '火山引擎豆包大模型1.8，支持多模态（文本+图片）输入。官网：https://www.volcengine.com/product/ark'
)
ON DUPLICATE KEY UPDATE 
  provider_name = VALUES(provider_name),
  base_url = VALUES(base_url),
  model_name = VALUES(model_name),
  description = VALUES(description);

-- 插入OpenAI配置示例（需要用户配置API密钥）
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
  'openai',
  'OpenAI GPT',
  'openai',
  NULL, -- 需要用户配置
  'https://api.openai.com/v1',
  'gpt-4',
  2,
  0, -- 默认禁用，需要配置API密钥后启用
  'OpenAI GPT模型，支持GPT-3.5和GPT-4。官网：https://platform.openai.com'
)
ON DUPLICATE KEY UPDATE 
  provider_name = VALUES(provider_name),
  base_url = VALUES(base_url),
  model_name = VALUES(model_name),
  description = VALUES(description);

-- 插入Claude配置示例（需要用户配置API密钥）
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
  'claude',
  'Anthropic Claude',
  'claude',
  NULL, -- 需要用户配置
  'https://api.anthropic.com/v1',
  'claude-3-opus-20240229',
  3,
  0, -- 默认禁用
  'Anthropic Claude模型，支持Claude 3系列。官网：https://www.anthropic.com'
)
ON DUPLICATE KEY UPDATE 
  provider_name = VALUES(provider_name),
  base_url = VALUES(base_url),
  model_name = VALUES(model_name),
  description = VALUES(description);

-- 插入阿里通义千问配置示例（需要用户配置API密钥）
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
  'aliyun',
  '阿里通义千问',
  'aliyun',
  NULL, -- 需要用户配置
  'https://dashscope.aliyuncs.com/api/v1',
  'qwen-turbo',
  4,
  0, -- 默认禁用，需要配置API密钥后启用
  '阿里云通义千问模型，支持通义千问系列。官网：https://help.aliyun.com/zh/model-studio/'
)
ON DUPLICATE KEY UPDATE 
  provider_name = VALUES(provider_name),
  base_url = VALUES(base_url),
  model_name = VALUES(model_name),
  description = VALUES(description);

-- 插入腾讯混元配置示例（需要用户配置API密钥）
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
  'tencent',
  '腾讯混元',
  'tencent',
  NULL, -- 需要用户配置
  'https://hunyuan.tencentcloudapi.com',
  'hunyuan-lite',
  5,
  0, -- 默认禁用，需要配置API密钥后启用
  '腾讯混元模型，支持混元系列。官网：https://cloud.tencent.com/product/hunyuan'
)
ON DUPLICATE KEY UPDATE 
  provider_name = VALUES(provider_name),
  base_url = VALUES(base_url),
  model_name = VALUES(model_name),
  description = VALUES(description);

-- 插入 GrsAI Gemini-3-Pro 配置（与 Banana Pro 共用 API 密钥）
-- 参考：https://grsai.com/dashboard/documents/chat
INSERT INTO llm_provider_config (
  provider_key,
  provider_name,
  provider_type,
  api_key,
  base_url,
  model_name,
  model_names,
  priority,
  enabled,
  description
) VALUES (
  'grsai',
  'Gemini-3-Pro',
  'grsai',
  NULL,
  'https://grsaiapi.com/v1',
  'gemini-3-pro',
  '["gemini-3-pro","gemini-2.5-pro","gemini-2.5-flash","gpt-4o-mini"]',
  50,
  0,
  'GrsAI 聚合平台，支持 Gemini-3-Pro。与 Banana Pro 共用 API 密钥。官网：https://grsai.ai'
)
ON DUPLICATE KEY UPDATE 
  provider_name = VALUES(provider_name),
  base_url = VALUES(base_url),
  model_name = VALUES(model_name),
  model_names = VALUES(model_names),
  description = VALUES(description);
