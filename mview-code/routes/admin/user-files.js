/**
 * 管理后台：用户文件管理（列表、下载链接、删除/移入回收站、管理员上传）
 */
const express = require('express');
const router = express.Router();
const multer = require('multer');
const { requireAuth, requireAdmin } = require('../../middleware/auth');
const { createError, ERROR_CODES } = require('../../utils/error-handler');
const Logger = require('../../utils/logger');
const { sanitizeFilename } = require('../../utils/validator');
const { getPool } = require('../../models/db');
const { findById } = require('../../models/user');
const { existsByName, createAsset } = require('../../models/asset');
const minioService = require('../../services/minio.service');
const storageService = require('../../services/storage.service');
const userCacheService = require('../../services/user-cache.service');
const { clearCache } = require('../../utils/cache');

const PROCESSING_STATUS = Object.freeze({
  PENDING: 'pending',
  PROCESSING: 'processing',
  COMPLETED: 'completed',
  FAILED: 'failed',
  CANCELLED: 'cancelled'
});
const PROCESSING_SOURCE = Object.freeze({
  USER_DIRECT: 'user_direct',
  USER_PENDING: 'user_pending',
  ADMIN_PROCESSED: 'admin_processed',
  SYSTEM_AUTO: 'system_auto'
});
const ALLOWED_PROCESSING_STATUS = new Set(Object.values(PROCESSING_STATUS));
const ALLOWED_PROCESSING_SOURCE = new Set(Object.values(PROCESSING_SOURCE));

function sanitizeProcessingValue(value, allowed, defaultValue) {
  if (!value || typeof value !== 'string') return defaultValue;
  const trimmed = value.trim().toLowerCase();
  return allowed.has(trimmed) ? trimmed : defaultValue;
}
function sanitizeProcessingNotes(notes) {
  if (!notes || typeof notes !== 'string') return null;
  const trimmed = notes.trim();
  return trimmed.length > 0 && trimmed.length <= 1000 ? trimmed : null;
}

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 100 * 1024 * 1024 },
  fileFilter: (req, file, cb) => { cb(null, true); }
});

// 获取用户文件列表（管理员）
router.get('/users/:id/files', requireAuth, requireAdmin, async (req, res) => {
  try {
    const userId = parseInt(req.params.id, 10);
    if (Number.isNaN(userId)) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '用户ID无效'));
    }
    const pool = getPool();
    const [files] = await pool.execute(`
      SELECT a.id, a.name, a.type, a.size, a.oss_key, a.thumbnail_url, a.created_at,
        a.processing_status, a.processing_source, a.processing_notes, a.processing_updated_at,
        a.last_processed_by AS processing_updated_by,
        updater.phone AS processing_updated_by_phone, updater.nickname AS processing_updated_by_name
      FROM assets a
      LEFT JOIN users updater ON updater.id = a.last_processed_by
      WHERE a.user_id = ? AND (a.oss_key IS NULL OR a.oss_key NOT LIKE 'uploads/.trash/%')
      ORDER BY a.created_at DESC
    `, [userId]);
    Logger.operation('ADMIN_GET_USER_FILES', req.user.id, { targetUserId: userId, fileCount: files.length });
    res.json({
      success: true,
      files: files.map(f => ({
        id: f.id,
        name: f.name,
        type: f.type,
        size: f.size,
        oss_key: f.oss_key,
        thumbnail_url: f.thumbnail_url,
        created_at: f.created_at,
        processing_status: f.processing_status,
        processing_source: f.processing_source,
        processing_notes: f.processing_notes,
        processing_updated_at: f.processing_updated_at,
        processing_updated_by: f.processing_updated_by,
        processing_updated_by_phone: f.processing_updated_by_phone,
        processing_updated_by_name: f.processing_updated_by_name
      }))
    });
  } catch (error) {
    Logger.error('Admin get user files error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '获取用户文件列表失败'));
  }
});

// 生成用户文件下载链接（管理员）
router.get('/users/:id/files/:fileId/download', requireAuth, requireAdmin, async (req, res) => {
  try {
    const userId = parseInt(req.params.id, 10);
    const fileId = parseInt(req.params.fileId, 10);
    if (Number.isNaN(userId) || !fileId || Number.isNaN(fileId)) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '参数无效'));
    }
    const pool = getPool();
    const [files] = await pool.execute(
      'SELECT id, name, oss_key FROM assets WHERE id = ? AND user_id = ?',
      [fileId, userId]
    );
    if (files.length === 0) {
      return res.status(404).json(createError(ERROR_CODES.FILE_NOT_FOUND, '文件不存在'));
    }
    const file = files[0];
    if (!file.oss_key) {
      return res.status(404).json(createError(ERROR_CODES.FILE_NOT_FOUND, '文件路径无效'));
    }
    try {
      const url = await minioService.presignedGet(file.oss_key, 3600);
      Logger.operation('ADMIN_FILE_DOWNLOAD', req.user.id, { targetUserId: userId, fileId: file.id, fileName: file.name });
      res.json({ success: true, url });
    } catch (minioError) {
      Logger.error('Generate download URL error', { error: minioError.message, ossKey: file.oss_key });
      res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '生成下载链接失败'));
    }
  } catch (error) {
    Logger.error('Admin file download error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '操作失败'));
  }
});

// 删除用户文件（管理员）- 移入回收站
router.delete('/users/:id/files/:fileId', requireAuth, requireAdmin, async (req, res) => {
  try {
    const userId = parseInt(req.params.id);
    const fileId = parseInt(req.params.fileId);
    if (!userId || isNaN(userId) || !fileId || isNaN(fileId)) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '参数无效'));
    }
    const pool = getPool();
    const [files] = await pool.execute(
      'SELECT id, name, oss_key FROM assets WHERE id = ? AND user_id = ?',
      [fileId, userId]
    );
    if (files.length === 0) {
      return res.status(404).json(createError(ERROR_CODES.FILE_NOT_FOUND, '文件不存在'));
    }
    const file = files[0];
    if (!file.oss_key) {
      await pool.execute('DELETE FROM assets WHERE id = ?', [fileId]);
      Logger.operation('ADMIN_FILE_DELETE', req.user.id, { targetUserId: userId, fileId: file.id, fileName: file.name, deletedDirectly: true });
      userCacheService.clearUserCache(userId);
      return res.json({ success: true, message: '文件已删除' });
    }
    const originalKey = file.oss_key;
    const encoded = Buffer.from(originalKey, 'utf8').toString('base64');
    const trashKey = `uploads/.trash/${Date.now()}__${encoded}`;
    try {
      await minioService.copy(originalKey, trashKey);
      await minioService.remove(originalKey);
      await pool.execute('UPDATE assets SET oss_key = ? WHERE id = ?', [trashKey, fileId]);
      Logger.operation('ADMIN_FILE_DELETE', req.user.id, { targetUserId: userId, fileId: file.id, fileName: file.name, movedToTrash: true });
      userCacheService.clearUserCache(userId);
      res.json({ success: true, message: '文件已移入回收站' });
    } catch (minioError) {
      Logger.error('Move file to trash error', { error: minioError.message, ossKey: originalKey });
      res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '删除文件失败'));
    }
  } catch (error) {
    Logger.error('Admin delete user file error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '删除文件失败'));
  }
});

// 管理员为指定用户上传单个文件
router.post('/users/:id/upload', requireAuth, requireAdmin, upload.single('file'), async (req, res) => {
  try {
    const targetUserId = parseInt(req.params.id);
    const adminUserId = req.user.id;
    if (!targetUserId || isNaN(targetUserId)) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '用户ID无效'));
    }
    if (!req.file) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '没有选择文件'));
    }
    const targetUser = await findById(targetUserId);
    if (!targetUser) {
      return res.status(404).json(createError(ERROR_CODES.USER_NOT_FOUND, '目标用户不存在'));
    }
    if (targetUser.storage_used + req.file.size > targetUser.storage_quota) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST,
        `用户存储空间不足 (${Math.round(targetUser.storage_used / 1024 / 1024)}MB / ${Math.round(targetUser.storage_quota / 1024 / 1024)}MB)`));
    }
    const sanitizedFileName = sanitizeFilename(req.file.originalname);
    const existingAsset = await existsByName(targetUserId, sanitizedFileName);
    if (existingAsset) {
      return res.json({
        success: true,
        alreadyExists: true,
        message: '文件已存在，已跳过上传',
        filename: sanitizedFileName,
        existingAssetId: existingAsset.id
      });
    }
    const result = await storageService.uploadFile(
      targetUserId,
      req.file.buffer,
      sanitizedFileName,
      req.file.mimetype,
      targetUser.phone
    );
    const detectType = (name) => {
      const n = name.toLowerCase();
      if (n.endsWith('.mview')) return 'mview';
      if (n.endsWith('.ply')) return 'ply';
      if (n.match(/\.(jpg|jpeg|png|webp|gif)$/)) return 'image';
      if (n.match(/\.(mp4|webm|mov|m4v)$/)) return 'video';
      if (n.match(/\.(mp3|wav|ogg|m4a|aac)$/)) return 'audio';
      return 'file';
    };
    const fileType = detectType(sanitizedFileName);
    let processingStatus = sanitizeProcessingValue(req.body?.processingStatus, ALLOWED_PROCESSING_STATUS, PROCESSING_STATUS.COMPLETED);
    let processingSource = sanitizeProcessingValue(req.body?.processingSource, ALLOWED_PROCESSING_SOURCE, PROCESSING_SOURCE.ADMIN_PROCESSED);
    const processingNotes = sanitizeProcessingNotes(req.body?.processingNotes);
    if (processingStatus === PROCESSING_STATUS.PENDING && processingSource === PROCESSING_SOURCE.USER_DIRECT) {
      processingSource = PROCESSING_SOURCE.USER_PENDING;
    }
    const assetId = await createAsset({
      userId: targetUserId,
      name: sanitizedFileName,
      type: fileType,
      size: req.file.size,
      ossKey: result.ossKey,
      thumbnailUrl: null,
      processingStatus,
      processingSource,
      processingNotes,
      processingUpdatedBy: adminUserId
    });
    Logger.operation('ADMIN_UPLOAD_FOR_USER', adminUserId, {
      targetUserId,
      targetUserPhone: targetUser.phone,
      filename: sanitizedFileName,
      size: req.file.size,
      type: fileType,
      assetId,
      processingStatus,
      processingSource
    });
    clearCache(`assets:user:${targetUserId}`);
    userCacheService.clearUserCache(targetUserId);
    res.json({
      success: true,
      message: '文件上传成功',
      assetId,
      filename: sanitizedFileName,
      type: fileType,
      size: req.file.size,
      ossKey: result.ossKey,
      processingStatus,
      processingSource,
      processingNotes
    });
  } catch (error) {
    Logger.error('Admin upload for user error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '上传失败: ' + error.message));
  }
});

module.exports = router;
