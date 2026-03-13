/**
 * 管理后台：默认案例文件配置（新用户首次登录可见）
 */
const express = require('express');
const router = express.Router();
const { requireAuth, requireAdmin } = require('../../middleware/auth');
const { createError, ERROR_CODES } = require('../../utils/error-handler');
const Logger = require('../../utils/logger');
const { listCaseAssets, addCaseAsset, removeCaseAsset, updateCaseAssetOrder } = require('../../models/case-asset');
const { getAssetById } = require('../../models/asset');
const { isSystemServiceUser } = require('../../models/user');

// 获取案例文件列表
router.get('/case-assets', requireAuth, requireAdmin, async (req, res) => {
  try {
    const assets = await listCaseAssets();
    const list = assets.map(a => ({
      id: a.id,
      name: a.name,
      type: a.type,
      size: a.size,
      thumbnailUrl: a.thumbnailUrl,
      ossKey: a.ossKey || a.oss_key,
      createdAt: a.createdAt
    }));
    return res.json({ success: true, list });
  } catch (error) {
    Logger.error('List case assets error', { error: error.message });
    return res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '获取案例列表失败'));
  }
});

// 添加案例文件：仅允许添加管理员或特殊系统账号拥有的资产
router.post('/case-assets', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { assetId } = req.body || {};
    const id = Number(assetId);
    if (!id || isNaN(id)) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '请提供有效的 assetId'));
    }
    const asset = await getAssetById(id);
    if (!asset) {
      return res.status(404).json(createError(ERROR_CODES.NOT_FOUND, '资产不存在'));
    }
    const adminUserId = req.user.id;
    const assetOwnerId = asset.userId ?? asset.user_id;
    const isAdminOwned = Number(assetOwnerId) === Number(adminUserId);
    const isSpecialSystemOwner = isSystemServiceUser(assetOwnerId);
    if (!isAdminOwned && !isSpecialSystemOwner) {
      return res.status(403).json(createError(ERROR_CODES.FORBIDDEN, '仅可将本人（管理员）或特殊系统账号拥有的资产添加为案例，不能将其他用户的资产作为案例分享给所有人'));
    }
    await addCaseAsset(id);
    return res.json({ success: true, message: '已添加为案例文件' });
  } catch (error) {
    Logger.error('Add case asset error', { error: error.message });
    return res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '添加失败'));
  }
});

// 移除案例文件
router.delete('/case-assets/:assetId', requireAuth, requireAdmin, async (req, res) => {
  try {
    const assetId = Number(req.params.assetId);
    if (!assetId || isNaN(assetId)) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, 'assetId 无效'));
    }
    await removeCaseAsset(assetId);
    return res.json({ success: true, message: '已从案例中移除' });
  } catch (error) {
    Logger.error('Remove case asset error', { error: error.message });
    return res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '移除失败'));
  }
});

// 调整案例文件顺序（body: { assetIds: [id1, id2, ...] }）
router.put('/case-assets/reorder', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { assetIds } = req.body || {};
    if (!Array.isArray(assetIds) || assetIds.length === 0) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '请提供 assetIds 数组'));
    }
    const ids = assetIds.map(Number).filter(n => !isNaN(n) && n > 0);
    await updateCaseAssetOrder(ids);
    return res.json({ success: true, message: '顺序已更新' });
  } catch (error) {
    Logger.error('Reorder case assets error', { error: error.message });
    return res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '更新顺序失败'));
  }
});

module.exports = router;
