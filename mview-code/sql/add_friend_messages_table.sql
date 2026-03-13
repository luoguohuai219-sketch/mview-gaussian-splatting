-- 好友聊天消息表
CREATE TABLE IF NOT EXISTS friend_messages (
  id BIGINT PRIMARY KEY AUTO_INCREMENT,
  sender_id BIGINT NOT NULL COMMENT '发送者用户ID',
  receiver_id BIGINT NOT NULL COMMENT '接收者用户ID',
  content TEXT NOT NULL COMMENT '消息内容',
  message_type TINYINT DEFAULT 1 COMMENT '消息类型：1=文本，2=图片，3=文件',
  is_read TINYINT DEFAULT 0 COMMENT '是否已读：0=未读，1=已读',
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP COMMENT '创建时间',
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP COMMENT '更新时间',
  FOREIGN KEY (sender_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (receiver_id) REFERENCES users(id) ON DELETE CASCADE,
  INDEX idx_sender_id (sender_id),
  INDEX idx_receiver_id (receiver_id),
  INDEX idx_created_at (created_at),
  INDEX idx_is_read (is_read),
  INDEX idx_conversation (sender_id, receiver_id, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='好友聊天消息表';
















