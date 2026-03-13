-- 知识库检索系统表结构
-- 用于存储提示词模板、风格参考、优化指南等知识

USE 3d_album;

-- 知识库分类表
CREATE TABLE IF NOT EXISTS knowledge_base_category (
  id INT PRIMARY KEY AUTO_INCREMENT,
  category_key VARCHAR(50) UNIQUE NOT NULL COMMENT '分类标识（如：prompt_templates、art_styles、optimization_guides）',
  category_name VARCHAR(100) NOT NULL COMMENT '分类名称（如：提示词模板、艺术风格、优化指南）',
  description TEXT COMMENT '分类说明',
  priority INT DEFAULT 100 COMMENT '优先级（数字越小优先级越高）',
  enabled TINYINT DEFAULT 1 COMMENT '是否启用：1=启用，0=禁用',
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_category_key (category_key),
  INDEX idx_enabled (enabled),
  INDEX idx_priority (priority)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='知识库分类表';

-- 知识库条目表
CREATE TABLE IF NOT EXISTS knowledge_base_item (
  id INT PRIMARY KEY AUTO_INCREMENT,
  category_id INT NOT NULL COMMENT '分类ID',
  title VARCHAR(200) NOT NULL COMMENT '标题',
  content TEXT NOT NULL COMMENT '内容（支持Markdown）',
  keywords TEXT COMMENT '关键词（JSON数组，用于关键词检索）',
  embedding_vector JSON COMMENT '向量嵌入（JSON数组，用于语义检索）',
  metadata JSON COMMENT '元数据（JSON对象，存储额外信息如：风格、标签等）',
  usage_count INT DEFAULT 0 COMMENT '使用次数',
  enabled TINYINT DEFAULT 1 COMMENT '是否启用：1=启用，0=禁用',
  created_by BIGINT COMMENT '创建者ID',
  updated_by BIGINT COMMENT '更新者ID',
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  FOREIGN KEY (category_id) REFERENCES knowledge_base_category(id) ON DELETE CASCADE,
  INDEX idx_category_id (category_id),
  INDEX idx_enabled (enabled),
  INDEX idx_usage_count (usage_count),
  FULLTEXT INDEX ft_content (content),
  FULLTEXT INDEX ft_title (title)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='知识库条目表';

-- 插入默认分类
INSERT INTO knowledge_base_category (category_key, category_name, description, priority, enabled) VALUES
('prompt_templates', '提示词模板', '高质量图片生成提示词模板库', 1, 1),
('art_styles', '艺术风格', '各种艺术风格的特征描述和关键词', 2, 1),
('optimization_guides', '优化指南', '提示词优化和图片生成最佳实践', 3, 1),
('technical_docs', '技术文档', 'API文档和技术规范', 4, 1),
('user_prompts', '用户提示词', '用户生成的高质量提示词历史', 5, 1)
ON DUPLICATE KEY UPDATE 
  category_name = VALUES(category_name),
  description = VALUES(description),
  priority = VALUES(priority);

-- 插入示例提示词模板
INSERT INTO knowledge_base_item (category_id, title, content, keywords, metadata, enabled) 
SELECT 
  id,
  '高质量风景图提示词模板',
  'landscape, [季节], [天气], [时间], [构图], [色彩], [细节], high quality, 4k, professional photography',
  JSON_ARRAY('landscape', '风景', '模板', 'template'),
  JSON_OBJECT('season', 'all', 'type', 'template', 'quality', 'high'),
  1
FROM knowledge_base_category WHERE category_key = 'prompt_templates'
LIMIT 1;

INSERT INTO knowledge_base_item (category_id, title, content, keywords, metadata, enabled) 
SELECT 
  id,
  '人物肖像提示词模板',
  'portrait, [人物特征], [表情], [光线], [背景], [风格], detailed, high quality, 4k, professional',
  JSON_ARRAY('portrait', '人物', '肖像', 'template'),
  JSON_OBJECT('type', 'template', 'quality', 'high'),
  1
FROM knowledge_base_category WHERE category_key = 'prompt_templates'
LIMIT 1;

-- 插入示例艺术风格
INSERT INTO knowledge_base_item (category_id, title, content, keywords, metadata, enabled) 
SELECT 
  id,
  '赛博朋克风格',
  'cyberpunk style, neon colors (blue, pink, purple), futuristic cityscape, high contrast, neon glow effects, night scene, sci-fi atmosphere, cyberpunk aesthetic',
  JSON_ARRAY('cyberpunk', '赛博朋克', 'neon', '霓虹', 'futuristic', '未来'),
  JSON_OBJECT('style', 'cyberpunk', 'colors', JSON_ARRAY('blue', 'pink', 'purple'), 'mood', 'futuristic'),
  1
FROM knowledge_base_category WHERE category_key = 'art_styles'
LIMIT 1;

INSERT INTO knowledge_base_item (category_id, title, content, keywords, metadata, enabled) 
SELECT 
  id,
  '梵高风格',
  'Van Gogh style, post-impressionist, bold brushstrokes, vibrant colors (yellow, blue, green), swirling patterns, expressive, emotional, artistic, masterpiece',
  JSON_ARRAY('Van Gogh', '梵高', 'impressionist', '印象派', 'brushstrokes', '笔触'),
  JSON_OBJECT('style', 'van_gogh', 'period', 'post-impressionist', 'technique', 'bold brushstrokes'),
  1
FROM knowledge_base_category WHERE category_key = 'art_styles'
LIMIT 1;

-- 插入示例优化指南
INSERT INTO knowledge_base_item (category_id, title, content, keywords, metadata, enabled) 
SELECT 
  id,
  '提示词优化最佳实践',
  '1. 使用英文，专业且详细\n2. 包含：主体、风格、构图、色彩、光线、细节、氛围、质量\n3. 使用逗号分隔的关键词\n4. 避免过于抽象的描述\n5. 微调时，只描述需要修改的部分，保持简洁',
  JSON_ARRAY('optimization', '优化', 'best practices', '最佳实践', 'prompt', '提示词'),
  JSON_OBJECT('type', 'guide', 'level', 'beginner'),
  1
FROM knowledge_base_category WHERE category_key = 'optimization_guides'
LIMIT 1;
