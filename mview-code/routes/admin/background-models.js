/**
 * 管理后台：背景模型管理（上传、列表、分类、更新、删除、排序）
 */
const express = require('express');
const router = express.Router();
const path = require('path');
const multer = require('multer');
const { requireAuth, requireAdmin, optionalAuth } = require('../../middleware/auth');
const { moderateContent } = require('../../middleware/content-moderation');
const { createError, ERROR_CODES } = require('../../utils/error-handler');
const Logger = require('../../utils/logger');
const { sanitizeFilename } = require('../../utils/validator');
const minioService = require('../../services/minio.service');
const {
  createBackgroundModel,
  listBackgroundModels,
  getBackgroundModelById,
  updateBackgroundModel,
  deleteBackgroundModel,
  getBackgroundModelCategories,
  upsertCategory,
  deleteCategory,
  updateCategoryVisibility,
  renameCategory,
  reorderCategories
} = require('../../models/background-model');

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 500 * 1024 * 1024 }, // 500MB for background models
  fileFilter: (req, file, cb) => { cb(null, true); }
});

// 上传背景模型（管理员）
router.post('/background-models', requireAuth, requireAdmin, (req, res, next) => {
  upload.fields([{ name: 'file', maxCount: 1 }, { name: 'thumbnail', maxCount: 1 }])(req, res, (err) => {
    if (err) {
      Logger.error('Multer upload error for background model', { error: err.message, code: err.code });
      if (err.code === 'LIMIT_FILE_SIZE') {
        return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '文件大小超出限制（最大500MB）'));
      }
      if (err.code === 'LIMIT_UNEXPECTED_FILE') {
        return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, `意外的文件字段: ${err.field || '未知'}`));
      }
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, err.message || '文件上传失败'));
    }
    next();
  });
}, moderateContent, async (req, res) => {
  try {
    if (!req.files || !req.files['file'] || req.files['file'].length === 0) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '请选择要上传的文件'));
    }
    const modelFile = req.files['file'][0];
    const thumbnailFile = req.files['thumbnail'] && req.files['thumbnail'].length > 0 ? req.files['thumbnail'][0] : null;
    const { name, category, description } = req.body;
    if (!name) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '请提供背景模型名称'));
    }
    const fileExt = path.extname(modelFile.originalname).toLowerCase();
    if (fileExt !== '.obj') {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '背景模型必须是OBJ格式'));
    }
    const userId = req.user.id;
    const safeName = sanitizeFilename(path.basename(modelFile.originalname));
    const safeCategory = category ? sanitizeFilename(category) : 'uncategorized';
    const ossKey = `background-models/${safeCategory}/${Date.now()}-${safeName}`;
    await minioService.uploadToPath(ossKey, modelFile.buffer, modelFile.mimetype || 'application/octet-stream');
    let thumbnailUrl = null;
    if (thumbnailFile) {
      try {
        const safeThumbnailName = sanitizeFilename(path.basename(thumbnailFile.originalname));
        const thumbnailOssKey = `background-models/thumbnails/${Date.now()}-${safeThumbnailName}`;
        let thumbnailMimeType = thumbnailFile.mimetype || 'image/jpeg';
        if (thumbnailMimeType === 'application/octet-stream') {
          const ext = path.extname(thumbnailFile.originalname).toLowerCase();
          if (ext === '.png') thumbnailMimeType = 'image/png';
          else if (ext === '.webp') thumbnailMimeType = 'image/webp';
          else if (ext === '.gif') thumbnailMimeType = 'image/gif';
        }
        await minioService.uploadToPath(thumbnailOssKey, thumbnailFile.buffer, thumbnailMimeType);
        thumbnailUrl = thumbnailOssKey;
      } catch (e) {
        Logger.warn('Background model thumbnail upload failed', { error: e.message });
      }
    }
    const modelId = await createBackgroundModel({
      name,
      category: category || null,
      description: description || null,
      ossKey,
      thumbnailUrl,
      createdBy: userId
    });
    Logger.operation('BACKGROUND_MODEL_UPLOAD', userId, { modelId, name, category, hasThumbnail: !!thumbnailUrl });
    res.json({ success: true, model: { id: modelId, name, category, ossKey, thumbnailUrl } });
  } catch (error) {
    Logger.error('Upload background model error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '上传背景模型失败: ' + (error.message || '未知错误')));
  }
});

// 获取背景模型列表
router.get('/background-models', optionalAuth, async (req, res) => {
  try {
    const category = req.query.category || null;
    const statusParam = req.query.status;
    let status;
    if (statusParam === '0' || statusParam === '1') status = parseInt(statusParam, 10);
    else if (statusParam === undefined) status = 1;
    else status = undefined;
    const filters = { category };
    if (status !== undefined) filters.status = status;
    const isAdmin = req.user && (req.user.admin_level > 0 || req.user.role === 1);
    const models = await listBackgroundModels(filters, isAdmin);
    const modelsWithUrls = await Promise.all(
      models.map(async (model) => {
        let url = null;
        let thumbnailUrl = model.thumbnail_url;
        try {
          url = await minioService.presignedGet(model.oss_key, 3600);
        } catch (e) {
          Logger.warn('Failed to generate presigned URL for background model', { modelId: model.id, error: e.message });
        }
        if (thumbnailUrl && !thumbnailUrl.startsWith('http') && !thumbnailUrl.startsWith('/')) {
          try {
            thumbnailUrl = await minioService.presignedGet(thumbnailUrl, 3600);
          } catch (e) {
            thumbnailUrl = null;
          }
        }
        return {
          id: model.id,
          name: model.name,
          category: model.category,
          description: model.description,
          url,
          thumbnailUrl,
          createdAt: model.created_at
        };
      })
    );
    res.json({ models: modelsWithUrls });
  } catch (error) {
    Logger.error('Get background models error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '获取背景模型列表失败: ' + (error.message || '未知错误')));
  }
});

// 获取背景模型分类列表
router.get('/background-models/categories', optionalAuth, async (req, res) => {
  try {
    const isAdmin = req.user && (req.user.admin_level > 0 || req.user.role === 1);
    const categories = await getBackgroundModelCategories(isAdmin);
    res.json({ categories });
  } catch (error) {
    Logger.error('Get background model categories error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '获取分类列表失败: ' + (error.message || '未知错误')));
  }
});

// 创建或更新分类（管理员）
router.post('/background-models/categories', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { name, description, isHidden } = req.body;
    if (!name) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '分类名称不能为空'));
    }
    await upsertCategory(name, description, isHidden ? 1 : 0);
    Logger.operation('BACKGROUND_MODEL_CATEGORY_UPSERT', req.user.id, { name, isHidden });
    res.json({ success: true });
  } catch (error) {
    Logger.error('Upsert background model category error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '保存分类失败: ' + (error.message || '未知错误')));
  }
});

// 更新分类隐藏状态（管理员）
router.put('/background-models/categories/:name/visibility', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { name } = req.params;
    const { isHidden } = req.body;
    await updateCategoryVisibility(name, isHidden ? 1 : 0);
    Logger.operation('BACKGROUND_MODEL_CATEGORY_VISIBILITY', req.user.id, { name, isHidden });
    res.json({ success: true });
  } catch (error) {
    Logger.error('Update category visibility error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '更新分类可见性失败: ' + (error.message || '未知错误')));
  }
});

// 重命名分类（管理员）
router.put('/background-models/categories/:oldName', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { oldName } = req.params;
    const { newName } = req.body;
    if (!newName) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '新名称不能为空'));
    }
    await renameCategory(oldName, newName);
    Logger.operation('BACKGROUND_MODEL_CATEGORY_RENAME', req.user.id, { oldName, newName });
    res.json({ success: true });
  } catch (error) {
    Logger.error('Rename category error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '重命名分类失败: ' + (error.message || '未知错误')));
  }
});

// 删除分类（管理员）
router.delete('/background-models/categories/:name', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { name } = req.params;
    await deleteCategory(name);
    Logger.operation('BACKGROUND_MODEL_CATEGORY_DELETE', req.user.id, { name });
    res.json({ success: true });
  } catch (error) {
    Logger.error('Delete category error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '删除分类失败: ' + (error.message || '未知错误')));
  }
});

// 更新背景模型（管理员）
router.put('/background-models/:id', requireAuth, requireAdmin, upload.single('file'), async (req, res) => {
  try {
    const id = parseInt(req.params.id);
    if (!id || isNaN(id)) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '背景模型ID无效'));
    }
    const { name, category, description } = req.body;
    const updateData = {};
    if (name) updateData.name = name;
    if (category) updateData.category = category;
    if (description !== undefined) updateData.description = description;
    const success = await updateBackgroundModel(id, updateData);
    if (success) {
      Logger.operation('BACKGROUND_MODEL_UPDATE', req.user.id, { modelId: id, updates: updateData });
      res.json({ success: true });
    } else {
      res.status(404).json(createError(ERROR_CODES.NOT_FOUND, '背景模型不存在或未做修改'));
    }
  } catch (error) {
    Logger.error('Update background model error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '更新背景模型失败: ' + (error.message || '未知错误')));
  }
});

// 删除背景模型（管理员）
router.delete('/background-models/:id', requireAuth, requireAdmin, async (req, res) => {
  try {
    const id = parseInt(req.params.id);
    if (!id || isNaN(id)) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '背景模型ID无效'));
    }
    const model = await getBackgroundModelById(id);
    if (!model) {
      return res.status(404).json(createError(ERROR_CODES.NOT_FOUND, '背景模型不存在'));
    }
    try {
      await minioService.remove(model.oss_key);
      if (model.thumbnail_url && !model.thumbnail_url.startsWith('http') && !model.thumbnail_url.startsWith('/')) {
        await minioService.remove(model.thumbnail_url);
      }
    } catch (minioError) {
      Logger.warn('Failed to delete background model from MinIO', { modelId: id, error: minioError.message });
    }
    await deleteBackgroundModel(id);
    Logger.operation('BACKGROUND_MODEL_DELETE', req.user.id, { modelId: id });
    res.json({ success: true });
  } catch (error) {
    Logger.error('Delete background model error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '删除背景模型失败: ' + (error.message || '未知错误')));
  }
});

// 重新排序分类（管理员）
router.post('/background-models/categories/reorder', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { categories } = req.body;
    if (!Array.isArray(categories)) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '分类列表格式错误'));
    }
    await reorderCategories(categories);
    Logger.operation('BACKGROUND_MODEL_CATEGORY_REORDER', req.user.id, { count: categories.length });
    res.json({ success: true });
  } catch (error) {
    Logger.error('Reorder categories error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '排序失败: ' + (error.message || '未知错误')));
  }
});

module.exports = router;
