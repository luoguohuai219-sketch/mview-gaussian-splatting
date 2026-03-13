-- 背景模型功能数据库表

-- 1. 背景模型表
CREATE TABLE IF NOT EXISTS background_models (
    id BIGINT PRIMARY KEY AUTO_INCREMENT,
    name VARCHAR(200) NOT NULL COMMENT '背景模型名称',
    category VARCHAR(50) COMMENT '分类（如：realistic, anime, movie等）',
    description TEXT COMMENT '描述',
    oss_key VARCHAR(500) NOT NULL COMMENT 'MinIO存储路径',
    thumbnail_url VARCHAR(500) COMMENT '缩略图URL',
    created_by BIGINT COMMENT '创建者ID（管理员）',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    status TINYINT DEFAULT 1 COMMENT '状态：1=启用，0=禁用',
    INDEX idx_category (category),
    INDEX idx_status (status),
    INDEX idx_created_by (created_by)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='背景模型表';

-- 2. 模型组合表
CREATE TABLE IF NOT EXISTS model_compositions (
    id BIGINT PRIMARY KEY AUTO_INCREMENT,
    user_id BIGINT NOT NULL COMMENT '用户ID',
    asset_id BIGINT NOT NULL COMMENT '主模型资产ID',
    name VARCHAR(200) NOT NULL COMMENT '组合名称',
    composition_data JSON NOT NULL COMMENT '组合数据（包含主模型和背景模型的配置）',
    /*
    composition_data 结构：
    {
        "mainModel": {
            "assetId": 123,
            "name": "model.obj",
            "position": { "x": 0, "y": 0, "z": 0 },
            "rotation": { "x": 0, "y": 0, "z": 0 },
            "scale": { "x": 1, "y": 1, "z": 1 }
        },
        "backgroundModels": [
            {
                "backgroundModelId": 1,
                "name": "beach.obj",
                "position": { "x": 0, "y": -1, "z": -5 },
                "rotation": { "x": 0, "y": 0, "z": 0 },
                "scale": { "x": 1, "y": 1, "z": 1 }
            }
        ]
    }
    */
    is_default TINYINT DEFAULT 0 COMMENT '是否为默认组合（每个资产只能有一个默认组合）',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    INDEX idx_user_asset (user_id, asset_id),
    INDEX idx_asset_default (asset_id, is_default),
    INDEX idx_user_id (user_id),
    INDEX idx_asset_id (asset_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='模型组合表';


