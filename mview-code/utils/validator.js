// 输入验证工具
const path = require('path');

/**
 * 验证文件名是否安全
 * @param {string} filename - 文件名
 * @returns {boolean} - 是否有效
 */
function isValidFilename(filename) {
  if (!filename || typeof filename !== 'string') return false;
  
  // 检查长度（避免过长文件名）
  if (filename.length > 255) return false;
  
  // 禁止的字符和路径遍历
  const forbidden = /[<>:"|?*\x00-\x1f]/;
  if (forbidden.test(filename)) return false;
  
  // 禁止的Windows保留名
  const reserved = /^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(\.|$)/i;
  if (reserved.test(filename)) return false;
  
  // 禁止路径遍历
  if (filename.includes('..') || filename.includes('/') || filename.includes('\\')) {
    return false;
  }
  
  // 禁止以点开头（隐藏文件，除了正常扩展名）
  if (filename.startsWith('.') && !filename.match(/^\.[a-zA-Z0-9]+$/)) {
    return false;
  }
  
  return true;
}

/**
 * 清理文件名，移除危险字符
 * @param {string} filename - 原始文件名
 * @returns {string} - 清理后的文件名
 */
function sanitizeFilename(filename) {
  if (!filename || typeof filename !== 'string') return '';
  
  // 修复问题3：处理文件名编码问题，确保使用UTF-8编码
  // 如果文件名包含乱码字符，尝试修复
  let decoded = filename;
  try {
    // 尝试检测并修复常见的编码问题（GBK/GB2312 -> UTF-8）
    // 如果文件名看起来像是乱码（包含大量非ASCII字符但不符合UTF-8），尝试转换
    if (/[\u4e00-\u9fa5]/.test(filename)) {
      // 包含中文字符，确保是UTF-8编码
      decoded = Buffer.from(filename, 'utf8').toString('utf8');
    } else if (/[\x80-\xFF]/.test(filename) && !Buffer.from(filename, 'utf8').toString('utf8').match(/[\u4e00-\u9fa5]/)) {
      // 包含非ASCII字符但不是有效UTF-8，可能是GBK编码
      try {
        const iconv = require('iconv-lite');
        decoded = iconv.decode(Buffer.from(filename, 'binary'), 'gbk');
      } catch (e) {
        // iconv-lite 不可用，使用原始文件名
        decoded = filename;
      }
    }
  } catch (e) {
    // 编码转换失败，使用原始文件名
    decoded = filename;
  }
  
  // 移除路径分隔符（完全移除，不替换）
  let sanitized = decoded.replace(/[/\\]/g, '');
  
  // 移除危险字符
  sanitized = sanitized.replace(/[<>:"|?*\x00-\x1f]/g, '');
  
  // 移除开头和结尾的点或空格
  sanitized = sanitized.replace(/^[.\s]+|[.\s]+$/g, '');
  
  // 限制长度
  if (sanitized.length > 255) {
    const ext = path.extname(sanitized);
    const name = path.basename(sanitized, ext);
    sanitized = name.substring(0, 255 - ext.length) + ext;
  }
  
  return sanitized || 'unnamed';
}

/**
 * 验证文件夹名
 * @param {string} folderName - 文件夹名
 * @returns {boolean} - 是否有效
 */
function isValidFolderName(folderName) {
  if (!folderName || typeof folderName !== 'string') return false;
  
  // 长度限制
  if (folderName.length > 255 || folderName.length === 0) return false;
  
  // 禁止的字符
  const forbidden = /[<>:"|?*\x00-\x1f]/;
  if (forbidden.test(folderName)) return false;
  
  // 禁止路径遍历
  if (folderName.includes('..') || folderName.includes('/') || folderName.includes('\\')) {
    return false;
  }
  
  return true;
}

/**
 * 验证文件类型
 * @param {string} filename - 文件名
 * @param {string[]} allowedTypes - 允许的类型数组
 * @returns {boolean} - 是否允许
 */
function isValidFileType(filename, allowedTypes = ['.mview', '.ply']) {
  if (!filename) return false;
  const ext = path.extname(filename).toLowerCase();
  return allowedTypes.includes(ext);
}

/**
 * 验证OSS键是否安全
 * @param {string} ossKey - OSS键
 * @returns {boolean} - 是否安全
 */
function isValidOssKey(ossKey) {
  if (!ossKey || typeof ossKey !== 'string') return false;
  
  // 长度限制
  if (ossKey.length > 1024) return false;
  
  // 禁止路径遍历
  if (ossKey.includes('..')) return false;
  
  // 只允许特定前缀
  if (!ossKey.startsWith('uploads/')) {
    // 允许回收站路径
    if (!ossKey.startsWith('uploads/.trash/')) {
      return false;
    }
  }
  
  return true;
}

/**
 * 验证手机号是否有效
 * @param {string} phone - 手机号
 * @returns {boolean} - 是否有效
 */
function isValidPhoneNumber(phone) {
  if (!phone || typeof phone !== 'string') return false;
  
  // 中国手机号正则：11位数字，以1开头，第二位是3-9
  const phoneRegex = /^1[3-9]\d{9}$/;
  return phoneRegex.test(phone);
}

/**
 * 验证ID是否为有效数字
 * @param {any} id - ID值
 * @returns {boolean} - 是否有效
 */
function isValidId(id) {
  const num = Number(id);
  return !isNaN(num) && num > 0 && Number.isInteger(num);
}

/**
 * XSS防护：转义HTML特殊字符
 * @param {string} str - 要转义的字符串
 * @returns {string} - 转义后的字符串
 */
function escapeHtml(str) {
  if (typeof str !== 'string') return '';
  const map = {
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#039;'
  };
  return str.replace(/[&<>"']/g, m => map[m]);
}

/**
 * 对文件名进行URL编码（保留中文字符）
 * @param {string} filename - 文件名
 * @returns {string} - URL编码后的文件名
 */
function encodeFilename(filename) {
  if (!filename || typeof filename !== 'string') return '';
  
  // 先清理文件名
  const sanitized = sanitizeFilename(filename);
  
  // 对文件名进行URL编码
  return encodeURIComponent(sanitized);
}

/**
 * 解码URL编码的文件名
 * @param {string} encodedFilename - URL编码的文件名
 * @returns {string} - 解码后的文件名
 */
function decodeFilename(encodedFilename) {
  if (!encodedFilename || typeof encodedFilename !== 'string') return '';
  
  try {
    return decodeURIComponent(encodedFilename);
  } catch (e) {
    // 如果解码失败，返回原始值
    return encodedFilename;
  }
}

module.exports = {
  isValidFilename,
  sanitizeFilename,
  isValidFolderName,
  isValidFileType,
  isValidOssKey,
  isValidId,
  isValidPhoneNumber,
  escapeHtml,
  encodeFilename,
  decodeFilename
};

