-- 补充更完整的多级地区数据

USE 3d_album;

-- ============================================
-- 补充亚洲国家数据
-- ============================================

-- 中国 - 添加更多城市
INSERT INTO ai_agent_cities (country_id, city_key, city_name, city_code, display_order, enabled) 
SELECT co.id, 'hangzhou', '杭州', 'HZ', 5, 1
FROM ai_agent_countries co WHERE co.country_key = 'china'
ON DUPLICATE KEY UPDATE city_name = VALUES(city_name), city_code = VALUES(city_code);

INSERT INTO ai_agent_cities (country_id, city_key, city_name, city_code, display_order, enabled) 
SELECT co.id, 'chengdu', '成都', 'CD', 6, 1
FROM ai_agent_countries co WHERE co.country_key = 'china'
ON DUPLICATE KEY UPDATE city_name = VALUES(city_name), city_code = VALUES(city_code);

INSERT INTO ai_agent_cities (country_id, city_key, city_name, city_code, display_order, enabled) 
SELECT co.id, 'wuhan', '武汉', 'WH', 7, 1
FROM ai_agent_countries co WHERE co.country_key = 'china'
ON DUPLICATE KEY UPDATE city_name = VALUES(city_name), city_code = VALUES(city_code);

INSERT INTO ai_agent_cities (country_id, city_key, city_name, city_code, display_order, enabled) 
SELECT co.id, 'xian', '西安', 'XA', 8, 1
FROM ai_agent_countries co WHERE co.country_key = 'china'
ON DUPLICATE KEY UPDATE city_name = VALUES(city_name), city_code = VALUES(city_code);

-- 日本 - 添加城市
INSERT INTO ai_agent_cities (country_id, city_key, city_name, city_code, display_order, enabled) 
SELECT co.id, 'tokyo', '东京', 'TY', 1, 1
FROM ai_agent_countries co WHERE co.country_key = 'japan'
ON DUPLICATE KEY UPDATE city_name = VALUES(city_name), city_code = VALUES(city_code);

INSERT INTO ai_agent_cities (country_id, city_key, city_name, city_code, display_order, enabled) 
SELECT co.id, 'osaka', '大阪', 'OS', 2, 1
FROM ai_agent_countries co WHERE co.country_key = 'japan'
ON DUPLICATE KEY UPDATE city_name = VALUES(city_name), city_code = VALUES(city_code);

INSERT INTO ai_agent_cities (country_id, city_key, city_name, city_code, display_order, enabled) 
SELECT co.id, 'kyoto', '京都', 'KY', 3, 1
FROM ai_agent_countries co WHERE co.country_key = 'japan'
ON DUPLICATE KEY UPDATE city_name = VALUES(city_name), city_code = VALUES(city_code);

-- 韩国 - 添加城市
INSERT INTO ai_agent_cities (country_id, city_key, city_name, city_code, display_order, enabled) 
SELECT co.id, 'seoul', '首尔', 'SL', 1, 1
FROM ai_agent_countries co WHERE co.country_key = 'korea'
ON DUPLICATE KEY UPDATE city_name = VALUES(city_name), city_code = VALUES(city_code);

INSERT INTO ai_agent_cities (country_id, city_key, city_name, city_code, display_order, enabled) 
SELECT co.id, 'busan', '釜山', 'BS', 2, 1
FROM ai_agent_countries co WHERE co.country_key = 'korea'
ON DUPLICATE KEY UPDATE city_name = VALUES(city_name), city_code = VALUES(city_code);

-- 印度 - 添加城市
INSERT INTO ai_agent_cities (country_id, city_key, city_name, city_code, display_order, enabled) 
SELECT co.id, 'mumbai', '孟买', 'MB', 1, 1
FROM ai_agent_countries co WHERE co.country_key = 'india'
ON DUPLICATE KEY UPDATE city_name = VALUES(city_name), city_code = VALUES(city_code);

INSERT INTO ai_agent_cities (country_id, city_key, city_name, city_code, display_order, enabled) 
SELECT co.id, 'delhi', '新德里', 'DL', 2, 1
FROM ai_agent_countries co WHERE co.country_key = 'india'
ON DUPLICATE KEY UPDATE city_name = VALUES(city_name), city_code = VALUES(city_code);

-- ============================================
-- 补充欧洲国家数据
-- ============================================

-- 英国 - 添加城市
INSERT INTO ai_agent_cities (country_id, city_key, city_name, city_code, display_order, enabled) 
SELECT co.id, 'london', '伦敦', 'LD', 1, 1
FROM ai_agent_countries co WHERE co.country_key = 'uk'
ON DUPLICATE KEY UPDATE city_name = VALUES(city_name), city_code = VALUES(city_code);

INSERT INTO ai_agent_cities (country_id, city_key, city_name, city_code, display_order, enabled) 
SELECT co.id, 'manchester', '曼彻斯特', 'MC', 2, 1
FROM ai_agent_countries co WHERE co.country_key = 'uk'
ON DUPLICATE KEY UPDATE city_name = VALUES(city_name), city_code = VALUES(city_code);

-- 法国 - 添加城市
INSERT INTO ai_agent_cities (country_id, city_key, city_name, city_code, display_order, enabled) 
SELECT co.id, 'paris', '巴黎', 'PR', 1, 1
FROM ai_agent_countries co WHERE co.country_key = 'france'
ON DUPLICATE KEY UPDATE city_name = VALUES(city_name), city_code = VALUES(city_code);

INSERT INTO ai_agent_cities (country_id, city_key, city_name, city_code, display_order, enabled) 
SELECT co.id, 'lyon', '里昂', 'LY', 2, 1
FROM ai_agent_countries co WHERE co.country_key = 'france'
ON DUPLICATE KEY UPDATE city_name = VALUES(city_name), city_code = VALUES(city_code);

-- 德国 - 添加城市
INSERT INTO ai_agent_cities (country_id, city_key, city_name, city_code, display_order, enabled) 
SELECT co.id, 'berlin', '柏林', 'BL', 1, 1
FROM ai_agent_countries co WHERE co.country_key = 'germany'
ON DUPLICATE KEY UPDATE city_name = VALUES(city_name), city_code = VALUES(city_code);

INSERT INTO ai_agent_cities (country_id, city_key, city_name, city_code, display_order, enabled) 
SELECT co.id, 'munich', '慕尼黑', 'MH', 2, 1
FROM ai_agent_countries co WHERE co.country_key = 'germany'
ON DUPLICATE KEY UPDATE city_name = VALUES(city_name), city_code = VALUES(city_code);

-- ============================================
-- 补充美洲国家数据
-- ============================================

-- 美国 - 添加城市
INSERT INTO ai_agent_cities (country_id, city_key, city_name, city_code, display_order, enabled) 
SELECT co.id, 'newyork', '纽约', 'NY', 1, 1
FROM ai_agent_countries co WHERE co.country_key = 'usa'
ON DUPLICATE KEY UPDATE city_name = VALUES(city_name), city_code = VALUES(city_code);

INSERT INTO ai_agent_cities (country_id, city_key, city_name, city_code, display_order, enabled) 
SELECT co.id, 'losangeles', '洛杉矶', 'LA', 2, 1
FROM ai_agent_countries co WHERE co.country_key = 'usa'
ON DUPLICATE KEY UPDATE city_name = VALUES(city_name), city_code = VALUES(city_code);

INSERT INTO ai_agent_cities (country_id, city_key, city_name, city_code, display_order, enabled) 
SELECT co.id, 'chicago', '芝加哥', 'CG', 3, 1
FROM ai_agent_countries co WHERE co.country_key = 'usa'
ON DUPLICATE KEY UPDATE city_name = VALUES(city_name), city_code = VALUES(city_code);

INSERT INTO ai_agent_cities (country_id, city_key, city_name, city_code, display_order, enabled) 
SELECT co.id, 'sanfrancisco', '旧金山', 'SF', 4, 1
FROM ai_agent_countries co WHERE co.country_key = 'usa'
ON DUPLICATE KEY UPDATE city_name = VALUES(city_name), city_code = VALUES(city_code);

-- 加拿大 - 添加城市
INSERT INTO ai_agent_cities (country_id, city_key, city_name, city_code, display_order, enabled) 
SELECT co.id, 'toronto', '多伦多', 'TO', 1, 1
FROM ai_agent_countries co WHERE co.country_key = 'canada'
ON DUPLICATE KEY UPDATE city_name = VALUES(city_name), city_code = VALUES(city_code);

INSERT INTO ai_agent_cities (country_id, city_key, city_name, city_code, display_order, enabled) 
SELECT co.id, 'vancouver', '温哥华', 'VC', 2, 1
FROM ai_agent_countries co WHERE co.country_key = 'canada'
ON DUPLICATE KEY UPDATE city_name = VALUES(city_name), city_code = VALUES(city_code);

-- ============================================
-- 为中国城市补充更多地方数据
-- ============================================

-- 北京 - 添加更多区域
INSERT INTO ai_agent_regions (city_id, region_key, region_name, region_code, display_order, enabled) 
SELECT ci.id, 'fengtai', '丰台区', 'FT', 5, 1
FROM ai_agent_cities ci WHERE ci.city_key = 'beijing'
ON DUPLICATE KEY UPDATE region_name = VALUES(region_name), region_code = VALUES(region_code);

INSERT INTO ai_agent_regions (city_id, region_key, region_name, region_code, display_order, enabled) 
SELECT ci.id, 'shijingshan', '石景山区', 'SJS', 6, 1
FROM ai_agent_cities ci WHERE ci.city_key = 'beijing'
ON DUPLICATE KEY UPDATE region_name = VALUES(region_name), region_code = VALUES(region_code);

INSERT INTO ai_agent_regions (city_id, region_key, region_name, region_code, display_order, enabled) 
SELECT ci.id, 'tongzhou', '通州区', 'TZ', 7, 1
FROM ai_agent_cities ci WHERE ci.city_key = 'beijing'
ON DUPLICATE KEY UPDATE region_name = VALUES(region_name), region_code = VALUES(region_code);

-- 上海 - 添加更多区域
INSERT INTO ai_agent_regions (city_id, region_key, region_name, region_code, display_order, enabled) 
SELECT ci.id, 'xuhui', '徐汇区', 'XH', 3, 1
FROM ai_agent_cities ci WHERE ci.city_key = 'shanghai'
ON DUPLICATE KEY UPDATE region_name = VALUES(region_name), region_code = VALUES(region_code);

INSERT INTO ai_agent_regions (city_id, region_key, region_name, region_code, display_order, enabled) 
SELECT ci.id, 'changning', '长宁区', 'CN', 4, 1
FROM ai_agent_cities ci WHERE ci.city_key = 'shanghai'
ON DUPLICATE KEY UPDATE region_name = VALUES(region_name), region_code = VALUES(region_code);

INSERT INTO ai_agent_regions (city_id, region_key, region_name, region_code, display_order, enabled) 
SELECT ci.id, 'jingan', '静安区', 'JA', 5, 1
FROM ai_agent_cities ci WHERE ci.city_key = 'shanghai'
ON DUPLICATE KEY UPDATE region_name = VALUES(region_name), region_code = VALUES(region_code);

-- 广州 - 添加区域
INSERT INTO ai_agent_regions (city_id, region_key, region_name, region_code, display_order, enabled) 
SELECT ci.id, 'tianhe', '天河区', 'TH', 1, 1
FROM ai_agent_cities ci WHERE ci.city_key = 'guangzhou'
ON DUPLICATE KEY UPDATE region_name = VALUES(region_name), region_code = VALUES(region_code);

INSERT INTO ai_agent_regions (city_id, region_key, region_name, region_code, display_order, enabled) 
SELECT ci.id, 'yuexiu', '越秀区', 'YX', 2, 1
FROM ai_agent_cities ci WHERE ci.city_key = 'guangzhou'
ON DUPLICATE KEY UPDATE region_name = VALUES(region_name), region_code = VALUES(region_code);

INSERT INTO ai_agent_regions (city_id, region_key, region_name, region_code, display_order, enabled) 
SELECT ci.id, 'haizhu', '海珠区', 'HZ', 3, 1
FROM ai_agent_cities ci WHERE ci.city_key = 'guangzhou'
ON DUPLICATE KEY UPDATE region_name = VALUES(region_name), region_code = VALUES(region_code);

-- 深圳 - 添加区域
INSERT INTO ai_agent_regions (city_id, region_key, region_name, region_code, display_order, enabled) 
SELECT ci.id, 'futian', '福田区', 'FT', 1, 1
FROM ai_agent_cities ci WHERE ci.city_key = 'shenzhen'
ON DUPLICATE KEY UPDATE region_name = VALUES(region_name), region_code = VALUES(region_code);

INSERT INTO ai_agent_regions (city_id, region_key, region_name, region_code, display_order, enabled) 
SELECT ci.id, 'nanshan', '南山区', 'NS', 2, 1
FROM ai_agent_cities ci WHERE ci.city_key = 'shenzhen'
ON DUPLICATE KEY UPDATE region_name = VALUES(region_name), region_code = VALUES(region_code);

INSERT INTO ai_agent_regions (city_id, region_key, region_name, region_code, display_order, enabled) 
SELECT ci.id, 'luohu', '罗湖区', 'LH', 3, 1
FROM ai_agent_cities ci WHERE ci.city_key = 'shenzhen'
ON DUPLICATE KEY UPDATE region_name = VALUES(region_name), region_code = VALUES(region_code);
