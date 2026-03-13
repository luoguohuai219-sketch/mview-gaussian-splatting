-- 站点配置表（key-value，用于首页文案等可配置项）
-- 执行：mysql -u root -p 3d_album < sql/site_settings.sql

CREATE TABLE IF NOT EXISTS site_settings (
  config_key   VARCHAR(64) PRIMARY KEY COMMENT '配置键，如 homepage_ai_title',
  config_value TEXT        COMMENT '配置值',
  updated_at   DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='站点配置';

-- 首页 AI 创作默认值（可选，首次由程序写入或管理员保存时写入）
INSERT IGNORE INTO site_settings (config_key, config_value) VALUES
  ('homepage_ai_title', 'AI创作'),
  ('homepage_ai_description', '上传图片，通过AI生成不同风格和效果的艺术作品'),
  ('homepage_ai_button_text', '开始AI创作');
