-- Banana Pro 模板系统优化 SQL
-- 参考主流AI图片生成网站的最佳实践
-- 功能：模板分类、收藏、评分、下载、导入/导出

USE 3d_album;

-- ==========================================
-- 1. 优化主表：添加新字段
-- ==========================================
-- 注意：MySQL的ALTER TABLE ADD COLUMN不支持IF NOT EXISTS
-- 使用存储过程来实现安全添加列

DELIMITER $$

DROP PROCEDURE IF EXISTS add_column_if_not_exists$$
CREATE PROCEDURE add_column_if_not_exists(
  IN p_table_name VARCHAR(100),
  IN p_column_name VARCHAR(100),
  IN p_column_definition TEXT
)
BEGIN
  DECLARE column_exists INT DEFAULT 0;
  
  SELECT COUNT(*) INTO column_exists
  FROM information_schema.columns
  WHERE table_schema = DATABASE()
    AND table_name = p_table_name
    AND column_name = p_column_name;
  
  IF column_exists = 0 THEN
    SET @sql = CONCAT('ALTER TABLE ', p_table_name, ' ADD COLUMN ', p_column_name, ' ', p_column_definition);
    PREPARE stmt FROM @sql;
    EXECUTE stmt;
    DEALLOCATE PREPARE stmt;
  END IF;
END$$

DROP PROCEDURE IF EXISTS add_index_if_not_exists$$
CREATE PROCEDURE add_index_if_not_exists(
  IN p_table_name VARCHAR(100),
  IN p_index_name VARCHAR(100),
  IN p_index_definition TEXT
)
BEGIN
  DECLARE index_exists INT DEFAULT 0;
  
  SELECT COUNT(*) INTO index_exists
  FROM information_schema.statistics
  WHERE table_schema = DATABASE()
    AND table_name = p_table_name
    AND index_name = p_index_name;
  
  IF index_exists = 0 THEN
    SET @sql = CONCAT('ALTER TABLE ', p_table_name, ' ADD INDEX ', p_index_name, ' ', p_index_definition);
    PREPARE stmt FROM @sql;
    EXECUTE stmt;
    DEALLOCATE PREPARE stmt;
  END IF;
END$$

DELIMITER ;

-- 添加下载次数
CALL add_column_if_not_exists('banana_pro_templates', 'download_count', "INT DEFAULT 0 COMMENT '下载次数' AFTER like_count");

-- 添加收藏次数
CALL add_column_if_not_exists('banana_pro_templates', 'favorite_count', "INT DEFAULT 0 COMMENT '收藏次数' AFTER download_count");

-- 添加评分字段
CALL add_column_if_not_exists('banana_pro_templates', 'rating_avg', "DECIMAL(3, 2) DEFAULT 0.00 COMMENT '平均评分（0-5）' AFTER favorite_count");

CALL add_column_if_not_exists('banana_pro_templates', 'rating_count', "INT DEFAULT 0 COMMENT '评分人数' AFTER rating_avg");

-- 添加模板作者信息
CALL add_column_if_not_exists('banana_pro_templates', 'author_name', "VARCHAR(100) COMMENT '作者名称' AFTER user_id");

-- 添加模板状态（草稿、发布、下架）
CALL add_column_if_not_exists('banana_pro_templates', 'status', "VARCHAR(20) DEFAULT 'published' COMMENT '状态：draft=草稿, published=已发布, archived=已下架' AFTER author_name");

-- 添加语言字段
CALL add_column_if_not_exists('banana_pro_templates', 'language', "VARCHAR(10) DEFAULT 'zh-CN' COMMENT '语言：zh-CN=中文, en-US=英文' AFTER status");

-- 添加原始文件名（用于导入/导出）
CALL add_column_if_not_exists('banana_pro_templates', 'original_filename', "VARCHAR(255) COMMENT '原始文件名' AFTER file_size");

-- 添加缩略图MinIO key（替代thumbnail_url）
CALL add_column_if_not_exists('banana_pro_templates', 'thumbnail_minio_key', "VARCHAR(500) COMMENT '缩略图MinIO存储key' AFTER thumbnail_base64");

-- 添加是否精选（官方推荐）
CALL add_column_if_not_exists('banana_pro_templates', 'is_featured', "TINYINT(1) DEFAULT 0 COMMENT '是否精选：1=精选（首页展示），0=普通' AFTER is_public");

-- 添加排序权重
CALL add_column_if_not_exists('banana_pro_templates', 'sort_order', "INT DEFAULT 0 COMMENT '排序权重（数字越大越靠前）' AFTER is_featured");

-- 添加索引优化查询性能
CALL add_index_if_not_exists('banana_pro_templates', 'idx_status', '(status)');

CALL add_index_if_not_exists('banana_pro_templates', 'idx_category', '(category)');

CALL add_index_if_not_exists('banana_pro_templates', 'idx_is_featured', '(is_featured)');

CALL add_index_if_not_exists('banana_pro_templates', 'idx_rating', '(rating_avg)');

CALL add_index_if_not_exists('banana_pro_templates', 'idx_download_count', '(download_count)');

-- 清理存储过程
DROP PROCEDURE IF EXISTS add_column_if_not_exists;
DROP PROCEDURE IF EXISTS add_index_if_not_exists;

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

-- ==========================================
-- 8. 创建触发器：自动更新平均评分
-- ==========================================

DELIMITER //

-- 评分后更新平均分
DROP TRIGGER IF EXISTS trg_update_template_rating_after_insert//
CREATE TRIGGER trg_update_template_rating_after_insert
AFTER INSERT ON banana_pro_template_ratings
FOR EACH ROW
BEGIN
  UPDATE banana_pro_templates
  SET 
    rating_avg = (
      SELECT AVG(rating) 
      FROM banana_pro_template_ratings 
      WHERE template_id = NEW.template_id
    ),
    rating_count = (
      SELECT COUNT(*) 
      FROM banana_pro_template_ratings 
      WHERE template_id = NEW.template_id
    )
  WHERE id = NEW.template_id;
END//

-- 评分更新后重新计算平均分
DROP TRIGGER IF EXISTS trg_update_template_rating_after_update//
CREATE TRIGGER trg_update_template_rating_after_update
AFTER UPDATE ON banana_pro_template_ratings
FOR EACH ROW
BEGIN
  UPDATE banana_pro_templates
  SET 
    rating_avg = (
      SELECT AVG(rating) 
      FROM banana_pro_template_ratings 
      WHERE template_id = NEW.template_id
    ),
    rating_count = (
      SELECT COUNT(*) 
      FROM banana_pro_template_ratings 
      WHERE template_id = NEW.template_id
    )
  WHERE id = NEW.template_id;
END//

-- 评分删除后重新计算平均分
DROP TRIGGER IF EXISTS trg_update_template_rating_after_delete//
CREATE TRIGGER trg_update_template_rating_after_delete
AFTER DELETE ON banana_pro_template_ratings
FOR EACH ROW
BEGIN
  UPDATE banana_pro_templates
  SET 
    rating_avg = COALESCE((
      SELECT AVG(rating) 
      FROM banana_pro_template_ratings 
      WHERE template_id = OLD.template_id
    ), 0),
    rating_count = (
      SELECT COUNT(*) 
      FROM banana_pro_template_ratings 
      WHERE template_id = OLD.template_id
    )
  WHERE id = OLD.template_id;
END//

DELIMITER ;

-- ==========================================
-- 完成
-- ==========================================

SELECT '✅ Banana Pro 模板系统优化完成！' AS status;
SELECT '新增功能：' AS info;
SELECT '  1. 收藏功能（banana_pro_template_favorites）' AS feature_1;
SELECT '  2. 评分系统（banana_pro_template_ratings）' AS feature_2;
SELECT '  3. 下载记录（banana_pro_template_downloads）' AS feature_3;
SELECT '  4. 标准化分类（banana_pro_template_categories）' AS feature_4;
SELECT '  5. 标准化标签（banana_pro_template_tags）' AS feature_5;
SELECT '  6. 导出日志（banana_pro_template_export_logs）' AS feature_6;
SELECT '  7. 精选推荐（is_featured字段）' AS feature_7;
SELECT '  8. MinIO缩略图存储（thumbnail_minio_key）' AS feature_8;
