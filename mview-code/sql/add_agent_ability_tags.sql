-- 能力/特质标签：与职业分离，避免「职业/技能」里混入非职业词（如共情、记住用户信息等）
-- 执行后：管理后台「职业/技能」区只展示职业类标签，「能力/特质」区单独展示能力类标签

USE 3d_album;

-- 1. 新增「能力/特质」分类（若不存在）
INSERT INTO ai_agent_tag_categories (category_key, category_name, category_type, description, display_order, enabled) VALUES
  ('ability', '能力/特质', 'multiple', '智能体的能力或特质（如共情、记忆、引导），与职业区分', 9, 1)
ON DUPLICATE KEY UPDATE
  category_name = VALUES(category_name),
  category_type = VALUES(category_type),
  description = VALUES(description);

-- 2. 删除误入 occupation 的能力类标签（按 tag_name 匹配）
DELETE FROM ai_agent_tags
WHERE category_key = 'occupation'
  AND tag_name IN (
    '共情', '记住用户信息', '情感感知', '主动引导', '友好陪伴',
    '记住对方说过的事', '自然转移话题', '发发'
  );

-- 3. 插入能力/特质标签（与 special_abilities 常用项一致）
INSERT INTO ai_agent_tags (category_key, tag_key, tag_name, icon, color, display_order, enabled) VALUES
  ('ability', 'empathetic', '共情', '❤️', '#E91E63', 1, 1),
  ('ability', 'remember_user', '记住用户信息', '🧠', '#2196F3', 2, 1),
  ('ability', 'emotional_perception', '情感感知', '🎭', '#9C27B0', 3, 1),
  ('ability', 'proactive_guide', '主动引导', '✨', '#FF9800', 4, 1),
  ('ability', 'friendly_companion', '友好陪伴', '🤝', '#4CAF50', 5, 1),
  ('ability', 'remember_said', '记住对方说过的事', '💬', '#00BCD4', 6, 1),
  ('ability', 'shift_topic', '自然转移话题', '🔄', '#607D8B', 7, 1)
ON DUPLICATE KEY UPDATE
  tag_name = VALUES(tag_name),
  icon = VALUES(icon),
  color = VALUES(color),
  display_order = VALUES(display_order);
