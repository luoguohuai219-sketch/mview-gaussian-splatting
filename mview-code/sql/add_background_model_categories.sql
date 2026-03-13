-- 创建背景模型分类表
CREATE TABLE IF NOT EXISTS background_model_categories (
    id BIGINT PRIMARY KEY AUTO_INCREMENT,
    name VARCHAR(50) NOT NULL COMMENT '分类名称',
    description TEXT COMMENT '分类描述',
    is_hidden TINYINT DEFAULT 0 COMMENT '是否隐藏：1=隐藏（仅管理员可见），0=显示',
    sort_order INT DEFAULT 0 COMMENT '排序权重',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE KEY idx_name (name),
    INDEX idx_hidden (is_hidden),
    INDEX idx_sort (sort_order)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='背景模型分类表';

-- 迁移数据（如果需要）：从现有模型中提取分类
INSERT IGNORE INTO background_model_categories (name)
SELECT DISTINCT category FROM background_models WHERE category IS NOT NULL AND category != '';

