/**
 * 管理后台：资源处理中心（待处理文件列表、状态/备注更新）
 */
const express = require('express');
const router = express.Router();
const { requireAuth, requireAdmin } = require('../../middleware/auth');
const { createError, ERROR_CODES } = require('../../utils/error-handler');
const Logger = require('../../utils/logger');
const { getPool } = require('../../models/db');
const { updateAssetProcessing } = require('../../models/asset');

router.get('/processing/stats', requireAuth, requireAdmin, async (req, res) => {
  try {
    const pool = getPool();
    const [userPending] = await pool.execute(
      'SELECT COUNT(*) as count FROM assets WHERE processing_source = 1 AND processing_status = 1'
    );
    const [outletPending] = await pool.execute(
      'SELECT COUNT(*) as count FROM assets WHERE processing_source = 2 AND processing_status = 1'
    );
    const [todayCompleted] = await pool.execute(
      'SELECT COUNT(*) as count FROM assets WHERE processing_status = 3 AND DATE(processing_updated_at) = CURDATE()'
    );
    const [totalPending] = await pool.execute(
      'SELECT COUNT(*) as count FROM assets WHERE processing_status IN (1, 2)'
    );
    res.json({
      success: true,
      user_pending: userPending[0].count,
      outlet_pending: outletPending[0].count,
      today_completed: todayCompleted[0].count,
      total_pending: totalPending[0].count
    });
  } catch (error) {
    Logger.error('Get processing stats error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '获取统计数据失败'));
  }
});

router.get('/processing/files', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { source, status, search } = req.query;
    const pool = getPool();
    let query = `
      SELECT a.id, a.user_id, a.name, a.type, a.size, a.oss_key, a.processing_status, a.processing_source,
        a.processing_notes, a.processing_updated_at, a.processed_at, a.created_at,
        u.phone as user_phone, u.nickname as user_name,
        lp.nickname AS last_processed_by_name, lp.phone AS last_processed_by_phone
      FROM assets a
      LEFT JOIN users u ON u.id = a.user_id
      LEFT JOIN users lp ON lp.id = a.last_processed_by
      WHERE 1=1
    `;
    const params = [];
    if (source !== undefined && source !== null && source !== '') {
      query += ' AND a.processing_source = ?';
      params.push(parseInt(source, 10));
    }
    if (status !== undefined && status !== null && status !== '') {
      query += ' AND a.processing_status = ?';
      params.push(parseInt(status, 10));
    } else {
      query += ' AND a.processing_status IN (1, 2)';
    }
    if (search) {
      query += ' AND (a.name LIKE ? OR u.phone LIKE ? OR u.nickname LIKE ?)';
      const searchPattern = `%${search}%`;
      params.push(searchPattern, searchPattern, searchPattern);
    }
    query += ' ORDER BY a.created_at DESC LIMIT 1000';
    const [files] = await pool.execute(query, params);
    Logger.operation('ADMIN_GET_PROCESSING_FILES', req.user.id, { source, status, search, resultCount: files.length });
    res.json({ success: true, files });
  } catch (error) {
    Logger.error('Get processing files error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '获取文件列表失败'));
  }
});

router.put('/processing/files/:fileId/status', requireAuth, requireAdmin, async (req, res) => {
  try {
    const fileId = parseInt(req.params.fileId, 10);
    const { status, source, notes } = req.body;
    if (!fileId || Number.isNaN(fileId)) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '文件ID无效'));
    }
    await updateAssetProcessing(fileId, {
      status: status !== undefined ? parseInt(status, 10) : undefined,
      source: source !== undefined ? parseInt(source, 10) : undefined,
      notes,
      updatedBy: req.user.id
    });
    Logger.operation('ADMIN_UPDATE_PROCESSING_STATUS', req.user.id, { fileId, status, source });
    res.json({ success: true, message: '状态已更新' });
  } catch (error) {
    Logger.error('Update processing status error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '更新状态失败'));
  }
});

router.put('/processing/files/:fileId/notes', requireAuth, requireAdmin, async (req, res) => {
  try {
    const fileId = parseInt(req.params.fileId, 10);
    const { notes } = req.body;
    if (!fileId || Number.isNaN(fileId)) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '文件ID无效'));
    }
    await updateAssetProcessing(fileId, { notes, updatedBy: req.user.id });
    Logger.operation('ADMIN_UPDATE_PROCESSING_NOTES', req.user.id, { fileId, notes });
    res.json({ success: true, message: '备注已更新' });
  } catch (error) {
    Logger.error('Update processing notes error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '更新备注失败'));
  }
});

router.put('/processing/files/batch', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { fileIds, status, source, notes } = req.body;
    if (!Array.isArray(fileIds) || fileIds.length === 0) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '请选择要更新的文件'));
    }
    const normalizedIds = fileIds.map(id => parseInt(id, 10)).filter(id => !Number.isNaN(id));
    if (normalizedIds.length === 0) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '文件ID无效'));
    }
    const updates = [];
    const params = [];
    if (status !== undefined && status !== null) {
      const statusInt = parseInt(status, 10);
      updates.push('processing_status = ?');
      params.push(statusInt);
      updates.push('processed_at = ?');
      params.push(statusInt === 3 ? new Date() : null);
    }
    if (source !== undefined && source !== null) {
      updates.push('processing_source = ?');
      params.push(parseInt(source, 10));
    }
    if (notes !== undefined) {
      updates.push('processing_notes = ?');
      params.push(notes || null);
    }
    if (updates.length === 0) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '缺少要更新的字段'));
    }
    updates.push('processing_updated_at = NOW()');
    updates.push('last_processed_by = ?');
    params.push(req.user.id);
    const placeholders = normalizedIds.map(() => '?').join(',');
    params.push(...normalizedIds);
    const pool = getPool();
    await pool.execute(
      `UPDATE assets SET ${updates.join(', ')} WHERE id IN (${placeholders})`,
      params
    );
    Logger.operation('ADMIN_BATCH_UPDATE_PROCESSING', req.user.id, { fileIds: normalizedIds, status, source, notes });
    res.json({ success: true, message: '批量更新成功', affected: normalizedIds.length });
  } catch (error) {
    Logger.error('Batch update processing error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '批量更新失败'));
  }
});

module.exports = router;
