-- 会员系统数据库扩展

-- 1. 添加会员到期时间字段到users表（如果不存在）
ALTER TABLE users 
ADD COLUMN IF NOT EXISTS membership_level TINYINT DEFAULT 0 COMMENT '会员等级：0=免费版，1=高级版，2=专业版',
ADD COLUMN IF NOT EXISTS membership_expires_at DATETIME DEFAULT NULL COMMENT '会员到期时间';

-- 2. 创建会员等级表
CREATE TABLE IF NOT EXISTS membership_levels (
  id TINYINT PRIMARY KEY AUTO_INCREMENT,
  level TINYINT NOT NULL UNIQUE COMMENT '等级编号：0=免费版，1=高级版，2=专业版',
  name VARCHAR(50) NOT NULL COMMENT '等级名称',
  storage_quota BIGINT NOT NULL COMMENT '存储配额（字节）',
  max_file_size BIGINT DEFAULT 524288000 COMMENT '单文件最大大小（字节），默认500MB',
  features JSON COMMENT '功能列表',
  price_monthly DECIMAL(10,2) DEFAULT 0 COMMENT '月费价格',
  price_yearly DECIMAL(10,2) DEFAULT 0 COMMENT '年费价格',
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='会员等级表';

-- 3. 插入默认会员等级数据
INSERT INTO membership_levels (level, name, storage_quota, max_file_size, features, price_monthly, price_yearly) VALUES
(0, '免费版', 10737418240, 524288000, '["基础存储", "基础分享", "3D查看"]', 0, 0),
(1, '高级版', 53687091200, 1073741824, '["高级存储", "无限分享", "优先支持", "高级3D功能"]', 29.00, 299.00),
(2, '专业版', 107374182400, 2147483648, '["专业存储", "无限分享", "专属支持", "所有高级功能", "API访问"]', 99.00, 999.00)
ON DUPLICATE KEY UPDATE 
  name = VALUES(name),
  storage_quota = VALUES(storage_quota),
  max_file_size = VALUES(max_file_size),
  features = VALUES(features),
  price_monthly = VALUES(price_monthly),
  price_yearly = VALUES(price_yearly);

-- 4. 创建会员权益表
CREATE TABLE IF NOT EXISTS membership_benefits (
  id INT PRIMARY KEY AUTO_INCREMENT,
  level_id TINYINT NOT NULL COMMENT '会员等级ID',
  benefit_key VARCHAR(50) NOT NULL COMMENT '权益标识',
  benefit_name VARCHAR(100) NOT NULL COMMENT '权益名称',
  benefit_desc TEXT COMMENT '权益描述',
  enabled BOOLEAN DEFAULT TRUE COMMENT '是否启用',
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (level_id) REFERENCES membership_levels(id) ON DELETE CASCADE,
  INDEX idx_level_id (level_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='会员权益表';

-- 5. 插入默认权益数据
INSERT INTO membership_benefits (level_id, benefit_key, benefit_name, benefit_desc) VALUES
-- 免费版权益
(0, 'basic_storage', '基础存储', '10GB存储空间'),
(0, 'basic_share', '基础分享', '支持分享功能'),
(0, 'basic_3d_view', '3D查看', '支持PLY和Marmoset文件查看'),
-- 高级版权益
(1, 'advanced_storage', '高级存储', '50GB存储空间'),
(1, 'unlimited_share', '无限分享', '无限制分享次数'),
(1, 'priority_support', '优先支持', '优先技术支持'),
(1, 'advanced_3d', '高级3D功能', '高级3D查看功能'),
-- 专业版权益
(2, 'professional_storage', '专业存储', '100GB存储空间'),
(2, 'unlimited_share_pro', '无限分享', '无限制分享次数'),
(2, 'dedicated_support', '专属支持', '专属技术支持'),
(2, 'all_features', '所有功能', '解锁所有高级功能'),
(2, 'api_access', 'API访问', '开放API接口访问')
ON DUPLICATE KEY UPDATE
  benefit_name = VALUES(benefit_name),
  benefit_desc = VALUES(benefit_desc);

-- 6. 创建会员升级记录表
CREATE TABLE IF NOT EXISTS membership_upgrades (
  id BIGINT PRIMARY KEY AUTO_INCREMENT,
  user_id BIGINT NOT NULL COMMENT '用户ID',
  from_level TINYINT DEFAULT 0 COMMENT '原等级',
  to_level TINYINT NOT NULL COMMENT '目标等级',
  duration_months INT NOT NULL COMMENT '时长（月）',
  payment_amount DECIMAL(10,2) DEFAULT 0 COMMENT '支付金额',
  payment_method VARCHAR(50) COMMENT '支付方式',
  transaction_id VARCHAR(100) COMMENT '交易ID',
  expires_at DATETIME NOT NULL COMMENT '到期时间',
  status TINYINT DEFAULT 0 COMMENT '状态：0=待支付，1=已支付，2=已取消',
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  INDEX idx_user_id (user_id),
  INDEX idx_status (status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='会员升级记录表';

-- 7. 更新现有用户的membership_level（如果字段存在但值为NULL）
UPDATE users SET membership_level = 0 WHERE membership_level IS NULL;

