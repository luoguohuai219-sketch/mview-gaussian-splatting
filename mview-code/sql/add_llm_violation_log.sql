-- LLM 拦截日志统一表（DeepSeek 审核、豆包/千问等后续模型均可写入）
-- 用于记录各 LLM 来源的 block/revision，便于运营查看与加词
CREATE TABLE IF NOT EXISTS llm_violation_log (
  id INT PRIMARY KEY AUTO_INCREMENT,
  source VARCHAR(64) NOT NULL DEFAULT 'deepseek_moderation',
  original_text TEXT NOT NULL,
  processed_text TEXT,
  result ENUM('block','revision') NOT NULL,
  reason TEXT,
  suggestion TEXT,
  revised_text TEXT,
  user_id INT NULL,
  agent_id INT NULL,
  added_to_dict TINYINT(1) DEFAULT 0,
  added_word VARCHAR(200) NULL,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_source (source),
  INDEX idx_result (result),
  INDEX idx_added (added_to_dict),
  INDEX idx_created (created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
