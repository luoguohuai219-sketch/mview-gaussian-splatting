-- 私密相册：用户与智能体均可拥有，聊天中对方可查看
-- 执行: mysql -u root -p 3d_album < sql/add_private_albums.sql

-- 相册表：owner_type='user' 时 owner_id=users.id；'agent' 时 owner_id=ai_agents.id
CREATE TABLE IF NOT EXISTS private_albums (
  id INT PRIMARY KEY AUTO_INCREMENT,
  owner_type ENUM('user','agent') NOT NULL,
  owner_id INT NOT NULL COMMENT '用户ID 或 智能体ID',
  name VARCHAR(100) NOT NULL DEFAULT '未命名相册',
  cover_oss_key VARCHAR(500) DEFAULT NULL COMMENT '封面图 MinIO key',
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_owner (owner_type, owner_id),
  INDEX idx_created_at (created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='私密相册';

-- 相册内媒体
CREATE TABLE IF NOT EXISTS private_album_media (
  id INT PRIMARY KEY AUTO_INCREMENT,
  album_id INT NOT NULL,
  oss_key VARCHAR(500) NOT NULL COMMENT 'MinIO 存储 key',
  media_type ENUM('image','video') DEFAULT 'image',
  sort_order INT DEFAULT 0,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_album_id (album_id),
  FOREIGN KEY (album_id) REFERENCES private_albums(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='私密相册媒体';
