-- 角色表
CREATE TABLE IF NOT EXISTS roles (
    id INT PRIMARY KEY AUTO_INCREMENT,
    role_key VARCHAR(50) NOT NULL UNIQUE COMMENT '角色标识（唯一）',
    role_name VARCHAR(100) NOT NULL COMMENT '角色名称',
    description TEXT COMMENT '角色描述',
    level INT DEFAULT 100 COMMENT '角色等级（数字越小权限越大）',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    
    INDEX idx_key (role_key),
    INDEX idx_level (level)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='角色表';

-- 权限表
CREATE TABLE IF NOT EXISTS permissions (
    id INT PRIMARY KEY AUTO_INCREMENT,
    permission_key VARCHAR(100) NOT NULL UNIQUE COMMENT '权限标识（唯一）',
    permission_name VARCHAR(200) NOT NULL COMMENT '权限名称',
    resource_type VARCHAR(50) NOT NULL COMMENT '资源类型：agent, user, system等',
    action VARCHAR(50) NOT NULL COMMENT '操作：create, read, update, delete等',
    description TEXT COMMENT '权限描述',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    
    INDEX idx_key (permission_key),
    INDEX idx_resource (resource_type, action)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='权限表';

-- 角色权限关联表
CREATE TABLE IF NOT EXISTS role_permissions (
    id INT PRIMARY KEY AUTO_INCREMENT,
    role_id INT NOT NULL COMMENT '角色ID',
    permission_id INT NOT NULL COMMENT '权限ID',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    
    UNIQUE KEY unique_role_permission (role_id, permission_id),
    INDEX idx_role (role_id),
    INDEX idx_permission (permission_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='角色权限关联表';

-- 用户角色关联表
CREATE TABLE IF NOT EXISTS user_roles (
    id INT PRIMARY KEY AUTO_INCREMENT,
    user_id INT NOT NULL COMMENT '用户ID',
    role_id INT NOT NULL COMMENT '角色ID',
    assigned_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    assigned_by INT NULL COMMENT '分配人ID',
    
    UNIQUE KEY unique_user_role (user_id, role_id),
    INDEX idx_user (user_id),
    INDEX idx_role (role_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='用户角色关联表';

-- 插入默认角色
INSERT IGNORE INTO roles (role_key, role_name, description, level) VALUES
('super_admin', '超级管理员', '拥有所有权限', 1),
('admin', '管理员', '管理智能体和用户', 10),
('operator', '运营', '运营相关权限', 20),
('viewer', '查看者', '仅查看权限', 100);

-- 插入默认权限
INSERT IGNORE INTO permissions (permission_key, permission_name, resource_type, action, description) VALUES
-- 智能体相关权限
('agent:create', '创建智能体', 'agent', 'create', '创建新智能体'),
('agent:read', '查看智能体', 'agent', 'read', '查看智能体信息'),
('agent:update', '更新智能体', 'agent', 'update', '更新智能体配置'),
('agent:delete', '删除智能体', 'agent', 'delete', '删除智能体'),
('agent:batch_import', '批量导入智能体', 'agent', 'batch_import', '批量导入智能体'),
('agent:batch_action', '批量操作智能体', 'agent', 'batch_action', '批量操作智能体'),
-- 用户相关权限
('user:read', '查看用户', 'user', 'read', '查看用户信息'),
('user:update', '更新用户', 'user', 'update', '更新用户信息'),
('user:delete', '删除用户', 'user', 'delete', '删除用户'),
-- 系统相关权限
('system:config', '系统配置', 'system', 'update', '修改系统配置'),
('system:audit', '查看审计日志', 'system', 'read', '查看操作审计日志'),
('system:cost', '成本管理', 'system', 'update', '管理成本预算'),
-- 模板相关权限
('template:create', '创建模板', 'template', 'create', '创建智能体模板'),
('template:update', '更新模板', 'template', 'update', '更新模板'),
('template:delete', '删除模板', 'template', 'delete', '删除模板');

-- 为超级管理员分配所有权限
INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r
CROSS JOIN permissions p
WHERE r.role_key = 'super_admin';

-- 为管理员分配常用权限
INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r
CROSS JOIN permissions p
WHERE r.role_key = 'admin'
  AND p.permission_key IN (
    'agent:create', 'agent:read', 'agent:update', 'agent:delete',
    'agent:batch_import', 'agent:batch_action',
    'user:read', 'user:update',
    'system:audit', 'system:cost',
    'template:create', 'template:update', 'template:delete'
  );
