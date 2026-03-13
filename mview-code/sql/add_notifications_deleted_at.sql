-- 系统消息软删除与回收站：删除的消息移入回收站，保留 1 个月后由接口自动清理
-- 执行一次即可
ALTER TABLE notifications ADD COLUMN deleted_at DATETIME NULL DEFAULT NULL COMMENT '删除时间，非空表示已移入回收站';
