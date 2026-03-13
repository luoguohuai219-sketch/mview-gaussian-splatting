-- 会员积分系统数据库扩展
-- 设计目标：半年内以拉新和用户习惯养成为主，不考虑盈利

-- 1. 更新用户表，添加积分相关字段
ALTER TABLE users
ADD COLUMN IF NOT EXISTS points INT DEFAULT 0 COMMENT '积分',
ADD COLUMN IF NOT EXISTS total_points_earned INT DEFAULT 0 COMMENT '累计获得积分',
ADD COLUMN IF NOT EXISTS total_points_spent INT DEFAULT 0 COMMENT '累计消耗积分',
ADD COLUMN IF NOT EXISTS checkin_streak INT DEFAULT 0 COMMENT '连续签到天数',
ADD COLUMN IF NOT EXISTS last_checkin_date DATE COMMENT '最后签到日期';

-- 2. 更新会员等级表，添加积分兑换相关字段
ALTER TABLE membership_levels
ADD COLUMN IF NOT EXISTS points_cost_monthly INT DEFAULT 0 COMMENT '积分兑换月费',
ADD COLUMN IF NOT EXISTS points_cost_yearly INT DEFAULT 0 COMMENT '积分兑换年费',
ADD COLUMN IF NOT EXISTS is_free_eligible BOOLEAN DEFAULT FALSE COMMENT '是否可通过任务免费获得';

-- 3. 更新默认会员等级数据，添加积分兑换价格
UPDATE membership_levels SET 
  points_cost_monthly = 1000,
  points_cost_yearly = 10000,
  is_free_eligible = TRUE
WHERE level = 1; -- 标准版可通过任务免费获得

UPDATE membership_levels SET 
  points_cost_monthly = 2000,
  points_cost_yearly = 20000,
  is_free_eligible = FALSE
WHERE level = 2; -- 高级版

UPDATE membership_levels SET 
  points_cost_monthly = 4000,
  points_cost_yearly = 40000,
  is_free_eligible = FALSE
WHERE level = 3; -- 专业版

-- 4. 创建积分记录表
CREATE TABLE IF NOT EXISTS points_history (
  id BIGINT PRIMARY KEY AUTO_INCREMENT,
  user_id BIGINT NOT NULL COMMENT '用户ID',
  points INT NOT NULL COMMENT '积分变动（正数为获得，负数为消耗）',
  type VARCHAR(50) NOT NULL COMMENT '类型：register, task, referral, exchange, checkin, etc.',
  description VARCHAR(200) COMMENT '描述',
  related_id BIGINT COMMENT '关联ID（如任务ID、推荐ID等）',
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_user_id (user_id),
  INDEX idx_type (type),
  INDEX idx_created_at (created_at),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='积分记录表';

-- 5. 创建任务表
CREATE TABLE IF NOT EXISTS tasks (
  id INT PRIMARY KEY AUTO_INCREMENT,
  task_key VARCHAR(50) NOT NULL UNIQUE COMMENT '任务标识',
  task_name VARCHAR(100) NOT NULL COMMENT '任务名称',
  task_type VARCHAR(50) NOT NULL COMMENT '类型：daily, growth, limited',
  description TEXT COMMENT '任务描述',
  points_reward INT NOT NULL COMMENT '积分奖励',
  condition_type VARCHAR(50) COMMENT '条件类型：count, duration, etc.',
  condition_value INT COMMENT '条件值',
  max_times INT DEFAULT 1 COMMENT '最大完成次数（0为无限制，daily类型按天计算）',
  enabled BOOLEAN DEFAULT TRUE,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_task_type (task_type),
  INDEX idx_enabled (enabled)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='任务表';

-- 6. 插入默认任务数据
INSERT INTO tasks (task_key, task_name, task_type, description, points_reward, condition_type, condition_value, max_times, enabled) VALUES
-- 每日任务
('daily_checkin', '每日签到', 'daily', '每天签到可获得10积分', 10, 'count', 1, 1, TRUE),
('daily_upload', '每日上传', 'daily', '每天上传文件可获得5积分，最多3次', 5, 'count', 1, 3, TRUE),
('daily_share', '每日分享', 'daily', '每天分享文件可获得5积分，最多3次', 5, 'count', 1, 3, TRUE),
('daily_browse', '每日浏览', 'daily', '每天浏览3D模型可获得2积分，最多5次', 2, 'count', 1, 5, TRUE),
('daily_add_friend', '每日添加好友', 'daily', '每天添加好友可获得10积分，最多1次', 10, 'count', 1, 1, TRUE),
-- 成长任务
('growth_upload_10', '上传10个文件', 'growth', '累计上传10个文件', 50, 'count', 10, 1, TRUE),
('growth_upload_50', '上传50个文件', 'growth', '累计上传50个文件', 200, 'count', 50, 1, TRUE),
('growth_upload_100', '上传100个文件', 'growth', '累计上传100个文件', 500, 'count', 100, 1, TRUE),
('growth_share_10', '分享10次', 'growth', '累计分享10次', 50, 'count', 10, 1, TRUE),
('growth_share_50', '分享50次', 'growth', '累计分享50次', 200, 'count', 50, 1, TRUE),
('growth_share_100', '分享100次', 'growth', '累计分享100次', 500, 'count', 100, 1, TRUE),
('growth_friend_5', '添加5个好友', 'growth', '累计添加5个好友', 50, 'count', 5, 1, TRUE),
('growth_friend_10', '添加10个好友', 'growth', '累计添加10个好友', 200, 'count', 10, 1, TRUE),
('growth_friend_20', '添加20个好友', 'growth', '累计添加20个好友', 500, 'count', 20, 1, TRUE),
('growth_storage_1gb', '使用1GB存储', 'growth', '累计使用1GB存储空间', 50, 'count', 1073741824, 1, TRUE),
('growth_storage_5gb', '使用5GB存储', 'growth', '累计使用5GB存储空间', 200, 'count', 5368709120, 1, TRUE),
('growth_storage_10gb', '使用10GB存储', 'growth', '累计使用10GB存储空间', 500, 'count', 10737418240, 1, TRUE),
-- 新手任务
('newbie_register', '注册账号', 'newbie', '注册账号可获得100积分', 100, 'count', 1, 1, TRUE),
('newbie_profile', '完善资料', 'newbie', '设置头像和昵称可获得50积分', 50, 'count', 1, 1, TRUE),
('newbie_upload', '首次上传', 'newbie', '首次上传文件可获得50积分', 50, 'count', 1, 1, TRUE),
('newbie_share', '首次分享', 'newbie', '首次分享文件可获得50积分', 50, 'count', 1, 1, TRUE),
('newbie_friend', '首次添加好友', 'newbie', '首次添加好友可获得50积分', 50, 'count', 1, 1, TRUE)
ON DUPLICATE KEY UPDATE
  task_name = VALUES(task_name),
  description = VALUES(description),
  points_reward = VALUES(points_reward),
  condition_type = VALUES(condition_type),
  condition_value = VALUES(condition_value),
  max_times = VALUES(max_times);

-- 7. 创建任务完成记录表
CREATE TABLE IF NOT EXISTS task_completions (
  id BIGINT PRIMARY KEY AUTO_INCREMENT,
  user_id BIGINT NOT NULL COMMENT '用户ID',
  task_id INT NOT NULL COMMENT '任务ID',
  completed_count INT DEFAULT 1 COMMENT '完成次数',
  completed_at DATETIME DEFAULT CURRENT_TIMESTAMP COMMENT '完成时间',
  points_awarded INT NOT NULL COMMENT '获得的积分',
  INDEX idx_user_id (user_id),
  INDEX idx_task_id (task_id),
  INDEX idx_completed_at (completed_at),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='任务完成记录表';

-- 8. 创建签到记录表
CREATE TABLE IF NOT EXISTS checkins (
  id BIGINT PRIMARY KEY AUTO_INCREMENT,
  user_id BIGINT NOT NULL COMMENT '用户ID',
  checkin_date DATE NOT NULL COMMENT '签到日期',
  points_awarded INT NOT NULL COMMENT '获得的积分',
  consecutive_days INT DEFAULT 1 COMMENT '连续签到天数',
  bonus_points INT DEFAULT 0 COMMENT '额外奖励积分',
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uk_user_date (user_id, checkin_date),
  INDEX idx_user_id (user_id),
  INDEX idx_checkin_date (checkin_date),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='签到记录表';

-- 9. 创建积分兑换表
CREATE TABLE IF NOT EXISTS point_exchanges (
  id BIGINT PRIMARY KEY AUTO_INCREMENT,
  user_id BIGINT NOT NULL COMMENT '用户ID',
  exchange_type VARCHAR(50) NOT NULL COMMENT '兑换类型：membership, storage, feature',
  exchange_item VARCHAR(100) NOT NULL COMMENT '兑换项目',
  points_cost INT NOT NULL COMMENT '消耗积分',
  duration INT COMMENT '时长（月）',
  amount BIGINT COMMENT '数量（如存储空间字节数）',
  status TINYINT DEFAULT 0 COMMENT '状态：0=待处理，1=已生效，2=已过期',
  expires_at DATETIME COMMENT '到期时间',
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_user_id (user_id),
  INDEX idx_status (status),
  INDEX idx_expires_at (expires_at),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='积分兑换表';

-- 10. 创建支付记录表
CREATE TABLE IF NOT EXISTS payments (
  id BIGINT PRIMARY KEY AUTO_INCREMENT,
  user_id BIGINT NOT NULL COMMENT '用户ID',
  membership_level TINYINT NOT NULL COMMENT '会员等级',
  amount DECIMAL(10,2) NOT NULL COMMENT '支付金额',
  points_deduction INT DEFAULT 0 COMMENT '积分抵扣',
  points_deduction_amount DECIMAL(10,2) DEFAULT 0 COMMENT '积分抵扣金额',
  payment_method VARCHAR(50) COMMENT '支付方式：wechat, alipay',
  transaction_id VARCHAR(100) COMMENT '交易ID',
  status TINYINT DEFAULT 0 COMMENT '状态：0=待支付，1=已支付，2=已取消，3=已退款',
  duration_months INT NOT NULL COMMENT '时长（月）',
  expires_at DATETIME COMMENT '到期时间',
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_user_id (user_id),
  INDEX idx_status (status),
  INDEX idx_transaction_id (transaction_id),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='支付记录表';

-- 11. 更新现有用户，设置默认积分（新用户注册时已经设置）
-- 这里只为已有用户设置初始积分，新用户注册时会自动获得100积分
UPDATE users SET points = 100, total_points_earned = 100 WHERE points = 0 AND created_at < NOW();

-- 12. 为新用户设置默认存储配额（如果还没有设置）
UPDATE users SET storage_quota = 5368709120 WHERE storage_quota IS NULL OR storage_quota = 0; -- 5GB for L0

