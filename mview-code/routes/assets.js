// 资产相关路由
const express = require('express');
const router = express.Router();
const path = require('path');
const fs = require('fs');
const multer = require('multer');
const { getPool } = require('../models/db');
const { createAsset, listAssetsByUser, getAssetById, existsByOssKey, existsByOssKeys, listAllOssKeys, deleteByIds, updateAsset, batchUpdateLocalMissing, existsByName, existsByNames, updateAssetProcessing } = require('../models/asset');
const { listCaseAssetIds, isCaseAsset, listDismissedCaseAssetIds, dismissCaseAssetForUser } = require('../models/case-asset');
const { findFriendship } = require('../models/friend');
const { listFoldersByUser } = require('../models/folder');
const { createModelComposition, listCompositionsByAsset, getDefaultComposition, getCompositionById } = require('../models/model-composition');
const { validateId } = require('../middleware/validation');
const storageService = require('../services/storage.service');
const minioService = require('../services/minio.service');
const Logger = require('../utils/logger');
const { createError, ERROR_CODES } = require('../utils/error-handler');
const { requireAuth, optionalAuth } = require('../middleware/auth');
const { extractToken } = require('../utils/jwt');

// 获取当前用户ID（从req.user获取，不fallback到本地用户）
// 注意：userId=0 是合法的（系统账号 system-service），不能用 truthy 判断
async function getCurrentUserId(req) {
  if (req.user && (req.user.id !== undefined && req.user.id !== null)) {
    return Number(req.user.id);
  }
  return null;
}

// 缓存相关函数（从独立模块导入，避免循环依赖）
const { getCache, setCache, clearCache } = require('../utils/cache');

// 清理文件名
function sanitizeFilename(filename) {
  return filename.replace(/[<>:"/\\|?*\x00-\x1f]/g, '').trim();
}

// 获取用户手机号（用于构建文件夹路径）
function getUserPhone(req) {
  if (req.user && req.user.phone) {
    return sanitizeFilename(req.user.phone);
  }
  return null;
}

// 从 ossKey 中提取文件夹名（跳过用户手机号文件夹）
function extractFolderNameFromOssKey(ossKey, userPhone = null) {
  if (!ossKey || !ossKey.startsWith('uploads/')) {
    return null;
  }
  
  // 格式：uploads/{phone}/{folderName}/file 或 uploads/{phone}/file
  const parts = ossKey.split('/');
  if (parts.length < 3) {
    return null; // uploads/file 格式，没有文件夹
  }
  
  // 如果有手机号，跳过手机号文件夹（parts[1]）
  if (userPhone && parts[1] === userPhone) {
    if (parts.length >= 4) {
      // uploads/{phone}/{folderName}/file
      return parts[2];
    }
    return null; // uploads/{phone}/file 格式，没有文件夹
  }
  
  // 向后兼容：如果没有手机号或格式不匹配，尝试直接提取
  if (parts.length >= 3) {
    return parts[1]; // uploads/{folderName}/file
  }
  
  return null;
}

// 清除用户缓存
async function clearUserCache(req) {
  const userId = await getCurrentUserId(req);
  if (userId !== null && userId !== undefined) {
    clearCache(`assets:user:${userId}`);
  }
}

// Multer配置（从server.js复制）
const upload = multer({
  storage: storageService.isMinioEnabled() ? multer.memoryStorage() : multer.diskStorage({
    destination: (req, file, cb) => {
      const uploadDir = path.join(__dirname, '../files');
      if (!fs.existsSync(uploadDir)) {
        fs.mkdirSync(uploadDir, { recursive: true });
      }
      cb(null, uploadDir);
    },
    filename: (req, file, cb) => {
      cb(null, file.originalname);
    }
  }),
  limits: {
    fileSize: 500 * 1024 * 1024, // 500MB
    fieldSize: 10 * 1024 * 1024,
    fields: 10,
    files: 1
  }
});

// ==================== 资产上传 ====================

// API 路由：上传文件（切到 MinIO 时直接传对象存储）
// 要求用户必须登录
const { moderateContent } = require('../middleware/content-moderation');
const { checkMinorRestrictions, recordUsage } = require('../middleware/minor-protection');
router.post('/upload', requireAuth, checkMinorRestrictions, upload.single('mviewFile'), moderateContent, recordUsage, async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ error: '没有选择文件' });
    }
    
    // MinIO 路径：使用内存 buffer 上传
    if (storageService.isMinioEnabled() && req.file.buffer) {
      // 获取用户ID：优先使用认证用户，否则使用本地用户（向后兼容）
      const userId = await getCurrentUserId(req);
      
      // 修复问题19：验证文件大小和存储配额
      const { checkUploadPermission } = require('../models/membership');
      const { updateStorageUsed } = require('../models/user');
      
      try {
        const permissionCheck = await checkUploadPermission(userId, req.file.size);
        if (!permissionCheck.allowed) {
          return res.status(400).json({ 
            error: permissionCheck.reason,
            code: 'UPLOAD_PERMISSION_DENIED',
            fileSize: req.file.size,
            currentLevel: permissionCheck.currentLevel || null,
            nextLevel: permissionCheck.nextLevel || null
          });
        }
      } catch (permissionError) {
        Logger.warn('Failed to check upload permission', { 
          userId, 
          fileSize: req.file.size, 
          error: permissionError.message 
        });
        // 如果检查失败，继续上传（向后兼容），但记录警告
      }
      
      // 添加详细日志，确保用户隔离
      Logger.operation('FILE_UPLOAD_START', userId || 'unknown', {
        filename: req.file.originalname,
        hasToken: !!req.headers.authorization,
        hasUser: !!req.user,
        userId: userId,
        userInfo: req.user || 'not authenticated',
        fileSize: req.file.size
      });
      
      // 清理文件名，确保前后端一致（与前端显示保持一致）
      const sanitizedFileName = sanitizeFilename(req.file.originalname);
      
      // 检查是否是贴图文件（OBJ 模型的贴图）
      const fileNameLower = sanitizedFileName.toLowerCase();
      const isTextureFile = (() => {
        if (!fileNameLower.match(/\.(jpg|jpeg|png|webp|gif)$/)) return false;
        const textureSuffixes = [
          '_d', '_n', '_s', '_r', '_m', '_ao', '_e', '_h',
          '_diffuse', '_normal', '_specular', '_roughness', 
          '_metallic', '_metalness', '_ambient', '_occlusion', 
          '_emissive', '_height', '_displacement', '_bump',
          'base_color', 'basecolor'
        ];
        const nameWithoutExt = fileNameLower.substring(0, fileNameLower.lastIndexOf('.'));
        return textureSuffixes.some(suffix => nameWithoutExt.endsWith(suffix.toLowerCase()));
      })();
      
      // 检查文件是否已存在（按文件名）
      // 注意：贴图文件允许重复上传（更新贴图），不检查是否已存在
      const existingAsset = !isTextureFile ? await existsByName(userId, sanitizedFileName) : null;
      if (existingAsset) {
        // 文件已存在，返回详细信息
        clearCache(`assets:user:${userId}`);
        
        // 判断文件位置
        const isInTrash = existingAsset.ossKey && existingAsset.ossKey.includes('uploads/.trash/');
        const location = isInTrash ? '回收站' : '我的模型';
        const detailedMessage = `文件"${sanitizedFileName}"已存在于【${location}】中，已跳过上传。${isInTrash ? '请先永久删除回收站中的文件，再重新上传。' : ''}`;
        
        Logger.operation('FILE_UPLOAD_SKIP', userId, {
          filename: sanitizedFileName,
          reason: 'already_exists',
          existingAssetId: existingAsset.id,
          location: location
        });
        
        return res.json({ 
          success: true, 
          alreadyExists: true,  // 标记为已存在
          message: detailedMessage,
          filename: sanitizedFileName,
          existingAssetId: existingAsset.id,
          existingOssKey: existingAsset.ossKey,
          location: location,
          isInTrash: isInTrash
        });
      }
      
      // 对于贴图文件，如果已存在，删除旧记录以便更新
      if (isTextureFile) {
        const existingTexture = await existsByName(userId, sanitizedFileName);
        if (existingTexture) {
          console.log(`[UPLOAD] 贴图文件已存在，将更新: ${sanitizedFileName} (id: ${existingTexture.id})`);
          // 删除旧的 MinIO 文件（如果存在）
          if (existingTexture.ossKey) {
            try {
              await minioService.remove(existingTexture.ossKey);
              console.log(`[UPLOAD] 已删除旧贴图文件: ${existingTexture.ossKey}`);
            } catch (removeError) {
              console.warn(`[UPLOAD] 删除旧贴图文件失败: ${existingTexture.ossKey}`, removeError.message);
            }
          }
          // 删除数据库中的旧记录
          await deleteByIds([existingTexture.id]);
          console.log(`[UPLOAD] 已删除旧贴图记录: ${existingTexture.id}`);
        }
      }
      
      // 获取用户手机号（用于文件夹命名）
      const userPhone = req.user && req.user.phone ? req.user.phone : null;
      
      // 验证文件头（防止文件类型伪造）
      const { validateFileMimeType } = require('../utils/security');
      const fileName = sanitizedFileName.toLowerCase();
      let expectedMime = req.file.mimetype;
      
      // 根据文件扩展名确定期望的MIME类型
      if (fileName.endsWith('.jpg') || fileName.endsWith('.jpeg')) {
        expectedMime = 'image/jpeg';
      } else if (fileName.endsWith('.png')) {
        expectedMime = 'image/png';
      } else if (fileName.endsWith('.gif')) {
        expectedMime = 'image/gif';
      } else if (fileName.endsWith('.webp')) {
        expectedMime = 'image/webp';
      } else if (fileName.endsWith('.mp4')) {
        expectedMime = 'video/mp4';
      } else if (fileName.endsWith('.webm')) {
        expectedMime = 'video/webm';
      } else if (fileName.endsWith('.mp3')) {
        expectedMime = 'audio/mpeg';
      } else if (fileName.endsWith('.wav')) {
        expectedMime = 'audio/wav';
      }
      
      // 对于图片、视频、音频文件，验证文件头
      if (expectedMime && (expectedMime.startsWith('image/') || expectedMime.startsWith('video/') || expectedMime.startsWith('audio/'))) {
        if (!validateFileMimeType(req.file.buffer, expectedMime)) {
          return res.status(400).json({ 
            error: '文件类型验证失败：文件内容与扩展名不匹配，可能存在安全风险',
            code: 'INVALID_FILE_TYPE'
          });
        }
      }
      
      // 所有文件直接上传到用户目录，不创建子文件夹
      // OBJ 和贴图通过文件名关联（如 boy.obj 和 boy_d.jpg）
      const result = await storageService.uploadFile(
        userId,
        req.file.buffer,
        sanitizedFileName,
        req.file.mimetype,
        userPhone
      );
      // 记录到数据库
      const detectType = (name) => {
        const n = name.toLowerCase();
        if (n.endsWith('.mview')) return 'mview';
        if (n.endsWith('.ply')) return 'ply';
        if (n.endsWith('.obj')) return 'obj';
        if (n.match(/\.(jpg|jpeg|png|webp|gif)$/)) return 'image';
        if (n.match(/\.(mp4|webm|mov|m4v)$/)) return 'video';
        if (n.match(/\.(mp3|wav|ogg|m4a|aac)$/)) return 'audio';
        return 'file';
      };
      const fileType = detectType(sanitizedFileName);
      
      // 检查是否为订单结果资产上传
      const orderNo = req.body.orderNo || null;
      const isOrderSource = orderNo ? 2 : 0; // 如果有orderNo，设置为待接收状态(2)
      
      // 修复问题1：如果是图片文件，自动生成缩略图
      // 参考V2.10.18版本：从oss_key提取真实文件名（包含timestamp），确保缩略图与主文件名称一致
      let thumbnailUrl = null;
      if (fileType === 'image' && req.file.buffer) {
        try {
          const sharp = require('sharp');
          const minioService = require('../services/minio.service');
          const { updateAsset } = require('../models/asset');
          
          // 使用 sharp 生成缩略图（320x180，16:9比例）
          const thumbnailBuffer = await sharp(req.file.buffer)
            .resize(320, 180, {
              fit: 'cover',
              position: 'center'
            })
            .jpeg({ 
              quality: 85,
              mozjpeg: true
            })
            .toBuffer();
          
          // 修复：从oss_key提取真实文件名（包含timestamp），确保缩略图与主文件名称一致
          // 格式：uploads/{phone}/timestamp-filename.ext -> timestamp-filename.ext
          let thumbnailFileName;
          if (result.ossKey) {
            const ossKeyParts = result.ossKey.split('/');
            const realFileName = ossKeyParts[ossKeyParts.length - 1];
            // 替换扩展名为.jpg
            const baseName = path.parse(realFileName).name;
            thumbnailFileName = `${baseName}.jpg`;
            Logger.info('Extracted thumbnail filename from oss_key', {
              ossKey: result.ossKey,
              realFileName,
              thumbnailFileName
            });
          } else {
            // Fallback: 使用sanitizedFileName（如果oss_key不存在）
            const baseName = path.parse(sanitizedFileName).name;
            thumbnailFileName = `${baseName}.jpg`;
            Logger.warn('Using sanitizedFileName for thumbnail (oss_key not available)', {
              sanitizedFileName,
              thumbnailFileName
            });
          }
          
          // 上传缩略图到MinIO
          if (storageService.isMinioEnabled()) {
            const thumbnailResult = await minioService.uploadThumbnail(
              thumbnailBuffer,
              thumbnailFileName,
              'image/jpeg',
              userPhone
            );
            thumbnailUrl = thumbnailResult.ossKey;
            Logger.info('Auto-generated thumbnail for uploaded image', {
              assetId: null, // 尚未创建
              fileName: sanitizedFileName,
              ossKey: result.ossKey,
              thumbnailFileName,
              thumbnailUrl
            });
          } else {
            // 本地模式：保存到本地thumbnails目录
            const thumbnailDir = userPhone 
              ? path.join(__dirname, '../thumbnails', sanitizeFilename(userPhone))
              : path.join(__dirname, '../thumbnails');
            
            if (!fs.existsSync(thumbnailDir)) {
              fs.mkdirSync(thumbnailDir, { recursive: true });
            }
            
            const thumbnailPath = path.join(thumbnailDir, thumbnailFileName);
            await fs.promises.writeFile(thumbnailPath, thumbnailBuffer);
            thumbnailUrl = userPhone 
              ? `/thumbnails/${sanitizeFilename(userPhone)}/${thumbnailFileName}`
              : `/thumbnails/${thumbnailFileName}`;
            
            Logger.info('Auto-generated thumbnail for uploaded image (local)', {
              assetId: null,
              fileName: sanitizedFileName,
              ossKey: result.ossKey,
              thumbnailFileName,
              thumbnailUrl
            });
          }
        } catch (thumbnailError) {
          // 缩略图生成失败不影响文件上传，只记录警告
          Logger.warn('Failed to auto-generate thumbnail for uploaded image', {
            fileName: sanitizedFileName,
            error: thumbnailError.message
          });
        }
      }
      
      const assetId = await createAsset({
        userId,
        name: sanitizedFileName, // 使用清理后的文件名，与前端保持一致
        type: fileType,
        size: req.file.size,
        ossKey: result.ossKey,
        thumbnailUrl: thumbnailUrl, // 修复问题1：使用自动生成的缩略图URL
        orderNo: orderNo,
        isOrderSource: isOrderSource
      });
      
      // 修复问题19：更新用户存储使用量
      try {
        const { updateStorageUsed } = require('../models/user');
        await updateStorageUsed(userId, req.file.size);
        Logger.info('Updated user storage used', { 
          userId, 
          fileSize: req.file.size, 
          assetId 
        });
      } catch (storageError) {
        // 如果更新存储使用量失败，记录警告但不影响上传
        Logger.warn('Failed to update storage used', { 
          userId, 
          fileSize: req.file.size, 
          error: storageError.message 
        });
      }
      
      // 调试日志：OBJ 文件上传
      if (fileType === 'obj') {
        console.log(`[UPLOAD] ✅ OBJ 文件已保存到数据库: ${sanitizedFileName} (id: ${assetId}, type: ${fileType}, ossKey: ${result.ossKey})`);
      }
      
      Logger.operation('FILE_UPLOAD', userId, {
        filename: sanitizedFileName,
        originalName: req.file.originalname,
        type: fileType,
        size: req.file.size,
        ossKey: result.ossKey,
        assetId: assetId
      });
      
      // 自动完成任务：每日上传任务
      try {
        const { completeTaskByKey } = require('../models/tasks');
        await completeTaskByKey(userId, 'daily_upload', 1).catch(err => {
          Logger.warn('Failed to complete daily_upload task', { userId, error: err.message });
        });
      } catch (taskError) {
        // 任务系统可能还没初始化，忽略错误
        Logger.warn('Task system not available', { error: taskError.message });
      }
      
      // 自动完成任务：首次上传任务（新用户）
      let taskCompleted = null;
      try {
        const { getPointsBalance } = require('../models/points');
        const balance = await getPointsBalance(userId);
        // 如果积分余额是100（注册奖励），说明是新用户，完成首次上传任务
        if (balance === 100) {
          const { completeTaskByKey } = require('../models/tasks');
          const taskResult = await completeTaskByKey(userId, 'newbie_upload', 1).catch(err => {
            Logger.warn('Failed to complete newbie_upload task', { userId, error: err.message });
            return null;
          });
          if (taskResult && taskResult.success && taskResult.task) {
            taskCompleted = {
              key: 'newbie_upload',
              name: taskResult.task.task_name || '首次上传',
              points: taskResult.points || 50
            };
          }
        }
      } catch (taskError) {
        Logger.warn('Task system not available for newbie task', { error: taskError.message });
      }
      
      // 清除所有相关缓存，确保新文件立即显示
      clearCache(`assets:user:${userId}`);
      const responseData = { 
        success: true, 
        message: '已上传到 MinIO', 
        url: result.url, 
        ossKey: result.ossKey, 
        filename: sanitizedFileName, // 返回清理后的文件名，与数据库保持一致
        type: fileType, // 返回文件类型，便于前端处理
        size: req.file.size,
        assetId: assetId // 返回资产ID
      };
      if (taskCompleted) {
        responseData.taskCompleted = taskCompleted;
      }
      return res.json(responseData);
    }

    // 磁盘路径（保持原本行为）
    return res.json({ 
      success: true, 
      message: '文件上传成功',
      filename: req.file.originalname,
      size: req.file.size
    });
  } catch (error) {
    Logger.error('Upload error', { error: error.message, stack: error.stack });
    res.status(500).json({ error: error.message || '文件上传失败' });
  }
});

// ==================== 预签名URL ====================

// 获取预签名URL
router.get('/presign', optionalAuth, async (req, res) => {
  try {
    const { validateOssKey } = require('../middleware/validation');
    // 验证ossKey参数
    if (!req.query.ossKey) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '缺少 ossKey'));
    }
    const ossKey = req.query.ossKey;
    const url = await minioService.presignedGet(ossKey, 3600);
    res.json({ url });
  } catch (e) {
    res.status(404).json(createError(ERROR_CODES.FILE_NOT_FOUND, '对象不存在或无法生成链接'));
  }
});

// ==================== 资产接收 ====================

// 接收订单结果资产
router.post('/assets/:assetId/receive', requireAuth, async (req, res) => {
  try {
    const { assetId } = req.params;
    const userId = req.user.id;
    const pool = getPool();
    
    // 检查资产是否存在且属于该用户
    const [assets] = await pool.execute(
      'SELECT id, user_id, order_no, is_order_source, name FROM assets WHERE id = ?',
      [assetId]
    );
    
    if (assets.length === 0) {
      return res.status(404).json(createError(ERROR_CODES.NOT_FOUND, '资产不存在'));
    }
    
    const asset = assets[0];
    
    // 验证权限
    if (asset.user_id !== userId) {
      return res.status(403).json(createError(ERROR_CODES.FORBIDDEN, '无权接收此资产'));
    }
    
    // 检查是否为待接收状态
    if (asset.is_order_source !== 2) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '该资产不需要接收'));
    }
    
    // 将资产状态改为已接收（is_order_source = 0）
    await pool.execute(
      'UPDATE assets SET is_order_source = 0 WHERE id = ?',
      [assetId]
    );
    
    // 清除用户资产缓存，确保前端能获取最新数据
    clearCache(`assets:user:${userId}`);
    
    Logger.operation('ASSET_RECEIVED', userId, { assetId, orderNo: asset.order_no });
    
    res.json({
      success: true,
      message: '资产接收成功',
      asset: {
        id: asset.id,
        name: asset.name,
        orderNo: asset.order_no
      }
    });
  } catch (error) {
    Logger.error('Receive asset error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, error.message || '接收资产失败'));
  }
});

// 用户隐藏案例资产（不再显示，持久化到服务器）
router.post('/assets/:id/dismiss-case', requireAuth, validateId, async (req, res) => {
  try {
    const assetId = Number(req.params.id);
    const userId = req.user.id;
    if (!(await isCaseAsset(assetId))) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_PARAMS, '该资产不是案例资产'));
    }
    await dismissCaseAssetForUser(userId, assetId);
    clearCache(`assets:user:${userId}`);
    return res.json({ success: true, message: '已从列表移除，以后不再显示' });
  } catch (error) {
    Logger.error('Dismiss case asset error', { error: error.message });
    return res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, error.message || '操作失败'));
  }
});

// ==================== 资产列表 ====================

// 列出云端（MinIO/OSS）资产（优化：添加缓存）
// 获取云端资产列表（支持可选认证：如果已登录则只返回该用户的数据，否则返回空数据）
router.get('/assets', optionalAuth, async (req, res) => {
  try {
    // 数据隔离修复：如果用户未登录，返回空数据而不是本地用户数据
    if (!req.user || (req.user.id === undefined || req.user.id === null)) {
      Logger.warn('Assets API called without authentication', { 
        ip: req.ip, 
        hasToken: !!extractToken(req),
        userAgent: req.get('user-agent')
      });
      return res.json({ assets: [], folders: [] });
    }
    
    const userId = req.user.id;
    Logger.info('Assets API called', { 
      userId: userId, 
      userPhone: req.user.phone,
      hasToken: !!extractToken(req)
    });
    
    // 缓存键应该包含用户ID，确保不同用户的数据隔离
    const cacheKey = `assets:user:${userId}`;
    const cached = getCache(cacheKey);
    if (cached) {
      return res.json(cached);
    }

    let rows = await listAssetsByUser(userId);
    const userAssetIds = new Set(rows.map(r => r.id));
    // 系统分配的案例对所有用户可见（无论注册多久、是否有资产）
    // 🔒 数据隔离：仅展示系统账号(user_id=0)的案例，避免显示其他用户的私有资产
    const dismissedCaseIds = new Set(await listDismissedCaseAssetIds(userId));
    const caseIds = await listCaseAssetIds();
    let hasCaseAssets = false;
    if (caseIds.length > 0) {
      const caseRows = [];
      for (const id of caseIds) {
        if (userAssetIds.has(id)) continue; // 用户已有该资产则跳过，避免重复
        if (dismissedCaseIds.has(id)) continue; // 用户已隐藏该案例，不再显示
        const a = await getAssetById(id);
        if (!a) continue;
        if (Number(a.userId) !== 0) {
          Logger.warn('Case asset skipped (not system-owned)', { assetId: id, assetName: a.name, ownerUserId: a.userId });
          continue;
        }
        caseRows.push({
          id: a.id,
          name: a.name,
          type: a.type,
          size: a.size,
          ossKey: a.ossKey || a.oss_key,
          thumbnailUrl: a.thumbnailUrl,
          localMissing: a.localMissing,
          processingStatus: a.processingStatus,
          processingSource: a.processingSource,
          processingNotes: a.processingNotes,
          processingUpdatedAt: a.processingUpdatedAt,
          processedAt: a.processedAt,
          bgColor: a.bgColor,
          cameraView: a.cameraView,
          compositionData: a.compositionData,
          orderNo: null,
          isOrderSource: 0,
          createdAt: a.createdAt,
          _isCase: true
        });
      }
      rows.forEach(r => { r._isCase = false; });
      rows = [...rows, ...caseRows];
      hasCaseAssets = caseRows.length > 0;
    }
    
    // 调试日志：检查 OBJ 文件
    const objFiles = rows.filter(r => r.name && r.name.toLowerCase().endsWith('.obj'));
    if (objFiles.length > 0) {
      console.log(`[API/Assets] 📋 从数据库查询到 ${objFiles.length} 个 OBJ 文件:`, objFiles.map(f => ({ id: f.id, name: f.name, type: f.type })));
    }
    
    // 批量查询分享状态（提高效率）
    const assetIds = rows.map(r => r.id);
    const shareStatusMap = new Map(); // assetId -> { hasPublicShare: boolean, hasFriendShare: boolean }
    
    if (assetIds.length > 0 && (userId !== null && userId !== undefined)) {
      const pool = getPool();
      try {
        // 查询公开链接分享
        const placeholders = assetIds.map(() => '?').join(',');
        const [publicShares] = await pool.execute(`
          SELECT DISTINCT asset_id FROM shares 
          WHERE asset_id IN (${placeholders}) AND user_id = ? AND status = 1
        `, [...assetIds, userId]);
        
        publicShares.forEach(share => {
          if (!shareStatusMap.has(share.asset_id)) {
            shareStatusMap.set(share.asset_id, { hasPublicShare: false, hasFriendShare: false });
          }
          shareStatusMap.get(share.asset_id).hasPublicShare = true;
        });
        
        // 查询好友分享
        const [friendShares] = await pool.execute(`
          SELECT DISTINCT asset_id FROM friend_shares 
          WHERE asset_id IN (${placeholders}) AND user_id = ? AND status != 2
        `, [...assetIds, userId]);
        
        friendShares.forEach(share => {
          if (!shareStatusMap.has(share.asset_id)) {
            shareStatusMap.set(share.asset_id, { hasPublicShare: false, hasFriendShare: false });
          }
          shareStatusMap.get(share.asset_id).hasFriendShare = true;
        });
      } catch (shareQueryError) {
        Logger.warn('Failed to query share status', { error: shareQueryError.message });
        // 如果查询失败，继续执行，只是不显示分享标记
      }
    }
    
    // 返回前端可直接用的结构，过滤掉 .keep 占位符文件和缩略图文件
    const mapped = await Promise.all(
      rows
        .filter(r => {
          // 过滤掉 .keep 文件
          if (r.name === '.keep' || (r.ossKey && r.ossKey.endsWith('/.keep'))) return false;
          // 过滤掉缩略图文件（在 thumbnails/ 前缀下的文件）
          if (r.ossKey && r.ossKey.startsWith('thumbnails/')) return false;
          // 过滤掉以 _scr.jpg 结尾的缩略图文件（即使不在 thumbnails/ 前缀下）
          if (r.name && r.name.endsWith('_scr.jpg')) return false;
          // 过滤掉头像文件（在 avatars/ 前缀下的文件）
          if (r.ossKey && r.ossKey.startsWith('avatars/')) return false;
          // 过滤掉文件名为 avatar.jpg 的文件（无论路径）
          if (r.name === 'avatar.jpg') return false;
          
          // 过滤掉 OBJ 模型的贴图文件（根据 ModelView 命名规范）
          // 不依赖文件类型，直接根据文件名判断
          if (r.name) {
            const fileName = r.name.toLowerCase();
            
            // 首先确保 OBJ 文件不被过滤（必须在贴图检查之前）
            if (fileName.endsWith('.obj')) {
              console.log(`[API/Assets] ✅ 保留 OBJ 文件: ${r.name} (类型: ${r.type}, id: ${r.id})`);
              return true; // OBJ 文件直接返回 true，不进行后续检查
            }
            
            // 过滤掉 MTL 材质文件（OBJ 的材质文件）
            if (fileName.endsWith('.mtl')) {
              console.log(`[API/Assets] 过滤 MTL 文件: ${r.name}`);
              return false;
            }
            
            // 检查是否是贴图文件（根据命名规范，不依赖类型）
            // 注意：只检查图片类型的文件，避免误判其他文件
            if (r.type === 'image') {
              const textureSuffixes = [
                '_d', '_n', '_s', '_r', '_m', '_ao', '_e', '_h',
                '_diffuse', '_normal', '_specular', '_roughness', 
                '_metallic', '_metalness', '_ambient', '_occlusion', 
                '_emissive', '_height', '_displacement', '_bump',
                'base_color', 'basecolor'
              ];
              
              // 获取文件名（不含扩展名）
              const lastDotIndex = fileName.lastIndexOf('.');
              if (lastDotIndex > 0) {
                const nameWithoutExt = fileName.substring(0, lastDotIndex);
                
                // 检查是否以贴图后缀结尾
                const isTexture = textureSuffixes.some(suffix => 
                  nameWithoutExt.endsWith(suffix.toLowerCase())
                );
                
                if (isTexture) {
                  // 这是贴图文件，过滤掉
                  console.log(`[API/Assets] 过滤贴图文件: ${r.name} (类型: ${r.type})`);
                  return false;
                }
              }
            }
          }
          
          // 调试日志：所有通过过滤的文件
          if (r.name && r.name.toLowerCase().endsWith('.obj')) {
            console.log(`[API/Assets] ✅ OBJ 文件通过过滤: ${r.name} (id: ${r.id}, type: ${r.type})`);
          }
          
          return true;
        })
        .map(async r => {
          let thumbnailUrl = r.thumbnailUrl || null;
          
          // 如果缩略图路径是 MinIO 路径（不以 / 开头），转换为本地路径
          // 格式一致：thumbnails/{phone}/{filename}_scr.jpg
          if (thumbnailUrl && !thumbnailUrl.startsWith('/') && thumbnailUrl.startsWith('thumbnails/')) {
            // 直接转换为本地路径（格式一致：/thumbnails/{phone}/{filename}_scr.jpg）
            thumbnailUrl = `/${thumbnailUrl}`;
            console.log(`[API/Assets] ✅ Converted MinIO path "${r.thumbnailUrl}" to local path: "${thumbnailUrl}" for file: ${r.name}`);
          } else if (thumbnailUrl && !thumbnailUrl.startsWith('/') && storageService.isMinioEnabled()) {
            // 对于其他 MinIO 路径，尝试生成 presigned URL
            try {
              const presignedUrl = await minioService.presignedGet(thumbnailUrl, 3600);
              thumbnailUrl = presignedUrl;
              console.log(`[API/Assets] Converted thumbnail ${r.thumbnailUrl} to presigned URL`);
            } catch (presignError) {
              // 如果生成 presigned URL 失败，尝试 fallback 到本地路径
              console.error(`[API/Assets] Failed to generate presigned URL for ${r.thumbnailUrl}:`, presignError);
              if (thumbnailUrl.startsWith('thumbnails/')) {
                const localPath = `/${thumbnailUrl}`;
                console.log(`[API/Assets] Falling back to local path: ${localPath}`);
                thumbnailUrl = localPath;
              } else {
                thumbnailUrl = null;
              }
            }
          }
          
          // 解析 camera_view JSON 字符串
          let cameraView = null;
          if (r.cameraView) {
            try {
              cameraView = typeof r.cameraView === 'string' ? JSON.parse(r.cameraView) : r.cameraView;
            } catch (e) {
              console.warn('Failed to parse camera_view for asset:', r.id, e);
              cameraView = null;
            }
          }
          
          // 解析 composition_data JSON 字符串
          let compositionData = null;
          if (r.compositionData) {
            try {
              compositionData = typeof r.compositionData === 'string' ? JSON.parse(r.compositionData) : r.compositionData;
            } catch (e) {
              console.warn('Failed to parse composition_data for asset:', r.id, e);
              compositionData = null;
            }
          }
          
          // 获取分享状态
          const shareStatus = shareStatusMap.get(r.id) || { hasPublicShare: false, hasFriendShare: false };
          
          // 参考V2.10.18版本：统一使用 /api/assets/:id/thumbnail 端点
          // 这样即使没有缩略图，也会返回占位符，而不是null
          // 前端统一使用这个端点，确保所有资产都能正确显示缩略图或占位符
          const finalThumbnailUrl = r.id ? `/api/assets/${r.id}/thumbnail` : (thumbnailUrl || null);
          
          return {
            id: r.id,
            name: r.name,
            type: r.type,
            size: r.size,
            ossKey: r.ossKey,
            thumbnailUrl: finalThumbnailUrl, // 统一使用API端点
            bgColor: r.bgColor || null,
            cameraView: cameraView,
            compositionData: compositionData, // 组合数据（仅用于composition类型）
            isShared: shareStatus.hasPublicShare || shareStatus.hasFriendShare, // 是否已分享
            hasPublicShare: shareStatus.hasPublicShare, // 是否有公开链接分享
            hasFriendShare: shareStatus.hasFriendShare, // 是否有好友分享
            orderNo: r.orderNo || null, // 关联订单号
            isOrderSource: r.isOrderSource || 0, // 订单资产状态：0=已接收, 1=订单源素材, 2=待接收
            isCase: !!r._isCase // 是否为系统分配的示例案例（所有用户可见）
          };
        })
    );

    // 从当前用户的资产中提取文件夹列表（确保用户隔离）
    const folders = new Set();
    const userPhone = getUserPhone(req);
    
    mapped.forEach(r => {
      if (r.ossKey && !r.ossKey.startsWith('uploads/.trash/')) {
        // 从ossKey中提取文件夹名，考虑用户手机号路径
        // 格式：uploads/{phone}/{folderName}/file 或 uploads/{phone}/file
        // 组合类型：uploads/{phone}/{folderName}/composition_xxx 或 composition_xxx
        const folderName = extractFolderNameFromOssKey(r.ossKey, userPhone);
        if (folderName) {
          // 排除 .trash 文件夹和用户手机号文件夹本身
          if (folderName !== '.trash' && folderName !== userPhone && folderName !== 'composition') {
            folders.add(folderName);
          }
        }
      }
    });
    
    // 从数据库中获取用户创建的空文件夹（确保用户能看到自己创建的空文件夹）
    try {
      const userFolders = await listFoldersByUser(userId);
      userFolders.forEach(folderName => {
        if (folderName !== '.trash') {
          folders.add(folderName);
        }
      });
    } catch (dbError) {
      console.warn('Failed to load user folders from database:', dbError.message);
      // 如果数据库查询失败，继续使用从资产中提取的文件夹列表
    }

    const result = { 
      assets: mapped,
      folders: Array.from(folders) // 返回文件夹列表，即使文件夹是空的
    };
    
    // 调试：检查是否有待接收资产
    const pendingAssets = mapped.filter(a => a.isOrderSource === 2);
    if (pendingAssets.length > 0) {
      Logger.info('API返回待接收资产', { 
        userId, 
        count: pendingAssets.length,
        assets: pendingAssets.map(a => ({ id: a.id, name: a.name, orderNo: a.orderNo }))
      });
    }
    
    // 含案例资产时不缓存，避免用户隐藏案例后仍返回旧缓存
    if (!hasCaseAssets) {
      setCache(cacheKey, result, 30000); // 30秒缓存
    }
    res.json(result);
  } catch (e) {
    Logger.error('List assets error', { error: e.message, stack: e.stack, userId: req.user?.id });
    res.status(500).json({ error: '获取资产失败' });
  }
});

// 检查资产是否已经生成过模型
router.get('/assets/:assetId/generated-models', requireAuth, async (req, res) => {
  try {
    const { assetId } = req.params;
    const userId = req.user.id;
    const pool = getPool();
    
    // 验证资产是否属于该用户
    const [assets] = await pool.execute(
      'SELECT id, name, user_id FROM assets WHERE id = ?',
      [assetId]
    );
    
    if (assets.length === 0) {
      return res.status(404).json(createError(ERROR_CODES.NOT_FOUND, '资产不存在'));
    }
    
    if (assets[0].user_id !== userId) {
      return res.status(403).json(createError(ERROR_CODES.FORBIDDEN, '无权访问该资产'));
    }
    
    // 查询该资产相关的生成模型订单
    const [orders] = await pool.execute(`
      SELECT 
        order_no, 
        product_type, 
        status, 
        created_at,
        result_asset_id
      FROM orders 
      WHERE user_id = ? 
        AND product_id = ? 
        AND product_type IN ('single_image_model', 'multi_image_video_model')
      ORDER BY created_at DESC
    `, [userId, assetId]);
    
    // 订单状态转文本
    const getOrderStatusText = (status) => {
      const statusMap = {
        0: '待支付',
        1: '处理中',
        2: '已完成',
        3: '已取消'
      };
      return statusMap[status] || '未知';
    };
    
    res.json({
      success: true,
      assetId: parseInt(assetId),
      assetName: assets[0].name,
      hasOrders: orders.length > 0,
      orders: orders.map(o => ({
        orderNo: o.order_no,
        productType: o.product_type,
        status: o.status,
        statusText: getOrderStatusText(o.status),
        createdAt: o.created_at,
        resultAssetId: o.result_asset_id
      }))
    });
  } catch (error) {
    Logger.error('Check asset generated models error', { error: error.message });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '查询失败'));
  }
});

// ==================== 资产缩略图 ====================

// 获取资产缩略图
router.get('/assets/:id/thumbnail', optionalAuth, async (req, res) => {
  try {
    const rawId = req.params.id;
    const assetId = Number(rawId);
    
    Logger.info('Thumbnail request', { 
      rawId, 
      assetId, 
      isNaN: isNaN(assetId),
      hasUser: !!req.user,
      userRole: req.user?.role,
      referer: req.get('referer')
    });
    
    // 生成默认占位符SVG的函数（提前定义，供所有错误处理使用）
    const generatePlaceholderSVG = (width = 200, height = 200) => {
      return `<?xml version="1.0" encoding="UTF-8"?>
<svg width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <linearGradient id="grad" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" style="stop-color:#e0e7ff;stop-opacity:1" />
      <stop offset="100%" style="stop-color:#ddd6fe;stop-opacity:1" />
    </linearGradient>
  </defs>
  <rect width="100%" height="100%" fill="url(#grad)"/>
  <text x="50%" y="50%" font-family="Arial, sans-serif" font-size="24" fill="#667eea" text-anchor="middle" dominant-baseline="middle" font-weight="bold">3D</text>
</svg>`;
    };
    
    if (!assetId || isNaN(assetId)) {
      // 修复：返回占位符图片而不是JSON，避免被当作JavaScript执行
      Logger.warn('Invalid asset ID for thumbnail, returning placeholder', { rawId, assetId });
      res.setHeader('Content-Type', 'image/svg+xml');
      res.setHeader('Cache-Control', 'public, max-age=3600');
      return res.status(200).send(generatePlaceholderSVG());
    }
    
    // 获取资产信息
    const asset = await getAssetById(assetId);
    
    if (!asset) {
      // 修复：返回占位符图片而不是JSON，避免被当作JavaScript执行
      Logger.warn('Asset not found for thumbnail, returning placeholder', { assetId });
      res.setHeader('Content-Type', 'image/svg+xml');
      res.setHeader('Cache-Control', 'public, max-age=3600');
      return res.status(200).send(generatePlaceholderSVG());
    }
    
    // 验证权限：检查是否是资产所有者、管理员或好友分享
    // 🔒 数据隔离：只使用 req.user，不使用 getCurrentUserId（避免fallback）
    const userId = (req.user?.id !== undefined && req.user?.id !== null) ? req.user.id : null;
    
    // 确保类型一致（都转换为Number）— 注意 userId=0 是合法的系统账号
    const isOwner = (userId !== null) && Number(asset.userId) === Number(userId);
    const isAdmin = req.user && req.user.role === 1; // 管理员判断不依赖userId
    
    // 详细日志
    Logger.info('Thumbnail access check', { 
      assetId, 
      assetName: asset.name,
      assetOwner: asset.userId, 
      currentUser: userId, 
      isOwner, 
      isAdmin,
      hasUser: !!req.user,
      userRole: req.user?.role,
      hasToken: !!extractToken(req)
    });
    
    // 管理员可以查看任何资产的缩略图（用于管理员查看模式）
    if (isAdmin) {
      Logger.info('Thumbnail access granted: admin', { assetId, adminUserId: userId || req.user?.id });
    } else if (isOwner) {
      // 资产所有者可以查看自己的资产缩略图
      Logger.info('Thumbnail access granted: owner', { assetId, userId });
    } else if (userId === null && !req.user) {
      // 既没有userId也没有req.user，完全未登录
      // 修复：返回占位符图片而不是JSON，避免被当作JavaScript执行
      Logger.warn('Thumbnail access denied: no user, returning placeholder', { assetId });
      res.setHeader('Content-Type', 'image/svg+xml');
      res.setHeader('Cache-Control', 'public, max-age=3600');
      return res.status(200).send(generatePlaceholderSVG());
    } else if (userId === null) {
      // 有req.user但没有userId（可能是optionalAuth返回的null user）
      // 修复：返回占位符图片而不是JSON，避免被当作JavaScript执行
      Logger.warn('Thumbnail access denied: user without id, returning placeholder', { assetId, hasUser: !!req.user });
      res.setHeader('Content-Type', 'image/svg+xml');
      res.setHeader('Cache-Control', 'public, max-age=3600');
      return res.status(200).send(generatePlaceholderSVG());
    } else {
      // 如果不是所有者，检查权限：默认案例文件允许任意登录用户查看
      const caseAllowed = await isCaseAsset(assetId);
      if (caseAllowed) {
        Logger.info('Thumbnail access granted: case asset', { assetId, userId });
      } else {
        // 先检查是否是好友关系（好友之间可以互相查看）
        const friendship = await findFriendship(userId, asset.userId);
        
        Logger.info('Friendship check', { 
          userId, 
          assetOwner: asset.userId, 
          hasFriendship: !!friendship 
        });
        
        if (!friendship) {
          // 如果不是好友，检查是否有有效的分享记录（包括聊天中的分享）
          // 分享记录：user_id = 资产所有者（分享者），friend_id = 当前用户（接收者）
          const pool = getPool();
          const [shareRows] = await pool.execute(`
            SELECT id, user_id, friend_id, asset_id, status FROM friend_shares 
            WHERE asset_id = ? AND user_id = ? AND friend_id = ? AND status != 2
            LIMIT 1
          `, [assetId, asset.userId, userId]);
          
          Logger.info('Share record check', { 
            assetId,
            shareOwner: asset.userId,
            shareReceiver: userId,
            shareCount: shareRows.length,
            shareRecords: shareRows
          });
          
          if (shareRows.length === 0) {
            // 修复：返回占位符图片而不是JSON，避免被当作JavaScript执行
            Logger.warn('Thumbnail access denied: no friendship or share, returning placeholder', { 
              assetId, 
              userId, 
              assetOwner: asset.userId 
            });
            res.setHeader('Content-Type', 'image/svg+xml');
            res.setHeader('Cache-Control', 'public, max-age=3600');
            return res.status(200).send(generatePlaceholderSVG());
          }
          Logger.info('Thumbnail access granted: share record found', { assetId, userId, shareId: shareRows[0].id });
        } else {
          Logger.info('Thumbnail access granted: friendship', { assetId, userId });
        }
      }
    }
    
    let thumbnailUrl = asset.thumbnailUrl;
    const ossKey = asset.ossKey || asset.oss_key || null;
    const assetName = (asset.name || '').toLowerCase();
    const assetType = asset.type || '';
    const isImageAsset = /\.(jpg|jpeg|png|gif|webp|bmp)$/i.test(assetName) || /^image\//i.test(assetType);
    
    // 2D 图片无缩略图时：用主文件（ossKey）作为缩略图，避免只显示占位
    if (!thumbnailUrl && isImageAsset && ossKey) {
      thumbnailUrl = ossKey;
      Logger.info('Asset thumbnail: using main file for image asset (no thumbnail)', { assetId, ossKey: ossKey.substring(0, 50) });
    }
    
    // 如果没有缩略图，返回默认占位符
    if (!thumbnailUrl) {
      Logger.info('Thumbnail not found, returning placeholder', { assetId, assetName: asset.name });
      res.setHeader('Content-Type', 'image/svg+xml');
      res.setHeader('Cache-Control', 'public, max-age=3600');
      return res.send(generatePlaceholderSVG());
    }
    
    Logger.info('Asset thumbnail request', { 
      assetId, 
      userId, 
      thumbnailUrl: thumbnailUrl ? thumbnailUrl.substring(0, 60) : 'null', 
      ossKey: ossKey ? ossKey.substring(0, 60) : 'null',
      assetName,
      assetType,
      isImageAsset,
      isMinioEnabled: storageService.isMinioEnabled() 
    });
    
    // 从MinIO获取缩略图（或图片主文件）
    if (storageService.isMinioEnabled() && !thumbnailUrl.startsWith('http')) {
      const Minio = require('minio');
      const minioClient = new Minio.Client({
        endPoint: process.env.MINIO_ENDPOINT || 'localhost',
        port: parseInt(process.env.MINIO_PORT || '9000', 10),
        useSSL: String(process.env.MINIO_USE_SSL || 'false') === 'true',
        accessKey: process.env.MINIO_ACCESS_KEY || 'minioadmin',
        secretKey: process.env.MINIO_SECRET_KEY || 'minioadmin'
      });
      const bucketName = process.env.MINIO_BUCKET || '3d-album-files';
      try {
        const stat = await minioClient.statObject(bucketName, thumbnailUrl);
        res.setHeader('Content-Type', stat.metaData['content-type'] || 'image/jpeg');
        res.setHeader('Content-Length', stat.size);
        res.setHeader('Cache-Control', 'public, max-age=3600');
        res.setHeader('Access-Control-Allow-Origin', '*');
        
        const stream = await minioClient.getObject(bucketName, thumbnailUrl);
        stream.pipe(res);
      } catch (minioError) {
        // 对于 2D 图片类资产：缩略图加载失败时，尝试用主文件作为回退
        if (isImageAsset && ossKey && ossKey !== thumbnailUrl) {
          try {
            const stat = await minioClient.statObject(bucketName, ossKey);
            res.setHeader('Content-Type', stat.metaData['content-type'] || 'image/jpeg');
            res.setHeader('Content-Length', stat.size);
            res.setHeader('Cache-Control', 'public, max-age=3600');
            res.setHeader('Access-Control-Allow-Origin', '*');
            const stream = await minioClient.getObject(bucketName, ossKey);
            stream.pipe(res);
            Logger.info('Asset thumbnail: using main file as fallback (MinIO)', { assetId, ossKey: ossKey.substring(0, 50) });
            return;
          } catch (fallbackErr) {
            Logger.warn('Asset thumbnail fallback to main file failed', { assetId, ossKey: ossKey.substring(0, 50), error: fallbackErr.message });
          }
        }
        Logger.warn('Failed to get thumbnail from MinIO, returning placeholder', { 
          assetId, 
          thumbnailUrl: thumbnailUrl.substring(0, 60), 
          error: minioError.message 
        });
        // MinIO访问失败时，返回占位符而不是404
        res.setHeader('Content-Type', 'image/svg+xml');
        res.setHeader('Cache-Control', 'public, max-age=3600');
        return res.send(generatePlaceholderSVG());
      }
    } else if (thumbnailUrl.startsWith('http')) {
      // 如果是完整的URL，重定向
      res.redirect(thumbnailUrl);
    } else {
      // 本地文件模式
      let filePath;
      if (thumbnailUrl.startsWith('/')) {
        filePath = path.join(__dirname, '..', thumbnailUrl.substring(1));
      } else {
        filePath = path.join(__dirname, '..', thumbnailUrl);
      }
      
      if (!fs.existsSync(filePath) && isImageAsset && ossKey) {
        const mainPath = path.join(__dirname, '..', ossKey.startsWith('/') ? ossKey.substring(1) : ossKey);
        if (fs.existsSync(mainPath)) {
          filePath = mainPath;
          Logger.info('Asset thumbnail: using main file (local, thumbnail missing)', { assetId });
        }
      }
      
      if (!fs.existsSync(filePath)) {
        Logger.warn('Thumbnail file not found, returning placeholder', { assetId, filePath });
        // 文件不存在时，返回占位符而不是404
        res.setHeader('Content-Type', 'image/svg+xml');
        res.setHeader('Cache-Control', 'public, max-age=3600');
        return res.send(generatePlaceholderSVG());
      }
      
      res.setHeader('Content-Type', 'image/jpeg');
      res.setHeader('Cache-Control', 'public, max-age=3600');
      res.sendFile(filePath);
    }
  } catch (error) {
    Logger.error('Get asset thumbnail error', { 
      error: error.message, 
      stack: error.stack,
      assetId: req.params.id 
    });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '获取缩略图失败: ' + error.message));
  }
});

// ==================== 资产贴图 ====================

// 获取 OBJ 文件相关的贴图文件 URL 列表
router.get('/assets/:id/textures', optionalAuth, async (req, res) => {
  try {
    const assetId = Number(req.params.id);
    const userId = await getCurrentUserId(req);
    
    console.log(`[API/Textures] 请求贴图列表: assetId=${assetId}, userId=${userId}, hasToken=${!!req.headers.authorization}, req.user=${req.user ? JSON.stringify({id: req.user.id, phone: req.user.phone}) : 'null'}`);
    
    // 首先尝试从当前用户的资产列表中查找
    let rows = await listAssetsByUser(userId);
    console.log(`[API/Textures] 用户资产总数: ${rows.length}, 资产ID列表: ${rows.map(r => r.id).join(', ')}`);
    
    let objAsset = rows.find(r => r.id === assetId);
    let ownerUserId = userId; // 默认使用当前用户ID查找贴图
    
    // 如果资产不在当前用户的资产列表中，直接通过资产ID查询数据库
    if (!objAsset) {
      console.log(`[API/Textures] 资产不在当前用户的资产列表中，尝试直接查询数据库: assetId=${assetId}`);
      objAsset = await getAssetById(assetId);
      
      if (!objAsset) {
        console.warn(`[API/Textures] ⚠️ 资产不存在: assetId=${assetId}`);
        // 返回空列表而不是错误，让前端能够继续加载模型（只是没有贴图）
        return res.json({ textures: [], baseName: null, error: '资产不存在' });
      }
      
      console.log(`[API/Textures] ✅ 找到资产（不属于当前用户）: ${objAsset.name} (id: ${objAsset.id}, type: ${objAsset.type}, ownerUserId: ${objAsset.userId})`);
      
      // 使用资产所有者的用户ID来查找贴图（即使当前用户未登录或不是所有者）
      if (objAsset.userId) {
        ownerUserId = objAsset.userId;
        console.log(`[API/Textures] 将在资产所有者的资产列表中查找贴图: ownerUserId=${ownerUserId}`);
        // 获取资产所有者的资产列表（允许跨用户查找，因为贴图是公开访问的）
        try {
          rows = await listAssetsByUser(ownerUserId);
          console.log(`[API/Textures] 资产所有者共有 ${rows.length} 个资产，资产ID列表: ${rows.map(r => r.id).join(', ')}`);
        } catch (listError) {
          console.error(`[API/Textures] ❌ 获取资产所有者资产列表失败:`, listError.message);
          // 即使失败，也尝试从MinIO直接查找
          rows = [];
        }
      } else {
        console.warn(`[API/Textures] ⚠️ 资产没有所有者信息`);
        // 即使没有所有者信息，也尝试从MinIO直接查找
        rows = [];
      }
    } else {
      console.log(`[API/Textures] ✅ 找到资产: ${objAsset.name} (id: ${objAsset.id}, type: ${objAsset.type})`);
    }
    
    // 检查是否是 OBJ 文件
    if (!objAsset.name.toLowerCase().endsWith('.obj')) {
      console.log(`[API/Textures] ℹ️ 资产不是 OBJ 文件，返回空贴图列表`);
      return res.json({ textures: [], baseName: null });
    }
    
    // 提取 OBJ 文件的基础名称（不含扩展名）
    // 处理时间戳前缀：格式为 "timestamp-filename"
    const objFileName = objAsset.name.toLowerCase();
    const objNameWithoutExt = path.parse(objFileName).name;
    // 去掉时间戳前缀（如果存在）
    const objBaseName = objNameWithoutExt.replace(/^\d+-/, ''); // 去掉时间戳前缀
    
    console.log(`[API/Textures] OBJ 文件: ${objAsset.name}, 基础名称: ${objBaseName}`);
    
    // 贴图后缀列表
    const textureSuffixes = [
      '_d', '_n', '_s', '_r', '_m', '_ao', '_e', '_h',
      '_diffuse', '_normal', '_specular', '_roughness', 
      '_metallic', '_metalness', '_ambient', '_occlusion', 
      '_emissive', '_height', '_displacement', '_bump'
    ];
    
    console.log(`[API/Textures] 开始查找贴图文件，用户共有 ${rows.length} 个资产`);
    
    // 查找匹配的贴图文件
    let textureAssets = rows.filter(r => {
      if (!r.name || r.type !== 'image') return false;
      const fileName = r.name.toLowerCase();
      const nameWithoutExt = fileName.substring(0, fileName.lastIndexOf('.'));
      
      // 去掉时间戳前缀（如果存在）
      const cleanNameWithoutExt = nameWithoutExt.replace(/^\d+-/, '');
      
      // 检查是否以贴图后缀结尾
      for (const suffix of textureSuffixes) {
        if (cleanNameWithoutExt.endsWith(suffix.toLowerCase())) {
          // 去掉后缀后，检查基础名称是否匹配
          const textureBaseName = cleanNameWithoutExt.slice(0, -suffix.length);
          if (textureBaseName === objBaseName) {
            console.log(`[API/Textures] ✅ 匹配到贴图: ${r.name} (基础名称: ${textureBaseName}, 后缀: ${suffix})`);
            return true;
          }
        }
      }
      return false;
    });
    
    console.log(`[API/Textures] 从数据库找到 ${textureAssets.length} 个匹配的贴图文件`);
    
    // 如果从数据库找不到贴图，尝试直接从MinIO查找（备选方案）
    // 这很重要，因为贴图文件可能没有在数据库中注册，但存在于MinIO中
    if (textureAssets.length === 0 && objAsset.ossKey) {
      console.log(`[API/Textures] 数据库中未找到贴图，尝试直接从MinIO查找: ossKey=${objAsset.ossKey}`);
      
      try {
        // 提取OBJ文件所在的目录路径
        const objOssKey = objAsset.ossKey;
        const objDirPath = objOssKey.substring(0, objOssKey.lastIndexOf('/') + 1);
        
        console.log(`[API/Textures] 从MinIO目录查找贴图: ${objDirPath}`);
        
        // 列出目录下的所有文件
        const minioFiles = await minioService.listAll(objDirPath);
        console.log(`[API/Textures] MinIO目录中共有 ${minioFiles.length} 个文件`);
        
        // 查找匹配的贴图文件
        const imageExtensions = ['.jpg', '.jpeg', '.png', '.webp', '.gif'];
        const minioTextureFiles = minioFiles.filter(fileObj => {
          const fileName = (fileObj.name || '').toLowerCase();
          if (!fileName || fileName.endsWith('/')) return false; // 跳过目录
          
          // 检查是否是图片文件（支持大小写混合，如.JPEG）
          const hasImageExt = imageExtensions.some(ext => fileName.endsWith(ext));
          if (!hasImageExt) return false;
          
          // 提取文件名（不含路径）
          const fileNameOnly = fileName.substring(fileName.lastIndexOf('/') + 1);
          const nameWithoutExt = fileNameOnly.substring(0, fileNameOnly.lastIndexOf('.'));
          
          // 去掉时间戳前缀
          const cleanNameWithoutExt = nameWithoutExt.replace(/^\d+-/, '');
          
          // 检查是否以贴图后缀结尾
          for (const suffix of textureSuffixes) {
            if (cleanNameWithoutExt.endsWith(suffix.toLowerCase())) {
              // 去掉后缀后，检查基础名称是否匹配
              const textureBaseName = cleanNameWithoutExt.slice(0, -suffix.length);
              if (textureBaseName === objBaseName) {
                console.log(`[API/Textures] ✅ 从MinIO匹配到贴图: ${fileNameOnly} (基础名称: ${textureBaseName}, 后缀: ${suffix})`);
                return true;
              }
            }
          }
          return false;
        });
        
        console.log(`[API/Textures] 从MinIO找到 ${minioTextureFiles.length} 个匹配的贴图文件`);
        
        // 将MinIO文件转换为资产格式（用于后续处理）
        textureAssets = minioTextureFiles.map(fileObj => ({
          name: fileObj.name.substring(fileObj.name.lastIndexOf('/') + 1),
          ossKey: fileObj.name,
          type: 'image'
        }));
      } catch (minioError) {
        console.warn(`[API/Textures] 从MinIO查找贴图失败:`, minioError.message);
        // 继续使用空的textureAssets数组
      }
    }
    
    // 生成贴图文件的 presigned URL
    const textures = await Promise.all(
      textureAssets.map(async (asset) => {
        try {
          const url = await minioService.presignedGet(asset.ossKey, 3600);
          // 从文件名提取贴图类型（去掉时间戳前缀后检查）
          const fileName = asset.name.toLowerCase();
          const nameWithoutExt = fileName.substring(0, fileName.lastIndexOf('.'));
          // 去掉时间戳前缀（如果存在）
          const cleanNameWithoutExt = nameWithoutExt.replace(/^\d+-/, '');
          
          let textureType = 'unknown';
          if (cleanNameWithoutExt.endsWith('_d') || cleanNameWithoutExt.endsWith('_diffuse')) textureType = 'diffuse';
          else if (cleanNameWithoutExt.endsWith('_n') || cleanNameWithoutExt.endsWith('_normal')) textureType = 'normal';
          else if (cleanNameWithoutExt.endsWith('_r') || cleanNameWithoutExt.endsWith('_roughness')) textureType = 'roughness';
          else if (cleanNameWithoutExt.endsWith('_m') || cleanNameWithoutExt.endsWith('_metallic') || cleanNameWithoutExt.endsWith('_metalness')) textureType = 'metalness';
          else if (cleanNameWithoutExt.endsWith('_ao') || cleanNameWithoutExt.endsWith('_ambient') || cleanNameWithoutExt.endsWith('_occlusion')) textureType = 'ao';
          else if (cleanNameWithoutExt.endsWith('_s') || cleanNameWithoutExt.endsWith('_specular')) textureType = 'specular';
          else if (cleanNameWithoutExt.endsWith('_e') || cleanNameWithoutExt.endsWith('_emissive')) textureType = 'emissive';
          else if (cleanNameWithoutExt.endsWith('_h') || cleanNameWithoutExt.endsWith('_height')) textureType = 'height';
          
          console.log(`[API/Textures] 贴图类型识别: ${asset.name} -> ${textureType} (清理后: ${cleanNameWithoutExt})`);
          
          return {
            type: textureType,
            url: url,
            name: asset.name
          };
        } catch (e) {
          console.error(`Failed to generate presigned URL for texture ${asset.name}:`, e);
          return null;
        }
      })
    );
    
    const validTextures = textures.filter(t => t !== null);
    console.log(`[API/Textures] 最终返回 ${validTextures.length} 个有效贴图`);
    
    res.json({ 
      textures: validTextures,
      baseName: objBaseName
    });
  } catch (e) {
    Logger.error('Get OBJ textures error', { error: e.message, stack: e.stack, assetId: req.params.id });
    console.error(`[API/Textures] ❌ 异常:`, e);
    // 即使发生异常，也返回空列表而不是错误，让前端能够继续加载模型
    res.json({ textures: [], baseName: null, error: '获取贴图列表时发生错误: ' + (e.message || '未知错误') });
  }
});

// ==================== 资产视图设置 ====================

// 保存资产视图设置（背景色和视角）
router.post('/assets/:id/view-settings', validateId, optionalAuth, async (req, res) => {
  try {
    const id = Number(req.params.id);
    const { bgColor, cameraView } = req.body;
    
    // 直接查询资产（不限制用户）
    const asset = await getAssetById(id);
    
    if (!asset) {
      Logger.warn('Save view settings: asset not found', { assetId: id, hasToken: !!req.user });
      return res.status(404).json({ error: '资产不存在' });
    }
    
    // 获取当前用户ID（用于权限验证和日志记录）
    const userId = await getCurrentUserId(req);
    
    // 验证权限：只有资产所有者才能保存视角设置
    // 允许未登录用户使用本地用户ID（向后兼容）
    if (asset.userId && asset.userId !== userId) {
      Logger.warn('Save view settings: permission denied', { 
        assetId: id, 
        assetUserId: asset.userId, 
        currentUserId: userId,
        hasToken: !!req.user,
        assetName: asset.name
      });
      return res.status(403).json({ error: '无权限保存此资产的视角设置' });
    }
    
    Logger.info('Save view settings: permission granted', {
      assetId: id,
      assetUserId: asset.userId,
      currentUserId: userId,
      hasToken: !!req.user,
      assetName: asset.name
    });
    
    // 构建更新字段
    const updateFields = {};
    if (bgColor !== undefined) {
      updateFields.bg_color = bgColor || null;
    }
    if (cameraView !== undefined) {
      updateFields.camera_view = cameraView ? JSON.stringify(cameraView) : null;
    }
    
    if (Object.keys(updateFields).length === 0) {
      return res.status(400).json({ error: '没有需要更新的字段' });
    }
    
    await updateAsset(id, updateFields);
    await clearUserCache(req);
    
    Logger.operation('VIEW_SETTINGS_SAVE', userId, {
      assetId: id,
      assetName: asset.name,
      hasBgColor: !!bgColor,
      hasCameraView: !!cameraView
    });
    
    res.json({ success: true });
  } catch (e) {
    Logger.error('Save view settings error', { error: e.message, stack: e.stack, id: req.params.id });
    res.status(500).json({ error: '保存设置失败: ' + (e.message || '未知错误') });
  }
});

// ==================== 资产组合 ====================

// 保存模型组合（旧API：保留向后兼容）
router.post('/assets/:id/compositions', validateId, optionalAuth, async (req, res) => {
  try {
    const assetId = Number(req.params.id);
    const { name, compositionData, isDefault } = req.body;
    
    if (!name) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '请提供组合名称'));
    }
    
    if (!compositionData) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '请提供组合数据'));
    }
    
    const userId = await getCurrentUserId(req);
    
    // 验证资产是否存在
    const asset = await getAssetById(assetId);
    if (!asset) {
      return res.status(404).json(createError(ERROR_CODES.NOT_FOUND, '资产不存在'));
    }
    
    // 创建组合
    const compositionId = await createModelComposition({
      userId: userId,
      assetId: assetId,
      name: name,
      compositionData: compositionData,
      isDefault: isDefault || false
    });
    
    Logger.operation('MODEL_COMPOSITION_CREATE', userId, { assetId, compositionId, name });
    
    res.json({
      success: true,
      compositionId: compositionId
    });
  } catch (error) {
    Logger.error('Create model composition error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '保存组合失败: ' + (error.message || '未知错误')));
  }
});

// 获取资产的所有组合列表
router.get('/assets/:id/compositions', validateId, optionalAuth, async (req, res) => {
  try {
    const assetId = Number(req.params.id);
    const userId = await getCurrentUserId(req);
    
    const compositions = await listCompositionsByAsset(assetId, userId);
    
    res.json({ compositions });
  } catch (error) {
    Logger.error('Get model compositions error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '获取组合列表失败: ' + (error.message || '未知错误')));
  }
});

// 获取默认组合
router.get('/assets/:id/compositions/default', validateId, optionalAuth, async (req, res) => {
  try {
    const assetId = Number(req.params.id);
    const userId = await getCurrentUserId(req);
    
    const composition = await getDefaultComposition(assetId, userId);
    
    res.json({ composition });
  } catch (error) {
    Logger.error('Get default composition error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '获取默认组合失败: ' + (error.message || '未知错误')));
  }
});

module.exports = router;

