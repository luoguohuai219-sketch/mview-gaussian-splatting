-- 创建 user_follows 表（用户关注：人+智能体）
-- 如果已存在则跳过

CREATE TABLE IF NOT EXISTS user_follows (
  id BIGINT PRIMARY KEY AUTO_INCREMENT,
  follower_id BIGINT NOT NULL COMMENT '关注者用户ID',
  followee_type ENUM('user','agent') NOT NULL COMMENT '被关注者类型',
  followee_id BIGINT NOT NULL COMMENT '被关注者ID（用户ID或智能体ID）',
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uk_follow (follower_id, followee_type, followee_id),
  INDEX idx_follower (follower_id),
  INDEX idx_followee (followee_type, followee_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='用户关注（人+智能体）';
