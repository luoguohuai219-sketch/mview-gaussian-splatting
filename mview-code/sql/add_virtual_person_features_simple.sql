-- 虚拟人（智能体）增强功能 - 简化版
-- 将智能体视为虚拟人，添加头像、性格、行为设定等属性

USE 3d_album;

-- ============================================
-- 扩展智能体表，添加虚拟人属性
-- ============================================

-- 注意：如果列已存在，会报错但可以忽略

-- 添加头像字段
ALTER TABLE ai_agents ADD COLUMN avatar_url VARCHAR(500) COMMENT '头像URL（支持图片链接或base64）';

-- 添加性格描述
ALTER TABLE ai_agents ADD COLUMN personality TEXT COMMENT '性格描述（JSON格式，包含性格特点、说话风格等）';

-- 添加行为模式
ALTER TABLE ai_agents ADD COLUMN behavior_mode VARCHAR(50) DEFAULT 'friendly' COMMENT '行为模式（friendly=友好, professional=专业, casual=随意, formal=正式, creative=创意等）';

-- 添加响应风格
ALTER TABLE ai_agents ADD COLUMN response_style VARCHAR(50) DEFAULT 'balanced' COMMENT '响应风格（concise=简洁, detailed=详细, balanced=平衡, verbose=详细）';

-- 添加情绪状态
ALTER TABLE ai_agents ADD COLUMN emotional_state VARCHAR(50) DEFAULT 'neutral' COMMENT '情绪状态（happy=开心, neutral=中性, serious=严肃, cheerful=开朗等）';

-- 添加背景故事
ALTER TABLE ai_agents ADD COLUMN background_story TEXT COMMENT '背景故事（虚拟人的背景、经历等）';

-- 添加口头禅/常用语
ALTER TABLE ai_agents ADD COLUMN catchphrases JSON COMMENT '口头禅/常用语（JSON数组）';

-- 添加特殊能力
ALTER TABLE ai_agents ADD COLUMN special_abilities JSON COMMENT '特殊能力（JSON数组，如：["数据分析", "创意写作", "情感支持"]）';

-- 添加工作时段（虚拟人的活跃时间）
ALTER TABLE ai_agents ADD COLUMN active_hours JSON COMMENT '活跃时段（JSON对象，如：{"start": "09:00", "end": "18:00", "timezone": "Asia/Shanghai"}）';

-- 添加响应速度偏好
ALTER TABLE ai_agents ADD COLUMN response_speed VARCHAR(20) DEFAULT 'normal' COMMENT '响应速度偏好（fast=快速, normal=正常, thoughtful=深思熟虑）';

-- ============================================
-- 创建行为规则表
-- ============================================

CREATE TABLE IF NOT EXISTS ai_agent_behavior_rules (
    id INT PRIMARY KEY AUTO_INCREMENT,
    agent_id INT NOT NULL COMMENT '智能体ID',
    rule_type VARCHAR(50) NOT NULL COMMENT '规则类型（response_style=响应风格, topic_avoidance=话题回避, emotion_expression=情绪表达等）',
    rule_key VARCHAR(100) NOT NULL COMMENT '规则标识',
    rule_name VARCHAR(200) NOT NULL COMMENT '规则名称',
    rule_content TEXT NOT NULL COMMENT '规则内容（JSON格式，具体规则定义）',
    priority INT DEFAULT 100 COMMENT '优先级（数字越小优先级越高）',
    enabled TINYINT DEFAULT 1 COMMENT '是否启用',
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    INDEX idx_agent_id (agent_id),
    INDEX idx_rule_type (rule_type),
    INDEX idx_enabled (enabled),
    FOREIGN KEY (agent_id) REFERENCES ai_agents(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='智能体行为规则表';

-- ============================================
-- 创建交互模式表
-- ============================================

CREATE TABLE IF NOT EXISTS ai_agent_interaction_modes (
    id INT PRIMARY KEY AUTO_INCREMENT,
    agent_id INT NOT NULL COMMENT '智能体ID',
    mode_type VARCHAR(50) NOT NULL COMMENT '模式类型（greeting=问候, farewell=告别, question_handling=问题处理, error_handling=错误处理等）',
    mode_content TEXT NOT NULL COMMENT '模式内容（JSON格式，包含模板、触发条件等）',
    priority INT DEFAULT 100 COMMENT '优先级',
    enabled TINYINT DEFAULT 1 COMMENT '是否启用',
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    INDEX idx_agent_id (agent_id),
    INDEX idx_mode_type (mode_type),
    INDEX idx_enabled (enabled),
    FOREIGN KEY (agent_id) REFERENCES ai_agents(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='智能体交互模式表';

-- ============================================
-- 创建行为日志表（用于分析和优化）
-- ============================================

-- 创建行为日志表（分步创建，避免索引问题）
CREATE TABLE IF NOT EXISTS ai_agent_behavior_logs (
    id BIGINT PRIMARY KEY AUTO_INCREMENT,
    agent_id INT NOT NULL COMMENT '智能体ID',
    user_id BIGINT COMMENT '用户ID（不设置外键，因为users表结构可能不同）',
    interaction_type VARCHAR(50) COMMENT '交互类型（chat=对话, tool_call=工具调用, error=错误等）',
    behavior_data JSON COMMENT '行为数据（JSON格式，记录具体行为）',
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    INDEX idx_agent_id (agent_id),
    INDEX idx_interaction_type (interaction_type),
    INDEX idx_created_at (created_at),
    FOREIGN KEY (agent_id) REFERENCES ai_agents(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='智能体行为日志表';

-- 单独添加user_id索引（如果表已存在且索引不存在）
-- 注意：如果索引已存在会报错，可以忽略
CREATE INDEX idx_user_id ON ai_agent_behavior_logs(user_id);

-- ============================================
-- 更新现有智能体，添加默认虚拟人属性
-- ============================================

-- 为现有智能体设置默认行为模式
UPDATE ai_agents 
SET behavior_mode = 'professional',
    response_style = 'balanced',
    emotional_state = 'neutral',
    response_speed = 'normal'
WHERE behavior_mode IS NULL OR behavior_mode = '';
