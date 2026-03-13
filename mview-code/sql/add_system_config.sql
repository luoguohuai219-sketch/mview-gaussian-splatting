-- 系统配置表（键值，用于默认对话供应商等）
USE 3d_album;

CREATE TABLE IF NOT EXISTS system_config (
  id INT PRIMARY KEY AUTO_INCREMENT,
  config_key VARCHAR(100) NOT NULL COMMENT '配置键',
  config_value VARCHAR(500) DEFAULT NULL COMMENT '配置值',
  description VARCHAR(255) DEFAULT NULL COMMENT '说明',
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uk_config_key (config_key),
  INDEX idx_config_key (config_key)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='系统配置（如默认对话供应商）';

-- 默认对话供应商：未单独配置的智能体使用的 LLM provider_key（如 volcengine、volcengine-2.0-lite、aliyun）
INSERT INTO system_config (config_key, config_value, description) VALUES
  ('default_chat_provider_key', NULL, '系统默认对话供应商（llm_provider_config.provider_key），为空则按优先级取第一个已启用供应商')
ON DUPLICATE KEY UPDATE description = VALUES(description);
