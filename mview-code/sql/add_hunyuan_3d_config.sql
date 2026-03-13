-- 混元 3D 配置：在 tripo_config 表中新增 hunyuan_enabled
-- 混元生3D 使用 TENCENT_SECRET_ID、TENCENT_SECRET_KEY 环境变量
-- 若列已存在会报错，可忽略

USE 3d_album;

ALTER TABLE tripo_config ADD COLUMN hunyuan_enabled TINYINT DEFAULT 0 COMMENT '是否启用混元自动生成：1=启用，0=禁用';
