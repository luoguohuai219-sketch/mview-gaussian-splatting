/**
 * 数据加密工具
 * 用于加密敏感字段（如手机号、邮箱等）
 */

const crypto = require('crypto');

// 从环境变量获取加密密钥，如果没有则生成一个（仅用于开发）
const ENCRYPTION_KEY = process.env.ENCRYPTION_KEY || crypto.randomBytes(32).toString('hex');
const ALGORITHM = 'aes-256-gcm';

/**
 * 加密敏感数据
 * @param {string} text - 要加密的文本
 * @returns {string} - 加密后的字符串（base64编码）
 */
function encrypt(text) {
  if (!text) return null;
  
  try {
    const iv = crypto.randomBytes(16);
    const cipher = crypto.createCipheriv(ALGORITHM, Buffer.from(ENCRYPTION_KEY, 'hex').slice(0, 32), iv);
    
    let encrypted = cipher.update(text, 'utf8', 'base64');
    encrypted += cipher.final('base64');
    
    const authTag = cipher.getAuthTag();
    
    // 返回格式: iv:authTag:encrypted (base64编码)
    return Buffer.concat([
      iv,
      authTag,
      Buffer.from(encrypted, 'base64')
    ]).toString('base64');
  } catch (error) {
    console.error('Encryption error:', error);
    return null;
  }
}

/**
 * 解密敏感数据
 * @param {string} encryptedText - 加密的文本（base64编码）
 * @returns {string|null} - 解密后的文本
 */
function decrypt(encryptedText) {
  if (!encryptedText) return null;
  
  try {
    const data = Buffer.from(encryptedText, 'base64');
    const iv = data.slice(0, 16);
    const authTag = data.slice(16, 32);
    const encrypted = data.slice(32);
    
    const decipher = crypto.createDecipheriv(ALGORITHM, Buffer.from(ENCRYPTION_KEY, 'hex').slice(0, 32), iv);
    decipher.setAuthTag(authTag);
    
    let decrypted = decipher.update(encrypted, null, 'utf8');
    decrypted += decipher.final('utf8');
    
    return decrypted;
  } catch (error) {
    console.error('Decryption error:', error);
    return null;
  }
}

/**
 * 哈希密码（使用bcrypt）
 * @param {string} password - 明文密码
 * @returns {Promise<string>} - 哈希后的密码
 */
async function hashPassword(password) {
  const bcrypt = require('bcrypt');
  const saltRounds = 10;
  return await bcrypt.hash(password, saltRounds);
}

/**
 * 验证密码
 * @param {string} password - 明文密码
 * @param {string} hash - 哈希后的密码
 * @returns {Promise<boolean>} - 是否匹配
 */
async function verifyPassword(password, hash) {
  const bcrypt = require('bcrypt');
  return await bcrypt.compare(password, hash);
}

/**
 * 生成随机密钥（用于初始化）
 * @returns {string} - 32字节的十六进制密钥
 */
function generateKey() {
  return crypto.randomBytes(32).toString('hex');
}

module.exports = {
  encrypt,
  decrypt,
  hashPassword,
  verifyPassword,
  generateKey
};



