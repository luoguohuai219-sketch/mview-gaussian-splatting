-- 智能体生命周期管理 + Prompt版本管理 + 质量评分
-- 用于支撑大规模智能体运营

USE 3d_album;

-- ============================================
-- 1. 智能体生命周期字段
-- ============================================

-- 生命周期状态
SET @col_exists = 0;
SELECT COUNT(*) INTO @col_exists 
FROM INFORMATION_SCHEMA.COLUMNS 
WHERE TABLE_SCHEMA = DATABASE() 
AND TABLE_NAME = 'ai_agents' 
AND COLUMN_NAME = 'lifecycle_status';

SET @sql = IF(@col_exists = 0,
  'ALTER TABLE ai_agents ADD COLUMN lifecycle_status VARCHAR(20) DEFAULT ''live'' COMMENT ''生命周期：draft/testing/live/offline/archived''',
  'SELECT ''lifecycle_status已存在'' AS msg');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- 上线时间
SET @col_exists = 0;
SELECT COUNT(*) INTO @col_exists 
FROM INFORMATION_SCHEMA.COLUMNS 
WHERE TABLE_SCHEMA = DATABASE() 
AND TABLE_NAME = 'ai_agents' 
AND COLUMN_NAME = 'published_at';

SET @sql = IF(@col_exists = 0,
  'ALTER TABLE ai_agents ADD COLUMN published_at DATETIME COMMENT ''上线时间''',
  'SELECT ''published_at已存在'' AS msg');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- 归档时间
SET @col_exists = 0;
SELECT COUNT(*) INTO @col_exists 
FROM INFORMATION_SCHEMA.COLUMNS 
WHERE TABLE_SCHEMA = DATABASE() 
AND TABLE_NAME = 'ai_agents' 
AND COLUMN_NAME = 'archived_at';

SET @sql = IF(@col_exists = 0,
  'ALTER TABLE ai_agents ADD COLUMN archived_at DATETIME COMMENT ''归档时间''',
  'SELECT ''archived_at已存在'' AS msg');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- 质量评分
SET @col_exists = 0;
SELECT COUNT(*) INTO @col_exists 
FROM INFORMATION_SCHEMA.COLUMNS 
WHERE TABLE_SCHEMA = DATABASE() 
AND TABLE_NAME = 'ai_agents' 
AND COLUMN_NAME = 'quality_score';

SET @sql = IF(@col_exists = 0,
  'ALTER TABLE ai_agents ADD COLUMN quality_score DECIMAL(5,2) DEFAULT 0 COMMENT ''质量评分（0-100）''',
  'SELECT ''quality_score已存在'' AS msg');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- 质量等级
SET @col_exists = 0;
SELECT COUNT(*) INTO @col_exists 
FROM INFORMATION_SCHEMA.COLUMNS 
WHERE TABLE_SCHEMA = DATABASE() 
AND TABLE_NAME = 'ai_agents' 
AND COLUMN_NAME = 'quality_grade';

SET @sql = IF(@col_exists = 0,
  'ALTER TABLE ai_agents ADD COLUMN quality_grade VARCHAR(5) DEFAULT ''C'' COMMENT ''质量等级：S/A/B/C/D''',
  'SELECT ''quality_grade已存在'' AS msg');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- 最后评分时间
SET @col_exists = 0;
SELECT COUNT(*) INTO @col_exists 
FROM INFORMATION_SCHEMA.COLUMNS 
WHERE TABLE_SCHEMA = DATABASE() 
AND TABLE_NAME = 'ai_agents' 
AND COLUMN_NAME = 'last_scored_at';

SET @sql = IF(@col_exists = 0,
  'ALTER TABLE ai_agents ADD COLUMN last_scored_at DATETIME COMMENT ''最后评分时间''',
  'SELECT ''last_scored_at已存在'' AS msg');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- 索引
SET @idx_exists = 0;
SELECT COUNT(*) INTO @idx_exists
FROM INFORMATION_SCHEMA.STATISTICS
WHERE TABLE_SCHEMA = DATABASE()
AND TABLE_NAME = 'ai_agents'
AND INDEX_NAME = 'idx_lifecycle_status';

SET @sql = IF(@idx_exists = 0,
  'ALTER TABLE ai_agents ADD INDEX idx_lifecycle_status (lifecycle_status)',
  'SELECT ''idx_lifecycle_status已存在'' AS msg');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @idx_exists = 0;
SELECT COUNT(*) INTO @idx_exists
FROM INFORMATION_SCHEMA.STATISTICS
WHERE TABLE_SCHEMA = DATABASE()
AND TABLE_NAME = 'ai_agents'
AND INDEX_NAME = 'idx_quality_grade';

SET @sql = IF(@idx_exists = 0,
  'ALTER TABLE ai_agents ADD INDEX idx_quality_grade (quality_grade)',
  'SELECT ''idx_quality_grade已存在'' AS msg');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- ============================================
-- 2. Prompt 版本管理表
-- ============================================

CREATE TABLE IF NOT EXISTS ai_agent_prompt_versions (
  id INT PRIMARY KEY AUTO_INCREMENT,
  agent_id INT NOT NULL COMMENT '智能体ID',
  version INT NOT NULL DEFAULT 1 COMMENT '版本号',
  system_prompt TEXT NOT NULL COMMENT '系统提示词内容',
  change_notes VARCHAR(500) COMMENT '修改说明',
  is_active TINYINT(1) DEFAULT 0 COMMENT '是否当前使用版本',
  performance_score DECIMAL(5,2) COMMENT '效果评分（0-100）',
  created_by BIGINT COMMENT '创建者ID',
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_agent_version (agent_id, version),
  INDEX idx_agent_active (agent_id, is_active),
  FOREIGN KEY (agent_id) REFERENCES ai_agents(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='智能体提示词版本管理';

-- ============================================
-- 3. Token 消耗记录表
-- ============================================

CREATE TABLE IF NOT EXISTS agent_token_usage (
  id BIGINT PRIMARY KEY AUTO_INCREMENT,
  agent_id INT NOT NULL COMMENT '智能体ID',
  user_id BIGINT COMMENT '用户ID',
  input_tokens INT DEFAULT 0 COMMENT '输入token数',
  output_tokens INT DEFAULT 0 COMMENT '输出token数',
  model_name VARCHAR(50) COMMENT '使用的模型',
  estimated_cost DECIMAL(10,6) COMMENT '估算成本（元）',
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_agent_date (agent_id, created_at),
  INDEX idx_user_date (user_id, created_at),
  INDEX idx_date (created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='智能体Token消耗记录';

SELECT '✅ 智能体生命周期管理、Prompt版本管理、Token消耗记录表创建完成！' AS status;
