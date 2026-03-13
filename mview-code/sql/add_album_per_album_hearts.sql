-- 每个相册独立心意值 + 按相册解锁
-- 执行: mysql -u root -p 3d_album < sql/add_album_per_album_hearts.sql

-- 相册表：本相册打开所需心意（0=免费）
ALTER TABLE private_albums ADD COLUMN required_hearts INT NOT NULL DEFAULT 0 COMMENT '打开本相册所需心意(0=免费)' AFTER cover_oss_key;

-- 按相册解锁记录（替代原“按拥有者整体解锁”）
CREATE TABLE IF NOT EXISTS album_unlocks (
  id INT PRIMARY KEY AUTO_INCREMENT,
  viewer_user_id INT NOT NULL COMMENT '查看者用户ID',
  album_id INT NOT NULL COMMENT '相册ID',
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uniq_viewer_album (viewer_user_id, album_id),
  INDEX idx_viewer (viewer_user_id),
  INDEX idx_album (album_id),
  FOREIGN KEY (album_id) REFERENCES private_albums(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='按相册解锁记录';
