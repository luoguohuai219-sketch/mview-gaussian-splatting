/**
 * 角色权限管理服务
 * 
 * 功能：
 * 1. 角色管理（创建、更新、删除）
 * 2. 权限管理
 * 3. 用户角色分配
 * 4. 权限检查
 */

const { getPool } = require('../models/db');
const Logger = require('../utils/logger');

/**
 * 检查用户是否有指定权限
 */
async function hasPermission(userId, permissionKey) {
  const pool = getPool();
  
  try {
    // 确保表存在
    await pool.execute(`
      CREATE TABLE IF NOT EXISTS roles (
        id INT PRIMARY KEY AUTO_INCREMENT,
        role_key VARCHAR(50) NOT NULL UNIQUE,
        role_name VARCHAR(100) NOT NULL,
        description TEXT,
        level INT DEFAULT 100,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        INDEX idx_key (role_key),
        INDEX idx_level (level)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
    `);

    await pool.execute(`
      CREATE TABLE IF NOT EXISTS permissions (
        id INT PRIMARY KEY AUTO_INCREMENT,
        permission_key VARCHAR(100) NOT NULL UNIQUE,
        permission_name VARCHAR(200) NOT NULL,
        resource_type VARCHAR(50) NOT NULL,
        action VARCHAR(50) NOT NULL,
        description TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        INDEX idx_key (permission_key),
        INDEX idx_resource (resource_type, action)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
    `);

    await pool.execute(`
      CREATE TABLE IF NOT EXISTS role_permissions (
        id INT PRIMARY KEY AUTO_INCREMENT,
        role_id INT NOT NULL,
        permission_id INT NOT NULL,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        UNIQUE KEY unique_role_permission (role_id, permission_id),
        INDEX idx_role (role_id),
        INDEX idx_permission (permission_id)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
    `);

    await pool.execute(`
      CREATE TABLE IF NOT EXISTS user_roles (
        id INT PRIMARY KEY AUTO_INCREMENT,
        user_id INT NOT NULL,
        role_id INT NOT NULL,
        assigned_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        assigned_by INT NULL,
        UNIQUE KEY unique_user_role (user_id, role_id),
        INDEX idx_user (user_id),
        INDEX idx_role (role_id)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
    `);

    // 查询用户是否有该权限
    const [rows] = await pool.execute(
      `SELECT COUNT(*) as count
       FROM user_roles ur
       JOIN role_permissions rp ON ur.role_id = rp.role_id
       JOIN permissions p ON rp.permission_id = p.id
       WHERE ur.user_id = ? AND p.permission_key = ?`,
      [userId, permissionKey]
    );

    return rows[0].count > 0;
  } catch (error) {
    if (error.code === 'ER_NO_SUCH_TABLE') {
      // 表不存在时，默认返回false（需要先初始化）
      return false;
    }
    Logger.error('检查权限失败', { error: error.message, userId, permissionKey });
    return false;
  }
}

/**
 * 获取用户的所有权限
 */
async function getUserPermissions(userId) {
  const pool = getPool();
  
  try {
    const [rows] = await pool.execute(
      `SELECT DISTINCT p.permission_key, p.permission_name, p.resource_type, p.action
       FROM user_roles ur
       JOIN role_permissions rp ON ur.role_id = rp.role_id
       JOIN permissions p ON rp.permission_id = p.id
       WHERE ur.user_id = ?`,
      [userId]
    );

    return rows.map(row => row.permission_key);
  } catch (error) {
    if (error.code === 'ER_NO_SUCH_TABLE') {
      return [];
    }
    Logger.error('获取用户权限失败', { error: error.message, userId });
    return [];
  }
}

/**
 * 获取用户的所有角色
 */
async function getUserRoles(userId) {
  const pool = getPool();
  
  try {
    const [rows] = await pool.execute(
      `SELECT r.id, r.role_key, r.role_name, r.description, r.level
       FROM user_roles ur
       JOIN roles r ON ur.role_id = r.id
       WHERE ur.user_id = ?`,
      [userId]
    );

    return rows;
  } catch (error) {
    if (error.code === 'ER_NO_SUCH_TABLE') {
      return [];
    }
    Logger.error('获取用户角色失败', { error: error.message, userId });
    return [];
  }
}

/**
 * 分配角色给用户
 */
async function assignRoleToUser(userId, roleKey, assignedBy = null) {
  const pool = getPool();
  
  try {
    // 获取角色ID
    const [roles] = await pool.execute(
      'SELECT id FROM roles WHERE role_key = ?',
      [roleKey]
    );

    if (roles.length === 0) {
      throw new Error(`角色不存在: ${roleKey}`);
    }

    const roleId = roles[0].id;

    // 分配角色
    await pool.execute(
      `INSERT INTO user_roles (user_id, role_id, assigned_by)
       VALUES (?, ?, ?)
       ON DUPLICATE KEY UPDATE assigned_at = NOW()`,
      [userId, roleId, assignedBy]
    );

    Logger.info('角色已分配', { userId, roleKey });
    return true;
  } catch (error) {
    Logger.error('分配角色失败', { error: error.message, userId, roleKey });
    throw error;
  }
}

/**
 * 移除用户的角色
 */
async function removeRoleFromUser(userId, roleKey) {
  const pool = getPool();
  
  try {
    const [roles] = await pool.execute(
      'SELECT id FROM roles WHERE role_key = ?',
      [roleKey]
    );

    if (roles.length === 0) {
      return false;
    }

    const roleId = roles[0].id;

    await pool.execute(
      'DELETE FROM user_roles WHERE user_id = ? AND role_id = ?',
      [userId, roleId]
    );

    Logger.info('角色已移除', { userId, roleKey });
    return true;
  } catch (error) {
    Logger.error('移除角色失败', { error: error.message, userId, roleKey });
    throw error;
  }
}

/**
 * 获取所有角色
 */
async function getAllRoles() {
  const pool = getPool();
  
  try {
    const [rows] = await pool.execute(
      'SELECT * FROM roles ORDER BY level ASC, created_at DESC'
    );
    return rows;
  } catch (error) {
    if (error.code === 'ER_NO_SUCH_TABLE') {
      return [];
    }
    Logger.error('获取角色列表失败', { error: error.message });
    return [];
  }
}

/**
 * 获取所有权限
 */
async function getAllPermissions() {
  const pool = getPool();
  
  try {
    const [rows] = await pool.execute(
      'SELECT * FROM permissions ORDER BY resource_type, action'
    );
    return rows;
  } catch (error) {
    if (error.code === 'ER_NO_SUCH_TABLE') {
      return [];
    }
    Logger.error('获取权限列表失败', { error: error.message });
    return [];
  }
}

module.exports = {
  hasPermission,
  getUserPermissions,
  getUserRoles,
  assignRoleToUser,
  removeRoleFromUser,
  getAllRoles,
  getAllPermissions
};
