-- 语音合成（TTS）供应商配置表
-- 用于接入火山引擎豆包语音合成等 TTS 服务
-- 文档：https://www.volcengine.com/docs/6561/1257584

USE 3d_album;

CREATE TABLE IF NOT EXISTS tts_provider_config (
  id INT PRIMARY KEY AUTO_INCREMENT,
  provider_key VARCHAR(50) UNIQUE NOT NULL COMMENT '供应商标识（如：volcengine-tts）',
  provider_name VARCHAR(100) NOT NULL COMMENT '供应商名称（如：豆包语音合成）',
  base_url VARCHAR(500) NOT NULL DEFAULT 'https://openspeech.bytedance.com/api/v1/tts' COMMENT 'TTS API 基础 URL',
  app_id VARCHAR(255) NOT NULL COMMENT '应用 ID（控制台申请）',
  access_token VARCHAR(500) NOT NULL COMMENT '访问令牌（控制台申请）',
  cluster VARCHAR(100) NOT NULL DEFAULT 'volcano_tts' COMMENT '业务集群',
  default_voice_type VARCHAR(100) DEFAULT 'zh_female_zhimi_emo_common' COMMENT '默认音色',
  extra_config JSON COMMENT '额外参数（encoding、speed_ratio、rate 等）',
  priority INT DEFAULT 100,
  enabled TINYINT DEFAULT 1,
  description TEXT COMMENT '配置说明',
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_provider_key (provider_key),
  INDEX idx_enabled (enabled)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='TTS 供应商配置表';

-- 模型定义：豆包语音合成（与 ai_model_definition 一致，便于管理后台展示）
INSERT INTO ai_model_definition (model_key, model_name, model_type, vendor, vendor_name, description, enabled)
VALUES ('doubao-tts', '豆包语音合成', 'voice', 'bytedance', '字节跳动', '火山引擎豆包语音合成（TTS），大模型语音合成 API。文档：https://www.volcengine.com/docs/6561/1257584', 1)
ON DUPLICATE KEY UPDATE
  model_name = VALUES(model_name),
  vendor = VALUES(vendor),
  vendor_name = VALUES(vendor_name),
  description = VALUES(description),
  enabled = VALUES(enabled);

-- 模型-供应商关联（voice 类型）
INSERT INTO ai_model_api_mapping (model_key, provider_key, provider_type, priority, enabled)
VALUES ('doubao-tts', 'volcengine-tts', 'voice', 1, 1)
ON DUPLICATE KEY UPDATE provider_key = VALUES(provider_key), priority = VALUES(priority), enabled = 1;
