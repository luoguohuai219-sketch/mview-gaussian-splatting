/**
 * 用户隐私权利相关路由
 * 实现《个人信息保护法》规定的用户权利
 */

const express = require('express');
const router = express.Router();
const { requireAuth } = require('../middleware/auth');
const { createError, ERROR_CODES } = require('../utils/error-handler');
const Logger = require('../utils/logger');
const { getPool } = require('../models/db');
const { findById } = require('../models/user');
const { listAssetsByUser } = require('../models/asset');
const { getChatHistory } = require('../models/message');
const { listFriendsByUser } = require('../models/friend');
const { getUserConsents } = require('../models/user-consent');
const { logPrivacyAccess } = require('../models/privacy-audit-log');

/**
 * 获取用户个人信息
 * GET /api/privacy/my-data
 */
router.get('/my-data', requireAuth, async (req, res) => {
  try {
    const userId = req.user.id;

    const pool = getPool();

    // 获取用户基本信息
    const user = await findById(userId);
    if (!user) {
      return res.status(404).json(createError(ERROR_CODES.USER_NOT_FOUND, '用户不存在'));
    }

    // 获取用户资产列表
    const assets = await listAssetsByUser(userId, 1, 1000); // 获取所有资产

    // 获取用户同意记录
    const consents = await getUserConsents(userId);

    // 获取好友列表
    const friends = await listFriendsByUser(userId);

    // 构建个人信息对象
    const personalData = {
      // 基本信息
      basicInfo: {
        id: user.id,
        phone: user.phone,
        nickname: user.nickname,
        email: user.email,
        bio: user.bio,
        avatarUrl: user.avatar_url,
        role: user.role,
        status: user.status,
        createdAt: user.created_at,
        updatedAt: user.updated_at
      },
      // 账户信息
      accountInfo: {
        points: user.points || 0,
        membershipLevel: user.membership_level || 0,
        storageQuota: user.storage_quota || 0,
        storageUsed: user.storage_used || 0
      },
      // 未成年人保护信息（如果适用）
      minorProtection: user.birth_date ? {
        birthDate: user.birth_date,
        ageVerified: user.age_verified,
        isMinorMode: user.is_minor_mode,
        guardianPhone: user.guardian_phone ? user.guardian_phone.replace(/(\d{3})\d{4}(\d{4})/, '$1****$2') : null, // 脱敏显示
        guardianConsent: user.guardian_consent,
        guardianConsentAt: user.guardian_consent_at
      } : null,
      // 资产信息
      assets: {
        total: assets.total || 0,
        list: assets.assets || []
      },
      // 好友信息
      friends: {
        total: friends.length,
        list: friends.map(f => ({
          id: f.id,
          phone: f.phone ? f.phone.replace(/(\d{3})\d{4}(\d{4})/, '$1****$2') : null, // 脱敏显示
          nickname: f.nickname,
          avatarUrl: f.avatar_url
        }))
      },
      // 同意记录
      consents: consents || []
    };

    Logger.operation('USER_DATA_VIEWED', userId, { dataTypes: Object.keys(personalData) });

    // 记录隐私访问日志
    await logPrivacyAccess(
      userId,
      userId, // 用户查看自己的数据
      'view',
      { dataTypes: Object.keys(personalData) },
      req.ip,
      req.headers['user-agent'] || ''
    );

    res.json({
      success: true,
      data: personalData
    });
  } catch (error) {
    Logger.error('Get user data error', { userId: req.user?.id, error: error.message });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '获取个人信息失败: ' + error.message));
  }
});

/**
 * 导出用户数据
 * GET /api/privacy/export-data
 */
router.get('/export-data', requireAuth, async (req, res) => {
  try {
    const userId = req.user.id;
    const format = req.query.format || 'json'; // 'json' or 'csv'

    const pool = getPool();

    // 获取用户基本信息
    const user = await findById(userId);
    if (!user) {
      return res.status(404).json(createError(ERROR_CODES.USER_NOT_FOUND, '用户不存在'));
    }

    // 获取用户资产列表
    const assets = await listAssetsByUser(userId, 1, 10000);

    // 获取聊天记录（简化：只获取消息统计信息）
    // 注意：由于getChatHistory需要friendId，这里只获取消息统计
    const [messageStats] = await pool.execute(
      `SELECT COUNT(*) as total, 
              COUNT(DISTINCT receiver_id) as chatCount,
              MIN(created_at) as firstMessage,
              MAX(created_at) as lastMessage
       FROM messages 
       WHERE sender_id = ? OR receiver_id = ?`,
      [userId, userId]
    );
    
    const messages = {
      total: messageStats[0]?.total || 0,
      chatCount: messageStats[0]?.chatCount || 0,
      firstMessage: messageStats[0]?.firstMessage,
      lastMessage: messageStats[0]?.lastMessage
    };

    // 获取好友列表
    const friends = await listFriendsByUser(userId);

    // 获取用户同意记录
    const consents = await getUserConsents(userId);

    // 构建导出数据
    const exportData = {
      exportDate: new Date().toISOString(),
      user: {
        id: user.id,
        phone: user.phone,
        nickname: user.nickname,
        email: user.email,
        bio: user.bio,
        role: user.role,
        status: user.status,
        points: user.points || 0,
        membershipLevel: user.membership_level || 0,
        storageQuota: user.storage_quota || 0,
        storageUsed: user.storage_used || 0,
        createdAt: user.created_at,
        updatedAt: user.updated_at
      },
      assets: assets.assets || [],
      messages: messages,
      friends: friends.map(f => ({
        id: f.id,
        phone: f.phone,
        nickname: f.nickname
      })),
      consents: consents || []
    };

    if (format === 'csv') {
      // CSV格式导出（简化版，只导出基本信息）
      const csvRows = [];
      csvRows.push('字段,值');
      csvRows.push(`用户ID,${exportData.user.id}`);
      csvRows.push(`手机号,${exportData.user.phone}`);
      csvRows.push(`昵称,${exportData.user.nickname || ''}`);
      csvRows.push(`邮箱,${exportData.user.email || ''}`);
      csvRows.push(`积分,${exportData.user.points}`);
      csvRows.push(`会员等级,${exportData.user.membershipLevel}`);
      csvRows.push(`注册时间,${exportData.user.createdAt}`);
      csvRows.push(`资产数量,${exportData.assets.length}`);
      csvRows.push(`好友数量,${exportData.friends.length}`);
      csvRows.push(`消息数量,${exportData.messages.length}`);
      csvRows.push(`同意记录数量,${exportData.consents.length}`);

      const csv = csvRows.join('\n');
      const filename = `user-data-${userId}-${Date.now()}.csv`;

      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      res.send('\ufeff' + csv); // 添加BOM以支持Excel正确显示中文
    } else {
      // JSON格式导出
      const json = JSON.stringify(exportData, null, 2);
      const filename = `user-data-${userId}-${Date.now()}.json`;

      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      res.send(json);
    }

    Logger.operation('USER_DATA_EXPORTED', userId, { format });

    // 记录隐私访问日志
    await logPrivacyAccess(
      userId,
      userId, // 用户导出自己的数据
      'export',
      { format, dataTypes: ['user', 'assets', 'messages', 'friends', 'consents'] },
      req.ip,
      req.headers['user-agent'] || ''
    );
  } catch (error) {
    Logger.error('Export user data error', { userId: req.user?.id, error: error.message });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '导出数据失败: ' + error.message));
  }
});

/**
 * 撤回同意
 * POST /api/privacy/withdraw-consent
 */
router.post('/withdraw-consent', requireAuth, async (req, res) => {
  try {
    const userId = req.user.id;
    const { consentType } = req.body; // 'privacy_policy' or 'user_agreement'

    if (!consentType || !['privacy_policy', 'user_agreement'].includes(consentType)) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '同意类型无效'));
    }

    const pool = getPool();

    // 记录撤回同意操作（不删除原记录，而是标记为撤回）
    await pool.execute(
      `INSERT INTO user_consents (user_id, consent_type, version, consented_at, ip_address, user_agent)
       VALUES (?, ?, ?, NOW(), ?, ?)`,
      [
        userId,
        consentType,
        'withdrawn',
        req.ip,
        req.headers['user-agent'] || ''
      ]
    );

    Logger.operation('USER_CONSENT_WITHDRAWN', userId, { consentType, ip: req.ip });

    // 记录隐私访问日志
    await logPrivacyAccess(
      userId,
      userId,
      'withdraw_consent',
      { consentType },
      req.ip,
      req.headers['user-agent'] || ''
    );

    res.json({
      success: true,
      message: '已撤回同意，我们将停止处理非必要信息'
    });
  } catch (error) {
    Logger.error('Withdraw consent error', { userId: req.user?.id, error: error.message });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '撤回同意失败: ' + error.message));
  }
});

/**
 * 申请账户注销
 * POST /api/privacy/delete-account
 */
router.post('/delete-account', requireAuth, async (req, res) => {
  try {
    const userId = req.user.id;
    const { password, reason } = req.body; // 可选：密码验证和注销原因

    const pool = getPool();

    // 检查用户是否存在
    const user = await findById(userId);
    if (!user) {
      return res.status(404).json(createError(ERROR_CODES.USER_NOT_FOUND, '用户不存在'));
    }

    // 标记账户为待删除状态（30天延迟删除）
    const deleteAt = new Date();
    deleteAt.setDate(deleteAt.getDate() + 30); // 30天后删除

    await pool.execute(
      `UPDATE users 
       SET status = 2, 
           deleted_at = ?,
           delete_reason = ?
       WHERE id = ?`,
      [deleteAt, reason || '用户主动申请注销', userId]
    );

    // 记录注销申请
    await pool.execute(
      `INSERT INTO user_consents (user_id, consent_type, version, consented_at, ip_address, user_agent)
       VALUES (?, ?, ?, NOW(), ?, ?)`,
      [
        userId,
        'account_deletion',
        'pending',
        req.ip,
        req.headers['user-agent'] || ''
      ]
    );

    Logger.operation('USER_ACCOUNT_DELETION_REQUESTED', userId, {
      deleteAt: deleteAt.toISOString(),
      reason: reason || '用户主动申请注销',
      ip: req.ip
    });

    // 记录隐私访问日志
    await logPrivacyAccess(
      userId,
      userId,
      'delete',
      { type: 'account_deletion', reason: reason || '用户主动申请注销', deleteAt: deleteAt.toISOString() },
      req.ip,
      req.headers['user-agent'] || ''
    );

    res.json({
      success: true,
      message: '账户注销申请已提交，账户将在30天后永久删除。在此期间您可以随时联系客服取消注销。',
      deleteAt: deleteAt.toISOString()
    });
  } catch (error) {
    Logger.error('Delete account error', { userId: req.user?.id, error: error.message });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '申请账户注销失败: ' + error.message));
  }
});

/**
 * 获取隐私访问日志
 * GET /api/privacy/audit-logs
 */
router.get('/audit-logs', requireAuth, async (req, res) => {
  try {
    const userId = req.user.id;
    const page = parseInt(req.query.page) || 1;
    const pageSize = parseInt(req.query.pageSize) || 50;

    const { getUserPrivacyLogs } = require('../models/privacy-audit-log');
    const result = await getUserPrivacyLogs(userId, page, pageSize);

    res.json({
      success: true,
      ...result
    });
  } catch (error) {
    Logger.error('Get privacy audit logs error', { userId: req.user?.id, error: error.message });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '获取访问日志失败: ' + error.message));
  }
});

/**
 * 取消账户注销申请
 * POST /api/privacy/cancel-deletion
 */
router.post('/cancel-deletion', requireAuth, async (req, res) => {
  try {
    const userId = req.user.id;

    const pool = getPool();

    // 检查用户是否处于待删除状态
    const user = await findById(userId);
    if (!user) {
      return res.status(404).json(createError(ERROR_CODES.USER_NOT_FOUND, '用户不存在'));
    }

    if (user.status !== 2) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '账户未处于待删除状态'));
    }

    // 取消删除，恢复账户状态
    await pool.execute(
      `UPDATE users 
       SET status = 1, 
           deleted_at = NULL,
           delete_reason = NULL
       WHERE id = ?`,
      [userId]
    );

    Logger.operation('USER_ACCOUNT_DELETION_CANCELLED', userId);

    res.json({
      success: true,
      message: '账户注销申请已取消，账户已恢复正常'
    });
  } catch (error) {
    Logger.error('Cancel deletion error', { userId: req.user?.id, error: error.message });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '取消注销申请失败: ' + error.message));
  }
});

module.exports = router;
