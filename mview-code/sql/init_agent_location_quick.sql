-- 智能体地区系统快速初始化（去掉外键约束，避免执行失败）
-- 请在数据库客户端（Navicat/Workbench）中执行

-- 1. 大洲表
CREATE TABLE IF NOT EXISTS ai_agent_continents (
  id INT PRIMARY KEY AUTO_INCREMENT,
  continent_key VARCHAR(50) UNIQUE NOT NULL,
  continent_name VARCHAR(100) NOT NULL,
  continent_code VARCHAR(10),
  display_order INT DEFAULT 100,
  enabled TINYINT DEFAULT 1,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_continent_key (continent_key)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- 2. 国家表
CREATE TABLE IF NOT EXISTS ai_agent_countries (
  id INT PRIMARY KEY AUTO_INCREMENT,
  continent_id INT NOT NULL,
  country_key VARCHAR(50) NOT NULL,
  country_name VARCHAR(100) NOT NULL,
  country_code VARCHAR(10),
  display_order INT DEFAULT 100,
  enabled TINYINT DEFAULT 1,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uk_continent_country (continent_id, country_key),
  INDEX idx_continent_id (continent_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- 3. 城市表
CREATE TABLE IF NOT EXISTS ai_agent_cities (
  id INT PRIMARY KEY AUTO_INCREMENT,
  country_id INT NOT NULL,
  city_key VARCHAR(50) NOT NULL,
  city_name VARCHAR(100) NOT NULL,
  city_code VARCHAR(20),
  display_order INT DEFAULT 100,
  enabled TINYINT DEFAULT 1,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uk_country_city (country_id, city_key),
  INDEX idx_country_id (country_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- 4. 地方/区域表
CREATE TABLE IF NOT EXISTS ai_agent_regions (
  id INT PRIMARY KEY AUTO_INCREMENT,
  city_id INT NOT NULL,
  region_key VARCHAR(50) NOT NULL,
  region_name VARCHAR(100) NOT NULL,
  region_code VARCHAR(20),
  display_order INT DEFAULT 100,
  enabled TINYINT DEFAULT 1,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uk_city_region (city_id, region_key),
  INDEX idx_city_id (city_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- 5. 区县表
CREATE TABLE IF NOT EXISTS ai_agent_districts (
  id INT PRIMARY KEY AUTO_INCREMENT,
  region_id INT NOT NULL,
  district_key VARCHAR(50) NOT NULL,
  district_name VARCHAR(100) NOT NULL,
  district_code VARCHAR(20),
  display_order INT DEFAULT 100,
  enabled TINYINT DEFAULT 1,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uk_region_district (region_id, district_key),
  INDEX idx_region_id (region_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- 6. 智能体地区关联表
CREATE TABLE IF NOT EXISTS ai_agent_location_mapping (
  id INT PRIMARY KEY AUTO_INCREMENT,
  agent_id INT NOT NULL,
  continent_id INT,
  country_id INT,
  city_id INT,
  region_id INT,
  district_id INT,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uk_agent_location (agent_id),
  INDEX idx_agent_id (agent_id),
  INDEX idx_continent_id (continent_id),
  INDEX idx_country_id (country_id),
  INDEX idx_city_id (city_id),
  INDEX idx_region_id (region_id),
  INDEX idx_district_id (district_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- 初始化大洲数据
INSERT IGNORE INTO ai_agent_continents (continent_key, continent_name, continent_code, display_order) VALUES
('asia', '亚洲', 'AS', 1),
('europe', '欧洲', 'EU', 2),
('america', '美洲', 'AM', 3),
('africa', '非洲', 'AF', 4),
('oceania', '大洋洲', 'OC', 5);

-- 初始化国家数据（中国、美国、日本）
INSERT IGNORE INTO ai_agent_countries (continent_id, country_key, country_name, country_code, display_order) 
SELECT id, 'china', '中国', 'CN', 1 FROM ai_agent_continents WHERE continent_key = 'asia';

INSERT IGNORE INTO ai_agent_countries (continent_id, country_key, country_name, country_code, display_order) 
SELECT id, 'japan', '日本', 'JP', 2 FROM ai_agent_continents WHERE continent_key = 'asia';

INSERT IGNORE INTO ai_agent_countries (continent_id, country_key, country_name, country_code, display_order) 
SELECT id, 'usa', '美国', 'US', 1 FROM ai_agent_continents WHERE continent_key = 'america';

-- 初始化城市数据（北京、上海）
INSERT IGNORE INTO ai_agent_cities (country_id, city_key, city_name, city_code, display_order) 
SELECT id, 'beijing', '北京', 'BJ', 1 FROM ai_agent_countries WHERE country_key = 'china';

INSERT IGNORE INTO ai_agent_cities (country_id, city_key, city_name, city_code, display_order) 
SELECT id, 'shanghai', '上海', 'SH', 2 FROM ai_agent_countries WHERE country_key = 'china';

-- 初始化地方数据（海淀区、朝阳区）
INSERT IGNORE INTO ai_agent_regions (city_id, region_key, region_name, region_code, display_order) 
SELECT id, 'haidian', '海淀区', 'HD', 1 FROM ai_agent_cities WHERE city_key = 'beijing';

INSERT IGNORE INTO ai_agent_regions (city_id, region_key, region_name, region_code, display_order) 
SELECT id, 'chaoyang', '朝阳区', 'CY', 2 FROM ai_agent_cities WHERE city_key = 'beijing';

SELECT '✅ 智能体地区系统表创建完成！' AS 结果;
