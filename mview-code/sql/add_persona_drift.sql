-- 人设漂移监控表
CREATE TABLE IF NOT EXISTS persona_drift_monitoring (
    id INT PRIMARY KEY AUTO_INCREMENT,
    agent_id INT NOT NULL COMMENT '智能体ID',
    
    -- 基准人设（JSON格式，存储初始personality和system_prompt的关键特征）
    baseline_personality JSON NOT NULL COMMENT '基准性格特征',
    baseline_keywords JSON NULL COMMENT '基准关键词（从system_prompt提取）',
    
    -- 当前人设
    current_personality JSON NULL COMMENT '当前性格特征',
    current_keywords JSON NULL COMMENT '当前关键词',
    
    -- 漂移检测
    drift_score DECIMAL(5,2) DEFAULT 0.00 COMMENT '漂移分数（0-100，越高越漂移）',
    drift_detected_at DATETIME NULL COMMENT '检测到漂移的时间',
    drift_reason TEXT NULL COMMENT '漂移原因',
    
    -- 监控状态
    monitoring_enabled TINYINT(1) DEFAULT 1 COMMENT '是否启用监控',
    alert_threshold DECIMAL(5,2) DEFAULT 50.00 COMMENT '告警阈值',
    
    last_checked_at DATETIME NULL COMMENT '最后检查时间',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    
    UNIQUE KEY unique_agent (agent_id),
    INDEX idx_drift_score (drift_score),
    INDEX idx_last_checked (last_checked_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='人设漂移监控表';

-- 人设漂移历史记录表
CREATE TABLE IF NOT EXISTS persona_drift_history (
    id INT PRIMARY KEY AUTO_INCREMENT,
    agent_id INT NOT NULL COMMENT '智能体ID',
    drift_score DECIMAL(5,2) NOT NULL COMMENT '漂移分数',
    drift_details JSON NULL COMMENT '漂移详情',
    detected_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    
    INDEX idx_agent (agent_id),
    INDEX idx_detected (detected_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='人设漂移历史记录表';
