-- 用户认证系统扩展
-- 为现有用户表添加认证相关字段

-- 添加用户角色字段（0: 普通用户, 1: 管理员）
ALTER TABLE users 
ADD COLUMN IF NOT EXISTS role TINYINT DEFAULT 0 COMMENT '用户角色：0=普通用户，1=管理员';

-- 确保现有用户状态字段存在（如果不存在）
ALTER TABLE users 
ADD COLUMN IF NOT EXISTS status TINYINT DEFAULT 1 COMMENT '用户状态：1=正常，0=禁用';

-- 创建会话表（用于存储验证码和Token黑名单）
CREATE TABLE IF NOT EXISTS sessions (
  id BIGINT PRIMARY KEY AUTO_INCREMENT,
  user_id BIGINT,
  session_key VARCHAR(100) NOT NULL UNIQUE COMMENT '会话键（如：sms:phone 或 token:jwt）',
  session_value TEXT COMMENT '会话值（验证码、Token等）',
  expires_at DATETIME NOT NULL COMMENT '过期时间',
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_session_key (session_key),
  INDEX idx_user_id (user_id),
  INDEX idx_expires_at (expires_at),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='会话表：存储验证码、Token等';

-- 清理过期会话的存储过程（可选）
DELIMITER //
CREATE PROCEDURE IF NOT EXISTS cleanup_expired_sessions()
BEGIN
  DELETE FROM sessions WHERE expires_at < NOW();
END //
DELIMITER ;

