-- 修复 messages 表，使 receiver_id 字段允许为 NULL（支持群聊消息）
-- 群聊消息时 receiver_id 为 NULL，group_id 不为 NULL
-- 私聊消息时 receiver_id 不为 NULL，group_id 为 NULL

-- 1. 修改 receiver_id 字段，允许为 NULL
ALTER TABLE messages 
MODIFY COLUMN receiver_id BIGINT NULL COMMENT '接收者用户ID（群聊消息时为NULL）';

-- 2. 确保 group_id 字段存在（如果不存在则创建）
ALTER TABLE messages 
ADD COLUMN IF NOT EXISTS group_id BIGINT NULL COMMENT '群聊ID（如果为NULL则为私聊消息）',
ADD INDEX IF NOT EXISTS idx_group_id (group_id);

-- 3. 添加外键约束（如果 group_id 字段存在且 friend_groups 表存在）
-- 注意：如果 friend_groups 表不存在，这个外键约束会失败，但不影响功能
-- ALTER TABLE messages 
-- ADD CONSTRAINT fk_messages_group_id 
-- FOREIGN KEY (group_id) REFERENCES friend_groups(id) ON DELETE CASCADE;

-- 4. 添加检查约束：确保 receiver_id 和 group_id 不能同时为 NULL 或同时不为 NULL
-- 注意：MySQL 5.7 不支持 CHECK 约束，所以这个约束在应用层处理
-- 规则：要么 receiver_id 不为 NULL（私聊），要么 group_id 不为 NULL（群聊）

