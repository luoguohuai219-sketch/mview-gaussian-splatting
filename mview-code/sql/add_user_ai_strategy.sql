-- 用户AI策略配置表
-- 用于控制每个用户使用"效果优先"还是"成本优先"模式

CREATE TABLE IF NOT EXISTS user_ai_strategy (
  id BIGINT PRIMARY KEY AUTO_INCREMENT,
  user_id BIGINT NOT NULL UNIQUE COMMENT '用户ID',
  strategy_mode ENUM('effect_first', 'cost_first', 'auto') DEFAULT 'auto' COMMENT '策略模式：effect_first=效果优先, cost_first=成本优先, auto=自动判断',
  manual_override TINYINT DEFAULT 0 COMMENT '是否手动覆盖：0=自动, 1=管理员手动设置',
  reason VARCHAR(255) COMMENT '设置原因（管理员备注）',
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  INDEX idx_user_id (user_id),
  INDEX idx_strategy_mode (strategy_mode)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='用户AI策略配置表';
