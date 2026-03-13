-- 添加账户注销相关字段
-- 用于实现30天延迟删除机制

-- 添加账户删除时间字段
ALTER TABLE users ADD COLUMN deleted_at DATETIME COMMENT '账户删除时间（30天延迟删除）';

-- 添加注销原因字段
ALTER TABLE users ADD COLUMN delete_reason TEXT COMMENT '注销原因';

-- 添加索引以便查询待删除账户
ALTER TABLE users ADD INDEX idx_deleted_at (deleted_at);
