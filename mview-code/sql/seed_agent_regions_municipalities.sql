-- 为直辖市、特别行政区补充「区」数据，解决「市」下拉无选项问题（与用户管理 cities 表层级一致）
-- 智能体地区：省/直辖市 → 市（普通省为地级市，直辖市/特别行政区为区）→ 区县

USE 3d_album;

-- 确保直辖市、特别行政区在 ai_agent_cities 中存在（若已存在则跳过）
INSERT IGNORE INTO ai_agent_cities (country_id, city_key, city_name, city_code, display_order, enabled)
SELECT co.id, 'chongqing', '重庆', 'CQ', 5, 1 FROM ai_agent_countries co WHERE co.country_key = 'china' LIMIT 1;
INSERT IGNORE INTO ai_agent_cities (country_id, city_key, city_name, city_code, display_order, enabled)
SELECT co.id, 'tianjin', '天津', 'TJ', 6, 1 FROM ai_agent_countries co WHERE co.country_key = 'china' LIMIT 1;
INSERT IGNORE INTO ai_agent_cities (country_id, city_key, city_name, city_code, display_order, enabled)
SELECT co.id, 'hongkong', '香港', 'HK', 7, 1 FROM ai_agent_countries co WHERE co.country_key = 'china' LIMIT 1;
INSERT IGNORE INTO ai_agent_cities (country_id, city_key, city_name, city_code, display_order, enabled)
SELECT co.id, 'macau', '澳门', 'MO', 8, 1 FROM ai_agent_countries co WHERE co.country_key = 'china' LIMIT 1;

-- 重庆：主要区
INSERT IGNORE INTO ai_agent_regions (city_id, region_key, region_name, display_order, enabled)
SELECT c.id, 'yuzhong', '渝中区', 1, 1 FROM ai_agent_cities c INNER JOIN ai_agent_countries co ON c.country_id = co.id WHERE co.country_key = 'china' AND c.city_name = '重庆' LIMIT 1;
INSERT IGNORE INTO ai_agent_regions (city_id, region_key, region_name, display_order, enabled)
SELECT c.id, 'jiangbei', '江北区', 2, 1 FROM ai_agent_cities c INNER JOIN ai_agent_countries co ON c.country_id = co.id WHERE co.country_key = 'china' AND c.city_name = '重庆' LIMIT 1;
INSERT IGNORE INTO ai_agent_regions (city_id, region_key, region_name, display_order, enabled)
SELECT c.id, 'nanan', '南岸区', 3, 1 FROM ai_agent_cities c INNER JOIN ai_agent_countries co ON c.country_id = co.id WHERE co.country_key = 'china' AND c.city_name = '重庆' LIMIT 1;
INSERT IGNORE INTO ai_agent_regions (city_id, region_key, region_name, display_order, enabled)
SELECT c.id, 'jiulongpo', '九龙坡区', 4, 1 FROM ai_agent_cities c INNER JOIN ai_agent_countries co ON c.country_id = co.id WHERE co.country_key = 'china' AND c.city_name = '重庆' LIMIT 1;
INSERT IGNORE INTO ai_agent_regions (city_id, region_key, region_name, display_order, enabled)
SELECT c.id, 'shapingba', '沙坪坝区', 5, 1 FROM ai_agent_cities c INNER JOIN ai_agent_countries co ON c.country_id = co.id WHERE co.country_key = 'china' AND c.city_name = '重庆' LIMIT 1;
INSERT IGNORE INTO ai_agent_regions (city_id, region_key, region_name, display_order, enabled)
SELECT c.id, 'dadukou', '大渡口区', 6, 1 FROM ai_agent_cities c INNER JOIN ai_agent_countries co ON c.country_id = co.id WHERE co.country_key = 'china' AND c.city_name = '重庆' LIMIT 1;
INSERT IGNORE INTO ai_agent_regions (city_id, region_key, region_name, display_order, enabled)
SELECT c.id, 'yubei', '渝北区', 7, 1 FROM ai_agent_cities c INNER JOIN ai_agent_countries co ON c.country_id = co.id WHERE co.country_key = 'china' AND c.city_name = '重庆' LIMIT 1;
INSERT IGNORE INTO ai_agent_regions (city_id, region_key, region_name, display_order, enabled)
SELECT c.id, 'banan', '巴南区', 8, 1 FROM ai_agent_cities c INNER JOIN ai_agent_countries co ON c.country_id = co.id WHERE co.country_key = 'china' AND c.city_name = '重庆' LIMIT 1;
INSERT IGNORE INTO ai_agent_regions (city_id, region_key, region_name, display_order, enabled)
SELECT c.id, 'beibei', '北碚区', 9, 1 FROM ai_agent_cities c INNER JOIN ai_agent_countries co ON c.country_id = co.id WHERE co.country_key = 'china' AND c.city_name = '重庆' LIMIT 1;
INSERT IGNORE INTO ai_agent_regions (city_id, region_key, region_name, display_order, enabled)
SELECT c.id, 'binhaixinqu', '滨海新区', 10, 1 FROM ai_agent_cities c INNER JOIN ai_agent_countries co ON c.country_id = co.id WHERE co.country_key = 'china' AND c.city_name = '重庆' LIMIT 1;

-- 天津：主要区
INSERT IGNORE INTO ai_agent_regions (city_id, region_key, region_name, display_order, enabled)
SELECT c.id, 'heping', '和平区', 1, 1 FROM ai_agent_cities c INNER JOIN ai_agent_countries co ON c.country_id = co.id WHERE co.country_key = 'china' AND c.city_name = '天津' LIMIT 1;
INSERT IGNORE INTO ai_agent_regions (city_id, region_key, region_name, display_order, enabled)
SELECT c.id, 'hedong', '河东区', 2, 1 FROM ai_agent_cities c INNER JOIN ai_agent_countries co ON c.country_id = co.id WHERE co.country_key = 'china' AND c.city_name = '天津' LIMIT 1;
INSERT IGNORE INTO ai_agent_regions (city_id, region_key, region_name, display_order, enabled)
SELECT c.id, 'hexi', '河西区', 3, 1 FROM ai_agent_cities c INNER JOIN ai_agent_countries co ON c.country_id = co.id WHERE co.country_key = 'china' AND c.city_name = '天津' LIMIT 1;
INSERT IGNORE INTO ai_agent_regions (city_id, region_key, region_name, display_order, enabled)
SELECT c.id, 'nankai', '南开区', 4, 1 FROM ai_agent_cities c INNER JOIN ai_agent_countries co ON c.country_id = co.id WHERE co.country_key = 'china' AND c.city_name = '天津' LIMIT 1;
INSERT IGNORE INTO ai_agent_regions (city_id, region_key, region_name, display_order, enabled)
SELECT c.id, 'hebei', '河北区', 5, 1 FROM ai_agent_cities c INNER JOIN ai_agent_countries co ON c.country_id = co.id WHERE co.country_key = 'china' AND c.city_name = '天津' LIMIT 1;
INSERT IGNORE INTO ai_agent_regions (city_id, region_key, region_name, display_order, enabled)
SELECT c.id, 'hongqiao', '红桥区', 6, 1 FROM ai_agent_cities c INNER JOIN ai_agent_countries co ON c.country_id = co.id WHERE co.country_key = 'china' AND c.city_name = '天津' LIMIT 1;
INSERT IGNORE INTO ai_agent_regions (city_id, region_key, region_name, display_order, enabled)
SELECT c.id, 'dongli', '东丽区', 7, 1 FROM ai_agent_cities c INNER JOIN ai_agent_countries co ON c.country_id = co.id WHERE co.country_key = 'china' AND c.city_name = '天津' LIMIT 1;
INSERT IGNORE INTO ai_agent_regions (city_id, region_key, region_name, display_order, enabled)
SELECT c.id, 'xiqing', '西青区', 8, 1 FROM ai_agent_cities c INNER JOIN ai_agent_countries co ON c.country_id = co.id WHERE co.country_key = 'china' AND c.city_name = '天津' LIMIT 1;
INSERT IGNORE INTO ai_agent_regions (city_id, region_key, region_name, display_order, enabled)
SELECT c.id, 'jinnan', '津南区', 9, 1 FROM ai_agent_cities c INNER JOIN ai_agent_countries co ON c.country_id = co.id WHERE co.country_key = 'china' AND c.city_name = '天津' LIMIT 1;
INSERT IGNORE INTO ai_agent_regions (city_id, region_key, region_name, display_order, enabled)
SELECT c.id, 'beichen', '北辰区', 10, 1 FROM ai_agent_cities c INNER JOIN ai_agent_countries co ON c.country_id = co.id WHERE co.country_key = 'china' AND c.city_name = '天津' LIMIT 1;
INSERT IGNORE INTO ai_agent_regions (city_id, region_key, region_name, display_order, enabled)
SELECT c.id, 'wuqing', '武清区', 11, 1 FROM ai_agent_cities c INNER JOIN ai_agent_countries co ON c.country_id = co.id WHERE co.country_key = 'china' AND c.city_name = '天津' LIMIT 1;
INSERT IGNORE INTO ai_agent_regions (city_id, region_key, region_name, display_order, enabled)
SELECT c.id, 'baodi', '宝坻区', 12, 1 FROM ai_agent_cities c INNER JOIN ai_agent_countries co ON c.country_id = co.id WHERE co.country_key = 'china' AND c.city_name = '天津' LIMIT 1;
INSERT IGNORE INTO ai_agent_regions (city_id, region_key, region_name, display_order, enabled)
SELECT c.id, 'binhaixinqu_tj', '滨海新区', 13, 1 FROM ai_agent_cities c INNER JOIN ai_agent_countries co ON c.country_id = co.id WHERE co.country_key = 'china' AND c.city_name = '天津' LIMIT 1;

-- 香港：地区
INSERT IGNORE INTO ai_agent_regions (city_id, region_key, region_name, display_order, enabled)
SELECT c.id, 'hongkong_island', '香港岛', 1, 1 FROM ai_agent_cities c INNER JOIN ai_agent_countries co ON c.country_id = co.id WHERE co.country_key = 'china' AND c.city_name = '香港' LIMIT 1;
INSERT IGNORE INTO ai_agent_regions (city_id, region_key, region_name, display_order, enabled)
SELECT c.id, 'kowloon', '九龙', 2, 1 FROM ai_agent_cities c INNER JOIN ai_agent_countries co ON c.country_id = co.id WHERE co.country_key = 'china' AND c.city_name = '香港' LIMIT 1;
INSERT IGNORE INTO ai_agent_regions (city_id, region_key, region_name, display_order, enabled)
SELECT c.id, 'new_territories', '新界', 3, 1 FROM ai_agent_cities c INNER JOIN ai_agent_countries co ON c.country_id = co.id WHERE co.country_key = 'china' AND c.city_name = '香港' LIMIT 1;

-- 澳门：地区
INSERT IGNORE INTO ai_agent_regions (city_id, region_key, region_name, display_order, enabled)
SELECT c.id, 'macau_peninsula', '澳门半岛', 1, 1 FROM ai_agent_cities c INNER JOIN ai_agent_countries co ON c.country_id = co.id WHERE co.country_key = 'china' AND c.city_name = '澳门' LIMIT 1;
INSERT IGNORE INTO ai_agent_regions (city_id, region_key, region_name, display_order, enabled)
SELECT c.id, 'taipa', '氹仔', 2, 1 FROM ai_agent_cities c INNER JOIN ai_agent_countries co ON c.country_id = co.id WHERE co.country_key = 'china' AND c.city_name = '澳门' LIMIT 1;
INSERT IGNORE INTO ai_agent_regions (city_id, region_key, region_name, display_order, enabled)
SELECT c.id, 'coloane', '路环', 3, 1 FROM ai_agent_cities c INNER JOIN ai_agent_countries co ON c.country_id = co.id WHERE co.country_key = 'china' AND c.city_name = '澳门' LIMIT 1;
