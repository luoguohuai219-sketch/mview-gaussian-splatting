-- 未成年人保护系统数据库表
-- 用于实现防沉迷机制和监护人同意功能

-- 1. 添加用户表字段
-- 注意：如果字段已存在会报错，可以忽略

-- 添加出生日期字段
ALTER TABLE users ADD COLUMN birth_date DATE COMMENT '出生日期（用于计算年龄）';

-- 添加年龄验证字段
ALTER TABLE users ADD COLUMN age_verified TINYINT DEFAULT 0 COMMENT '年龄验证：0=未验证，1=成年人，2=未成年人';

-- 添加监护人手机号字段
ALTER TABLE users ADD COLUMN guardian_phone VARCHAR(20) COMMENT '监护人手机号';

-- 添加监护人同意字段
ALTER TABLE users ADD COLUMN guardian_consent TINYINT DEFAULT 0 COMMENT '监护人同意：0=未同意，1=已同意';

-- 添加监护人同意时间字段
ALTER TABLE users ADD COLUMN guardian_consent_at DATETIME COMMENT '监护人同意时间';

-- 添加每日使用时长字段
ALTER TABLE users ADD COLUMN daily_usage_minutes INT DEFAULT 0 COMMENT '今日使用时长（分钟）';

-- 添加最后使用日期字段
ALTER TABLE users ADD COLUMN last_usage_date DATE COMMENT '最后使用日期';

-- 添加未成年人模式字段
ALTER TABLE users ADD COLUMN is_minor_mode TINYINT DEFAULT 0 COMMENT '是否启用未成年人模式：0=否，1=是';

-- 2. 创建未成年人使用日志表
CREATE TABLE IF NOT EXISTS minor_usage_logs (
  id BIGINT PRIMARY KEY AUTO_INCREMENT,
  user_id BIGINT NOT NULL COMMENT '用户ID',
  usage_date DATE NOT NULL COMMENT '使用日期',
  usage_minutes INT DEFAULT 0 COMMENT '使用时长（分钟）',
  login_time DATETIME COMMENT '登录时间',
  logout_time DATETIME COMMENT '登出时间',
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_user_date (user_id, usage_date),
  INDEX idx_usage_date (usage_date),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='未成年人使用日志表';
