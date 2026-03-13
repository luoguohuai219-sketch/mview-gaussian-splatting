-- 智能体多级地区系统（适配当前数据库）
-- 本脚本会自动检测当前数据库名，无需修改 USE 语句

-- ============================================
-- 1. 大洲表
-- ============================================
CREATE TABLE IF NOT EXISTS ai_agent_continents (
  id INT PRIMARY KEY AUTO_INCREMENT,
  continent_key VARCHAR(50) UNIQUE NOT NULL COMMENT '大洲标识（如：asia, europe, america）',
  continent_name VARCHAR(100) NOT NULL COMMENT '大洲名称（如：亚洲、欧洲、美洲）',
  continent_code VARCHAR(10) COMMENT '大洲代码（如：AS, EU, AM）',
  display_order INT DEFAULT 100 COMMENT '显示顺序',
  enabled TINYINT DEFAULT 1 COMMENT '是否启用：1=启用，0=禁用',
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_continent_key (continent_key),
  INDEX idx_enabled (enabled),
  INDEX idx_display_order (display_order)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='智能体大洲表';

-- ============================================
-- 2. 国家表
-- ============================================
CREATE TABLE IF NOT EXISTS ai_agent_countries (
  id INT PRIMARY KEY AUTO_INCREMENT,
  continent_id INT NOT NULL COMMENT '所属大洲ID',
  country_key VARCHAR(50) NOT NULL COMMENT '国家标识（如：china, usa, japan）',
  country_name VARCHAR(100) NOT NULL COMMENT '国家名称（如：中国、美国、日本）',
  country_code VARCHAR(10) COMMENT '国家代码（如：CN, US, JP）',
  display_order INT DEFAULT 100 COMMENT '显示顺序',
  enabled TINYINT DEFAULT 1 COMMENT '是否启用：1=启用，0=禁用',
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uk_continent_country (continent_id, country_key),
  INDEX idx_continent_id (continent_id),
  INDEX idx_country_key (country_key),
  INDEX idx_enabled (enabled),
  INDEX idx_display_order (display_order),
  FOREIGN KEY (continent_id) REFERENCES ai_agent_continents(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='智能体国家表';

-- ============================================
-- 3. 城市表
-- ============================================
CREATE TABLE IF NOT EXISTS ai_agent_cities (
  id INT PRIMARY KEY AUTO_INCREMENT,
  country_id INT NOT NULL COMMENT '所属国家ID',
  city_key VARCHAR(50) NOT NULL COMMENT '城市标识（如：beijing, shanghai）',
  city_name VARCHAR(100) NOT NULL COMMENT '城市名称（如：北京、上海）',
  city_code VARCHAR(20) COMMENT '城市代码',
  display_order INT DEFAULT 100 COMMENT '显示顺序',
  enabled TINYINT DEFAULT 1 COMMENT '是否启用：1=启用，0=禁用',
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uk_country_city (country_id, city_key),
  INDEX idx_country_id (country_id),
  INDEX idx_city_key (city_key),
  INDEX idx_enabled (enabled),
  INDEX idx_display_order (display_order),
  FOREIGN KEY (country_id) REFERENCES ai_agent_countries(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='智能体城市表';

-- ============================================
-- 4. 地方/区域表
-- ============================================
CREATE TABLE IF NOT EXISTS ai_agent_regions (
  id INT PRIMARY KEY AUTO_INCREMENT,
  city_id INT NOT NULL COMMENT '所属城市ID',
  region_key VARCHAR(50) NOT NULL COMMENT '地方标识（如：haidian, chaoyang）',
  region_name VARCHAR(100) NOT NULL COMMENT '地方名称（如：海淀区、朝阳区）',
  region_code VARCHAR(20) COMMENT '地方代码',
  display_order INT DEFAULT 100 COMMENT '显示顺序',
  enabled TINYINT DEFAULT 1 COMMENT '是否启用：1=启用，0=禁用',
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uk_city_region (city_id, region_key),
  INDEX idx_city_id (city_id),
  INDEX idx_region_key (region_key),
  INDEX idx_enabled (enabled),
  INDEX idx_display_order (display_order),
  FOREIGN KEY (city_id) REFERENCES ai_agent_cities(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='智能体地方/区域表';

-- ============================================
-- 4.5. 区县表
-- ============================================
CREATE TABLE IF NOT EXISTS ai_agent_districts (
  id INT PRIMARY KEY AUTO_INCREMENT,
  region_id INT NOT NULL COMMENT '所属地方/区域ID',
  district_key VARCHAR(50) NOT NULL COMMENT '区县标识（如：haidian_zhongguancun）',
  district_name VARCHAR(100) NOT NULL COMMENT '区县名称（如：中关村街道）',
  district_code VARCHAR(20) COMMENT '区县代码',
  display_order INT DEFAULT 100 COMMENT '显示顺序',
  enabled TINYINT DEFAULT 1 COMMENT '是否启用：1=启用，0=禁用',
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uk_region_district (region_id, district_key),
  INDEX idx_region_id (region_id),
  INDEX idx_district_key (district_key),
  INDEX idx_enabled (enabled),
  INDEX idx_display_order (display_order),
  FOREIGN KEY (region_id) REFERENCES ai_agent_regions(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='智能体区县表';

-- ============================================
-- 5. 智能体地区关联表
-- ============================================
CREATE TABLE IF NOT EXISTS ai_agent_location_mapping (
  id INT PRIMARY KEY AUTO_INCREMENT,
  agent_id INT NOT NULL COMMENT '智能体ID',
  continent_id INT COMMENT '大洲ID（可为空，用于快速筛选）',
  country_id INT COMMENT '国家ID（可为空，用于快速筛选）',
  city_id INT COMMENT '城市ID（可为空，用于快速筛选）',
  region_id INT COMMENT '地方ID（可为空，用于快速筛选）',
  district_id INT COMMENT '区县ID（可为空，用于快速筛选）',
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uk_agent_location (agent_id),
  INDEX idx_agent_id (agent_id),
  INDEX idx_continent_id (continent_id),
  INDEX idx_country_id (country_id),
  INDEX idx_city_id (city_id),
  INDEX idx_region_id (region_id),
  INDEX idx_district_id (district_id),
  FOREIGN KEY (agent_id) REFERENCES ai_agents(id) ON DELETE CASCADE,
  FOREIGN KEY (continent_id) REFERENCES ai_agent_continents(id) ON DELETE SET NULL,
  FOREIGN KEY (country_id) REFERENCES ai_agent_countries(id) ON DELETE SET NULL,
  FOREIGN KEY (city_id) REFERENCES ai_agent_cities(id) ON DELETE SET NULL,
  FOREIGN KEY (region_id) REFERENCES ai_agent_regions(id) ON DELETE SET NULL,
  FOREIGN KEY (district_id) REFERENCES ai_agent_districts(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='智能体地区关联表';

-- ============================================
-- 6. 初始化大洲数据
-- ============================================
INSERT INTO ai_agent_continents (continent_key, continent_name, continent_code, display_order, enabled) VALUES
  ('asia', '亚洲', 'AS', 1, 1),
  ('europe', '欧洲', 'EU', 2, 1),
  ('america', '美洲', 'AM', 3, 1),
  ('africa', '非洲', 'AF', 4, 1),
  ('oceania', '大洋洲', 'OC', 5, 1),
  ('antarctica', '南极洲', 'AN', 6, 1)
ON DUPLICATE KEY UPDATE 
  continent_name = VALUES(continent_name),
  continent_code = VALUES(continent_code),
  display_order = VALUES(display_order);

-- ============================================
-- 7. 初始化国家数据（示例：亚洲国家）
-- ============================================
INSERT INTO ai_agent_countries (continent_id, country_key, country_name, country_code, display_order, enabled) 
SELECT c.id, 'china', '中国', 'CN', 1, 1
FROM ai_agent_continents c WHERE c.continent_key = 'asia'
ON DUPLICATE KEY UPDATE 
  country_name = VALUES(country_name),
  country_code = VALUES(country_code);

INSERT INTO ai_agent_countries (continent_id, country_key, country_name, country_code, display_order, enabled) 
SELECT c.id, 'japan', '日本', 'JP', 2, 1
FROM ai_agent_continents c WHERE c.continent_key = 'asia'
ON DUPLICATE KEY UPDATE 
  country_name = VALUES(country_name),
  country_code = VALUES(country_code);

INSERT INTO ai_agent_countries (continent_id, country_key, country_name, country_code, display_order, enabled) 
SELECT c.id, 'korea', '韩国', 'KR', 3, 1
FROM ai_agent_continents c WHERE c.continent_key = 'asia'
ON DUPLICATE KEY UPDATE 
  country_name = VALUES(country_name),
  country_code = VALUES(country_code);

INSERT INTO ai_agent_countries (continent_id, country_key, country_name, country_code, display_order, enabled) 
SELECT c.id, 'india', '印度', 'IN', 4, 1
FROM ai_agent_continents c WHERE c.continent_key = 'asia'
ON DUPLICATE KEY UPDATE 
  country_name = VALUES(country_name),
  country_code = VALUES(country_code);

-- 示例：欧洲国家
INSERT INTO ai_agent_countries (continent_id, country_key, country_name, country_code, display_order, enabled) 
SELECT c.id, 'uk', '英国', 'GB', 1, 1
FROM ai_agent_continents c WHERE c.continent_key = 'europe'
ON DUPLICATE KEY UPDATE 
  country_name = VALUES(country_name),
  country_code = VALUES(country_code);

INSERT INTO ai_agent_countries (continent_id, country_key, country_name, country_code, display_order, enabled) 
SELECT c.id, 'france', '法国', 'FR', 2, 1
FROM ai_agent_continents c WHERE c.continent_key = 'europe'
ON DUPLICATE KEY UPDATE 
  country_name = VALUES(country_name),
  country_code = VALUES(country_code);

INSERT INTO ai_agent_countries (continent_id, country_key, country_name, country_code, display_order, enabled) 
SELECT c.id, 'germany', '德国', 'DE', 3, 1
FROM ai_agent_continents c WHERE c.continent_key = 'europe'
ON DUPLICATE KEY UPDATE 
  country_name = VALUES(country_name),
  country_code = VALUES(country_code);

-- 示例：美洲国家
INSERT INTO ai_agent_countries (continent_id, country_key, country_name, country_code, display_order, enabled) 
SELECT c.id, 'usa', '美国', 'US', 1, 1
FROM ai_agent_continents c WHERE c.continent_key = 'america'
ON DUPLICATE KEY UPDATE 
  country_name = VALUES(country_name),
  country_code = VALUES(country_code);

INSERT INTO ai_agent_countries (continent_id, country_key, country_name, country_code, display_order, enabled) 
SELECT c.id, 'canada', '加拿大', 'CA', 2, 1
FROM ai_agent_continents c WHERE c.continent_key = 'america'
ON DUPLICATE KEY UPDATE 
  country_name = VALUES(country_name),
  country_code = VALUES(country_code);

-- ============================================
-- 8. 初始化城市数据（示例：中国城市）
-- ============================================
INSERT INTO ai_agent_cities (country_id, city_key, city_name, city_code, display_order, enabled) 
SELECT co.id, 'beijing', '北京', 'BJ', 1, 1
FROM ai_agent_countries co WHERE co.country_key = 'china'
ON DUPLICATE KEY UPDATE 
  city_name = VALUES(city_name),
  city_code = VALUES(city_code);

INSERT INTO ai_agent_cities (country_id, city_key, city_name, city_code, display_order, enabled) 
SELECT co.id, 'shanghai', '上海', 'SH', 2, 1
FROM ai_agent_countries co WHERE co.country_key = 'china'
ON DUPLICATE KEY UPDATE 
  city_name = VALUES(city_name),
  city_code = VALUES(city_code);

INSERT INTO ai_agent_cities (country_id, city_key, city_name, city_code, display_order, enabled) 
SELECT co.id, 'guangzhou', '广州', 'GZ', 3, 1
FROM ai_agent_countries co WHERE co.country_key = 'china'
ON DUPLICATE KEY UPDATE 
  city_name = VALUES(city_name),
  city_code = VALUES(city_code);

INSERT INTO ai_agent_cities (country_id, city_key, city_name, city_code, display_order, enabled) 
SELECT co.id, 'shenzhen', '深圳', 'SZ', 4, 1
FROM ai_agent_countries co WHERE co.country_key = 'china'
ON DUPLICATE KEY UPDATE 
  city_name = VALUES(city_name),
  city_code = VALUES(city_code);

-- ============================================
-- 9. 初始化地方数据（示例：北京区域）
-- ============================================
INSERT INTO ai_agent_regions (city_id, region_key, region_name, region_code, display_order, enabled) 
SELECT ci.id, 'haidian', '海淀区', 'HD', 1, 1
FROM ai_agent_cities ci WHERE ci.city_key = 'beijing'
ON DUPLICATE KEY UPDATE 
  region_name = VALUES(region_name),
  region_code = VALUES(region_code);

INSERT INTO ai_agent_regions (city_id, region_key, region_name, region_code, display_order, enabled) 
SELECT ci.id, 'chaoyang', '朝阳区', 'CY', 2, 1
FROM ai_agent_cities ci WHERE ci.city_key = 'beijing'
ON DUPLICATE KEY UPDATE 
  region_name = VALUES(region_name),
  region_code = VALUES(region_code);

INSERT INTO ai_agent_regions (city_id, region_key, region_name, region_code, display_order, enabled) 
SELECT ci.id, 'dongcheng', '东城区', 'DC', 3, 1
FROM ai_agent_cities ci WHERE ci.city_key = 'beijing'
ON DUPLICATE KEY UPDATE 
  region_name = VALUES(region_name),
  region_code = VALUES(region_code);

INSERT INTO ai_agent_regions (city_id, region_key, region_name, region_code, display_order, enabled) 
SELECT ci.id, 'xicheng', '西城区', 'XC', 4, 1
FROM ai_agent_cities ci WHERE ci.city_key = 'beijing'
ON DUPLICATE KEY UPDATE 
  region_name = VALUES(region_name),
  region_code = VALUES(region_code);

-- 示例：上海区域
INSERT INTO ai_agent_regions (city_id, region_key, region_name, region_code, display_order, enabled) 
SELECT ci.id, 'huangpu', '黄浦区', 'HP', 1, 1
FROM ai_agent_cities ci WHERE ci.city_key = 'shanghai'
ON DUPLICATE KEY UPDATE 
  region_name = VALUES(region_name),
  region_code = VALUES(region_code);

INSERT INTO ai_agent_regions (city_id, region_key, region_name, region_code, display_order, enabled) 
SELECT ci.id, 'pudong', '浦东新区', 'PD', 2, 1
FROM ai_agent_cities ci WHERE ci.city_key = 'shanghai'
ON DUPLICATE KEY UPDATE 
  region_name = VALUES(region_name),
  region_code = VALUES(region_code);
