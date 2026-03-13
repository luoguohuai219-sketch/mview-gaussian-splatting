-- 更新智能体年龄系统
-- 1. 添加智能体具体年龄字段
-- 2. 更新年龄标签为新的年龄段分类

USE 3d_album;

-- ============================================
-- 1. 添加智能体具体年龄字段
-- ============================================
ALTER TABLE ai_agents 
ADD COLUMN IF NOT EXISTS age INT COMMENT '智能体具体年龄（如：25）';

-- 添加年龄索引以便筛选
CREATE INDEX IF NOT EXISTS idx_age ON ai_agents(age);

-- ============================================
-- 2. 更新年龄标签为新的年龄段分类
-- ============================================

-- 先禁用旧标签
UPDATE ai_agent_tags 
SET enabled = 0 
WHERE category_key = 'age';

-- 插入新的年龄段标签
INSERT INTO ai_agent_tags (category_key, tag_key, tag_name, tag_value, icon, color, display_order, enabled) VALUES
  ('age', 'preschool', '学龄前', '3-6', '👶', '#FF9800', 1, 1),
  ('age', 'elementary', '小学', '6-12', '🧒', '#4CAF50', 2, 1),
  ('age', 'middle_school', '中学', '12-15', '👦', '#00BCD4', 3, 1),
  ('age', 'high_school', '高中', '15-18', '👨‍🎓', '#2196F3', 4, 1),
  ('age', 'university', '大学', '18-22', '👨‍🎓', '#9C27B0', 5, 1),
  ('age', 'twenties', '22-30岁', '22-30', '👤', '#607D8B', 6, 1),
  ('age', 'thirties', '30-40岁', '30-40', '👔', '#795548', 7, 1),
  ('age', 'forties', '40-50岁', '40-50', '👔', '#673AB7', 8, 1),
  ('age', 'fifties', '50-60岁', '50-60', '👴', '#FF5722', 9, 1),
  ('age', 'sixties', '60-70岁', '60-70', '👴', '#9E9E9E', 10, 1),
  ('age', 'seventies', '70-80岁', '70-80', '👴', '#424242', 11, 1),
  ('age', 'eighties_plus', '80岁以上', '80+', '👴', '#212121', 12, 1)
ON DUPLICATE KEY UPDATE 
  tag_name = VALUES(tag_name),
  tag_value = VALUES(tag_value),
  icon = VALUES(icon),
  color = VALUES(color),
  display_order = VALUES(display_order),
  enabled = VALUES(enabled);
