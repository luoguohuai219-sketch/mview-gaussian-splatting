-- 对话评价表（👍👎）
CREATE TABLE IF NOT EXISTS conversation_feedback (
    id INT PRIMARY KEY AUTO_INCREMENT,
    user_id INT NOT NULL COMMENT '用户ID',
    agent_id INT NOT NULL COMMENT '智能体ID',
    message_id INT NULL COMMENT '评价的消息ID（可选，评价单条消息）',
    conversation_id VARCHAR(100) NULL COMMENT '会话ID（可选，评价整个会话）',
    rating ENUM('positive', 'negative') NOT NULL COMMENT '评价：positive=👍, negative=👎',
    feedback_text TEXT NULL COMMENT '反馈文字（可选）',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    INDEX idx_user_agent (user_id, agent_id),
    INDEX idx_agent_rating (agent_id, rating),
    INDEX idx_created (created_at),
    INDEX idx_message (message_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='对话评价记录';

-- 对话抽样审核表
CREATE TABLE IF NOT EXISTS conversation_audit (
    id INT PRIMARY KEY AUTO_INCREMENT,
    agent_id INT NOT NULL COMMENT '智能体ID',
    user_id INT NOT NULL COMMENT '用户ID',
    conversation_id VARCHAR(100) NOT NULL COMMENT '会话ID',
    message_count INT DEFAULT 0 COMMENT '消息数量',
    audit_status ENUM('pending', 'reviewed', 'flagged', 'approved') DEFAULT 'pending' COMMENT '审核状态',
    quality_score DECIMAL(3,1) NULL COMMENT '质量评分（1-5分）',
    issues TEXT NULL COMMENT '问题描述（JSON格式）',
    reviewer_id INT NULL COMMENT '审核人ID（管理员）',
    reviewed_at DATETIME NULL COMMENT '审核时间',
    review_notes TEXT NULL COMMENT '审核备注',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    INDEX idx_agent_status (agent_id, audit_status),
    INDEX idx_status (audit_status),
    INDEX idx_created (created_at),
    INDEX idx_reviewer (reviewer_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='对话抽样审核记录';

-- Prompt相似度记录表
CREATE TABLE IF NOT EXISTS prompt_similarity (
    id INT PRIMARY KEY AUTO_INCREMENT,
    agent_id_1 INT NOT NULL COMMENT '智能体1 ID',
    agent_id_2 INT NOT NULL COMMENT '智能体2 ID',
    similarity_score DECIMAL(5,4) NOT NULL COMMENT '相似度分数（0-1）',
    comparison_method VARCHAR(50) DEFAULT 'cosine' COMMENT '比较方法：cosine, jaccard, edit_distance',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE KEY unique_pair (agent_id_1, agent_id_2),
    INDEX idx_score (similarity_score),
    INDEX idx_created (created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='Prompt相似度记录';
