-- 为 assets 表添加背景色和视角设置字段
-- 执行方式：mysql -u root -p 3d_album < sql/add_view_settings.sql

ALTER TABLE assets 
ADD COLUMN bg_color VARCHAR(20) DEFAULT NULL COMMENT '背景色设置（如 #6b6b6b）',
ADD COLUMN camera_view TEXT DEFAULT NULL COMMENT '相机视角设置（JSON格式）';

-- 为 bg_color 添加索引（可选，用于快速查询）
-- CREATE INDEX idx_assets_bg_color ON assets(bg_color);

