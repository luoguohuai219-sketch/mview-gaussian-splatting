-- 插入或更新 BananaPro API 配置（GrsAI）
-- 包含两个 API 密钥：sk-cccbea9456b14fe985077fc83ff94618 和 e77BYYQImOoYML8f0wIPvvYsPg

USE 3d_album;

-- 确保表存在
CREATE TABLE IF NOT EXISTS banana_pro_api_config (
  id INT PRIMARY KEY AUTO_INCREMENT,
  config_key VARCHAR(50) UNIQUE NOT NULL COMMENT '配置键（如：grsai）',
  config_name VARCHAR(100) NOT NULL COMMENT '配置名称（如：GrsAI API配置）',
  api_key VARCHAR(255) COMMENT 'API密钥（单个端点）',
  api_keys JSON COMMENT 'API密钥数组（多个端点）',
  base_url VARCHAR(500) COMMENT 'API基础URL（单个端点）',
  base_urls JSON COMMENT 'API基础URL数组（多个端点）',
  enabled TINYINT DEFAULT 1 COMMENT '是否启用：1=启用，0=禁用',
  description TEXT COMMENT '配置说明',
  created_by BIGINT COMMENT '创建者ID',
  updated_by BIGINT COMMENT '更新者ID',
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_config_key (config_key),
  INDEX idx_enabled (enabled)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='BananaPro API配置表';

-- 插入或更新配置
-- 配置说明：
-- 1. GrsAI主端点：https://grsaiapi.com（官网：https://grsai.ai）
-- 2. GrsAI备用端点：https://grsai.dakka.com.cn
-- 3. 速创端点：https://api.wuyinkeji.com（官网：https://api.wuyinkeji.com/）
INSERT INTO banana_pro_api_config (config_key, config_name, api_keys, base_urls, enabled, description) 
VALUES (
  'grsai', 
  'GrsAI + 速创 API配置',
  JSON_ARRAY(
    'sk-cccbea9456b14fe985077fc83ff94618',  -- GrsAI主端点密钥
    'sk-cccbea9456b14fe985077fc83ff94618',  -- GrsAI备用端点密钥
    'e77BYYQImOoYML8f0wIPvvYsPg'             -- 速创API密钥
  ),
  JSON_ARRAY(
    'https://grsaiapi.com',          -- GrsAI主端点（官网：https://grsai.ai）
    'https://grsai.dakka.com.cn',    -- GrsAI备用端点
    'https://api.wuyinkeji.com'      -- 速创端点（官网：https://api.wuyinkeji.com/）
  ),
  1,
  'GrsAI + 速创 API配置，支持多个端点故障切换。GrsAI官网：https://grsai.ai，速创官网：https://api.wuyinkeji.com/'
)
ON DUPLICATE KEY UPDATE 
  config_name = VALUES(config_name),
  api_keys = VALUES(api_keys),
  base_urls = VALUES(base_urls),
  description = VALUES(description),
  enabled = VALUES(enabled);

-- 验证插入结果
SELECT 
  id,
  config_key,
  config_name,
  JSON_LENGTH(api_keys) as api_key_count,
  JSON_LENGTH(base_urls) as base_url_count,
  enabled,
  description
FROM banana_pro_api_config 
WHERE config_key = 'grsai';
