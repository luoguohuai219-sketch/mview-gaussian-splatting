/**
 * 数据备份服务
 * 支持自动备份数据库和文件
 */

const { exec } = require('child_process');
const { promisify } = require('util');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const Logger = require('../utils/logger');

const execAsync = promisify(exec);

// 备份配置
const BACKUP_DIR = process.env.BACKUP_DIR || path.join(__dirname, '../backups');
const BACKUP_ENCRYPTION_KEY = process.env.BACKUP_ENCRYPTION_KEY || crypto.randomBytes(32).toString('hex');
const BACKUP_RETENTION_DAYS = parseInt(process.env.BACKUP_RETENTION_DAYS || '30', 10);

/**
 * 确保备份目录存在
 */
function ensureBackupDir() {
  if (!fs.existsSync(BACKUP_DIR)) {
    fs.mkdirSync(BACKUP_DIR, { recursive: true });
  }
}

/**
 * 加密文件
 * @param {Buffer} data - 要加密的数据
 * @param {string} key - 加密密钥
 * @returns {Buffer} - 加密后的数据
 */
function encryptData(data, key) {
  const algorithm = 'aes-256-gcm';
  const iv = crypto.randomBytes(16);
  const cipher = crypto.createCipheriv(algorithm, Buffer.from(key, 'hex').slice(0, 32), iv);
  
  let encrypted = cipher.update(data);
  encrypted = Buffer.concat([encrypted, cipher.final()]);
  
  const authTag = cipher.getAuthTag();
  
  // 返回格式: iv + authTag + encrypted
  return Buffer.concat([iv, authTag, encrypted]);
}

/**
 * 解密文件
 * @param {Buffer} encryptedData - 加密的数据
 * @param {string} key - 解密密钥
 * @returns {Buffer} - 解密后的数据
 */
function decryptData(encryptedData, key) {
  const algorithm = 'aes-256-gcm';
  const iv = encryptedData.slice(0, 16);
  const authTag = encryptedData.slice(16, 32);
  const encrypted = encryptedData.slice(32);
  
  const decipher = crypto.createDecipheriv(algorithm, Buffer.from(key, 'hex').slice(0, 32), iv);
  decipher.setAuthTag(authTag);
  
  let decrypted = decipher.update(encrypted);
  decrypted = Buffer.concat([decrypted, decipher.final()]);
  
  return decrypted;
}

/**
 * 备份数据库
 * @returns {Promise<{success: boolean, filePath: string, error?: string}>}
 */
async function backupDatabase() {
  try {
    ensureBackupDir();
    
    const dbHost = process.env.DB_HOST || 'localhost';
    const dbPort = process.env.DB_PORT || 3306;
    const dbUser = process.env.DB_USER || 'root';
    const dbPassword = process.env.DB_PASSWORD || '';
    const dbName = process.env.DB_NAME || 'mview_db';
    
    const timestamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const backupFileName = `db_backup_${timestamp}.sql`;
    const backupPath = path.join(BACKUP_DIR, backupFileName);
    
    // 构建mysqldump命令
    const dumpCommand = `mysqldump -h ${dbHost} -P ${dbPort} -u ${dbUser} ${dbPassword ? `-p${dbPassword}` : ''} ${dbName} > "${backupPath}"`;
    
    // 执行备份
    await execAsync(dumpCommand, { maxBuffer: 10 * 1024 * 1024 });
    
    // 检查备份文件是否存在
    if (!fs.existsSync(backupPath)) {
      throw new Error('备份文件未生成');
    }
    
    // 加密备份文件
    const backupData = fs.readFileSync(backupPath);
    const encryptedData = encryptData(backupData, BACKUP_ENCRYPTION_KEY);
    const encryptedPath = backupPath + '.encrypted';
    fs.writeFileSync(encryptedPath, encryptedData);
    
    // 删除未加密的备份文件
    fs.unlinkSync(backupPath);
    
    Logger.info('Database backup completed', { 
      filePath: encryptedPath,
      size: encryptedData.length 
    });
    
    return {
      success: true,
      filePath: encryptedPath,
      size: encryptedData.length
    };
  } catch (error) {
    Logger.error('Database backup failed', { error: error.message });
    return {
      success: false,
      error: error.message
    };
  }
}

/**
 * 恢复数据库
 * @param {string} backupFilePath - 备份文件路径
 * @returns {Promise<{success: boolean, error?: string}>}
 */
async function restoreDatabase(backupFilePath) {
  try {
    if (!fs.existsSync(backupFilePath)) {
      throw new Error('备份文件不存在');
    }
    
    const dbHost = process.env.DB_HOST || 'localhost';
    const dbPort = process.env.DB_PORT || 3306;
    const dbUser = process.env.DB_USER || 'root';
    const dbPassword = process.env.DB_PASSWORD || '';
    const dbName = process.env.DB_NAME || 'mview_db';
    
    // 读取并解密备份文件
    const encryptedData = fs.readFileSync(backupFilePath);
    const decryptedData = decryptData(encryptedData, BACKUP_ENCRYPTION_KEY);
    
    // 创建临时SQL文件
    const tempSqlPath = path.join(BACKUP_DIR, `restore_${Date.now()}.sql`);
    fs.writeFileSync(tempSqlPath, decryptedData);
    
    // 执行恢复
    const restoreCommand = `mysql -h ${dbHost} -P ${dbPort} -u ${dbUser} ${dbPassword ? `-p${dbPassword}` : ''} ${dbName} < "${tempSqlPath}"`;
    await execAsync(restoreCommand, { maxBuffer: 10 * 1024 * 1024 });
    
    // 删除临时文件
    fs.unlinkSync(tempSqlPath);
    
    Logger.info('Database restore completed', { backupFilePath });
    
    return { success: true };
  } catch (error) {
    Logger.error('Database restore failed', { error: error.message, backupFilePath });
    return {
      success: false,
      error: error.message
    };
  }
}

/**
 * 清理过期备份
 */
async function cleanupOldBackups() {
  try {
    ensureBackupDir();
    
    const files = fs.readdirSync(BACKUP_DIR);
    const now = Date.now();
    const retentionMs = BACKUP_RETENTION_DAYS * 24 * 60 * 60 * 1000;
    
    let deletedCount = 0;
    
    for (const file of files) {
      const filePath = path.join(BACKUP_DIR, file);
      const stats = fs.statSync(filePath);
      const fileAge = now - stats.mtimeMs;
      
      if (fileAge > retentionMs) {
        fs.unlinkSync(filePath);
        deletedCount++;
        Logger.info('Deleted old backup', { file });
      }
    }
    
    if (deletedCount > 0) {
      Logger.info('Backup cleanup completed', { deletedCount });
    }
    
    return { deletedCount };
  } catch (error) {
    Logger.error('Backup cleanup failed', { error: error.message });
    return { deletedCount: 0, error: error.message };
  }
}

/**
 * 列出所有备份文件
 * @returns {Array<{name: string, path: string, size: number, date: Date}>}
 */
function listBackups() {
  try {
    ensureBackupDir();
    
    const files = fs.readdirSync(BACKUP_DIR);
    const backups = [];
    
    for (const file of files) {
      if (file.endsWith('.encrypted')) {
        const filePath = path.join(BACKUP_DIR, file);
        const stats = fs.statSync(filePath);
        backups.push({
          name: file,
          path: filePath,
          size: stats.size,
          date: stats.mtime
        });
      }
    }
    
    // 按日期排序（最新的在前）
    backups.sort((a, b) => b.date - a.date);
    
    return backups;
  } catch (error) {
    Logger.error('List backups failed', { error: error.message });
    return [];
  }
}

module.exports = {
  backupDatabase,
  restoreDatabase,
  cleanupOldBackups,
  listBackups,
  decryptData,
  encryptData
};



