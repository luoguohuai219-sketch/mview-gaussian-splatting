-- 智能体管理数据库索引优化
-- 用于提升大规模智能体查询性能

USE 3d_album;

-- ============================================
-- 智能体表索引
-- ============================================

-- 启用状态和优先级组合索引（用于快速筛选和排序）
ALTER TABLE ai_agents 
ADD INDEX idx_enabled_priority (enabled, priority);

-- 智能体标识索引（用于快速查找）
ALTER TABLE ai_agents 
ADD INDEX idx_agent_key (agent_key);

-- 创建时间索引（用于时间排序）
ALTER TABLE ai_agents 
ADD INDEX idx_created_at (created_at);

-- 全文搜索索引（用于名称和描述搜索）
ALTER TABLE ai_agents 
ADD FULLTEXT INDEX idx_name_desc (agent_name, description);

-- 使用次数索引（用于统计排序）
ALTER TABLE ai_agents 
ADD INDEX idx_usage_count (usage_count);

-- LLM服务商索引（用于按服务商筛选）
ALTER TABLE ai_agents 
ADD INDEX idx_llm_provider (llm_provider_key);

-- 默认智能体索引（用于快速查找默认智能体）
ALTER TABLE ai_agents 
ADD INDEX idx_is_default (is_default, enabled);

-- ============================================
-- 标签映射表索引
-- ============================================

-- 智能体ID索引（用于快速查找智能体的标签）
ALTER TABLE ai_agent_tag_mapping 
ADD INDEX idx_agent_id (agent_id);

-- 标签ID索引（用于快速查找标签关联的智能体）
ALTER TABLE ai_agent_tag_mapping 
ADD INDEX idx_tag_id (tag_id);

-- 唯一索引（防止重复关联）
ALTER TABLE ai_agent_tag_mapping 
ADD UNIQUE INDEX idx_agent_tag_unique (agent_id, tag_id);

-- ============================================
-- 标签表索引
-- ============================================

-- 分类和启用状态组合索引（用于快速筛选）
ALTER TABLE ai_agent_tags 
ADD INDEX idx_category_enabled (category_key, enabled);

-- 显示顺序索引（用于排序）
ALTER TABLE ai_agent_tags 
ADD INDEX idx_display_order (display_order);

-- ============================================
-- 标签分类表索引
-- ============================================

-- 显示顺序索引（用于排序）
ALTER TABLE ai_agent_tag_categories 
ADD INDEX idx_display_order (display_order);

-- 分类键索引（用于快速查找）
ALTER TABLE ai_agent_tag_categories 
ADD INDEX idx_category_key (category_key);

-- ============================================
-- 验证索引创建结果
-- ============================================

-- 查看ai_agents表的索引
SHOW INDEX FROM ai_agents;

-- 查看ai_agent_tag_mapping表的索引
SHOW INDEX FROM ai_agent_tag_mapping;

-- 查看ai_agent_tags表的索引
SHOW INDEX FROM ai_agent_tags;

-- 查看ai_agent_tag_categories表的索引
SHOW INDEX FROM ai_agent_tag_categories;
