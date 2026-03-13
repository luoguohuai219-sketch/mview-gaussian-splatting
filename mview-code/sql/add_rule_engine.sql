-- 自动规则引擎表
CREATE TABLE IF NOT EXISTS automation_rules (
    id INT PRIMARY KEY AUTO_INCREMENT,
    rule_name VARCHAR(200) NOT NULL COMMENT '规则名称',
    rule_type VARCHAR(50) NOT NULL COMMENT '规则类型：auto_archive, auto_pause, auto_alert等',
    description TEXT COMMENT '规则描述',
    
    -- 触发条件（JSON格式）
    conditions JSON NOT NULL COMMENT '触发条件，如：{"metric": "quality_score", "operator": "<", "value": 30}',
    
    -- 执行动作（JSON格式）
    actions JSON NOT NULL COMMENT '执行动作，如：{"action": "set_status", "value": "archived"}',
    
    -- 作用范围
    target_type ENUM('agent', 'user', 'conversation', 'system') DEFAULT 'agent',
    target_filter JSON NULL COMMENT '目标筛选条件',
    
    -- 规则状态
    enabled TINYINT(1) DEFAULT 1 COMMENT '是否启用',
    priority INT DEFAULT 100 COMMENT '优先级（数字越小优先级越高）',
    
    -- 执行统计
    trigger_count INT DEFAULT 0 COMMENT '触发次数',
    last_triggered_at DATETIME NULL COMMENT '最后触发时间',
    
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    created_by INT COMMENT '创建人ID',
    
    INDEX idx_type (rule_type),
    INDEX idx_enabled (enabled),
    INDEX idx_priority (priority)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='自动化规则表';

-- 规则执行日志表
CREATE TABLE IF NOT EXISTS automation_rule_logs (
    id INT PRIMARY KEY AUTO_INCREMENT,
    rule_id INT NOT NULL COMMENT '规则ID',
    target_type VARCHAR(50) NOT NULL COMMENT '目标类型',
    target_id INT NOT NULL COMMENT '目标ID',
    trigger_reason TEXT COMMENT '触发原因',
    action_result TEXT COMMENT '执行结果',
    executed_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    
    INDEX idx_rule (rule_id),
    INDEX idx_target (target_type, target_id),
    INDEX idx_executed (executed_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='规则执行日志表';
