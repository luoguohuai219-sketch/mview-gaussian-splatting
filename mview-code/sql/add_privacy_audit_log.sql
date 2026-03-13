-- 创建隐私审计日志表
-- 用于记录个人信息访问、数据导出等敏感操作

CREATE TABLE IF NOT EXISTS privacy_audit_logs (
  id BIGINT PRIMARY KEY AUTO_INCREMENT,
  user_id BIGINT NOT NULL COMMENT '被访问用户ID',
  accessed_by BIGINT NOT NULL COMMENT '访问者ID（可能是用户自己或管理员）',
  access_type VARCHAR(50) NOT NULL COMMENT '访问类型：view（查看）、export（导出）、delete（删除）、withdraw_consent（撤回同意）',
  accessed_data TEXT COMMENT '访问的数据类型（JSON格式）',
  ip_address VARCHAR(50) COMMENT '访问者IP地址',
  user_agent TEXT COMMENT '访问者User-Agent',
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP COMMENT '访问时间',
  INDEX idx_user_id (user_id),
  INDEX idx_accessed_by (accessed_by),
  INDEX idx_access_type (access_type),
  INDEX idx_created_at (created_at),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (accessed_by) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='隐私审计日志表';
