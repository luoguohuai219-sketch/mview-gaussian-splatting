-- 添加分享过期提醒和通知相关字段
-- 执行时间：2025-01-13

-- 1. 在 shares 表中添加过期通知标记字段
ALTER TABLE shares 
ADD COLUMN IF NOT EXISTS expiry_notification_sent TINYINT(1) DEFAULT 0 
COMMENT '是否已发送过期通知：0=未发送，1=已发送';

-- 2. 在 users 表中添加最后分享过期提醒时间字段
ALTER TABLE users 
ADD COLUMN IF NOT EXISTS last_share_expiry_reminder_at DATETIME DEFAULT NULL 
COMMENT '最后分享过期提醒时间（用于避免重复提醒）';

-- 3. 添加索引优化查询
CREATE INDEX IF NOT EXISTS idx_shares_expires_at ON shares(expires_at);
CREATE INDEX IF NOT EXISTS idx_shares_expiry_notification ON shares(expires_at, expiry_notification_sent, status);








