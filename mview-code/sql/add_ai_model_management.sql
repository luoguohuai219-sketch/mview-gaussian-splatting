-- AI模型管理系统数据库结构
-- 支持厂商 → 模型 → 供应商的层级管理
-- 支持多供应商故障切换、多功能配置

USE 3d_album;

-- ============================================
-- 1. 模型定义表
-- ============================================
CREATE TABLE IF NOT EXISTS ai_model_definition (
  id INT PRIMARY KEY AUTO_INCREMENT,
  model_key VARCHAR(50) UNIQUE NOT NULL COMMENT '模型标识（如：banana-pro, doubao-seed）',
  model_name VARCHAR(100) NOT NULL COMMENT '模型名称（如：Banana Pro, 豆包大模型）',
  model_type VARCHAR(50) NOT NULL COMMENT '模型类型（image_generation, chat, voice, video）',
  vendor VARCHAR(50) NOT NULL COMMENT '模型厂商（google, bytedance, alibaba, tencent, openai, anthropic, baidu等）',
  vendor_name VARCHAR(100) NOT NULL COMMENT '模型厂商名称（如：Google, 字节跳动, 阿里云）',
  description TEXT COMMENT '模型说明',
  enabled TINYINT DEFAULT 1 COMMENT '是否启用：1=启用，0=禁用',
  created_by BIGINT COMMENT '创建者ID',
  updated_by BIGINT COMMENT '更新者ID',
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_model_type (model_type),
  INDEX idx_vendor (vendor),
  INDEX idx_enabled (enabled)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='AI模型定义表';

-- ============================================
-- 2. 模型-供应商关联表
-- ============================================
CREATE TABLE IF NOT EXISTS ai_model_api_mapping (
  id INT PRIMARY KEY AUTO_INCREMENT,
  model_key VARCHAR(50) NOT NULL COMMENT '模型标识',
  provider_key VARCHAR(50) NOT NULL COMMENT '供应商标识（关联llm_provider_config或banana_pro_api_config）',
  provider_type VARCHAR(50) NOT NULL COMMENT '供应商类型（image_generation, chat等）',
  priority INT DEFAULT 100 COMMENT '优先级（数字越小优先级越高，用于故障切换）',
  enabled TINYINT DEFAULT 1 COMMENT '是否启用：1=启用，0=禁用',
  extra_config JSON COMMENT '模型特定的API配置（如模型名称、参数等）',
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uk_model_provider (model_key, provider_key),
  INDEX idx_model_key (model_key),
  INDEX idx_provider_key (provider_key),
  INDEX idx_priority (priority),
  INDEX idx_enabled (enabled)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='模型与供应商关联表（支持多供应商故障切换）';

-- ============================================
-- 3. 功能配置表
-- ============================================
CREATE TABLE IF NOT EXISTS ai_function_config (
  id INT PRIMARY KEY AUTO_INCREMENT,
  function_key VARCHAR(50) UNIQUE NOT NULL COMMENT '功能标识（image_generation, chat, voice, video）',
  function_name VARCHAR(100) NOT NULL COMMENT '功能名称（图片生成、对话、语音、视频）',
  description TEXT COMMENT '功能说明',
  enabled TINYINT DEFAULT 1 COMMENT '是否启用：1=启用，0=禁用',
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_function_key (function_key),
  INDEX idx_enabled (enabled)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='AI功能配置表';

-- ============================================
-- 4. 功能-模型关联表
-- ============================================
CREATE TABLE IF NOT EXISTS ai_function_model_mapping (
  id INT PRIMARY KEY AUTO_INCREMENT,
  function_key VARCHAR(50) NOT NULL COMMENT '功能标识',
  model_key VARCHAR(50) NOT NULL COMMENT '模型标识',
  priority INT DEFAULT 100 COMMENT '优先级（数字越小优先级越高）',
  enabled TINYINT DEFAULT 1 COMMENT '是否启用：1=启用，0=禁用',
  weight INT DEFAULT 100 COMMENT '权重（用于负载均衡，可选）',
  extra_config JSON COMMENT '功能特定的模型配置（如参数、限制等）',
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uk_function_model (function_key, model_key),
  INDEX idx_function_key (function_key),
  INDEX idx_model_key (model_key),
  INDEX idx_priority (priority),
  INDEX idx_enabled (enabled)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='功能与模型关联表（配置每个功能的模型优先级）';

-- ============================================
-- 5. 更新llm_provider_config表，添加厂商字段
-- ============================================
-- 检查vendor字段是否存在，如果不存在则添加
-- 注意：如果字段已存在，会报错但可以忽略
ALTER TABLE llm_provider_config 
ADD COLUMN IF NOT EXISTS vendor VARCHAR(50) NOT NULL DEFAULT 'other' COMMENT '模型厂商（google, bytedance, alibaba等）' AFTER provider_type,
ADD COLUMN IF NOT EXISTS vendor_name VARCHAR(100) NOT NULL DEFAULT '其他' COMMENT '模型厂商名称' AFTER vendor;

-- 添加索引（如果不存在会报错，可以忽略）
-- 注意：MySQL 5.7不支持 IF NOT EXISTS，需要手动检查
-- 这里先尝试添加，如果已存在会失败但不影响其他操作

-- ============================================
-- 6. 初始化功能配置
-- ============================================
INSERT INTO ai_function_config (function_key, function_name, description, enabled) VALUES
  ('image_generation', '图片生成', 'AI图片生成功能', 1),
  ('chat', '对话', 'AI对话功能', 1),
  ('voice', '语音', 'AI语音功能', 1),
  ('video', '视频', 'AI视频生成功能', 1)
ON DUPLICATE KEY UPDATE 
  function_name = VALUES(function_name),
  description = VALUES(description);

-- ============================================
-- 7. 初始化模型定义（示例）
-- ============================================
-- Google - Banana Pro
INSERT INTO ai_model_definition (model_key, model_name, model_type, vendor, vendor_name, description, enabled) VALUES
  ('banana-pro', 'Banana Pro', 'image_generation', 'google', 'Google', 'Google的AI图片生成模型', 1)
ON DUPLICATE KEY UPDATE 
  model_name = VALUES(model_name),
  model_type = VALUES(model_type),
  vendor = VALUES(vendor),
  vendor_name = VALUES(vendor_name),
  description = VALUES(description);

-- Google - GrsAI Gemini-3-Pro（对话模型，通过 GrsAI 接入）
INSERT INTO ai_model_definition (model_key, model_name, model_type, vendor, vendor_name, description, enabled) VALUES
  ('grsai-gemini', 'Gemini-3-Pro', 'chat', 'google', 'Google', 'Google Gemini 对话模型，通过 GrsAI 接入。官网：https://grsai.ai', 1)
ON DUPLICATE KEY UPDATE 
  model_name = VALUES(model_name),
  model_type = VALUES(model_type),
  vendor = VALUES(vendor),
  vendor_name = VALUES(vendor_name),
  description = VALUES(description);

-- 字节跳动 - 豆包
INSERT INTO ai_model_definition (model_key, model_name, model_type, vendor, vendor_name, description, enabled) VALUES
  ('doubao-seed', '豆包大模型', 'chat', 'bytedance', '字节跳动', '字节跳动豆包大模型', 1)
ON DUPLICATE KEY UPDATE 
  model_name = VALUES(model_name),
  model_type = VALUES(model_type),
  vendor = VALUES(vendor),
  vendor_name = VALUES(vendor_name),
  description = VALUES(description);

-- 阿里云 - 通义万相
INSERT INTO ai_model_definition (model_key, model_name, model_type, vendor, vendor_name, description, enabled) VALUES
  ('tongyi-wanxiang', '通义万相', 'image_generation', 'alibaba', '阿里云', '阿里云通义万相图片生成模型', 1)
ON DUPLICATE KEY UPDATE 
  model_name = VALUES(model_name),
  model_type = VALUES(model_type),
  vendor = VALUES(vendor),
  vendor_name = VALUES(vendor_name),
  description = VALUES(description);

-- 阿里云 - 通义千问
INSERT INTO ai_model_definition (model_key, model_name, model_type, vendor, vendor_name, description, enabled) VALUES
  ('tongyi-qianwen', '通义千问', 'chat', 'alibaba', '阿里云', '阿里云通义千问对话模型', 1)
ON DUPLICATE KEY UPDATE 
  model_name = VALUES(model_name),
  model_type = VALUES(model_type),
  vendor = VALUES(vendor),
  vendor_name = VALUES(vendor_name),
  description = VALUES(description);

-- OpenAI - GPT-4
INSERT INTO ai_model_definition (model_key, model_name, model_type, vendor, vendor_name, description, enabled) VALUES
  ('gpt-4', 'GPT-4', 'chat', 'openai', 'OpenAI', 'OpenAI GPT-4对话模型', 1)
ON DUPLICATE KEY UPDATE 
  model_name = VALUES(model_name),
  model_type = VALUES(model_type),
  vendor = VALUES(vendor),
  vendor_name = VALUES(vendor_name),
  description = VALUES(description);

-- ============================================
-- 8. 初始化模型-供应商关联（示例）
-- ============================================
-- Banana Pro 关联 GrsAI 和 速创
INSERT INTO ai_model_api_mapping (model_key, provider_key, provider_type, priority, enabled) VALUES
  ('banana-pro', 'grsai', 'image_generation', 1, 1),
  ('banana-pro', 'suchuang', 'image_generation', 2, 1)
ON DUPLICATE KEY UPDATE 
  priority = VALUES(priority),
  enabled = VALUES(enabled);

-- GrsAI Gemini 关联 GrsAI（对话模型，配置在 llm_provider_config）
INSERT INTO ai_model_api_mapping (model_key, provider_key, provider_type, priority, enabled) VALUES
  ('grsai-gemini', 'grsai', 'chat', 1, 1)
ON DUPLICATE KEY UPDATE 
  priority = VALUES(priority),
  enabled = VALUES(enabled);

-- 豆包 关联 火山引擎
INSERT INTO ai_model_api_mapping (model_key, provider_key, provider_type, priority, enabled) VALUES
  ('doubao-seed', 'volcengine', 'chat', 1, 1)
ON DUPLICATE KEY UPDATE 
  priority = VALUES(priority),
  enabled = VALUES(enabled);

-- ============================================
-- 9. 初始化功能-模型关联（示例）
-- ============================================
-- 图片生成功能：Banana Pro（优先级1）
INSERT INTO ai_function_model_mapping (function_key, model_key, priority, enabled) VALUES
  ('image_generation', 'banana-pro', 1, 1)
ON DUPLICATE KEY UPDATE 
  priority = VALUES(priority),
  enabled = VALUES(enabled);

-- 对话功能：豆包（优先级1）
INSERT INTO ai_function_model_mapping (function_key, model_key, priority, enabled) VALUES
  ('chat', 'doubao-seed', 1, 1)
ON DUPLICATE KEY UPDATE 
  priority = VALUES(priority),
  enabled = VALUES(enabled);
