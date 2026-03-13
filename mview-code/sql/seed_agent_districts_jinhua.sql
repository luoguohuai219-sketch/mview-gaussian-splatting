-- 为「金华」市补充区县数据，解决区县下拉无选项问题
-- 执行前请确保：ai_agent_districts 表已存在（见 add_agent_districts.sql），且 ai_agent_regions 中已有 金华
-- 匹配：region_name 为「金华」或「金华市」，或 region_key 为 jinhua

USE 3d_album;

-- 金华市下辖：婺城区、金东区、兰溪市、义乌市、东阳市、永康市、武义县、浦江县、磐安县（2区4市3县）
-- 使用 IGNORE 避免重复执行时主键/唯一键冲突
INSERT IGNORE INTO ai_agent_districts (region_id, district_key, district_name, display_order, enabled)
SELECT r.id, 'wucheng', '婺城区', 1, 1 FROM ai_agent_regions r WHERE r.region_key = 'jinhua' OR r.region_name IN ('金华', '金华市') LIMIT 1;

INSERT IGNORE INTO ai_agent_districts (region_id, district_key, district_name, display_order, enabled)
SELECT r.id, 'jindong', '金东区', 2, 1 FROM ai_agent_regions r WHERE r.region_key = 'jinhua' OR r.region_name IN ('金华', '金华市') LIMIT 1;

INSERT IGNORE INTO ai_agent_districts (region_id, district_key, district_name, display_order, enabled)
SELECT r.id, 'lanxi', '兰溪市', 3, 1 FROM ai_agent_regions r WHERE r.region_key = 'jinhua' OR r.region_name IN ('金华', '金华市') LIMIT 1;

INSERT IGNORE INTO ai_agent_districts (region_id, district_key, district_name, display_order, enabled)
SELECT r.id, 'yiwu', '义乌市', 4, 1 FROM ai_agent_regions r WHERE r.region_key = 'jinhua' OR r.region_name IN ('金华', '金华市') LIMIT 1;

INSERT IGNORE INTO ai_agent_districts (region_id, district_key, district_name, display_order, enabled)
SELECT r.id, 'dongyang', '东阳市', 5, 1 FROM ai_agent_regions r WHERE r.region_key = 'jinhua' OR r.region_name IN ('金华', '金华市') LIMIT 1;

INSERT IGNORE INTO ai_agent_districts (region_id, district_key, district_name, display_order, enabled)
SELECT r.id, 'yongkang', '永康市', 6, 1 FROM ai_agent_regions r WHERE r.region_key = 'jinhua' OR r.region_name IN ('金华', '金华市') LIMIT 1;

INSERT IGNORE INTO ai_agent_districts (region_id, district_key, district_name, display_order, enabled)
SELECT r.id, 'wuyi', '武义县', 7, 1 FROM ai_agent_regions r WHERE r.region_key = 'jinhua' OR r.region_name IN ('金华', '金华市') LIMIT 1;

INSERT IGNORE INTO ai_agent_districts (region_id, district_key, district_name, display_order, enabled)
SELECT r.id, 'pujiang', '浦江县', 8, 1 FROM ai_agent_regions r WHERE r.region_key = 'jinhua' OR r.region_name IN ('金华', '金华市') LIMIT 1;

INSERT IGNORE INTO ai_agent_districts (region_id, district_key, district_name, display_order, enabled)
SELECT r.id, 'panan', '磐安县', 9, 1 FROM ai_agent_regions r WHERE r.region_key = 'jinhua' OR r.region_name IN ('金华', '金华市') LIMIT 1;

