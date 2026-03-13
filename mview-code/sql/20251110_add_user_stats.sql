-- 用户统计数据表
CREATE TABLE IF NOT EXISTS user_stats (
  user_id BIGINT PRIMARY KEY,
  total_online_time INT DEFAULT 0 COMMENT '总在线时长（秒）',
  today_online_time INT DEFAULT 0 COMMENT '今日在线时长（秒）',
  week_online_time INT DEFAULT 0 COMMENT '本周在线时长（秒）',
  month_online_time INT DEFAULT 0 COMMENT '本月在线时长（秒）',
  
  total_share_count INT DEFAULT 0 COMMENT '总分享次数',
  today_share_count INT DEFAULT 0 COMMENT '今日分享次数',
  week_share_count INT DEFAULT 0 COMMENT '本周分享次数',
  month_share_count INT DEFAULT 0 COMMENT '本月分享次数',
  
  total_consumption DECIMAL(10,2) DEFAULT 0 COMMENT '累计消费金额',
  today_consumption DECIMAL(10,2) DEFAULT 0 COMMENT '今日消费金额',
  week_consumption DECIMAL(10,2) DEFAULT 0 COMMENT '本周消费金额',
  month_consumption DECIMAL(10,2) DEFAULT 0 COMMENT '本月消费金额',
  
  last_active_at DATETIME DEFAULT NULL COMMENT '最后活跃时间',
  stats_updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP COMMENT '统计更新时间',
  
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='用户统计数据';

-- 添加索引
CREATE INDEX idx_user_stats_online_time ON user_stats(total_online_time);
CREATE INDEX idx_user_stats_share_count ON user_stats(total_share_count);
CREATE INDEX idx_user_stats_consumption ON user_stats(total_consumption);
CREATE INDEX idx_user_stats_last_active ON user_stats(last_active_at);

