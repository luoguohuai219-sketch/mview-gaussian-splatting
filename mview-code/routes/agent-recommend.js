/**
 * 智能体推荐、长期记忆等接口 v2.1
 * 
 * 推荐接口：
 *   GET /api/agents/recommended           - 获取推荐（支持多源）
 *   GET /api/agents/recommend-sources      - 获取推荐源列表（前端Tab）
 *   GET /api/agents/trending               - 热门趋势
 *   GET /api/agents/discover               - 发现新领域
 *   GET /api/agents/new-arrivals           - 新人驾到
 *   GET /api/agents/guess-you-like         - 猜你喜欢
 * 
 * 分类接口：
 *   GET /api/agents/classifications        - 获取所有分类
 *   GET /api/agents/by-classification/:type/:key - 按分类获取
 * 
 * 行为追踪：
 *   POST /api/agents/:agentId/track        - 记录用户行为
 *   GET  /api/agents/my-profile            - 获取用户画像
 * 
 * 长期记忆：
 *   GET/POST/DELETE /api/agents/:agentId/memories
 */

const express = require('express');
const router = express.Router();
const { optionalAuth, requireAuth } = require('../middleware/auth');
const { getRecommendedAgents, SCENE_PREFERENCES, getRecommendSources } = require('../models/agent-recommend-v2');
const { getMemories, upsertMemory, deleteMemory } = require('../models/agent-user-memories');
const { getAllClassifications, getAgentsByClassification } = require('../models/agent-classification');
const { trackBehavior, analyzeChatTopics, ensureBehaviorTable, BEHAVIOR_TYPES } = require('../services/user-behavior-tracker');
const { getUserProfile, getImplicitInterests } = require('../models/user-profile');
const Logger = require('../utils/logger');

// 启动时确保行为追踪表存在
ensureBehaviorTable().catch(e => Logger.warn('行为追踪表初始化失败', { error: e.message }));

// ==================== 推荐接口 ====================

/**
 * GET /api/agents/recommended
 * 获取推荐智能体（v2.1 多源推荐）
 * 
 * Query参数:
 *   scene:   场景（feeling_down, want_chat, want_learn等）
 *   source:  推荐源（trending/discovery/newArrivals/collaborative/personalized/quality）
 *            为空则返回多源混合推荐
 *   limit:   返回数量（默认20，最大50）
 *   page:    页码（默认1）
 *   enableDiversity:   是否启用多样性优化（默认true）
 *   enableExploration: 是否启用探索机制（默认true）
 */
router.get('/recommended', optionalAuth, async (req, res) => {
  try {
    const userId = req.user?.id || null;
    const scene = req.query.scene || null;
    const source = req.query.source || null;
    const limit = Math.min(50, Math.max(1, parseInt(req.query.limit, 10) || 20));
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const enableDiversity = req.query.enableDiversity !== 'false';
    const enableExploration = req.query.enableExploration !== 'false';

    const result = await getRecommendedAgents({ 
      userId, 
      scene, 
      source,
      limit, 
      page,
      enableDiversity,
      enableExploration
    });

    res.json({
      success: true,
      ...result,
      scenes: Object.keys(SCENE_PREFERENCES),
      version: '2.1'
    });
  } catch (e) {
    Logger.error('推荐接口失败', { error: e.message });
    res.status(500).json({ success: false, error: e.message });
  }
});

/**
 * GET /api/agents/recommend-sources
 * 获取推荐源列表（前端Tab渲染用）
 */
router.get('/recommend-sources', async (req, res) => {
  try {
    const sources = getRecommendSources();
    res.json({ success: true, sources });
  } catch (e) {
    res.status(500).json({ success: false, error: e.message });
  }
});

/**
 * GET /api/agents/trending
 * 热门趋势智能体
 */
router.get('/trending', optionalAuth, async (req, res) => {
  try {
    const limit = Math.min(50, Math.max(1, parseInt(req.query.limit, 10) || 20));
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    
    const result = await getRecommendedAgents({
      userId: req.user?.id || null,
      source: 'trending',
      limit,
      page,
      enableDiversity: false,
      enableExploration: false
    });
    
    res.json({ success: true, ...result });
  } catch (e) {
    res.status(500).json({ success: false, error: e.message });
  }
});

/**
 * GET /api/agents/discover
 * 发现新领域 - 打破信息茧房
 */
router.get('/discover', optionalAuth, async (req, res) => {
  try {
    const limit = Math.min(50, Math.max(1, parseInt(req.query.limit, 10) || 20));
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    
    const result = await getRecommendedAgents({
      userId: req.user?.id || null,
      source: 'discovery',
      limit,
      page,
      enableDiversity: true,
      enableExploration: false
    });
    
    res.json({ success: true, ...result });
  } catch (e) {
    res.status(500).json({ success: false, error: e.message });
  }
});

/**
 * GET /api/agents/new-arrivals
 * 新人驾到
 */
router.get('/new-arrivals', optionalAuth, async (req, res) => {
  try {
    const limit = Math.min(50, Math.max(1, parseInt(req.query.limit, 10) || 20));
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    
    const result = await getRecommendedAgents({
      userId: req.user?.id || null,
      source: 'newArrivals',
      limit,
      page,
      enableDiversity: false,
      enableExploration: false
    });
    
    res.json({ success: true, ...result });
  } catch (e) {
    res.status(500).json({ success: false, error: e.message });
  }
});

/**
 * GET /api/agents/guess-you-like
 * 猜你喜欢（需要登录）
 */
router.get('/guess-you-like', requireAuth, async (req, res) => {
  try {
    const limit = Math.min(50, Math.max(1, parseInt(req.query.limit, 10) || 20));
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    
    const result = await getRecommendedAgents({
      userId: req.user.id,
      source: 'collaborative',
      limit,
      page,
      enableDiversity: true,
      enableExploration: false
    });
    
    res.json({ success: true, ...result });
  } catch (e) {
    res.status(500).json({ success: false, error: e.message });
  }
});

// ==================== 分类接口 ====================

/**
 * GET /api/agents/classifications
 * 获取所有智能分类
 */
router.get('/classifications', async (req, res) => {
  try {
    const classifications = getAllClassifications();
    res.json({ success: true, classifications });
  } catch (e) {
    res.status(500).json({ success: false, error: e.message });
  }
});

/**
 * GET /api/agents/by-classification/:type/:key
 * 按分类获取智能体
 */
router.get('/by-classification/:type/:key', async (req, res) => {
  try {
    const { type, key } = req.params;
    const limit = Math.min(50, Math.max(1, parseInt(req.query.limit, 10) || 20));
    const offset = Math.max(0, parseInt(req.query.offset, 10) || 0);
    
    const result = await getAgentsByClassification(type, key, { limit, offset });
    res.json({ success: true, ...result });
  } catch (e) {
    res.status(500).json({ success: false, error: e.message });
  }
});

// ==================== 行为追踪接口 ====================

/**
 * POST /api/agents/:agentId/track
 * 记录用户行为（浏览、点击、聊天等）
 */
router.post('/:agentId/track', optionalAuth, async (req, res) => {
  try {
    const userId = req.user?.id;
    if (!userId) return res.json({ success: true, tracked: false }); // 未登录不追踪
    
    const agentId = parseInt(req.params.agentId, 10);
    if (isNaN(agentId)) return res.status(400).json({ success: false, error: '无效的智能体ID' });
    
    const { behaviorType, metadata = {} } = req.body;
    
    // 验证行为类型
    const validTypes = Object.values(BEHAVIOR_TYPES);
    if (!behaviorType || !validTypes.includes(behaviorType)) {
      return res.status(400).json({ 
        success: false, 
        error: '无效的行为类型',
        validTypes 
      });
    }
    
    await trackBehavior(userId, agentId, behaviorType, metadata);
    res.json({ success: true, tracked: true });
  } catch (e) {
    Logger.warn('行为追踪失败', { error: e.message });
    res.json({ success: true, tracked: false }); // 失败也不影响用户
  }
});

/**
 * GET /api/agents/my-profile
 * 获取当前用户的推荐画像（调试/展示用）
 */
router.get('/my-profile', requireAuth, async (req, res) => {
  try {
    const userId = req.user.id;
    const profile = await getUserProfile(userId);
    
    if (!profile) {
      return res.json({ success: true, profile: null, message: '尚无足够数据生成画像' });
    }
    
    // 获取隐式兴趣
    const implicitInterests = await getImplicitInterests(userId);
    
    // 获取话题分析
    const chatTopics = await analyzeChatTopics(userId);
    
    res.json({
      success: true,
      profile: {
        // 显式兴趣（用户主动表达的）
        explicitInterests: profile.interestTags,
        // 隐式兴趣（行为暴露的，用户没说但我们知道）
        implicitInterests,
        // 合并兴趣（推荐引擎使用的）
        mergedInterests: profile.mergedInterests?.slice(0, 20),
        // 聊天统计
        chatStats: profile.chatStats,
        // 推断偏好
        inferredPreferences: profile.inferredPreferences,
        // 活跃时段
        activeHours: profile.activeHours,
        // 话题偏好
        chatTopics,
        // 用户基本信息
        userInfo: profile.userInfo
      }
    });
  } catch (e) {
    Logger.error('获取用户画像失败', { userId: req.user.id, error: e.message });
    res.status(500).json({ success: false, error: '获取画像失败' });
  }
});

// ==================== 长期记忆接口 ====================

router.get('/:agentId/memories', requireAuth, async (req, res) => {
  try {
    const agentId = parseInt(req.params.agentId, 10);
    if (isNaN(agentId)) return res.status(400).json({ success: false, error: '无效的智能体ID' });
    const memories = await getMemories(req.user.id, agentId);
    res.json({ success: true, memories });
  } catch (e) {
    res.status(500).json({ success: false, error: e.message });
  }
});

router.post('/:agentId/memories', requireAuth, async (req, res) => {
  try {
    const agentId = parseInt(req.params.agentId, 10);
    const { memory_key, memory_value } = req.body;
    if (isNaN(agentId) || !memory_key || memory_key.length > 100) {
      return res.status(400).json({ success: false, error: '参数无效' });
    }
    await upsertMemory(req.user.id, agentId, String(memory_key).trim(), memory_value ? String(memory_value) : null);
    const memories = await getMemories(req.user.id, agentId);
    res.json({ success: true, memories });
  } catch (e) {
    res.status(500).json({ success: false, error: e.message });
  }
});

router.delete('/:agentId/memories/:memoryKey', requireAuth, async (req, res) => {
  try {
    const agentId = parseInt(req.params.agentId, 10);
    const memoryKey = decodeURIComponent(req.params.memoryKey || '');
    if (isNaN(agentId) || !memoryKey) return res.status(400).json({ success: false, error: '参数无效' });
    await deleteMemory(req.user.id, agentId, memoryKey);
    const memories = await getMemories(req.user.id, agentId);
    res.json({ success: true, memories });
  } catch (e) {
    res.status(500).json({ success: false, error: e.message });
  }
});

module.exports = router;
