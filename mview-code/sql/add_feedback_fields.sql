-- 为反馈系统添加分类和状态管理字段
-- 执行时间：2026-01-08

-- 1. 添加反馈类型字段（仅对发送给系统客服的消息有效）
ALTER TABLE messages 
ADD COLUMN IF NOT EXISTS feedback_type VARCHAR(20) NULL COMMENT '反馈类型：bug=Bug报告, feature=功能建议, question=使用问题, other=其他';

-- 2. 添加反馈状态字段（仅对发送给系统客服的消息有效）
ALTER TABLE messages 
ADD COLUMN IF NOT EXISTS feedback_status VARCHAR(20) NULL DEFAULT 'pending' COMMENT '反馈状态：pending=待处理, processing=处理中, resolved=已解决, closed=已关闭';

-- 3. 添加设备信息字段（JSON格式存储）
ALTER TABLE messages 
ADD COLUMN IF NOT EXISTS device_info JSON NULL COMMENT '设备信息（浏览器、操作系统等，JSON格式）';

-- 4. 添加索引以优化查询
CREATE INDEX IF NOT EXISTS idx_feedback_type ON messages(feedback_type) WHERE receiver_id = 0;
CREATE INDEX IF NOT EXISTS idx_feedback_status ON messages(feedback_status) WHERE receiver_id = 0;
