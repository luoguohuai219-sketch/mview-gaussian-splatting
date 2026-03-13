-- AI手办创作生成历史表（持久化，下次打开可查看）
CREATE TABLE IF NOT EXISTS ai_handcraft_generation_history (
  id BIGINT PRIMARY KEY AUTO_INCREMENT,
  user_id BIGINT NOT NULL COMMENT '用户ID',
  image_url TEXT NOT NULL COMMENT '生成图片URL（支持http/https或data URL）',
  template_id BIGINT COMMENT '使用的模板ID（可选）',
  template_name VARCHAR(200) COMMENT '模板名称（冗余，便于展示）',
  prompt TEXT COMMENT '提示词（可选）',
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP COMMENT '生成时间',

  INDEX idx_user_id (user_id),
  INDEX idx_created_at (created_at),
  INDEX idx_user_created (user_id, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='AI手办创作生成历史';
