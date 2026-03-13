-- 智能体区县表：中国地域为 省/直辖市/特别行政区 → 市 → 区县
-- 在 ai_agent_regions（市）下增加区县层级
-- 使用前请先执行本脚本；执行后编辑智能体时可选择到区县一级。

USE 3d_album;

-- ============================================
-- 1. 区县表（归属到「地方/市」）
-- ============================================
CREATE TABLE IF NOT EXISTS ai_agent_districts (
  id INT PRIMARY KEY AUTO_INCREMENT,
  region_id INT NOT NULL COMMENT '所属地方/市ID（ai_agent_regions.id）',
  district_key VARCHAR(50) NOT NULL COMMENT '区县标识（如：chaoyang, haidian）',
  district_name VARCHAR(100) NOT NULL COMMENT '区县名称（如：朝阳区、海淀区）',
  district_code VARCHAR(20) COMMENT '区县代码',
  display_order INT DEFAULT 100 COMMENT '显示顺序',
  enabled TINYINT DEFAULT 1 COMMENT '是否启用：1=启用，0=禁用',
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uk_region_district (region_id, district_key),
  INDEX idx_region_id (region_id),
  INDEX idx_district_key (district_key),
  INDEX idx_enabled (enabled),
  INDEX idx_display_order (display_order),
  FOREIGN KEY (region_id) REFERENCES ai_agent_regions(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='智能体区县表（省→市→区县）';

-- ============================================
-- 2. 智能体地区关联表增加 district_id
-- ============================================
-- 若已执行过可跳过：先加列与索引
ALTER TABLE ai_agent_location_mapping
  ADD COLUMN district_id INT NULL COMMENT '区县ID（可为空）' AFTER region_id,
  ADD INDEX idx_district_id (district_id);

-- 再加外键（若已存在 fk_agent_location_district 可跳过）
-- ALTER TABLE ai_agent_location_mapping
--   ADD CONSTRAINT fk_agent_location_district
--   FOREIGN KEY (district_id) REFERENCES ai_agent_districts(id) ON DELETE SET NULL;
