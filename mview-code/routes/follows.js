/**
 * 用户关注路由（人 + 智能体）
 * 单向关注，与亲友（双向好友）区分
 */

const express = require('express');
const router = express.Router();
const { requireAuth, optionalAuth } = require('../middleware/auth');
const { createError, ERROR_CODES } = require('../utils/error-handler');
const Logger = require('../utils/logger');
const {
  follow,
  unfollow,
  isFollowing,
  getFolloweeIds,
  getStatsForProfile,
  listMyFollows
} = require('../models/follow');

/**
 * POST /api/follows
 * 关注
 * Body: { followeeType: 'user'|'agent', followeeId: number }
 */
router.post('/', requireAuth, async (req, res) => {
  try {
    const userId = req.user?.id;
    if (!userId) {
      return res.status(401).json(createError(ERROR_CODES.UNAUTHORIZED, '请先登录'));
    }
    const { followeeType, followeeId } = req.body;
    if (!followeeType || !['user', 'agent'].includes(followeeType)) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, 'followeeType 必须是 user 或 agent'));
    }
    const fid = parseInt(followeeId, 10);
    if (isNaN(fid)) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, 'followeeId 无效'));
    }
    if (followeeType === 'user' && fid === userId) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '不能关注自己'));
    }
    await follow(userId, followeeType, fid);
    res.json({ success: true, message: '关注成功' });
  } catch (e) {
    Logger.error('关注失败', { error: e.message });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '关注失败'));
  }
});

/**
 * DELETE /api/follows
 * 取关
 * Query: followeeType, followeeId
 */
router.delete('/', requireAuth, async (req, res) => {
  try {
    const userId = req.user?.id;
    if (!userId) {
      return res.status(401).json(createError(ERROR_CODES.UNAUTHORIZED, '请先登录'));
    }
    const { followeeType, followeeId } = req.query;
    if (!followeeType || !['user', 'agent'].includes(followeeType)) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, 'followeeType 必须是 user 或 agent'));
    }
    await unfollow(userId, followeeType, followeeId);
    res.json({ success: true, message: '已取关' });
  } catch (e) {
    Logger.error('取关失败', { error: e.message });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '取关失败'));
  }
});

/**
 * GET /api/follows/check
 * 检查是否已关注
 * Query: followeeType, followeeId
 */
router.get('/check', requireAuth, async (req, res) => {
  try {
    const userId = req.user?.id;
    if (!userId) {
      return res.json({ success: true, following: false });
    }
    const { followeeType, followeeId } = req.query;
    if (!followeeType || !followeeId) {
      return res.json({ success: true, following: false });
    }
    const following = await isFollowing(userId, followeeType, followeeId);
    res.json({ success: true, following });
  } catch (e) {
    Logger.error('检查关注失败', { error: e.message });
    res.json({ success: true, following: false });
  }
});

/**
 * GET /api/follows/stats
 * 关注统计（个人主页用）
 * Query: ownerType=user|agent, ownerId=用户ID或智能体ID
 */
router.get('/stats', optionalAuth, async (req, res) => {
  try {
    const { ownerType, ownerId } = req.query;
    if (!ownerType || !ownerId || !['user', 'agent'].includes(ownerType)) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, 'ownerType、ownerId 必填'));
    }
    const stats = await getStatsForProfile(ownerType, ownerId);
    res.json({ success: true, ...stats });
  } catch (e) {
    Logger.error('获取关注统计失败', { error: e.message });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '获取统计失败'));
  }
});

/**
 * GET /api/follows/me
 * 我的关注列表
 * Query: page, pageSize, type=user|agent
 */
router.get('/me', requireAuth, async (req, res) => {
  try {
    const userId = req.user?.id;
    if (!userId) {
      return res.status(401).json(createError(ERROR_CODES.UNAUTHORIZED, '请先登录'));
    }
    const { page = 1, pageSize = 20, type } = req.query;
    const result = await listMyFollows(userId, {
      page: parseInt(page, 10) || 1,
      pageSize: parseInt(pageSize, 10) || 20,
      type: type === 'user' || type === 'agent' ? type : null
    });
    res.json({ success: true, ...result });
  } catch (e) {
    Logger.error('获取关注列表失败', { error: e.message });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '获取列表失败'));
  }
});

module.exports = router;
