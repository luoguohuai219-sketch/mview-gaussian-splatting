// 组合管理相关路由
const express = require('express');
const router = express.Router();
const { createError, ERROR_CODES } = require('../utils/error-handler');
const Logger = require('../utils/logger');
const { requireAuth, optionalAuth } = require('../middleware/auth');
const { validateId } = require('../middleware/validation');
const { getPool } = require('../models/db');
const { createAsset, getAssetById } = require('../models/asset');
const { updateModelComposition, deleteModelComposition, getCompositionById } = require('../models/model-composition');
const userCacheService = require('../services/user-cache.service');

// 从app.js导入缓存函数
// 缓存相关函数（从独立模块导入，避免循环依赖）
const { getCache, setCache, clearCache } = require('../utils/cache');

// 获取当前用户ID（从req.user获取，不fallback到本地用户）
async function getCurrentUserId(req) {
  if (req.user && req.user.id) {
    return req.user.id;
  }
  return null;
}

// 保存组合为资产（新API：简化组合管理）
router.post('/save-as-asset', requireAuth, async (req, res) => {
  try {
    const { name, compositionData } = req.body;
    
    if (!name || !name.trim()) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '请提供组合名称'));
    }
    
    if (!compositionData) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '请提供组合数据'));
    }
    
    const userId = await getCurrentUserId(req);
    
    // 验证主模型资产是否存在
    if (!compositionData.mainModel || !compositionData.mainModel.assetId) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '组合数据缺少主模型信息'));
    }
    
    const mainAssetId = compositionData.mainModel.assetId;
    const mainAsset = await getAssetById(mainAssetId);
    if (!mainAsset) {
      return res.status(404).json(createError(ERROR_CODES.NOT_FOUND, '主模型资产不存在'));
    }
    
    // 创建新的资产记录（类型为 composition）
    const compositionAssetId = await createAsset({
      userId: userId,
      name: name.trim(),
      type: 'composition',
      size: 0, // 组合资产不占用实际存储空间
      ossKey: `composition_${Date.now()}`, // 虚拟的ossKey，用于唯一标识
      thumbnailUrl: mainAsset.thumbnailUrl || null, // 使用主模型的缩略图
      processingStatus: 0,
      processingSource: 0,
      isOrderSource: 0
    });
    
    // 将组合数据保存到资产的备注字段或新的字段
    // 这里我们使用 UPDATE 将组合数据存储到一个新字段
    const pool = getPool();
    await pool.execute(
      'UPDATE assets SET composition_data = ? WHERE id = ?',
      [JSON.stringify(compositionData), compositionAssetId]
    );
    
    Logger.operation('COMPOSITION_SAVE_AS_ASSET', userId, { 
      compositionAssetId, 
      name, 
      mainAssetId 
    });
    
    // 清除用户缓存
    clearCache(`assets:user:${userId}`);
    userCacheService.clearUserCache(userId);
    
    res.json({
      success: true,
      assetId: compositionAssetId,
      message: '组合已保存到资产库'
    });
  } catch (error) {
    Logger.error('Save composition as asset error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '保存组合失败: ' + (error.message || '未知错误')));
  }
});

// 获取组合详情
router.get('/:id', validateId, optionalAuth, async (req, res) => {
  try {
    const id = Number(req.params.id);
    const composition = await getCompositionById(id);
    
    if (!composition) {
      return res.status(404).json(createError(ERROR_CODES.NOT_FOUND, '组合不存在'));
    }
    
    res.json({ composition });
  } catch (error) {
    Logger.error('Get composition error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '获取组合失败: ' + (error.message || '未知错误')));
  }
});

// 更新模型组合
router.put('/:id', validateId, requireAuth, async (req, res) => {
  try {
    const id = Number(req.params.id);
    const { name, compositionData, isDefault } = req.body;
    const userId = req.user.id;
    
    const updateData = {};
    if (name !== undefined) updateData.name = name;
    if (compositionData !== undefined) updateData.compositionData = compositionData;
    if (isDefault !== undefined) updateData.isDefault = isDefault;
    
    if (Object.keys(updateData).length === 0) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '没有需要更新的字段'));
    }
    
    await updateModelComposition(id, updateData, userId);
    
    Logger.operation('MODEL_COMPOSITION_UPDATE', userId, { compositionId: id });
    
    res.json({ success: true });
  } catch (error) {
    Logger.error('Update model composition error', { error: error.message, stack: error.stack });
    if (error.message === '组合不存在' || error.message === '无权限修改此组合') {
      return res.status(403).json(createError(ERROR_CODES.FORBIDDEN, error.message));
    }
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '更新组合失败: ' + (error.message || '未知错误')));
  }
});

// 删除模型组合
router.delete('/:id', validateId, requireAuth, async (req, res) => {
  try {
    const id = Number(req.params.id);
    const userId = req.user.id;
    
    await deleteModelComposition(id, userId);
    
    Logger.operation('MODEL_COMPOSITION_DELETE', userId, { compositionId: id });
    
    res.json({ success: true });
  } catch (error) {
    Logger.error('Delete model composition error', { error: error.message, stack: error.stack });
    if (error.message === '组合不存在' || error.message === '无权限删除此组合') {
      return res.status(403).json(createError(ERROR_CODES.FORBIDDEN, error.message));
    }
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '删除组合失败: ' + (error.message || '未知错误')));
  }
});

module.exports = router;

