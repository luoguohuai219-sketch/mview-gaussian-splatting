-- 虚拟人（智能体）增强功能
-- 将智能体视为虚拟人，添加头像、性格、行为设定等属性

USE 3d_album;

-- ============================================
-- 扩展智能体表，添加虚拟人属性
-- ============================================

-- 添加头像字段（如果不存在）
SET @dbname = DATABASE();
SET @tablename = 'ai_agents';
SET @columnname = 'avatar_url';
SET @preparedStatement = (SELECT IF(
  (
    SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS
    WHERE
      (table_name = @tablename)
      AND (table_schema = @dbname)
      AND (column_name = @columnname)
  ) > 0,
  'SELECT 1',
  CONCAT('ALTER TABLE ', @tablename, ' ADD COLUMN ', @columnname, ' VARCHAR(500) COMMENT ''头像URL（支持图片链接或base64）''')
));
PREPARE alterIfNotExists FROM @preparedStatement;
EXECUTE alterIfNotExists;
DEALLOCATE PREPARE alterIfNotExists;

-- 添加性格描述
SET @columnname = 'personality';
SET @preparedStatement = (SELECT IF(
  (
    SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS
    WHERE
      (table_name = @tablename)
      AND (table_schema = @dbname)
      AND (column_name = @columnname)
  ) > 0,
  'SELECT 1',
  CONCAT('ALTER TABLE ', @tablename, ' ADD COLUMN ', @columnname, ' TEXT COMMENT ''性格描述（JSON格式，包含性格特点、说话风格等）''')
));
PREPARE alterIfNotExists FROM @preparedStatement;
EXECUTE alterIfNotExists;
DEALLOCATE PREPARE alterIfNotExists;

-- 添加行为模式
SET @columnname = 'behavior_mode';
SET @preparedStatement = (SELECT IF(
  (
    SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS
    WHERE
      (table_name = @tablename)
      AND (table_schema = @dbname)
      AND (column_name = @columnname)
  ) > 0,
  'SELECT 1',
  CONCAT('ALTER TABLE ', @tablename, ' ADD COLUMN ', @columnname, ' VARCHAR(50) DEFAULT ''friendly'' COMMENT ''行为模式（friendly=友好, professional=专业, casual=随意, formal=正式, creative=创意等）''')
));
PREPARE alterIfNotExists FROM @preparedStatement;
EXECUTE alterIfNotExists;
DEALLOCATE PREPARE alterIfNotExists;

-- 添加响应风格
SET @columnname = 'response_style';
SET @preparedStatement = (SELECT IF(
  (
    SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS
    WHERE
      (table_name = @tablename)
      AND (table_schema = @dbname)
      AND (column_name = @columnname)
  ) > 0,
  'SELECT 1',
  CONCAT('ALTER TABLE ', @tablename, ' ADD COLUMN ', @columnname, ' VARCHAR(50) DEFAULT ''balanced'' COMMENT ''响应风格（concise=简洁, detailed=详细, balanced=平衡, verbose=详细）''')
));
PREPARE alterIfNotExists FROM @preparedStatement;
EXECUTE alterIfNotExists;
DEALLOCATE PREPARE alterIfNotExists;

-- 添加情绪状态
SET @columnname = 'emotional_state';
SET @preparedStatement = (SELECT IF(
  (
    SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS
    WHERE
      (table_name = @tablename)
      AND (table_schema = @dbname)
      AND (column_name = @columnname)
  ) > 0,
  'SELECT 1',
  CONCAT('ALTER TABLE ', @tablename, ' ADD COLUMN ', @columnname, ' VARCHAR(50) DEFAULT ''neutral'' COMMENT ''情绪状态（happy=开心, neutral=中性, serious=严肃, cheerful=开朗等）''')
));
PREPARE alterIfNotExists FROM @preparedStatement;
EXECUTE alterIfNotExists;
DEALLOCATE PREPARE alterIfNotExists;

-- 添加背景故事
SET @columnname = 'background_story';
SET @preparedStatement = (SELECT IF(
  (
    SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS
    WHERE
      (table_name = @tablename)
      AND (table_schema = @dbname)
      AND (column_name = @columnname)
  ) > 0,
  'SELECT 1',
  CONCAT('ALTER TABLE ', @tablename, ' ADD COLUMN ', @columnname, ' TEXT COMMENT ''背景故事（虚拟人的背景、经历等）''')
));
PREPARE alterIfNotExists FROM @preparedStatement;
EXECUTE alterIfNotExists;
DEALLOCATE PREPARE alterIfNotExists;

-- 添加口头禅/常用语
SET @columnname = 'catchphrases';
SET @preparedStatement = (SELECT IF(
  (
    SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS
    WHERE
      (table_name = @tablename)
      AND (table_schema = @dbname)
      AND (column_name = @columnname)
  ) > 0,
  'SELECT 1',
  CONCAT('ALTER TABLE ', @tablename, ' ADD COLUMN ', @columnname, ' JSON COMMENT ''口头禅/常用语（JSON数组）''')
));
PREPARE alterIfNotExists FROM @preparedStatement;
EXECUTE alterIfNotExists;
DEALLOCATE PREPARE alterIfNotExists;

-- 添加特殊能力
SET @columnname = 'special_abilities';
SET @preparedStatement = (SELECT IF(
  (
    SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS
    WHERE
      (table_name = @tablename)
      AND (table_schema = @dbname)
      AND (column_name = @columnname)
  ) > 0,
  'SELECT 1',
  CONCAT('ALTER TABLE ', @tablename, ' ADD COLUMN ', @columnname, ' JSON COMMENT ''特殊能力（JSON数组，如：["数据分析", "创意写作", "情感支持"]）''')
));
PREPARE alterIfNotExists FROM @preparedStatement;
EXECUTE alterIfNotExists;
DEALLOCATE PREPARE alterIfNotExists;

-- 添加工作时段
SET @columnname = 'active_hours';
SET @preparedStatement = (SELECT IF(
  (
    SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS
    WHERE
      (table_name = @tablename)
      AND (table_schema = @dbname)
      AND (column_name = @columnname)
  ) > 0,
  'SELECT 1',
  CONCAT('ALTER TABLE ', @tablename, ' ADD COLUMN ', @columnname, ' JSON COMMENT ''活跃时段（JSON对象，如：{"start": "09:00", "end": "18:00", "timezone": "Asia/Shanghai"}）''')
));
PREPARE alterIfNotExists FROM @preparedStatement;
EXECUTE alterIfNotExists;
DEALLOCATE PREPARE alterIfNotExists;

-- 添加响应速度偏好
SET @columnname = 'response_speed';
SET @preparedStatement = (SELECT IF(
  (
    SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS
    WHERE
      (table_name = @tablename)
      AND (table_schema = @dbname)
      AND (column_name = @columnname)
  ) > 0,
  'SELECT 1',
  CONCAT('ALTER TABLE ', @tablename, ' ADD COLUMN ', @columnname, ' VARCHAR(20) DEFAULT ''normal'' COMMENT ''响应速度偏好（fast=快速, normal=正常, thoughtful=深思熟虑）''')
));
PREPARE alterIfNotExists FROM @preparedStatement;
EXECUTE alterIfNotExists;
DEALLOCATE PREPARE alterIfNotExists;

-- ============================================
-- 创建行为规则表
-- ============================================

CREATE TABLE IF NOT EXISTS ai_agent_behavior_rules (
    id INT PRIMARY KEY AUTO_INCREMENT,
    agent_id INT NOT NULL COMMENT '智能体ID',
    rule_type VARCHAR(50) NOT NULL COMMENT '规则类型（response_style=响应风格, topic_avoidance=话题回避, emotion_expression=情绪表达等）',
    rule_key VARCHAR(100) NOT NULL COMMENT '规则标识',
    rule_name VARCHAR(200) NOT NULL COMMENT '规则名称',
    rule_content TEXT NOT NULL COMMENT '规则内容（JSON格式，具体规则定义）',
    priority INT DEFAULT 100 COMMENT '优先级（数字越小优先级越高）',
    enabled TINYINT DEFAULT 1 COMMENT '是否启用',
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    INDEX idx_agent_id (agent_id),
    INDEX idx_rule_type (rule_type),
    INDEX idx_enabled (enabled),
    FOREIGN KEY (agent_id) REFERENCES ai_agents(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='智能体行为规则表';

-- ============================================
-- 创建交互模式表
-- ============================================

CREATE TABLE IF NOT EXISTS ai_agent_interaction_modes (
    id INT PRIMARY KEY AUTO_INCREMENT,
    agent_id INT NOT NULL COMMENT '智能体ID',
    mode_type VARCHAR(50) NOT NULL COMMENT '模式类型（greeting=问候, farewell=告别, question_handling=问题处理, error_handling=错误处理等）',
    mode_content TEXT NOT NULL COMMENT '模式内容（JSON格式，包含模板、触发条件等）',
    priority INT DEFAULT 100 COMMENT '优先级',
    enabled TINYINT DEFAULT 1 COMMENT '是否启用',
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    INDEX idx_agent_id (agent_id),
    INDEX idx_mode_type (mode_type),
    INDEX idx_enabled (enabled),
    FOREIGN KEY (agent_id) REFERENCES ai_agents(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='智能体交互模式表';

-- ============================================
-- 创建行为日志表（用于分析和优化）
-- ============================================

CREATE TABLE IF NOT EXISTS ai_agent_behavior_logs (
    id BIGINT PRIMARY KEY AUTO_INCREMENT,
    agent_id INT NOT NULL COMMENT '智能体ID',
    user_id BIGINT COMMENT '用户ID（不设置外键，因为users表结构可能不同）',
    interaction_type VARCHAR(50) COMMENT '交互类型（chat=对话, tool_call=工具调用, error=错误等）',
    behavior_data JSON COMMENT '行为数据（JSON格式，记录具体行为）',
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    INDEX idx_agent_id (agent_id),
    INDEX idx_user_id (user_id),
    INDEX idx_interaction_type (interaction_type),
    INDEX idx_created_at (created_at),
    FOREIGN KEY (agent_id) REFERENCES ai_agents(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='智能体行为日志表';

-- ============================================
-- 更新现有智能体，添加默认虚拟人属性
-- ============================================

-- 为现有智能体设置默认行为模式（如果字段已存在）
SET @preparedStatement = (SELECT IF(
  (
    SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS
    WHERE
      (table_name = 'ai_agents')
      AND (table_schema = DATABASE())
      AND (column_name = 'behavior_mode')
  ) > 0,
  'UPDATE ai_agents SET behavior_mode = ''professional'', response_style = ''balanced'', emotional_state = ''neutral'', response_speed = ''normal'' WHERE behavior_mode IS NULL',
  'SELECT 1'
));
PREPARE updateIfExists FROM @preparedStatement;
EXECUTE updateIfExists;
DEALLOCATE PREPARE updateIfExists;
