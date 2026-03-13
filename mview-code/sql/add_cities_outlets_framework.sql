-- 多城市多网点管理框架数据库扩展（修复版）

-- 1. 创建城市表
CREATE TABLE IF NOT EXISTS cities (
  id INT PRIMARY KEY AUTO_INCREMENT,
  code VARCHAR(10) UNIQUE NOT NULL COMMENT '城市代码（如：BJ, SH, GZ）',
  name VARCHAR(50) NOT NULL COMMENT '城市名称',
  province VARCHAR(50) COMMENT '省份',
  region VARCHAR(50) COMMENT '区域（华北、华东、华南等）',
  status TINYINT DEFAULT 1 COMMENT '状态：1=启用，0=禁用',
  admin_user_id BIGINT COMMENT '城市管理员用户ID',
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_code (code),
  INDEX idx_admin_user_id (admin_user_id),
  INDEX idx_status (status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='城市表';

-- 2. 创建网点表
CREATE TABLE IF NOT EXISTS outlets (
  id INT PRIMARY KEY AUTO_INCREMENT,
  city_id INT NOT NULL COMMENT '所属城市ID',
  code VARCHAR(20) UNIQUE NOT NULL COMMENT '网点代码（如：BJ001, SH002）',
  name VARCHAR(100) NOT NULL COMMENT '网点名称',
  address TEXT COMMENT '网点地址',
  phone VARCHAR(20) COMMENT '联系电话',
  admin_user_id BIGINT COMMENT '网点管理员用户ID',
  status TINYINT DEFAULT 1 COMMENT '状态：1=启用，0=禁用',
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_city_id (city_id),
  INDEX idx_code (code),
  INDEX idx_admin_user_id (admin_user_id),
  INDEX idx_status (status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='网点表';

-- 3. 扩展用户表（使用存储过程检查列是否存在）
DELIMITER $$

DROP PROCEDURE IF EXISTS add_column_if_not_exists$$

CREATE PROCEDURE add_column_if_not_exists(
  IN table_name VARCHAR(64),
  IN column_name VARCHAR(64),
  IN column_definition TEXT
)
BEGIN
  DECLARE column_exists INT DEFAULT 0;
  SET @sql = CONCAT(
    'SELECT COUNT(*) INTO @col_exists FROM INFORMATION_SCHEMA.COLUMNS ',
    'WHERE TABLE_SCHEMA = DATABASE() ',
    'AND TABLE_NAME = ''', table_name, ''' ',
    'AND COLUMN_NAME = ''', column_name, ''''
  );
  PREPARE stmt FROM @sql;
  EXECUTE stmt;
  DEALLOCATE PREPARE stmt;
  
  SET column_exists = @col_exists;
  
  IF column_exists = 0 THEN
    SET @sql = CONCAT('ALTER TABLE ', table_name, ' ADD COLUMN ', column_name, ' ', column_definition);
    PREPARE stmt FROM @sql;
    EXECUTE stmt;
    DEALLOCATE PREPARE stmt;
  END IF;
END$$

DELIMITER ;

-- 添加用户表字段
CALL add_column_if_not_exists('users', 'city_id', 'INT COMMENT ''所属城市ID''');
CALL add_column_if_not_exists('users', 'outlet_id', 'INT COMMENT ''所属网点ID''');
CALL add_column_if_not_exists('users', 'admin_level', 'TINYINT DEFAULT 0 COMMENT ''管理员级别：0=普通用户, 1=网点管理员, 2=城市管理员, 3=超级管理员''');
CALL add_column_if_not_exists('users', 'admin_city_id', 'INT COMMENT ''管理的城市ID（城市管理员）''');
CALL add_column_if_not_exists('users', 'admin_outlet_id', 'INT COMMENT ''管理的网点ID（网点管理员）''');

-- 删除临时存储过程
DROP PROCEDURE IF EXISTS add_column_if_not_exists;

-- 4. 添加索引（如果不存在）
CREATE INDEX IF NOT EXISTS idx_user_city_id ON users(city_id);
CREATE INDEX IF NOT EXISTS idx_user_outlet_id ON users(outlet_id);
CREATE INDEX IF NOT EXISTS idx_user_admin_level ON users(admin_level);
CREATE INDEX IF NOT EXISTS idx_user_city_outlet ON users(city_id, outlet_id, created_at);

-- 5. 扩展资产表（添加城市和网点索引）
CALL add_column_if_not_exists('assets', 'city_id', 'INT COMMENT ''所属城市ID（冗余字段，优化查询）''');
CALL add_column_if_not_exists('assets', 'outlet_id', 'INT COMMENT ''所属网点ID（冗余字段，优化查询）''');

CREATE INDEX IF NOT EXISTS idx_asset_city_id ON assets(city_id);
CREATE INDEX IF NOT EXISTS idx_asset_outlet_id ON assets(outlet_id);
CREATE INDEX IF NOT EXISTS idx_asset_user_city ON assets(user_id, city_id);

-- 6. 创建用户分区统计表（用于快速统计）
CREATE TABLE IF NOT EXISTS user_partitions (
  id INT PRIMARY KEY AUTO_INCREMENT,
  partition_key VARCHAR(20) NOT NULL COMMENT '分区键（如：BJ, SH, BJ001）',
  partition_type ENUM('city', 'outlet') NOT NULL COMMENT '分区类型',
  user_count INT DEFAULT 0 COMMENT '用户数量',
  storage_used BIGINT DEFAULT 0 COMMENT '存储使用量',
  last_updated DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uk_partition_key (partition_key),
  INDEX idx_partition_type (partition_type)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='用户分区统计表';

-- 7. 创建管理员操作日志表
CREATE TABLE IF NOT EXISTS admin_operation_logs (
  id BIGINT PRIMARY KEY AUTO_INCREMENT,
  admin_user_id BIGINT NOT NULL COMMENT '操作管理员ID',
  operation_type VARCHAR(50) NOT NULL COMMENT '操作类型',
  target_type VARCHAR(50) COMMENT '目标类型（user, city, outlet）',
  target_id BIGINT COMMENT '目标ID',
  details JSON COMMENT '操作详情',
  ip_address VARCHAR(50) COMMENT 'IP地址',
  user_agent TEXT COMMENT '用户代理',
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_admin_user_id (admin_user_id),
  INDEX idx_operation_type (operation_type),
  INDEX idx_target (target_type, target_id),
  INDEX idx_created_at (created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='管理员操作日志表';

-- 8. 初始化示例城市数据
INSERT INTO cities (code, name, province, region) VALUES
('BJ', '北京', '北京', '华北'),
('SH', '上海', '上海', '华东'),
('GZ', '广州', '广东', '华南'),
('SZ', '深圳', '广东', '华南'),
('HZ', '杭州', '浙江', '华东'),
('CD', '成都', '四川', '西南'),
('XA', '西安', '陕西', '西北'),
('WH', '武汉', '湖北', '华中')
ON DUPLICATE KEY UPDATE 
  name = VALUES(name),
  province = VALUES(province),
  region = VALUES(region);

-- 9. 初始化示例网点数据（北京）
INSERT INTO outlets (city_id, code, name, address) 
SELECT 
  c.id,
  'BJ001',
  '北京朝阳网点',
  '北京市朝阳区XX路XX号'
FROM cities c
WHERE c.code = 'BJ'
ON DUPLICATE KEY UPDATE 
  name = VALUES(name),
  address = VALUES(address);

INSERT INTO outlets (city_id, code, name, address) 
SELECT 
  c.id,
  'BJ002',
  '北京海淀网点',
  '北京市海淀区XX路XX号'
FROM cities c
WHERE c.code = 'BJ'
ON DUPLICATE KEY UPDATE 
  name = VALUES(name),
  address = VALUES(address);

-- 10. 创建视图：城市用户统计视图
CREATE OR REPLACE VIEW city_user_stats AS
SELECT 
  c.id as city_id,
  c.code as city_code,
  c.name as city_name,
  COUNT(DISTINCT u.id) as user_count,
  COALESCE(SUM(u.storage_used), 0) as total_storage_used,
  COALESCE(SUM(u.storage_quota), 0) as total_storage_quota,
  COUNT(DISTINCT o.id) as outlet_count
FROM cities c
LEFT JOIN users u ON u.city_id = c.id
LEFT JOIN outlets o ON o.city_id = c.id AND o.status = 1
GROUP BY c.id, c.code, c.name;

-- 11. 创建视图：网点用户统计视图
CREATE OR REPLACE VIEW outlet_user_stats AS
SELECT 
  o.id as outlet_id,
  o.code as outlet_code,
  o.name as outlet_name,
  o.city_id,
  c.name as city_name,
  COUNT(DISTINCT u.id) as user_count,
  COALESCE(SUM(u.storage_used), 0) as total_storage_used,
  COALESCE(SUM(u.storage_quota), 0) as total_storage_quota
FROM outlets o
LEFT JOIN users u ON u.outlet_id = o.id
LEFT JOIN cities c ON c.id = o.city_id
GROUP BY o.id, o.code, o.name, o.city_id, c.name;
