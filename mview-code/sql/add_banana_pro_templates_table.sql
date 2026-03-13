-- BananaPro 预设数据表（场景/模板）
-- 支持系统预设、用户预设和分享功能

USE 3d_album;

CREATE TABLE IF NOT EXISTS banana_pro_templates (
  id BIGINT PRIMARY KEY AUTO_INCREMENT,
  name VARCHAR(200) NOT NULL COMMENT '预设名称',
  description TEXT COMMENT '预设描述',
  type VARCHAR(20) NOT NULL DEFAULT 'scene' COMMENT '类型：scene=场景, template=模板',
  category VARCHAR(50) COMMENT '分类（如：人物、风景、产品等）',
  tags JSON COMMENT '标签数组（JSON格式）',
  
  -- 预设数据（JSON格式，包含完整的场景/模板数据）
  data JSON NOT NULL COMMENT '预设数据（JSON格式）',
  
  -- 图片数据（Base64或URL，用于缩略图）
  thumbnail_url TEXT COMMENT '缩略图URL',
  thumbnail_base64 TEXT COMMENT '缩略图Base64（备用）',
  
  -- 权限和归属
  is_system TINYINT(1) DEFAULT 0 COMMENT '是否系统预设：1=系统预设（所有用户可见），0=用户预设',
  user_id BIGINT COMMENT '创建者ID（系统预设为NULL）',
  is_public TINYINT(1) DEFAULT 0 COMMENT '是否公开分享：1=公开（所有用户可见），0=私有',
  
  -- 分享功能
  share_code VARCHAR(50) UNIQUE COMMENT '分享码（用于分享链接）',
  share_enabled TINYINT(1) DEFAULT 0 COMMENT '是否启用分享：1=启用，0=禁用',
  share_expires_at DATETIME COMMENT '分享过期时间（NULL表示永不过期）',
  
  -- 统计信息
  usage_count INT DEFAULT 0 COMMENT '使用次数',
  like_count INT DEFAULT 0 COMMENT '点赞数',
  view_count INT DEFAULT 0 COMMENT '查看次数',
  
  -- 元数据
  file_size INT COMMENT '文件大小（字节）',
  version VARCHAR(20) DEFAULT '1.0' COMMENT '版本号',
  
  -- 时间戳
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP COMMENT '创建时间',
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP COMMENT '更新时间',
  
  -- 索引
  INDEX idx_type (type),
  INDEX idx_is_system (is_system),
  INDEX idx_user_id (user_id),
  INDEX idx_is_public (is_public),
  INDEX idx_share_code (share_code),
  INDEX idx_category (category),
  INDEX idx_created_at (created_at),
  INDEX idx_usage_count (usage_count),
  INDEX idx_like_count (like_count),
  
  -- 外键约束（可选）
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='BananaPro预设数据表（场景/模板）';

-- 创建点赞记录表（用于记录用户点赞）
CREATE TABLE IF NOT EXISTS banana_pro_template_likes (
  id BIGINT PRIMARY KEY AUTO_INCREMENT,
  template_id BIGINT NOT NULL COMMENT '预设ID',
  user_id BIGINT NOT NULL COMMENT '用户ID',
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP COMMENT '点赞时间',
  UNIQUE KEY uk_template_user (template_id, user_id),
  INDEX idx_template_id (template_id),
  INDEX idx_user_id (user_id),
  FOREIGN KEY (template_id) REFERENCES banana_pro_templates(id) ON DELETE CASCADE,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='BananaPro预设点赞记录表';

-- 创建使用记录表（用于统计使用次数）
CREATE TABLE IF NOT EXISTS banana_pro_template_usage (
  id BIGINT PRIMARY KEY AUTO_INCREMENT,
  template_id BIGINT NOT NULL COMMENT '预设ID',
  user_id BIGINT COMMENT '用户ID（匿名用户为NULL）',
  used_at DATETIME DEFAULT CURRENT_TIMESTAMP COMMENT '使用时间',
  INDEX idx_template_id (template_id),
  INDEX idx_user_id (user_id),
  INDEX idx_used_at (used_at),
  FOREIGN KEY (template_id) REFERENCES banana_pro_templates(id) ON DELETE CASCADE,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='BananaPro预设使用记录表';
