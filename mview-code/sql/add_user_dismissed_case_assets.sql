-- 用户隐藏的案例资产表：用户选择「不再显示」后持久化到服务器
CREATE TABLE IF NOT EXISTS user_dismissed_case_assets (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  user_id BIGINT NOT NULL COMMENT '用户ID',
  asset_id BIGINT NOT NULL COMMENT '案例资产ID',
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uk_user_asset (user_id, asset_id),
  INDEX idx_user_id (user_id),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (asset_id) REFERENCES assets(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='用户已隐藏的案例资产（不再显示）';
