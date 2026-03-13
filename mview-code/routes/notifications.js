// 通知系统相关路由（支持已读、删除，回收站保留一个月）
const express = require('express');
const router = express.Router();
const { createError, ERROR_CODES } = require('../utils/error-handler');
const Logger = require('../utils/logger');
const { requireAuth } = require('../middleware/auth');
const { getPool } = require('../models/db');

// 确保 notifications 表有 deleted_at 列（软删除 / 回收站）
async function ensureDeletedAtColumn() {
  const pool = getPool();
  try {
    await pool.query('ALTER TABLE notifications ADD COLUMN deleted_at DATETIME NULL DEFAULT NULL COMMENT \'删除时间，非空表示已移入回收站\'');
  } catch (e) {
    if (e.code !== 'ER_DUP_FIELDNAME') Logger.warn('notifications deleted_at column', { error: e.message });
  }
}

// 获取通知列表（不含已删除）
router.get('/', requireAuth, async (req, res) => {
  try {
    await ensureDeletedAtColumn();
    const userId = parseInt(req.user.id);
    const { page = 1, pageSize, size, unreadOnly = false } = req.query;
    const actualPageSize = parseInt(pageSize || size || 20);
    const actualPage = parseInt(page);
    const pool = getPool();
    const offset = (actualPage - 1) * actualPageSize;
    const limitValue = Math.max(1, Math.floor(actualPageSize));
    const offsetValue = Math.max(0, Math.floor(offset));

    const whereParams = [userId];
    let whereClause = 'user_id = ? AND deleted_at IS NULL';
    if (unreadOnly === 'true') {
      whereClause += ' AND is_read = 0';
    }

    const [countResult] = await pool.execute(
      `SELECT COUNT(*) as total FROM notifications WHERE ${whereClause}`,
      whereParams
    );
    const total = countResult[0].total;
    const limitOffset = `LIMIT ${limitValue} OFFSET ${offsetValue}`;

    const [notifications] = await pool.execute(
      `SELECT id, type, title, content, link_type, link_id, is_read, created_at
       FROM notifications
       WHERE ${whereClause}
       ORDER BY created_at DESC
       ${limitOffset}`,
      whereParams
    );

    res.json({
      success: true,
      notifications: notifications.map(n => ({
        id: n.id,
        type: n.type,
        title: n.title,
        content: n.content,
        linkType: n.link_type,
        linkId: n.link_id,
        isRead: n.is_read === 1,
        createdAt: n.created_at
      })),
      total,
      page: actualPage,
      pageSize: actualPageSize,
      totalPages: Math.ceil(total / actualPageSize)
    });
  } catch (error) {
    Logger.error('Get notifications error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, `获取通知失败: ${error.message}`));
  }
});

// 回收站列表（已删除，且自动清理超过 1 个月的）
router.get('/recycle', requireAuth, async (req, res) => {
  try {
    await ensureDeletedAtColumn();
    const userId = req.user.id;
    const pool = getPool();
    await pool.execute(
      'DELETE FROM notifications WHERE user_id = ? AND deleted_at IS NOT NULL AND deleted_at < DATE_SUB(NOW(), INTERVAL 1 MONTH)',
      [userId]
    );
    const [list] = await pool.execute(
      `SELECT id, type, title, content, link_type, link_id, is_read, created_at, deleted_at
       FROM notifications WHERE user_id = ? AND deleted_at IS NOT NULL
       ORDER BY deleted_at DESC`,
      [userId]
    );
    res.json({
      success: true,
      notifications: list.map(n => ({
        id: n.id,
        type: n.type,
        title: n.title,
        content: n.content,
        linkType: n.link_type,
        linkId: n.link_id,
        isRead: n.is_read === 1,
        createdAt: n.created_at,
        deletedAt: n.deleted_at
      }))
    });
  } catch (error) {
    Logger.error('Get notifications recycle error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '获取回收站失败'));
  }
});

// 删除单条（移入回收站）
router.post('/:id/delete', requireAuth, async (req, res) => {
  try {
    await ensureDeletedAtColumn();
    const userId = req.user.id;
    const id = req.params.id;
    const pool = getPool();
    const [result] = await pool.execute(
      'UPDATE notifications SET deleted_at = NOW() WHERE id = ? AND user_id = ? AND deleted_at IS NULL',
      [id, userId]
    );
    if (result.affectedRows === 0) {
      return res.status(404).json(createError(ERROR_CODES.NOT_FOUND, '通知不存在或已删除'));
    }
    res.json({ success: true, message: '已移入回收站' });
  } catch (error) {
    Logger.error('Delete notification error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '删除失败'));
  }
});

// 批量删除（移入回收站）
router.post('/bulk-delete', requireAuth, async (req, res) => {
  try {
    await ensureDeletedAtColumn();
    const userId = req.user.id;
    const ids = req.body && req.body.ids ? (Array.isArray(req.body.ids) ? req.body.ids : [req.body.ids]) : [];
    const validIds = ids.filter(id => parseInt(id, 10) > 0).map(id => parseInt(id, 10));
    if (validIds.length === 0) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '请选择要删除的消息'));
    }
    const pool = getPool();
    const placeholders = validIds.map(() => '?').join(',');
    const [result] = await pool.execute(
      `UPDATE notifications SET deleted_at = NOW() WHERE user_id = ? AND deleted_at IS NULL AND id IN (${placeholders})`,
      [userId, ...validIds]
    );
    res.json({ success: true, message: '已移入回收站', deleted: result.affectedRows });
  } catch (error) {
    Logger.error('Bulk delete notifications error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '批量删除失败'));
  }
});

// 获取未读通知数量（不含已删除）
router.get('/unread-count', requireAuth, async (req, res) => {
  try {
    await ensureDeletedAtColumn();
    const userId = req.user.id;
    const pool = getPool();
    const [result] = await pool.execute(
      'SELECT COUNT(*) as count FROM notifications WHERE user_id = ? AND is_read = 0 AND deleted_at IS NULL',
      [userId]
    );
    
    res.json({
      success: true,
      unreadCount: result[0].count
    });
  } catch (error) {
    Logger.error('Get unread count error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '获取未读数量失败'));
  }
});

// 标记通知为已读
router.post('/:id/read', requireAuth, async (req, res) => {
  try {
    const userId = req.user.id;
    const notificationId = req.params.id;
    const pool = getPool();
    const [result] = await pool.execute(
      'UPDATE notifications SET is_read = 1 WHERE id = ? AND user_id = ? AND deleted_at IS NULL',
      [notificationId, userId]
    );
    
    if (result.affectedRows === 0) {
      return res.status(404).json(createError(ERROR_CODES.NOT_FOUND, '通知不存在'));
    }
    
    res.json({
      success: true,
      message: '已标记为已读'
    });
  } catch (error) {
    Logger.error('Mark notification read error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '标记已读失败'));
  }
});

// 标记所有通知为已读
router.post('/read-all', requireAuth, async (req, res) => {
  try {
    const userId = req.user.id;
    const pool = getPool();
    await pool.execute(
      'UPDATE notifications SET is_read = 1 WHERE user_id = ? AND is_read = 0 AND deleted_at IS NULL',
      [userId]
    );
    
    res.json({
      success: true,
      message: '所有通知已标记为已读'
    });
  } catch (error) {
    Logger.error('Mark all notifications read error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '标记已读失败'));
  }
});

module.exports = router;

