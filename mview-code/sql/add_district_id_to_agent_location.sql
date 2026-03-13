-- 为智能体地区关联表增加 district_id 列（历史版本创建的表可能缺少此列）
-- 执行后即可正常保存「区县」级地区
-- 使用方式：在数据库客户端中执行下面两条（若列/索引已存在会报错，可忽略）

ALTER TABLE ai_agent_location_mapping 
  ADD COLUMN district_id INT NULL COMMENT '区县ID' AFTER region_id;

ALTER TABLE ai_agent_location_mapping 
  ADD INDEX idx_district_id (district_id);
