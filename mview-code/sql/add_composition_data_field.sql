-- 添加组合数据字段到 assets 表
-- 用于存储组合类型资产的配置数据（主模型+背景模型）

ALTER TABLE assets 
ADD COLUMN composition_data JSON COMMENT '组合数据（仅用于composition类型资产）' 
AFTER camera_view;

-- 添加索引以便快速查询组合类型的资产
ALTER TABLE assets 
ADD INDEX idx_type (type);

