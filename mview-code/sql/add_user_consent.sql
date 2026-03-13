-- 用户同意记录表
-- 用于记录用户对隐私政策和用户协议的同意状态

CREATE TABLE IF NOT EXISTS user_consents (
  id BIGINT PRIMARY KEY AUTO_INCREMENT,
  user_id BIGINT NOT NULL COMMENT '用户ID',
  consent_type VARCHAR(50) NOT NULL COMMENT '同意类型：privacy_policy, user_agreement',
  version VARCHAR(20) NOT NULL COMMENT '政策版本号',
  consented_at DATETIME NOT NULL COMMENT '同意时间',
  ip_address VARCHAR(50) COMMENT 'IP地址',
  user_agent TEXT COMMENT '用户代理',
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_user_id (user_id),
  INDEX idx_consent_type (consent_type),
  INDEX idx_consented_at (consented_at),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='用户同意记录表';
