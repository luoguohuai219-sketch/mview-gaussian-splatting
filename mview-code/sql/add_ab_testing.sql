-- A/B测试框架表
CREATE TABLE IF NOT EXISTS ab_tests (
    id INT PRIMARY KEY AUTO_INCREMENT,
    test_name VARCHAR(200) NOT NULL COMMENT '测试名称',
    test_type VARCHAR(50) NOT NULL COMMENT '测试类型：prompt_version, model, parameter等',
    description TEXT COMMENT '测试描述',
    agent_id INT NULL COMMENT '关联的智能体ID（可选）',
    
    -- 实验组配置
    variant_a_config JSON NOT NULL COMMENT 'A组配置',
    variant_b_config JSON NOT NULL COMMENT 'B组配置',
    
    -- 分流规则
    traffic_split DECIMAL(5,2) DEFAULT 50.00 COMMENT 'A组流量占比（0-100）',
    user_segment VARCHAR(50) NULL COMMENT '用户分群（new, active, paid等）',
    
    -- 测试状态
    status ENUM('draft', 'running', 'paused', 'completed', 'archived') DEFAULT 'draft',
    start_date DATETIME NULL COMMENT '开始时间',
    end_date DATETIME NULL COMMENT '结束时间',
    
    -- 指标配置
    primary_metric VARCHAR(100) DEFAULT 'user_satisfaction' COMMENT '主要指标',
    secondary_metrics JSON NULL COMMENT '次要指标（JSON数组）',
    
    -- 结果
    variant_a_results JSON NULL COMMENT 'A组结果',
    variant_b_results JSON NULL COMMENT 'B组结果',
    winner VARCHAR(1) NULL COMMENT '获胜组：A/B/null',
    confidence_level DECIMAL(5,2) NULL COMMENT '置信度（0-100）',
    
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    created_by INT COMMENT '创建人ID',
    
    INDEX idx_agent (agent_id),
    INDEX idx_status (status),
    INDEX idx_created (created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='A/B测试表';

-- A/B测试用户分配表（记录用户被分配到哪个组）
CREATE TABLE IF NOT EXISTS ab_test_assignments (
    id INT PRIMARY KEY AUTO_INCREMENT,
    test_id INT NOT NULL COMMENT '测试ID',
    user_id INT NOT NULL COMMENT '用户ID',
    variant VARCHAR(1) NOT NULL COMMENT '分配的组：A/B',
    assigned_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    
    UNIQUE KEY unique_test_user (test_id, user_id),
    INDEX idx_test (test_id),
    INDEX idx_user (user_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='A/B测试用户分配表';

-- A/B测试事件记录表（记录用户行为事件）
CREATE TABLE IF NOT EXISTS ab_test_events (
    id INT PRIMARY KEY AUTO_INCREMENT,
    test_id INT NOT NULL COMMENT '测试ID',
    user_id INT NOT NULL COMMENT '用户ID',
    variant VARCHAR(1) NOT NULL COMMENT '组：A/B',
    event_type VARCHAR(50) NOT NULL COMMENT '事件类型：message_sent, positive_feedback, negative_feedback等',
    event_value DECIMAL(10,2) NULL COMMENT '事件值（如评分、时长等）',
    metadata JSON NULL COMMENT '额外信息',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    
    INDEX idx_test_user (test_id, user_id),
    INDEX idx_test_variant (test_id, variant),
    INDEX idx_event_type (event_type),
    INDEX idx_created (created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='A/B测试事件记录表';
