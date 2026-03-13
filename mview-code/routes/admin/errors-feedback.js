/**
 * 管理后台：用户反馈、前端错误管理
 */
const express = require('express');
const router = express.Router();
const { requireAuth, requireAdmin } = require('../../middleware/auth');
const { createError, ERROR_CODES } = require('../../utils/error-handler');
const Logger = require('../../utils/logger');
const { getPool } = require('../../models/db');
const { getCurrentUserId } = require('../../utils/request-context');
const { getErrors, getErrorById, resolveError, getErrorStats } = require('../../models/frontend-error');

// ==================== 用户反馈 ====================
router.get('/feedback', requireAuth, requireAdmin, async (req, res) => {
  try {
    const pool = getPool();
    const page = parseInt(req.query.page) || 1;
    const pageSize = parseInt(req.query.pageSize) || 20;
    const offset = (page - 1) * pageSize;
    const status = req.query.status;
    const userId = req.query.userId;
    let whereConditions = ['m.receiver_id = 0', 'm.status != 0'];
    const queryParams = [];
    if (status === 'unread') whereConditions.push('m.is_read = 0');
    else if (status === 'read') whereConditions.push('m.is_read = 1');
    if (userId) {
      whereConditions.push('m.sender_id = ?');
      queryParams.push(parseInt(userId));
    }
    const whereClause = 'WHERE ' + whereConditions.join(' AND ');
    const [countRows] = await pool.execute(`SELECT COUNT(*) as total FROM messages m ${whereClause}`, queryParams);
    const total = countRows[0].total;
    const [rows] = await pool.execute(`
      SELECT m.id, m.sender_id, m.content, m.message_type, m.asset_id, m.is_read, m.created_at, m.status,
        u.phone, u.nickname, u.avatar_url
      FROM messages m
      LEFT JOIN users u ON m.sender_id = u.id
      ${whereClause}
      ORDER BY m.created_at DESC
      LIMIT ? OFFSET ?
    `, [...queryParams, pageSize, offset]);
    Logger.operation('ADMIN_VIEW_FEEDBACK', req.user.id, { page, pageSize, total });
    res.json({ success: true, feedback: rows, pagination: { page, pageSize, total, totalPages: Math.ceil(total / pageSize) } });
  } catch (error) {
    Logger.error('Admin view feedback error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '获取反馈列表失败: ' + error.message));
  }
});

router.post('/feedback/:messageId/read', requireAuth, requireAdmin, async (req, res) => {
  try {
    const messageId = parseInt(req.params.messageId);
    const pool = getPool();
    const [rows] = await pool.execute('SELECT id FROM messages WHERE id = ? AND receiver_id = 0', [messageId]);
    if (rows.length === 0) return res.status(404).json(createError(ERROR_CODES.NOT_FOUND, '反馈消息不存在'));
    await pool.execute('UPDATE messages SET is_read = 1 WHERE id = ?', [messageId]);
    Logger.operation('ADMIN_MARK_FEEDBACK_READ', req.user.id, { messageId });
    res.json({ success: true, message: '标记为已读成功' });
  } catch (error) {
    Logger.error('Admin mark feedback read error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '标记已读失败: ' + error.message));
  }
});

router.post('/feedback/batch-read', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { messageIds } = req.body;
    if (!messageIds || !Array.isArray(messageIds) || messageIds.length === 0) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '请选择要标记的消息'));
    }
    const pool = getPool();
    const placeholders = messageIds.map(() => '?').join(',');
    const [result] = await pool.execute(
      `UPDATE messages SET is_read = 1 WHERE id IN (${placeholders}) AND receiver_id = 0`,
      messageIds
    );
    Logger.operation('ADMIN_BATCH_MARK_FEEDBACK_READ', req.user.id, { messageIds, affected: result.affectedRows });
    res.json({ success: true, message: `已标记 ${result.affectedRows} 条反馈为已读` });
  } catch (error) {
    Logger.error('Admin batch mark feedback read error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '批量标记已读失败: ' + error.message));
  }
});

router.put('/feedback/:messageId/status', requireAuth, requireAdmin, async (req, res) => {
  try {
    const messageId = parseInt(req.params.messageId);
    const { feedbackStatus } = req.body;
    if (!feedbackStatus || !['pending', 'processing', 'resolved', 'closed'].includes(feedbackStatus)) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '反馈状态无效，必须是：pending, processing, resolved, closed'));
    }
    const pool = getPool();
    const [feedbackRows] = await pool.execute('SELECT id FROM messages WHERE id = ? AND receiver_id = 0', [messageId]);
    if (feedbackRows.length === 0) return res.status(404).json(createError(ERROR_CODES.NOT_FOUND, '反馈消息不存在'));
    await pool.execute('UPDATE messages SET feedback_status = ? WHERE id = ?', [feedbackStatus, messageId]);
    Logger.operation('ADMIN_UPDATE_FEEDBACK_STATUS', req.user.id, { messageId, feedbackStatus });
    res.json({ success: true, message: '反馈状态更新成功' });
  } catch (error) {
    Logger.error('Admin update feedback status error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '更新反馈状态失败: ' + error.message));
  }
});

router.post('/feedback/:messageId/reply', requireAuth, requireAdmin, async (req, res) => {
  try {
    const messageId = parseInt(req.params.messageId);
    const { content } = req.body;
    const adminId = req.user.id;
    if (!content || !content.trim()) return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '回复内容不能为空'));
    if (content.length > 1000) return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '回复内容不能超过1000字'));
    const pool = getPool();
    const [feedbackRows] = await pool.execute('SELECT sender_id, receiver_id FROM messages WHERE id = ? AND receiver_id = 0', [messageId]);
    if (feedbackRows.length === 0) return res.status(404).json(createError(ERROR_CODES.NOT_FOUND, '反馈消息不存在'));
    const feedback = feedbackRows[0];
    const userId = feedback.sender_id;
    const { ensureSystemServiceUser } = require('../../models/user');
    await ensureSystemServiceUser();
    const { sendMessage } = require('../../models/message');
    const replyMessageId = await sendMessage(0, userId, content.trim(), 1, null, null, null, null);
    await pool.execute('UPDATE messages SET is_read = 1 WHERE id = ?', [messageId]);
    Logger.operation('ADMIN_REPLY_FEEDBACK', adminId, { feedbackMessageId: messageId, replyMessageId, userId, contentLength: content.length });
    res.json({ success: true, message: '回复成功', replyMessageId, userId });
  } catch (error) {
    Logger.error('Admin reply feedback error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '回复失败: ' + error.message));
  }
});

// ==================== 前端错误 ====================
router.get('/errors', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { page = 1, pageSize = 20, type = null, resolved = null, userId = null, startDate = null, endDate = null, search = null } = req.query;
    const options = {
      page: parseInt(page) || 1,
      pageSize: parseInt(pageSize) || 20,
      type: type && type !== 'all' ? type : null,
      resolved: resolved && resolved !== 'all' ? (resolved === 'true' || resolved === '1' ? true : resolved === 'false' || resolved === '0' ? false : null) : null,
      userId: userId ? parseInt(userId) : null,
      startDate: startDate || null,
      endDate: endDate || null,
      search: search && search.trim() ? search.trim() : null
    };
    const result = await getErrors(options);
    Logger.operation('ADMIN_GET_ERRORS', req.user.id, { options });
    res.json({ success: true, ...result });
  } catch (error) {
    Logger.error('Admin get errors error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '获取错误列表失败: ' + error.message));
  }
});

router.get('/errors/:id', requireAuth, requireAdmin, async (req, res) => {
  try {
    const id = parseInt(req.params.id);
    if (isNaN(id)) return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '错误ID无效'));
    const error = await getErrorById(id);
    if (!error) return res.status(404).json(createError(ERROR_CODES.NOT_FOUND, '错误不存在'));
    Logger.operation('ADMIN_GET_ERROR_DETAIL', req.user.id, { errorId: id });
    res.json({ success: true, error });
  } catch (error) {
    Logger.error('Admin get error detail error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '获取错误详情失败: ' + error.message));
  }
});

router.put('/errors/:id/resolve', requireAuth, requireAdmin, async (req, res) => {
  try {
    const id = parseInt(req.params.id);
    const { notes } = req.body;
    if (isNaN(id)) return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '错误ID无效'));
    await resolveError(id, req.user.id, notes || null);
    Logger.operation('ADMIN_RESOLVE_ERROR', req.user.id, { errorId: id, notes });
    res.json({ success: true, message: '错误已标记为已解决' });
  } catch (error) {
    Logger.error('Admin resolve error error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '标记错误失败: ' + error.message));
  }
});

router.get('/errors/stats', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { startDate = null, endDate = null } = req.query;
    const options = { startDate: startDate || null, endDate: endDate || null };
    const stats = await getErrorStats(options);
    Logger.operation('ADMIN_GET_ERROR_STATS', req.user.id, { options });
    res.json({ success: true, stats });
  } catch (error) {
    Logger.error('Admin get error stats error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '获取错误统计失败: ' + error.message));
  }
});

module.exports = router;
