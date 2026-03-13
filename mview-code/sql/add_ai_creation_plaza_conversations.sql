-- AI创作广场对话记录表（持久化到服务器，支持跨设备同步）
CREATE TABLE IF NOT EXISTS ai_creation_plaza_conversations (
  id BIGINT PRIMARY KEY AUTO_INCREMENT,
  user_id BIGINT NOT NULL COMMENT '用户ID',
  messages JSON COMMENT '对话消息列表 [{role, content, imageUrl, generationPrompt, timestamp}]',
  template_key VARCHAR(64) DEFAULT 'ai-creation' COMMENT '当前模板 key',
  deep_thinking TINYINT(1) DEFAULT 0 COMMENT '深度思考模式 0关1开',
  generate_mode TINYINT(1) DEFAULT 0 COMMENT '生成模式 0关1开',
  refine_mode TINYINT(1) DEFAULT 0 COMMENT '微调模式 0关1开',
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,

  UNIQUE KEY uk_user_id (user_id),
  INDEX idx_updated_at (updated_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='AI创作广场对话记录';
