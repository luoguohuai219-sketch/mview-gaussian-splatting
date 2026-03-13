-- 智能体模板系统
-- 用于快速创建相似智能体

USE 3d_album;

-- ============================================
-- 智能体模板表
-- ============================================

CREATE TABLE IF NOT EXISTS ai_agent_templates (
    id INT PRIMARY KEY AUTO_INCREMENT,
    template_key VARCHAR(100) NOT NULL UNIQUE COMMENT '模板标识（唯一）',
    template_name VARCHAR(200) NOT NULL COMMENT '模板名称',
    description TEXT COMMENT '模板描述',
    category VARCHAR(50) COMMENT '模板分类（如：助手、客服、创作等）',
    
    -- 模板内容（支持变量替换）
    system_prompt_template TEXT NOT NULL COMMENT '系统提示词模板（支持{{变量名}}）',
    tools_config JSON COMMENT '默认工具配置',
    llm_provider_key VARCHAR(50) COMMENT '默认LLM服务商',
    knowledge_base_categories JSON COMMENT '默认知识库分类',
    
    -- 默认参数
    temperature DECIMAL(3,2) DEFAULT 0.7 COMMENT '默认温度参数',
    max_tokens INT DEFAULT 2000 COMMENT '默认最大token数',
    priority INT DEFAULT 100 COMMENT '默认优先级',
    
    -- 默认标签（JSON数组，存储标签ID）
    default_tags JSON COMMENT '默认标签ID列表',
    
    -- 元数据
    metadata JSON COMMENT '扩展元数据',
    
    -- 模板变量定义（JSON对象，定义可替换的变量）
    variables JSON COMMENT '模板变量定义，如：{"name": "变量名", "description": "描述", "default": "默认值"}',
    
    -- 状态
    enabled TINYINT(1) DEFAULT 1 COMMENT '是否启用',
    usage_count INT DEFAULT 0 COMMENT '使用次数',
    
    -- 时间戳
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    created_by INT COMMENT '创建者ID',
    updated_by INT COMMENT '更新者ID',
    
    INDEX idx_template_key (template_key),
    INDEX idx_category (category),
    INDEX idx_enabled (enabled),
    INDEX idx_usage_count (usage_count)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='AI智能体模板表';

-- ============================================
-- 插入示例模板
-- ============================================

-- 通用助手模板
INSERT INTO ai_agent_templates (
    template_key, template_name, description, category,
    system_prompt_template, llm_provider_key, temperature, max_tokens,
    variables, default_tags, enabled
) VALUES (
    'general-assistant',
    '通用助手',
    '一个通用的AI助手模板，可以处理各种日常问题',
    '助手',
    '你是一个{{role}}，名叫{{name}}。你的任务是{{task}}。请友好、专业地回答用户的问题。',
    'volcengine',
    0.7,
    2000,
    JSON_OBJECT(
        'role', JSON_OBJECT('name', 'role', 'description', '角色', 'default', 'AI助手'),
        'name', JSON_OBJECT('name', 'name', 'description', '名称', 'default', '小助手'),
        'task', JSON_OBJECT('name', 'task', 'description', '任务', 'default', '帮助用户解决问题')
    ),
    JSON_ARRAY(),
    1
);

-- 客服助手模板
INSERT INTO ai_agent_templates (
    template_key, template_name, description, category,
    system_prompt_template, llm_provider_key, temperature, max_tokens,
    variables, default_tags, enabled
) VALUES (
    'customer-service',
    '客服助手',
    '专业的客服助手模板，用于处理客户咨询和问题',
    '客服',
    '你是一个专业的{{company}}客服助手，名叫{{name}}。你的职责是：\n1. 友好、耐心地回答客户问题\n2. 提供准确的产品和服务信息\n3. 协助解决客户遇到的问题\n4. 记录客户反馈和建议\n\n请始终保持专业和礼貌的态度。',
    'volcengine',
    0.6,
    2000,
    JSON_OBJECT(
        'company', JSON_OBJECT('name', 'company', 'description', '公司名称', 'default', '我们公司'),
        'name', JSON_OBJECT('name', 'name', 'description', '客服名称', 'default', '客服小助手')
    ),
    JSON_ARRAY(),
    1
);

-- 创作助手模板
INSERT INTO ai_agent_templates (
    template_key, template_name, description, category,
    system_prompt_template, llm_provider_key, temperature, max_tokens,
    variables, default_tags, enabled
) VALUES (
    'creative-assistant',
    '创作助手',
    '用于创意写作、文案创作等创作类任务的模板',
    '创作',
    '你是一个{{type}}创作助手，擅长{{skills}}。你的任务是帮助用户进行{{domain}}相关的创作工作。\n\n请发挥你的创意，提供高质量、有吸引力的内容。',
    'volcengine',
    0.9,
    3000,
    JSON_OBJECT(
        'type', JSON_OBJECT('name', 'type', 'description', '类型', 'default', '专业'),
        'skills', JSON_OBJECT('name', 'skills', 'description', '技能', 'default', '文案写作、创意策划'),
        'domain', JSON_OBJECT('name', 'domain', 'description', '领域', 'default', '营销推广')
    ),
    JSON_ARRAY(),
    1
);

-- 学习助手模板
INSERT INTO ai_agent_templates (
    template_key, template_name, description, category,
    system_prompt_template, llm_provider_key, temperature, max_tokens,
    variables, default_tags, enabled
) VALUES (
    'learning-assistant',
    '学习助手',
    '用于教育和学习场景的助手模板',
    '教育',
    '你是一个{{subject}}学习助手，名叫{{name}}。你的任务是：\n1. 帮助学生理解{{subject}}相关知识\n2. 解答学习中的疑问\n3. 提供学习建议和方法\n4. 鼓励学生持续学习\n\n请用通俗易懂的方式讲解，并适时给予鼓励。',
    'volcengine',
    0.7,
    2000,
    JSON_OBJECT(
        'subject', JSON_OBJECT('name', 'subject', 'description', '学科', 'default', '数学'),
        'name', JSON_OBJECT('name', 'name', 'description', '助手名称', 'default', '学习小助手')
    ),
    JSON_ARRAY(),
    1
);
