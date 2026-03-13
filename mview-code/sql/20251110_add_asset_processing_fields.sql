-- 添加资产处理流程相关字段

ALTER TABLE assets
  ADD COLUMN IF NOT EXISTS processing_status TINYINT NOT NULL DEFAULT 0 COMMENT '处理状态：0=已就绪，1=待处理，2=处理中，3=已处理' AFTER local_missing,
  ADD COLUMN IF NOT EXISTS processing_source TINYINT NOT NULL DEFAULT 0 COMMENT '来源：0=用户直接上传，1=用户待处理，2=网点上传，3=管理员处理成品' AFTER processing_status,
  ADD COLUMN IF NOT EXISTS processing_notes VARCHAR(255) DEFAULT NULL COMMENT '处理备注' AFTER processing_source,
  ADD COLUMN IF NOT EXISTS processing_updated_at DATETIME DEFAULT NULL COMMENT '处理状态更新时间' AFTER processing_notes,
  ADD COLUMN IF NOT EXISTS processing_updated_by BIGINT DEFAULT NULL COMMENT '最后处理人ID（管理员）' AFTER processing_updated_at;

-- 为新字段添加索引，方便按状态筛选
ALTER TABLE assets
  ADD INDEX IF NOT EXISTS idx_assets_processing_status (processing_status),
  ADD INDEX IF NOT EXISTS idx_assets_processing_source (processing_source);

