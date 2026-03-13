// 安全工具函数

/**
 * HTML转义函数（防止XSS）
 * @param {string} str - 需要转义的字符串
 * @returns {string} - 转义后的字符串
 */
function escapeHtml(str) {
  if (typeof str !== 'string') {
    return String(str);
  }
  const map = {
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#x27;',
    '/': '&#x2F;'
  };
  return str.replace(/[&<>"'/]/g, (m) => map[m]);
}

/**
 * 验证文件MIME类型（防止文件类型伪造）
 * @param {Buffer} buffer - 文件内容
 * @param {string} expectedMime - 期望的MIME类型
 * @returns {boolean} - 是否匹配
 */
function validateFileMimeType(buffer, expectedMime) {
  if (!buffer || buffer.length < 4) {
    return false;
  }

  // 文件头签名映射
  const signatures = {
    'image/jpeg': [[0xFF, 0xD8, 0xFF]],
    'image/png': [[0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]],
    'image/gif': [[0x47, 0x49, 0x46, 0x38, 0x37, 0x61], [0x47, 0x49, 0x46, 0x38, 0x39, 0x61]],
    'image/webp': [[0x52, 0x49, 0x46, 0x46]], // 需要进一步检查
    'video/mp4': [[0x00, 0x00, 0x00, 0x20, 0x66, 0x74, 0x79, 0x70], [0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70]],
    'video/webm': [[0x1A, 0x45, 0xDF, 0xA3]],
    'audio/mpeg': [[0xFF, 0xFB], [0xFF, 0xF3], [0xFF, 0xF2]],
    'audio/wav': [[0x52, 0x49, 0x46, 0x46]],
    'audio/ogg': [[0x4F, 0x67, 0x67, 0x53]]
  };

  const expectedSignatures = signatures[expectedMime];
  if (!expectedSignatures) {
    // 对于没有签名的类型（如.mview, .ply），只验证扩展名
    return true;
  }

  // 检查文件头是否匹配
  return expectedSignatures.some(sig => {
    if (buffer.length < sig.length) return false;
    return sig.every((byte, index) => buffer[index] === byte);
  });
}

/**
 * 验证Referer头（CSRF防护）
 * @param {object} req - Express请求对象
 * @returns {boolean} - 是否有效
 */
function validateReferer(req) {
  // 开发环境和测试环境跳过验证
  if (process.env.NODE_ENV === 'development' || process.env.NODE_ENV === 'test') {
    return true;
  }

  const referer = req.get('Referer') || req.get('Origin');
  if (!referer) {
    // 对于GET请求，允许无Referer
    if (req.method === 'GET' || req.method === 'HEAD') {
      return true;
    }
    return false;
  }

  // 微信小程序：请求 Referer 形如 https://servicewechat.com/{appid}/{version}/
  if (process.env.ALLOW_WECHAT_MINI_PROGRAM === 'true' && referer.startsWith('https://servicewechat.com/')) {
    return true;
  }

  // 获取应用的基础URL
  const baseUrl = process.env.BASE_URL || `http://localhost:${process.env.PORT || 3000}`;
  const allowedOrigins = [
    baseUrl,
    baseUrl.replace('http://', 'https://'),
    baseUrl.replace('https://', 'http://')
  ];

  // 检查Referer是否来自允许的源
  return allowedOrigins.some(origin => referer.startsWith(origin));
}

/**
 * 脱敏敏感信息（用于日志）
 * @param {any} data - 需要脱敏的数据
 * @returns {any} - 脱敏后的数据
 */
function sanitizeForLog(data) {
  if (typeof data === 'string') {
    // 脱敏手机号
    return data.replace(/(1[3-9]\d)\d{4}(\d{4})/g, '$1****$2');
  }
  if (typeof data === 'object' && data !== null) {
    const sanitized = Array.isArray(data) ? [] : {};
    for (const key in data) {
      if (['phone', 'password', 'token', 'authorization', 'cookie'].includes(key.toLowerCase())) {
        sanitized[key] = '***REDACTED***';
      } else {
        sanitized[key] = sanitizeForLog(data[key]);
      }
    }
    return sanitized;
  }
  return data;
}

module.exports = {
  escapeHtml,
  validateFileMimeType,
  validateReferer,
  sanitizeForLog
};



