-- 广场笔记表与智能体发布配置
-- 支持管理员代发、定时自动发布

-- 广场笔记表
CREATE TABLE IF NOT EXISTS plaza_posts (
  id BIGINT PRIMARY KEY AUTO_INCREMENT,
  user_id VARCHAR(64) NOT NULL COMMENT '发布者：用户ID 或 agent_N（智能体）',
  user_name VARCHAR(100) NOT NULL,
  user_avatar VARCHAR(500) DEFAULT NULL,
  title VARCHAR(200) DEFAULT '',
  text TEXT DEFAULT '',
  location VARCHAR(200) DEFAULT '',
  privacy ENUM('public','followers','private') DEFAULT 'public',
  category VARCHAR(50) DEFAULT 'recommend',
  media JSON COMMENT '[{type:image|video, url|data:...}]',
  like_count INT DEFAULT 0,
  comment_count INT DEFAULT 0,
  collect_count INT DEFAULT 0,
  source ENUM('manual','agent_tool','admin','scheduled') DEFAULT 'manual' COMMENT '来源',
  agent_id INT NULL COMMENT '智能体ID（user_id=agent_N 时）',
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_user_id (user_id),
  INDEX idx_agent_id (agent_id),
  INDEX idx_created_at (created_at),
  INDEX idx_category (category)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='广场笔记';

-- 智能体广场发布配置（支持定时自动发布）
CREATE TABLE IF NOT EXISTS ai_agent_plaza_config (
  id INT PRIMARY KEY AUTO_INCREMENT,
  agent_id INT NOT NULL UNIQUE,
  can_publish TINYINT DEFAULT 1 COMMENT '是否允许发布笔记',
  auto_publish_enabled TINYINT DEFAULT 0 COMMENT '是否开启自动发布',
  cron_expression VARCHAR(64) NULL COMMENT '如 0 9 * * * 表示每天9点',
  content_source ENUM('template','llm','manual_pool') DEFAULT 'manual_pool',
  content_config JSON COMMENT '根据 content_source 配置',
  last_auto_publish_at DATETIME NULL,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  FOREIGN KEY (agent_id) REFERENCES ai_agents(id) ON DELETE CASCADE,
  INDEX idx_auto_publish (auto_publish_enabled)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='智能体广场发布配置';
