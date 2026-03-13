-- Banana Pro 模板系统优化 - 创建新表部分
-- 只包含CREATE TABLE和INSERT语句，不包含ALTER TABLE

-- ==========================================
-- 2. 创建模板收藏表
-- ==========================================

CREATE TABLE IF NOT EXISTS banana_pro_template_favorites (
  id BIGINT PRIMARY KEY AUTO_INCREMENT,
  template_id BIGINT NOT NULL COMMENT '模板ID',
  user_id BIGINT NOT NULL COMMENT '用户ID',
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP COMMENT '收藏时间',
  
  UNIQUE KEY uk_template_user (template_id, user_id),
  INDEX idx_user (user_id),
  INDEX idx_template (template_id),
  INDEX idx_created_at (created_at),
  
  FOREIGN KEY (template_id) REFERENCES banana_pro_templates(id) ON DELETE CASCADE
) COMMENT='BananaPro 模板收藏记录';

-- ==========================================
-- 3. 创建模板评分表
-- ==========================================

CREATE TABLE IF NOT EXISTS banana_pro_template_ratings (
  id BIGINT PRIMARY KEY AUTO_INCREMENT,
  template_id BIGINT NOT NULL COMMENT '模板ID',
  user_id BIGINT NOT NULL COMMENT '用户ID',
  rating TINYINT NOT NULL COMMENT '评分（1-5星）',
  comment TEXT COMMENT '评价内容',
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP COMMENT '评分时间',
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP COMMENT '更新时间',
  
  UNIQUE KEY uk_template_user (template_id, user_id),
  INDEX idx_user (user_id),
  INDEX idx_template (template_id),
  INDEX idx_rating (rating),
  INDEX idx_created_at (created_at),
  
  FOREIGN KEY (template_id) REFERENCES banana_pro_templates(id) ON DELETE CASCADE,
  
  CONSTRAINT chk_rating CHECK (rating >= 1 AND rating <= 5)
) COMMENT='BananaPro 模板评分记录';

-- ==========================================
-- 4. 创建模板下载记录表
-- ==========================================

CREATE TABLE IF NOT EXISTS banana_pro_template_downloads (
  id BIGINT PRIMARY KEY AUTO_INCREMENT,
  template_id BIGINT NOT NULL COMMENT '模板ID',
  user_id BIGINT COMMENT '用户ID（游客为NULL）',
  ip_address VARCHAR(50) COMMENT '下载IP地址',
  user_agent TEXT COMMENT '用户代理',
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP COMMENT '下载时间',
  
  INDEX idx_template (template_id),
  INDEX idx_user (user_id),
  INDEX idx_created_at (created_at),
  
  FOREIGN KEY (template_id) REFERENCES banana_pro_templates(id) ON DELETE CASCADE
) COMMENT='BananaPro 模板下载记录';

-- ==========================================
-- 5. 创建模板分类表（标准化分类）
-- ==========================================

CREATE TABLE IF NOT EXISTS banana_pro_template_categories (
  id BIGINT PRIMARY KEY AUTO_INCREMENT,
  name VARCHAR(100) NOT NULL COMMENT '分类名称',
  name_en VARCHAR(100) COMMENT '英文名称',
  description TEXT COMMENT '分类描述',
  icon VARCHAR(100) COMMENT '分类图标（emoji或图标名）',
  parent_id BIGINT COMMENT '父分类ID（用于多级分类）',
  sort_order INT DEFAULT 0 COMMENT '排序权重',
  is_enabled TINYINT(1) DEFAULT 1 COMMENT '是否启用',
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  
  UNIQUE KEY uk_name (name),
  INDEX idx_parent (parent_id),
  INDEX idx_sort_order (sort_order)
) COMMENT='BananaPro 模板分类（标准化）';

-- 插入默认分类（参考主流AI网站）
INSERT INTO banana_pro_template_categories (name, name_en, description, icon, sort_order) VALUES
('人物肖像', 'Portrait', '人物头像、半身像、全身像等', '👤', 100),
('风景场景', 'Landscape', '自然风景、城市景观、建筑等', '🏞️', 90),
('动漫二次元', 'Anime', '动漫风格、二次元角色等', '🎨', 80),
('产品渲染', 'Product', '产品展示、商业摄影等', '📦', 70),
('艺术创作', 'Artistic', '艺术风格、抽象艺术等', '🎭', 60),
('游戏素材', 'Game Asset', '游戏角色、场景、道具等', '🎮', 50),
('科幻未来', 'Sci-Fi', '科幻场景、未来科技等', '🚀', 40),
('魔幻奇幻', 'Fantasy', '魔法、奇幻世界等', '🔮', 30),
('写实摄影', 'Photography', '真实感摄影风格', '📷', 20),
('其他', 'Others', '其他未分类模板', '📂', 10)
ON DUPLICATE KEY UPDATE updated_at = CURRENT_TIMESTAMP;

-- ==========================================
-- 6. 创建模板标签表（多对多关系）
-- ==========================================

CREATE TABLE IF NOT EXISTS banana_pro_template_tags (
  id BIGINT PRIMARY KEY AUTO_INCREMENT,
  name VARCHAR(50) NOT NULL COMMENT '标签名称',
  name_en VARCHAR(50) COMMENT '英文名称',
  category VARCHAR(50) COMMENT '标签分类（如：风格、主题、技术等）',
  usage_count INT DEFAULT 0 COMMENT '使用次数',
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  
  UNIQUE KEY uk_name (name),
  INDEX idx_category (category),
  INDEX idx_usage_count (usage_count)
) COMMENT='BananaPro 模板标签（标准化）';

-- 插入默认标签
INSERT INTO banana_pro_template_tags (name, name_en, category) VALUES
-- 风格标签
('写实风格', 'Realistic', '风格'),
('动漫风格', 'Anime', '风格'),
('卡通风格', 'Cartoon', '风格'),
('水彩风格', 'Watercolor', '风格'),
('油画风格', 'Oil Painting', '风格'),
('赛博朋克', 'Cyberpunk', '风格'),
('蒸汽朋克', 'Steampunk', '风格'),
('极简风格', 'Minimalist', '风格'),
('复古风格', 'Vintage', '风格'),
-- 主题标签
('人物', 'Character', '主题'),
('风景', 'Landscape', '主题'),
('动物', 'Animal', '主题'),
('建筑', 'Architecture', '主题'),
('食物', 'Food', '主题'),
('科技', 'Technology', '主题'),
('自然', 'Nature', '主题'),
-- 技术标签
('ControlNet', 'ControlNet', '技术'),
('LoRA', 'LoRA', '技术'),
('Inpainting', 'Inpainting', '技术'),
('高清修复', 'Hires Fix', '技术')
ON DUPLICATE KEY UPDATE updated_at = CURRENT_TIMESTAMP;

-- 创建模板-标签关联表
CREATE TABLE IF NOT EXISTS banana_pro_template_tag_mapping (
  id BIGINT PRIMARY KEY AUTO_INCREMENT,
  template_id BIGINT NOT NULL COMMENT '模板ID',
  tag_id BIGINT NOT NULL COMMENT '标签ID',
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  
  UNIQUE KEY uk_template_tag (template_id, tag_id),
  INDEX idx_template (template_id),
  INDEX idx_tag (tag_id),
  
  FOREIGN KEY (template_id) REFERENCES banana_pro_templates(id) ON DELETE CASCADE,
  FOREIGN KEY (tag_id) REFERENCES banana_pro_template_tags(id) ON DELETE CASCADE
) COMMENT='BananaPro 模板-标签关联';

-- ==========================================
-- 7. 创建模板导出日志表
-- ==========================================

CREATE TABLE IF NOT EXISTS banana_pro_template_export_logs (
  id BIGINT PRIMARY KEY AUTO_INCREMENT,
  user_id BIGINT COMMENT '用户ID',
  template_ids JSON NOT NULL COMMENT '导出的模板ID列表',
  export_format VARCHAR(20) DEFAULT 'json' COMMENT '导出格式：json, yaml, etc',
  file_path TEXT COMMENT '导出文件路径',
  file_size INT COMMENT '文件大小（字节）',
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  
  INDEX idx_user (user_id),
  INDEX idx_created_at (created_at)
) COMMENT='BananaPro 模板导出日志';

-- 完成
SELECT '✅ 所有新表创建成功！' AS status;
