-- 成本预算表
CREATE TABLE IF NOT EXISTS cost_budget (
    id INT PRIMARY KEY AUTO_INCREMENT,
    budget_type ENUM('daily', 'weekly', 'monthly') NOT NULL,
    budget_amount DECIMAL(10, 2) NOT NULL DEFAULT 0.00,
    alert_threshold INT NOT NULL DEFAULT 80 COMMENT '告警阈值（百分比）',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE KEY unique_type (budget_type)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='成本预算设置';

-- 成本告警记录表
CREATE TABLE IF NOT EXISTS cost_alerts (
    id INT PRIMARY KEY AUTO_INCREMENT,
    alert_type VARCHAR(50) NOT NULL COMMENT '告警类型：budget_exceeded, threshold_warning等',
    alert_level ENUM('warning', 'critical') NOT NULL DEFAULT 'warning',
    title VARCHAR(200) NOT NULL,
    message TEXT,
    budget_type ENUM('daily', 'weekly', 'monthly') NULL,
    current_cost DECIMAL(10, 2) NULL,
    budget_amount DECIMAL(10, 2) NULL,
    usage_percentage DECIMAL(5, 2) NULL,
    is_read TINYINT(1) DEFAULT 0,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    INDEX idx_created (created_at),
    INDEX idx_read (is_read)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='成本告警记录';
