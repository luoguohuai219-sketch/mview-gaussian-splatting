-- 为智能体添加身体属性字段（身高、体重、三围）
-- 执行日期：$(date)

-- 添加身高字段（单位：厘米）
-- 注意：MySQL 5.7及以下版本不支持 IF NOT EXISTS，脚本会自动处理重复执行的情况
ALTER TABLE ai_agents
ADD COLUMN height INT COMMENT '身高（单位：厘米，如：165）';

-- 添加体重字段（单位：公斤）
ALTER TABLE ai_agents
ADD COLUMN weight DECIMAL(5,2) COMMENT '体重（单位：公斤，如：50.5）';

-- 添加胸围字段（单位：厘米）
ALTER TABLE ai_agents
ADD COLUMN bust INT COMMENT '胸围（单位：厘米，如：85）';

-- 添加腰围字段（单位：厘米）
ALTER TABLE ai_agents
ADD COLUMN waist INT COMMENT '腰围（单位：厘米，如：60）';

-- 添加臀围字段（单位：厘米）
ALTER TABLE ai_agents
ADD COLUMN hips INT COMMENT '臀围（单位：厘米，如：90）';
