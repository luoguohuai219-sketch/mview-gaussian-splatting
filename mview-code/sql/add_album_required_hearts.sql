-- 私密相册：打开所需心意（用户与智能体可设置）
-- 1心意 = 100 积分，扣费时按积分扣除
-- 执行: mysql -u root -p 3d_album < sql/add_album_required_hearts.sql

-- 用户表：打开我的相册需要多少心意（0=免费）
ALTER TABLE users ADD COLUMN album_required_hearts INT NOT NULL DEFAULT 0 COMMENT '打开我的私密相册所需心意(0=免费)';

-- 智能体表：打开该智能体相册需要多少心意（0=免费）
ALTER TABLE ai_agents ADD COLUMN album_required_hearts INT NOT NULL DEFAULT 0 COMMENT '打开私密相册所需心意(0=免费)';

-- 解锁记录：谁已为谁付过心意（同一对方只扣一次）
CREATE TABLE IF NOT EXISTS private_album_unlocks (
  id INT PRIMARY KEY AUTO_INCREMENT,
  viewer_user_id INT NOT NULL COMMENT '查看者用户ID',
  owner_type ENUM('user','agent') NOT NULL,
  owner_id INT NOT NULL COMMENT '相册拥有者ID(用户或智能体)',
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uniq_viewer_owner (viewer_user_id, owner_type, owner_id),
  INDEX idx_viewer (viewer_user_id),
  INDEX idx_owner (owner_type, owner_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='私密相册解锁记录';
