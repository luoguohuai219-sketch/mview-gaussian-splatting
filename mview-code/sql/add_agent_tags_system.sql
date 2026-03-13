-- 智能体多维度分类标签系统
-- 支持按性别、年龄、职业、爱好等多个维度对智能体进行分类

USE 3d_album;

-- ============================================
-- 1. 标签分类表（定义标签的维度）
-- ============================================
CREATE TABLE IF NOT EXISTS ai_agent_tag_categories (
  id INT PRIMARY KEY AUTO_INCREMENT,
  category_key VARCHAR(50) UNIQUE NOT NULL COMMENT '分类标识（如：gender, age, occupation, hobby）',
  category_name VARCHAR(100) NOT NULL COMMENT '分类名称（如：性别、年龄、职业、爱好）',
  category_type VARCHAR(20) NOT NULL DEFAULT 'single' COMMENT '分类类型：single=单选，multiple=多选',
  description TEXT COMMENT '分类说明',
  display_order INT DEFAULT 100 COMMENT '显示顺序（数字越小越靠前）',
  enabled TINYINT DEFAULT 1 COMMENT '是否启用：1=启用，0=禁用',
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_category_key (category_key),
  INDEX idx_enabled (enabled),
  INDEX idx_display_order (display_order)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='智能体标签分类表';

-- ============================================
-- 2. 标签值表（定义每个分类下的具体标签）
-- ============================================
CREATE TABLE IF NOT EXISTS ai_agent_tags (
  id INT PRIMARY KEY AUTO_INCREMENT,
  category_key VARCHAR(50) NOT NULL COMMENT '所属分类标识',
  tag_key VARCHAR(50) NOT NULL COMMENT '标签标识（如：male, female, 18-25, teacher）',
  tag_name VARCHAR(100) NOT NULL COMMENT '标签名称（如：男性、女性、18-25岁、教师）',
  tag_value VARCHAR(100) COMMENT '标签值（用于排序或计算，如：18, 25）',
  description TEXT COMMENT '标签说明',
  icon VARCHAR(50) COMMENT '图标（emoji或图标类名）',
  color VARCHAR(20) COMMENT '标签颜色（如：#FF5722）',
  display_order INT DEFAULT 100 COMMENT '显示顺序（数字越小越靠前）',
  enabled TINYINT DEFAULT 1 COMMENT '是否启用：1=启用，0=禁用',
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uk_category_tag (category_key, tag_key),
  INDEX idx_category_key (category_key),
  INDEX idx_tag_key (tag_key),
  INDEX idx_enabled (enabled),
  INDEX idx_display_order (display_order),
  FOREIGN KEY (category_key) REFERENCES ai_agent_tag_categories(category_key) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='智能体标签表';

-- ============================================
-- 3. 智能体-标签关联表
-- ============================================
CREATE TABLE IF NOT EXISTS ai_agent_tag_mapping (
  id INT PRIMARY KEY AUTO_INCREMENT,
  agent_id INT NOT NULL COMMENT '智能体ID',
  tag_id INT NOT NULL COMMENT '标签ID',
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uk_agent_tag (agent_id, tag_id),
  INDEX idx_agent_id (agent_id),
  INDEX idx_tag_id (tag_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='智能体标签关联表';

-- 添加外键约束（如果表存在）
-- 注意：MySQL 5.7不支持IF EXISTS，需要手动检查
-- 如果ai_agents表不存在，外键会在表创建后自动添加

-- ============================================
-- 4. 初始化标签分类
-- ============================================
INSERT INTO ai_agent_tag_categories (category_key, category_name, category_type, description, display_order, enabled) VALUES
  ('gender', '性别', 'single', '智能体的性别分类', 1, 1),
  ('age', '年龄', 'single', '智能体的年龄段分类', 2, 1),
  ('body_type', '体型', 'single', '智能体的体型特征分类', 3, 1),
  ('occupation', '职业', 'multiple', '智能体的职业分类（仅职业与专业技能），可多选', 4, 1),
  ('hobby', '爱好', 'multiple', '智能体的兴趣爱好分类，可多选', 5, 1),
  ('personality', '性格', 'multiple', '智能体的性格特征分类，可多选', 6, 1),
  ('region', '地区', 'single', '智能体代表的地区或文化背景', 7, 1),
  ('language', '语言', 'multiple', '智能体支持的语言', 8, 1),
  ('ability', '能力/特质', 'multiple', '智能体的能力或特质（如共情、记忆、引导），与职业区分', 9, 1)
ON DUPLICATE KEY UPDATE 
  category_name = VALUES(category_name),
  category_type = VALUES(category_type),
  description = VALUES(description);

-- ============================================
-- 5. 初始化标签值
-- ============================================

-- 性别标签
INSERT INTO ai_agent_tags (category_key, tag_key, tag_name, icon, color, display_order, enabled) VALUES
  ('gender', 'male', '男性', '👨', '#2196F3', 1, 1),
  ('gender', 'female', '女性', '👩', '#E91E63', 2, 1),
  ('gender', 'neutral', '中性', '🤖', '#9E9E9E', 3, 1)
ON DUPLICATE KEY UPDATE 
  tag_name = VALUES(tag_name),
  icon = VALUES(icon),
  color = VALUES(color);

-- 年龄标签
INSERT INTO ai_agent_tags (category_key, tag_key, tag_name, tag_value, icon, color, display_order, enabled) VALUES
  ('age', 'child', '儿童', '0-12', '👶', '#FF9800', 1, 1),
  ('age', 'teen', '青少年', '13-17', '🧒', '#4CAF50', 2, 1),
  ('age', 'young_adult', '青年', '18-25', '👦', '#00BCD4', 3, 1),
  ('age', 'adult', '成年', '26-35', '👨', '#2196F3', 4, 1),
  ('age', 'middle_age', '中年', '36-50', '👔', '#673AB7', 5, 1),
  ('age', 'senior', '老年', '50+', '👴', '#795548', 6, 1)
ON DUPLICATE KEY UPDATE 
  tag_name = VALUES(tag_name),
  tag_value = VALUES(tag_value),
  icon = VALUES(icon),
  color = VALUES(color);

-- 体型标签
INSERT INTO ai_agent_tags (category_key, tag_key, tag_name, icon, color, display_order, enabled) VALUES
  ('body_type', 'slim', '瘦', '💃', '#E91E63', 1, 1),
  ('body_type', 'average', '标准', '👤', '#2196F3', 2, 1),
  ('body_type', 'athletic', '健壮', '💪', '#4CAF50', 3, 1),
  ('body_type', 'curvy', '丰满', '👗', '#FF9800', 4, 1),
  ('body_type', 'muscular', '肌肉型', '🏋️', '#FF5722', 5, 1),
  ('body_type', 'petite', '娇小', '🌸', '#E91E63', 6, 1),
  ('body_type', 'tall', '高挑', '📏', '#9C27B0', 7, 1),
  ('body_type', 'other', '其他', '👤', '#9E9E9E', 99, 1)
ON DUPLICATE KEY UPDATE 
  tag_name = VALUES(tag_name),
  icon = VALUES(icon),
  color = VALUES(color);

-- 职业标签
INSERT INTO ai_agent_tags (category_key, tag_key, tag_name, icon, color, display_order, enabled) VALUES
  ('occupation', 'teacher', '教师', '👨‍🏫', '#FF5722', 1, 1),
  ('occupation', 'doctor', '医生', '👨‍⚕️', '#F44336', 2, 1),
  ('occupation', 'engineer', '工程师', '👨‍💻', '#2196F3', 3, 1),
  ('occupation', 'designer', '设计师', '👨‍🎨', '#9C27B0', 4, 1),
  ('occupation', 'writer', '作家', '✍️', '#607D8B', 5, 1),
  ('occupation', 'artist', '艺术家', '🎨', '#E91E63', 6, 1),
  ('occupation', 'musician', '音乐家', '🎵', '#FF9800', 7, 1),
  ('occupation', 'chef', '厨师', '👨‍🍳', '#FF5722', 8, 1),
  ('occupation', 'athlete', '运动员', '🏃', '#4CAF50', 9, 1),
  ('occupation', 'scientist', '科学家', '👨‍🔬', '#00BCD4', 10, 1),
  ('occupation', 'business', '商务人士', '👔', '#795548', 11, 1),
  ('occupation', 'student', '学生', '👨‍🎓', '#9E9E9E', 12, 1),
  ('occupation', 'freelancer', '自由职业', '💼', '#607D8B', 13, 1),
  ('occupation', 'other', '其他', '👤', '#9E9E9E', 99, 1)
ON DUPLICATE KEY UPDATE 
  tag_name = VALUES(tag_name),
  icon = VALUES(icon),
  color = VALUES(color);

-- 职业标签（补充）
INSERT INTO ai_agent_tags (category_key, tag_key, tag_name, icon, color, display_order, enabled) VALUES
  ('occupation', 'nurse', '护士', '👩‍⚕️', '#F48FB1', 14, 1),
  ('occupation', 'pharmacist', '药剂师', '💊', '#CE93D8', 15, 1),
  ('occupation', 'fitness_coach', '健身教练', '💪', '#81C784', 16, 1),
  ('occupation', 'lawyer', '律师', '⚖️', '#90A4AE', 17, 1),
  ('occupation', 'finance', '金融从业者', '💰', '#FFD54F', 18, 1),
  ('occupation', 'accountant', '会计', '🧾', '#A5D6A7', 19, 1),
  ('occupation', 'programmer', '程序员', '💻', '#42A5F5', 20, 1),
  ('occupation', 'product_mgr', '产品经理', '📱', '#5C6BC0', 21, 1),
  ('occupation', 'game_designer', '游戏设计师', '🎮', '#7E57C2', 22, 1),
  ('occupation', 'data_analyst', '数据分析师', '📊', '#26C6DA', 23, 1),
  ('occupation', 'model', '模特', '👗', '#F06292', 24, 1),
  ('occupation', 'streamer', '主播/博主', '🎙️', '#FF7043', 25, 1),
  ('occupation', 'actor', '演员', '🎭', '#AB47BC', 26, 1),
  ('occupation', 'photographer', '摄影师', '📷', '#78909C', 27, 1),
  ('occupation', 'anchor', '主持人', '🎤', '#EC407A', 28, 1),
  ('occupation', 'researcher', '研究员', '🔬', '#29B6F6', 29, 1),
  ('occupation', 'professor', '教授', '🎓', '#8D6E63', 30, 1),
  ('occupation', 'barista', '咖啡师', '☕', '#BCAAA4', 31, 1),
  ('occupation', 'hairdresser', '美发师', '💇', '#F48FB1', 32, 1),
  ('occupation', 'flight_attend', '空乘人员', '✈️', '#80DEEA', 33, 1),
  ('occupation', 'fashion_desgn', '时尚设计师', '👒', '#CE93D8', 34, 1),
  ('occupation', 'architect', '建筑师', '🏛️', '#A1887F', 35, 1),
  ('occupation', 'military', '军人', '🪖', '#546E7A', 36, 1),
  ('occupation', 'police', '警察', '👮', '#1E88E5', 37, 1),
  ('occupation', 'farmer', '农民', '🌾', '#66BB6A', 38, 1)
ON DUPLICATE KEY UPDATE tag_name = VALUES(tag_name), icon = VALUES(icon), color = VALUES(color);

-- 爱好标签
INSERT INTO ai_agent_tags (category_key, tag_key, tag_name, icon, color, display_order, enabled) VALUES
  ('hobby', 'reading', '阅读', '📚', '#795548', 1, 1),
  ('hobby', 'music', '音乐', '🎵', '#E91E63', 2, 1),
  ('hobby', 'sports', '运动', '⚽', '#4CAF50', 3, 1),
  ('hobby', 'travel', '旅行', '✈️', '#2196F3', 4, 1),
  ('hobby', 'photography', '摄影', '📷', '#9C27B0', 5, 1),
  ('hobby', 'cooking', '烹饪', '🍳', '#FF5722', 6, 1),
  ('hobby', 'gaming', '游戏', '🎮', '#FF9800', 7, 1),
  ('hobby', 'art', '艺术', '🎨', '#E91E63', 8, 1),
  ('hobby', 'movie', '电影', '🎬', '#673AB7', 9, 1),
  ('hobby', 'technology', '科技', '💻', '#00BCD4', 10, 1),
  ('hobby', 'fashion', '时尚', '👗', '#E91E63', 11, 1),
  ('hobby', 'fitness', '健身', '💪', '#4CAF50', 12, 1),
  ('hobby', 'pet', '宠物', '🐶', '#FF9800', 13, 1),
  ('hobby', 'gardening', '园艺', '🌱', '#8BC34A', 14, 1),
  ('hobby', 'other', '其他', '🎯', '#9E9E9E', 99, 1)
ON DUPLICATE KEY UPDATE 
  tag_name = VALUES(tag_name),
  icon = VALUES(icon),
  color = VALUES(color);

-- 性格标签
INSERT INTO ai_agent_tags (category_key, tag_key, tag_name, icon, color, display_order, enabled) VALUES
  ('personality', 'outgoing', '外向', '😊', '#FF9800', 1, 1),
  ('personality', 'introverted', '内向', '🤔', '#2196F3', 2, 1),
  ('personality', 'humorous', '幽默', '😄', '#FFC107', 3, 1),
  ('personality', 'serious', '严肃', '😐', '#607D8B', 4, 1),
  ('personality', 'creative', '创意', '💡', '#9C27B0', 5, 1),
  ('personality', 'analytical', '分析型', '🔍', '#00BCD4', 6, 1),
  ('personality', 'empathetic', '共情', '❤️', '#E91E63', 7, 1),
  ('personality', 'logical', '逻辑型', '🧠', '#673AB7', 8, 1),
  ('personality', 'optimistic', '乐观', '☀️', '#FFC107', 9, 1),
  ('personality', 'calm', '冷静', '🧘', '#4CAF50', 10, 1)
ON DUPLICATE KEY UPDATE 
  tag_name = VALUES(tag_name),
  icon = VALUES(icon),
  color = VALUES(color);

-- 地区标签
INSERT INTO ai_agent_tags (category_key, tag_key, tag_name, icon, color, display_order, enabled) VALUES
  ('region', 'china', '中国', '🇨🇳', '#F44336', 1, 1),
  ('region', 'asia', '亚洲', '🌏', '#FF9800', 2, 1),
  ('region', 'europe', '欧洲', '🇪🇺', '#2196F3', 3, 1),
  ('region', 'america', '美洲', '🌎', '#4CAF50', 4, 1),
  ('region', 'global', '全球', '🌍', '#9E9E9E', 5, 1)
ON DUPLICATE KEY UPDATE 
  tag_name = VALUES(tag_name),
  icon = VALUES(icon),
  color = VALUES(color);

-- 语言标签
INSERT INTO ai_agent_tags (category_key, tag_key, tag_name, icon, color, display_order, enabled) VALUES
  ('language', 'chinese', '中文', '🇨🇳', '#F44336', 1, 1),
  ('language', 'english', '英语', '🇬🇧', '#2196F3', 2, 1),
  ('language', 'japanese', '日语', '🇯🇵', '#FF5722', 3, 1),
  ('language', 'korean', '韩语', '🇰🇷', '#E91E63', 4, 1),
  ('language', 'spanish', '西班牙语', '🇪🇸', '#FFC107', 5, 1),
  ('language', 'french', '法语', '🇫🇷', '#2196F3', 6, 1),
  ('language', 'german', '德语', '🇩🇪', '#607D8B', 7, 1),
  ('language', 'multilingual', '多语言', '🌐', '#9E9E9E', 8, 1)
ON DUPLICATE KEY UPDATE 
  tag_name = VALUES(tag_name),
  icon = VALUES(icon),
  color = VALUES(color);

-- 能力/特质标签（与职业区分：共情、记忆、引导等）
INSERT INTO ai_agent_tags (category_key, tag_key, tag_name, icon, color, display_order, enabled) VALUES
  ('ability', 'empathetic', '共情', '❤️', '#E91E63', 1, 1),
  ('ability', 'remember_user', '记住用户信息', '🧠', '#2196F3', 2, 1),
  ('ability', 'emotional_perception', '情感感知', '🎭', '#9C27B0', 3, 1),
  ('ability', 'proactive_guide', '主动引导', '✨', '#FF9800', 4, 1),
  ('ability', 'friendly_companion', '友好陪伴', '🤝', '#4CAF50', 5, 1),
  ('ability', 'remember_said', '记住对方说过的事', '💬', '#00BCD4', 6, 1),
  ('ability', 'shift_topic', '自然转移话题', '🔄', '#607D8B', 7, 1)
ON DUPLICATE KEY UPDATE tag_name = VALUES(tag_name), icon = VALUES(icon), color = VALUES(color), display_order = VALUES(display_order);
