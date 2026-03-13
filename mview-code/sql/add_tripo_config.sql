-- Tripo 3D 配置表（网页自动化账号 + 预留 API 配置）
-- 用于管理 Tripo 图片转 3D 的账号与后续 API 接入

USE 3d_album;

CREATE TABLE IF NOT EXISTS tripo_config (
  id INT PRIMARY KEY AUTO_INCREMENT,
  email VARCHAR(255) COMMENT 'Tripo 登录邮箱',
  password VARCHAR(500) COMMENT 'Tripo 登录密码（网页自动化用）',
  api_key VARCHAR(500) COMMENT 'Tripo API Key（预留，业务量大后接入 API）',
  enabled TINYINT DEFAULT 1 COMMENT '是否启用：1=启用，0=禁用',
  use_api TINYINT DEFAULT 0 COMMENT '优先使用 API：1=是，0=否（使用网页自动化）',
  description TEXT COMMENT '配置说明',
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='Tripo 3D 配置（账号与 API）';

-- 插入默认空记录（仅当表为空时）
INSERT IGNORE INTO tripo_config (id, email, password, api_key, enabled, use_api, description)
VALUES (1, '', '', '', 0, 0, 'Tripo 图片转 3D：网页自动化账号或 API Key');
