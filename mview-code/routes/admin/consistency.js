/**
 * 管理后台：一致性检查、修复、订单补偿、MinIO 同步
 */
const express = require('express');
const path = require('path');
const fs = require('fs');
const router = express.Router();
const { requireAuth, requireAdmin } = require('../../middleware/auth');
const { createError, ERROR_CODES } = require('../../utils/error-handler');
const Logger = require('../../utils/logger');
const { getPool } = require('../../models/db');
const { getCurrentUserId } = require('../../utils/request-context');
const minioService = require('../../services/minio.service');

router.get('/consistency/check', requireAuth, requireAdmin, async (req, res) => {
  try {
    const fileConsistencyService = require('../../services/file-consistency.service');
    const result = await fileConsistencyService.checkFileConsistency({ limit: 1000 });
    res.json({
      success: true,
      ...result,
      summary: {
        totalIssues: result.missingInMinio.length + result.missingInDb.length + result.sizeMismatch.length,
        missingInMinio: result.missingInMinio.length,
        missingInDb: result.missingInDb.length,
        sizeMismatch: result.sizeMismatch.length
      }
    });
  } catch (error) {
    Logger.error('Admin consistency check error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '检查文件一致性失败'));
  }
});

router.post('/consistency/fix', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { fixMissingInDb = false, fixMissingInMinio = false } = req.body;
    const fileConsistencyService = require('../../services/file-consistency.service');
    const result = await fileConsistencyService.fixFileConsistency({
      fixMissingInDb,
      fixMissingInMinio
    });
    res.json({ success: true, ...result });
  } catch (error) {
    Logger.error('Admin consistency fix error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '修复文件一致性问题失败'));
  }
});

router.post('/orders/compensate', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { orderNo } = req.body;
    const orderCompensationService = require('../../services/order-compensation.service');
    if (orderNo) {
      const result = await orderCompensationService.compensateOrder(orderNo);
      res.json({ success: true, ...result });
    } else {
      const result = await orderCompensationService.batchCompensateOrders({ limit: 100 });
      res.json({ success: true, ...result });
    }
  } catch (error) {
    Logger.error('Admin order compensate error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '订单补偿失败'));
  }
});

router.post('/sync', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { existsByOssKeys, createAsset, listAllOssKeys, deleteByIds, batchUpdateLocalMissing } = require('../../models/asset');
    const { sanitizeFilename } = require('../../utils/validator');
    const userId = await getCurrentUserId(req);
    const objects = await minioService.listAll('');
    const minioKeys = Array.from(new Set(objects.filter(o => o && o.name && !o.prefix).map(o => o.name)));
    const existingMap = await existsByOssKeys(minioKeys);

    const detectType = (name) => {
      const n = name.toLowerCase();
      if (n.endsWith('.mview')) return 'mview';
      if (n.endsWith('.ply')) return 'ply';
      if (n.match(/\.(jpg|jpeg|png|webp|gif)$/)) return 'image';
      if (n.match(/\.(mp4|webm|mov|m4v)$/)) return 'video';
      if (n.match(/\.(mp3|wav|ogg|m4a|aac)$/)) return 'audio';
      return 'file';
    };

    const newAssets = [];
    for (const ossKey of minioKeys) {
      if (existingMap.has(ossKey)) continue;
      if (ossKey.endsWith('/.keep')) continue;
      if (ossKey.startsWith('thumbnails/')) continue;
      let namePart = ossKey.split('/').pop();
      if (namePart === '.keep') continue;
      const timestampPattern = /^\d+-(.+)$/;
      if (timestampPattern.test(namePart)) {
        namePart = namePart.replace(timestampPattern, '$1');
      }
      const sanitizedName = sanitizeFilename(namePart);
      let fileSize = 0;
      try {
        const obj = objects.find(o => o.name === ossKey);
        if (obj && obj.size) fileSize = obj.size;
      } catch (_) {}
      newAssets.push({
        userId,
        name: sanitizedName,
        type: detectType(sanitizedName),
        size: fileSize,
        ossKey,
        thumbnailUrl: null
      });
    }

    let created = 0;
    if (newAssets.length > 0) {
      const pool = getPool();
      const connection = await pool.getConnection();
      try {
        await connection.beginTransaction();
        for (const asset of newAssets) {
          await createAsset(asset);
          created++;
        }
        await connection.commit();
      } catch (error) {
        await connection.rollback();
        throw error;
      } finally {
        connection.release();
      }
    }

    const dbRows = await listAllOssKeys();
    const minioKeySet = new Set(minioKeys);
    const toDeleteIds = dbRows.filter(r => !minioKeySet.has(r.ossKey)).map(r => r.id);
    if (toDeleteIds.length > 0) {
      const pool = getPool();
      try {
        const placeholders = toDeleteIds.map(() => '?').join(',');
        await pool.execute(`DELETE FROM shares WHERE asset_id IN (${placeholders})`, toDeleteIds);
        await pool.execute(`DELETE FROM friend_shares WHERE asset_id IN (${placeholders})`, toDeleteIds);
        Logger.info('Admin sync - Deleted shares for assets', { assetIds: toDeleteIds, count: toDeleteIds.length });
      } catch (shareDeleteError) {
        Logger.warn('Admin sync - Failed to delete shares', { error: shareDeleteError.message, assetIds: toDeleteIds });
      }
    }
    const removed = await deleteByIds(toDeleteIds);

    const filesRoot = path.join(__dirname, '..', '..', 'files');
    const localFilesMap = new Map();
    if (fs.existsSync(filesRoot)) {
      function scanLocalFiles(dir) {
        try {
          if (!fs.existsSync(dir)) return;
          const entries = fs.readdirSync(dir, { withFileTypes: true });
          for (const ent of entries) {
            const fullPath = path.join(dir, ent.name);
            if (ent.isDirectory()) scanLocalFiles(fullPath);
            else if (ent.isFile()) localFilesMap.set(ent.name, true);
          }
        } catch (_) {}
      }
      scanLocalFiles(filesRoot);
    }
    const updates = dbRows.map(row => ({
      id: row.id,
      localMissing: localFilesMap.has(row.ossKey ? path.basename(row.ossKey) : row.name) ? 0 : 1
    }));
    await batchUpdateLocalMissing(updates);

    res.json({ success: true, created, removed, scanned: minioKeys.length, updated: updates.length });
  } catch (e) {
    Logger.error('Admin sync error', { error: e.message, stack: e.stack });
    res.status(500).json({ error: '同步失败' });
  }
});

module.exports = router;
