-- Banana Pro UI 布局设置表（支持跨设备同步）
CREATE TABLE IF NOT EXISTS banana_pro_ui_settings (
  id BIGINT PRIMARY KEY AUTO_INCREMENT,
  user_id BIGINT NOT NULL COMMENT '用户ID',
  template_width INT DEFAULT 300 COMMENT '左侧模板面板宽度(px)',
  right_panel_width INT DEFAULT 450 COMMENT '右侧参数面板宽度(px)',
  prompt_area_height INT DEFAULT 200 COMMENT '底部提示词区域高度(px)',
  prompt_split_ratio DECIMAL(5,4) DEFAULT 0.6000 COMMENT '提示词区域分割比例 0-1',
  right_panel_split_ratio DECIMAL(5,4) DEFAULT 0.8500 COMMENT '右侧面板内部分割比例 0-1',
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,

  UNIQUE KEY uk_user_id (user_id),
  INDEX idx_updated_at (updated_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='Banana Pro UI布局设置（跨设备同步）';
