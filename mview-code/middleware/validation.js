// 输入验证中间件
const { isValidFilename, isValidFolderName, isValidId, isValidOssKey, sanitizeFilename } = require('../utils/validator');

/**
 * 验证文件名的中间件
 */
function validateFilename(req, res, next) {
  const { fileName, newName, name } = req.body;
  const filename = fileName || newName || name;
  
  if (filename && !isValidFilename(filename)) {
    return res.status(400).json({ 
      error: '文件名包含非法字符或格式不正确',
      code: 'INVALID_FILENAME'
    });
  }
  
  // 自动清理文件名
  if (filename) {
    req.body.fileName = req.body.fileName ? sanitizeFilename(req.body.fileName) : req.body.fileName;
    req.body.newName = req.body.newName ? sanitizeFilename(req.body.newName) : req.body.newName;
    req.body.name = req.body.name ? sanitizeFilename(req.body.name) : req.body.name;
  }
  
  next();
}

/**
 * 验证文件夹名的中间件
 */
function validateFolderName(req, res, next) {
  const { folderName, name, targetFolder } = req.body;
  
  // 对于 targetFolder（可能包含路径，如 uploads/folderName），使用更宽松的验证
  if (targetFolder) {
    // 允许 uploads/ 前缀的路径格式
    if (typeof targetFolder !== 'string' || targetFolder.length === 0 || targetFolder.length > 1024) {
      return res.status(400).json({ 
        error: '目标文件夹路径无效',
        code: 'INVALID_TARGET_FOLDER'
      });
    }
    // 禁止路径遍历
    if (targetFolder.includes('..')) {
      return res.status(400).json({ 
        error: '目标文件夹路径包含非法字符',
        code: 'INVALID_TARGET_FOLDER'
      });
    }
    // 禁止危险字符
    const forbidden = /[<>:"|?*\x00-\x1f]/;
    if (forbidden.test(targetFolder)) {
      return res.status(400).json({ 
        error: '目标文件夹路径包含非法字符',
        code: 'INVALID_TARGET_FOLDER'
      });
    }
  }
  
  // 对于普通的文件夹名（folderName, name），使用严格验证
  const folder = folderName || name;
  if (folder && !isValidFolderName(folder)) {
    return res.status(400).json({ 
      error: '文件夹名包含非法字符或格式不正确',
      code: 'INVALID_FOLDERNAME'
    });
  }
  
  next();
}

/**
 * 验证ID的中间件
 */
function validateId(req, res, next) {
  const id = req.params.id || req.body.id;
  
  if (id && !isValidId(id)) {
    return res.status(400).json({ 
      error: '无效的ID参数',
      code: 'INVALID_ID'
    });
  }
  
  next();
}

/**
 * 验证OSS键的中间件
 */
function validateOssKey(req, res, next) {
  const ossKey = req.query.ossKey || req.body.ossKey;
  
  if (ossKey && !isValidOssKey(ossKey)) {
    return res.status(400).json({ 
      error: '无效的OSS键',
      code: 'INVALID_OSS_KEY'
    });
  }
  
  next();
}

module.exports = {
  validateFilename,
  validateFolderName,
  validateId,
  validateOssKey
};

