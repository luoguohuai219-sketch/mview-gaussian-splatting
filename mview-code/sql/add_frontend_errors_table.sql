-- 前端错误表
-- 用于存储前端自动收集的错误信息

CREATE TABLE IF NOT EXISTS frontend_errors (
  id BIGINT PRIMARY KEY AUTO_INCREMENT,
  type VARCHAR(50) NOT NULL COMMENT '错误类型：javascript_error, promise_rejection, api_error, network_error',
  message TEXT NOT NULL COMMENT '错误消息',
  stack TEXT COMMENT '错误堆栈',
  filename VARCHAR(500) COMMENT '出错文件名',
  lineno INT COMMENT '错误行号',
  colno INT COMMENT '错误列号',
  url TEXT COMMENT '出错页面URL',
  user_agent TEXT COMMENT '用户代理（浏览器信息）',
  user_id BIGINT COMMENT '用户ID（如果已登录）',
  session_id VARCHAR(100) COMMENT '会话ID',
  device_info JSON COMMENT '设备信息（JSON格式）',
  -- API错误特有字段
  api_url TEXT COMMENT 'API请求URL',
  api_method VARCHAR(10) COMMENT 'API请求方法',
  api_status INT COMMENT 'API响应状态码',
  api_error TEXT COMMENT 'API错误信息',
  api_code VARCHAR(50) COMMENT 'API错误代码',
  -- Promise rejection特有字段
  reason TEXT COMMENT 'Promise rejection原因',
  error_name VARCHAR(100) COMMENT '错误名称',
  error_message TEXT COMMENT '错误消息（详细）',
  -- 统计字段
  occurrence_count INT DEFAULT 1 COMMENT '发生次数（相同错误合并）',
  first_seen_at DATETIME DEFAULT CURRENT_TIMESTAMP COMMENT '首次出现时间',
  last_seen_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP COMMENT '最后出现时间',
  resolved TINYINT(1) DEFAULT 0 COMMENT '是否已解决',
  resolved_at DATETIME COMMENT '解决时间',
  resolved_by BIGINT COMMENT '解决人ID',
  notes TEXT COMMENT '备注',
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP COMMENT '创建时间',
  INDEX idx_type (type),
  INDEX idx_user_id (user_id),
  INDEX idx_session_id (session_id),
  INDEX idx_created_at (created_at),
  INDEX idx_resolved (resolved),
  INDEX idx_last_seen_at (last_seen_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='前端错误表';
