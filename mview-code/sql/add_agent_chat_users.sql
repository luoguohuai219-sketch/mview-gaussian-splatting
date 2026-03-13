-- 为智能体添加指定聊天人功能
-- 支持每个智能体设置与特定用户聊天

-- 检查并添加allowed_user_ids字段
SET @col_exists = 0;
SELECT COUNT(*) INTO @col_exists 
FROM INFORMATION_SCHEMA.COLUMNS 
WHERE TABLE_SCHEMA = DATABASE() 
AND TABLE_NAME = 'ai_agents' 
AND COLUMN_NAME = 'allowed_user_ids';

SET @sql_add_col = IF(@col_exists = 0,
  'ALTER TABLE ai_agents ADD COLUMN allowed_user_ids TEXT COMMENT "允许聊天的用户ID列表（JSON数组）"',
  'SELECT "allowed_user_ids字段已存在" AS message');
PREPARE stmt FROM @sql_add_col;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- 创建关联表（更灵活，支持更多信息）
CREATE TABLE IF NOT EXISTS ai_agent_chat_users (
  id BIGINT PRIMARY KEY AUTO_INCREMENT,
  agent_id INT NOT NULL COMMENT '智能体ID',
  user_id BIGINT NOT NULL COMMENT '用户ID',
  status TINYINT DEFAULT 1 COMMENT '状态：1=启用，0=禁用',
  priority INT DEFAULT 100 COMMENT '优先级（数字越小优先级越高）',
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uk_agent_user (agent_id, user_id),
  INDEX idx_agent_id (agent_id),
  INDEX idx_user_id (user_id),
  INDEX idx_status (status),
  FOREIGN KEY (agent_id) REFERENCES ai_agents(id) ON DELETE CASCADE,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='智能体指定聊天人关联表';

SELECT '✅ 智能体指定聊天人功能表创建完成！' AS status;
