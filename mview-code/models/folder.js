const { getPool } = require('./db');

/**
 * 创建文件夹记录
 * @param {Number} userId - 用户ID
 * @param {String} folderName - 文件夹名称
 * @returns {Promise<Number>} 文件夹记录ID
 */
async function createFolder(userId, folderName) {
  const pool = getPool();
  const [result] = await pool.execute(
    'INSERT INTO folders (user_id, name) VALUES (?, ?) ON DUPLICATE KEY UPDATE id = id',
    [userId, folderName]
  );
  return result.insertId || result.affectedRows;
}

/**
 * 根据用户ID和文件夹名查找文件夹
 * @param {Number} userId - 用户ID
 * @param {String} folderName - 文件夹名称
 * @returns {Promise<Object|null>} 文件夹记录
 */
async function findFolderByUserAndName(userId, folderName) {
  const pool = getPool();
  const [rows] = await pool.execute(
    'SELECT * FROM folders WHERE user_id = ? AND name = ?',
    [userId, folderName]
  );
  return rows.length > 0 ? rows[0] : null;
}

/**
 * 获取用户的所有文件夹
 * @param {Number} userId - 用户ID
 * @returns {Promise<Array>} 文件夹列表
 */
async function listFoldersByUser(userId) {
  const pool = getPool();
  const [rows] = await pool.execute(
    'SELECT name FROM folders WHERE user_id = ? AND name IS NOT NULL AND name != ""',
    [userId]
  );
  // 过滤掉 null、undefined、空字符串
  return rows
    .map(r => r.name)
    .filter(name => name && name !== 'null' && name !== 'undefined' && name.trim() !== '');
}

/**
 * 删除文件夹记录
 * @param {Number} userId - 用户ID
 * @param {String} folderName - 文件夹名称
 */
async function deleteFolder(userId, folderName) {
  const pool = getPool();
  await pool.execute(
    'DELETE FROM folders WHERE user_id = ? AND name = ?',
    [userId, folderName]
  );
}

/**
 * 重命名文件夹记录
 * @param {Number} userId - 用户ID
 * @param {String} oldName - 旧文件夹名称
 * @param {String} newName - 新文件夹名称
 */
async function renameFolder(userId, oldName, newName) {
  const pool = getPool();
  await pool.execute(
    'UPDATE folders SET name = ? WHERE user_id = ? AND name = ?',
    [newName, userId, oldName]
  );
}

module.exports = {
  createFolder,
  findFolderByUserAndName,
  listFoldersByUser,
  deleteFolder,
  renameFolder
};

