-- 其它服务 API 配置表（天气、地图等非 LLM/TTS 的第三方服务）
-- 用于管理后台「其它服务API管理」统一配置

USE 3d_album;

CREATE TABLE IF NOT EXISTS other_service_api_config (
  id INT PRIMARY KEY AUTO_INCREMENT,
  service_type VARCHAR(50) NOT NULL COMMENT '服务类型：weather=天气',
  provider_key VARCHAR(50) NOT NULL COMMENT '供应商标识：open_meteo、amap 等',
  provider_name VARCHAR(100) NOT NULL COMMENT '供应商显示名称',
  api_key VARCHAR(500) DEFAULT NULL COMMENT 'API Key（可选，如高德需 key）',
  base_url VARCHAR(500) DEFAULT NULL COMMENT 'API 基础 URL（可选覆盖默认）',
  extra_config JSON COMMENT '其它参数 JSON',
  priority INT DEFAULT 100 COMMENT '优先级，越小越优先',
  enabled TINYINT DEFAULT 1 COMMENT '是否启用',
  description TEXT COMMENT '说明',
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uk_service_provider (service_type, provider_key),
  INDEX idx_service_type (service_type),
  INDEX idx_enabled (enabled)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='其它服务API配置（天气等）';

-- 天气服务：Open-Meteo（免费无需 key，默认启用）
INSERT INTO other_service_api_config (service_type, provider_key, provider_name, api_key, base_url, priority, enabled, description)
VALUES ('weather', 'open_meteo', 'Open-Meteo', NULL, NULL, 100, 1, '免费天气接口，无需 API Key，国内访问可能较慢')
ON DUPLICATE KEY UPDATE provider_name = VALUES(provider_name), description = VALUES(description);

-- 天气服务：高德（需 key，国内稳定）
INSERT INTO other_service_api_config (service_type, provider_key, provider_name, api_key, base_url, priority, enabled, description)
VALUES ('weather', 'amap', '高德天气', NULL, NULL, 50, 0, '高德开放平台天气 API，需申请 Key，国内访问稳定。文档：https://lbs.amap.com/api/webservice/guide/api/weatherinfo')
ON DUPLICATE KEY UPDATE provider_name = VALUES(provider_name), description = VALUES(description);
