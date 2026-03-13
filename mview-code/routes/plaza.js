/**
 * 广场笔记路由
 * 支持管理员代发、定时自动发布
 */

const express = require('express');
const router = express.Router();
const { requireAuth } = require('../middleware/auth');
const { createError, ERROR_CODES } = require('../utils/error-handler');
const Logger = require('../utils/logger');
const { createPost, getPosts, getPostById, updatePost, deletePost } = require('../models/plaza');
const { getAgentById } = require('../models/ai-agents');
const { getAgentLocation } = require('../models/ai-agent-location');
const minioService = require('../services/minio.service');
const { getPool } = require('../models/db');
const { getFolloweeIds } = require('../models/follow');
const { optionalAuth } = require('../middleware/auth');
const { UNIFIED_INTERESTS } = require('../config/interests');

/** 首次请求时若表不存在则创建（自愈） */
async function ensurePlazaTable() {
  const pool = getPool();
  try {
    await pool.query(`
    CREATE TABLE IF NOT EXISTS plaza_posts (
      id BIGINT PRIMARY KEY AUTO_INCREMENT,
      user_id VARCHAR(64) NOT NULL COMMENT '发布者',
      user_name VARCHAR(100) NOT NULL,
      user_avatar VARCHAR(500) DEFAULT NULL,
      title VARCHAR(200) DEFAULT '',
      text TEXT,
      location VARCHAR(200) DEFAULT '',
      privacy ENUM('public','followers','private') DEFAULT 'public',
      category VARCHAR(50) DEFAULT 'recommend',
      media JSON,
      like_count INT DEFAULT 0,
      comment_count INT DEFAULT 0,
      collect_count INT DEFAULT 0,
      source ENUM('manual','agent_tool','admin','scheduled') DEFAULT 'manual',
      agent_id INT NULL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      INDEX idx_user_id (user_id),
      INDEX idx_agent_id (agent_id),
      INDEX idx_created_at (created_at),
      INDEX idx_category (category)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='广场笔记'
  `);
    Logger.info('plaza_posts 表已创建');
    
    // 防御性检查并添加 category 列（若表是旧版本创建，CREATE TABLE IF NOT EXISTS 不会加新列）
    try {
      const [cols] = await pool.query(`
        SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS
        WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'plaza_posts' AND COLUMN_NAME = 'category'
      `);
      if (!cols || cols.length === 0) {
        await pool.query(`ALTER TABLE plaza_posts ADD COLUMN category VARCHAR(50) DEFAULT 'recommend' AFTER privacy`);
        await pool.query(`ALTER TABLE plaza_posts ADD INDEX idx_category (category)`);
        Logger.info('plaza_posts 表已补充 category 列及索引');
      }
    } catch (colErr) {
      Logger.warn('检查/添加 category 列失败（可能已存在）', { error: colErr.message });
    }
  } catch (e) {
    Logger.error('ensurePlazaTable failed', { error: e.message, code: e.code });
    throw e;
  }
}

/**
 * 将 media 中的 base64 上传到 MinIO，替换为 ossKey（避免请求体过大导致 MySQL 失败）
 */
async function processPlazaMedia(media, userId) {
  if (!Array.isArray(media) || media.length === 0) return media;
  const processed = [];
  for (let i = 0; i < media.length; i++) {
    const item = media[i];
    if (!item || typeof item !== 'object') continue;
    if (item.url) {
      processed.push(item);
      continue;
    }
    const dataUrl = item.data;
    if (!dataUrl || typeof dataUrl !== 'string' || !dataUrl.startsWith('data:')) {
      processed.push(item);
      continue;
    }
    try {
      const match = dataUrl.match(/^data:([^;]+);base64,(.+)$/);
      if (!match) continue;
      const mime = match[1] || 'image/jpeg';
      const base64 = match[2];
      const ext = mime.includes('png') ? 'png' : mime.includes('gif') ? 'gif' : 'jpg';
      const buf = Buffer.from(base64, 'base64');
      const objectName = `plaza/${userId}/${Date.now()}-${i}.${ext}`;
      await minioService.uploadToPath(objectName, buf, mime);
      processed.push({ type: item.type || 'image', ossKey: objectName });
    } catch (e) {
      Logger.warn('Plaza media upload skip', { index: i, error: e.message });
    }
  }
  return processed;
}

/**
 * 将 media 中的 ossKey 解析为 presigned URL（失败时保留原样，绝不抛错）
 */
async function resolveMediaUrls(media) {
  try {
    if (!Array.isArray(media) || media.length === 0) return media;
    const resolved = [];
    for (const item of media) {
      if (!item || typeof item !== 'object') {
        resolved.push(item);
        continue;
      }
      // 已有 url 或 data，直接保留
      if (item.url || item.data) {
        resolved.push(item);
        continue;
      }
      if (item.ossKey) {
        try {
          const url = await minioService.presignedGet(item.ossKey, 7 * 24 * 3600);
          resolved.push({ type: item.type || 'image', url, ossKey: item.ossKey });
        } catch (e) {
          Logger.warn('Plaza media resolve skip', { ossKey: item.ossKey, error: e.message });
          resolved.push(item);
        }
      } else {
        resolved.push(item);
      }
    }
    return resolved;
  } catch (e) {
    Logger.warn('resolveMediaUrls error', { error: e.message });
    return media;
  }
}

/**
 * GET /api/plaza/categories
 * 广场笔记分类选项（与 config/interests.js、前端 interests-config.js 保持一致，修改分类时请同步三处）
 */
router.get('/categories', (req, res) => {
  try {
    const categories = Array.isArray(UNIFIED_INTERESTS) ? UNIFIED_INTERESTS : [];
    res.json({ success: true, categories });
  } catch (e) {
    Logger.warn('Plaza categories error', { error: e.message });
    res.json({ success: true, categories: [{ id: 'recommend', name: '推荐' }] });
  }
});

/**
 * GET /api/plaza/posts
 * 获取广场笔记列表（支持公开访问）
 * Query: category, page, pageSize, userId（个人主页时）, followFeed=1（关注动态流，需登录）
 */
router.get('/posts', optionalAuth, async (req, res) => {
  try {
    const { category = 'recommend', page = 1, pageSize = 20, userId, followFeed } = req.query;
    let followeeIds = null;
    if (followFeed === '1' && req.user?.id) {
      const { userIds, agentIds } = await getFolloweeIds(req.user.id);
      followeeIds = userIds.map(String).concat(agentIds.map(a => `agent_${a}`));
      if (followeeIds.length === 0) {
        return res.json({
          success: true,
          posts: [],
          total: 0,
          page: parseInt(page, 10) || 1,
          pageSize: parseInt(pageSize, 10) || 20
        });
      }
    }
    const result = await getPosts({
      category: String(category).trim() || 'recommend',
      page: parseInt(page, 10) || 1,
      pageSize: parseInt(pageSize, 10) || 20,
      userId: userId ? String(userId).trim() : null,
      followeeIds: followeeIds && followeeIds.length > 0 ? followeeIds : null
    });
    for (const post of result.posts) {
      if (post.media && post.media.length) {
        try {
          post.media = await resolveMediaUrls(post.media);
        } catch (e) {
          Logger.warn('Get plaza posts: resolve media skip', { postId: post.id, error: e.message });
        }
      }
    }
    res.json({
      success: true,
      posts: result.posts,
      total: result.total,
      page: result.page,
      pageSize: result.pageSize
    });
  } catch (error) {
    if (error.code === 'ER_NO_SUCH_TABLE') {
      try {
        await ensurePlazaTable();
        const result = await getPosts({
          category: String(req.query.category || 'recommend').trim() || 'recommend',
          page: parseInt(req.query.page, 10) || 1,
          pageSize: parseInt(req.query.pageSize, 10) || 20,
          userId: req.query.userId ? String(req.query.userId).trim() : null
        });
        for (const post of result.posts) {
          if (post.media && post.media.length) {
            try {
              post.media = await resolveMediaUrls(post.media);
            } catch (e) { /* noop */ }
          }
        }
        return res.json({
          success: true,
          posts: result.posts,
          total: result.total,
          page: result.page,
          pageSize: result.pageSize
        });
      } catch (retryErr) {
        Logger.error('Get plaza posts retry error', { error: retryErr.message });
        return res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '广场数据表创建失败，请检查数据库'));
      }
    }
    Logger.error('Get plaza posts error', { error: error.message, code: error.code });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '获取笔记列表失败'));
  }
});

/**
 * GET /api/plaza/posts/:id
 * 获取单条笔记详情
 */
router.get('/posts/:id', async (req, res) => {
  try {
    const post = await getPostById(req.params.id);
    if (!post) {
      return res.status(404).json(createError(ERROR_CODES.NOT_FOUND, '笔记不存在'));
    }
    if (post.privacy !== 'public') {
      return res.status(403).json(createError(ERROR_CODES.FORBIDDEN, '该笔记不可见'));
    }
    if (post.media && post.media.length) {
      try {
        post.media = await resolveMediaUrls(post.media);
      } catch (e) {
        Logger.warn('Get plaza post: resolve media skip', { postId: post.id, error: e.message });
      }
    }
    res.json({ success: true, post });
  } catch (error) {
    if (error.code === 'ER_NO_SUCH_TABLE') {
      try {
        await ensurePlazaTable();
        const post = await getPostById(req.params.id);
        if (!post) return res.status(404).json(createError(ERROR_CODES.NOT_FOUND, '笔记不存在'));
        if (post.privacy !== 'public') return res.status(403).json(createError(ERROR_CODES.FORBIDDEN, '该笔记不可见'));
        if (post.media && post.media.length) {
          try { post.media = await resolveMediaUrls(post.media); } catch (e) { /* noop */ }
        }
        return res.json({ success: true, post });
      } catch (retryErr) {
        Logger.error('Get plaza post retry error', { error: retryErr.message });
        return res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '广场数据表创建失败，请检查数据库'));
      }
    }
    Logger.error('Get plaza post error', { error: error.message, code: error.code });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '获取笔记失败'));
  }
});

/**
 * POST /api/plaza/posts
 * 发布笔记（需登录）
 * 普通用户只能以自己身份发布；管理员可以以智能体身份代发
 */
router.post('/posts', requireAuth, async (req, res) => {
  try {
    const user = req.user;
    if (!user || !user.id) {
      return res.status(401).json(createError(ERROR_CODES.UNAUTHORIZED, '请先登录'));
    }
    const {
      userId: reqUserId,
      userName,
      userAvatar,
      title,
      text,
      location,
      privacy = 'public',
      category = 'recommend',
      media = [],
      source = 'manual',
      agentId
    } = req.body;

    let finalUserId = String(user.id);
    let finalUserName = user.nickname || user.phone || '用户';
    let finalUserAvatar = null;
    let finalAgentId = null;
    let finalSource = source;

    // 以智能体身份发布：仅管理员允许
    if (reqUserId && String(reqUserId).startsWith('agent_')) {
      if (user.role !== 1) {
        return res.status(403).json(createError(ERROR_CODES.FORBIDDEN, '普通用户只能以自己的身份发布'));
      }
      const aid = parseInt(String(reqUserId).replace('agent_', ''), 10);
      if (isNaN(aid)) {
        return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '智能体ID无效'));
      }
      const agent = await getAgentById(aid);
      if (!agent || !agent.enabled) {
        return res.status(404).json(createError(ERROR_CODES.NOT_FOUND, '智能体不存在或已禁用'));
      }
      finalUserId = `agent_${aid}`;
      finalUserName = userName || agent.agent_name || '智能体';
      finalUserAvatar = userAvatar || agent.avatar_url || null;
      finalAgentId = aid;
      finalSource = 'admin';

      // 若未传地点，使用智能体默认地区
      let loc = (location || '').trim();
      if (!loc) {
        try {
          const locData = await getAgentLocation(aid);
          if (locData) {
            const parts = [
              locData.continent_name,
              locData.country_name,
              locData.city_name,
              locData.region_name,
              locData.district_name
            ].filter(Boolean);
            loc = parts.length ? parts.join(' ') : '';
          }
        } catch (e) {
          // 忽略地区错误
        }
      }

      const processedMedia = await processPlazaMedia(Array.isArray(media) ? media : [], finalUserId);
      const postId = await createPost({
        userId: finalUserId,
        userName: finalUserName,
        userAvatar: finalUserAvatar,
        title: (title || '').trim(),
        text: (text || '').trim(),
        location: loc,
        privacy,
        category,
        media: processedMedia,
        source: finalSource,
        agentId: finalAgentId
      });

      Logger.operation('PLAZA_POST_ADMIN', user.id, {
        postId,
        agentId: finalAgentId,
        agentName: finalUserName
      });

      const post = await getPostById(postId);
      if (post && post.media && post.media.length) {
        post.media = await resolveMediaUrls(post.media);
      }
      return res.json({
        success: true,
        postId: String(postId),
        post: post,
        message: '发布成功'
      });
    }

    // 以本人身份发布（base64 图片先上传 MinIO，避免请求体过大）
    const processedMedia = await processPlazaMedia(Array.isArray(media) ? media : [], finalUserId);
    const postId = await createPost({
      userId: finalUserId,
      userName: finalUserName,
      userAvatar: userAvatar || null,
      title: (title || '').trim(),
      text: (text || '').trim(),
      location: (location || '').trim(),
      privacy,
      category,
      media: processedMedia,
      source: finalSource,
      agentId: null
    });

    Logger.operation('PLAZA_POST', user.id, { postId });

    const post = await getPostById(postId);
    if (post && post.media && post.media.length) {
      post.media = await resolveMediaUrls(post.media);
    }
    res.json({
      success: true,
      postId: String(postId),
      post: post,
      message: '发布成功'
    });
  } catch (error) {
    Logger.error('Create plaza post error', {
      error: error.message,
      stack: error.stack,
      code: error.code
    });
    let msg = error.message || '发布失败';
    if (error.code === 'ER_NO_SUCH_TABLE') {
      try {
        await ensurePlazaTable();
        msg = '广场数据表已创建，请重新点击发布';
      } catch (e) {
        msg = '广场数据表创建失败，请检查数据库或联系管理员';
      }
      return res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, msg));
    }
    if (error.code === 'ER_DATA_TOO_LONG' || (msg && msg.includes('Data too long'))) {
      msg = '内容或图片过大，请减少图片数量或压缩后重试';
    } else if (msg && msg.includes('max_allowed_packet')) {
      msg = '内容或图片过大，请减少图片数量后重试';
    }
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, msg));
  }
});

/**
 * 判断当前用户是否有权编辑/删除该笔记
 * 本人发布的 或 管理员对智能体发布的笔记
 */
function canModifyPost(post, user) {
  if (!post || !user || !user.id) return false;
  const authorId = String(post.userId || post.user_id || '');
  if (authorId === String(user.id)) return true;
  if (authorId.startsWith('agent_') && user.role === 1) return true;
  return false;
}

/**
 * PUT /api/plaza/posts/:id
 * 编辑笔记（需登录，仅作者或管理员可编辑）
 */
router.put('/posts/:id', requireAuth, async (req, res) => {
  try {
    const user = req.user;
    const postId = req.params.id;
    const post = await getPostById(postId);
    if (!post) {
      return res.status(404).json(createError(ERROR_CODES.NOT_FOUND, '笔记不存在'));
    }
    if (!canModifyPost(post, user)) {
      return res.status(403).json(createError(ERROR_CODES.FORBIDDEN, '无权编辑该笔记'));
    }
    const { title, text, location, privacy, category, media, userName, userAvatar } = req.body;
    const updateData = {};
    if (title !== undefined) updateData.title = title;
    if (text !== undefined) updateData.text = text;
    if (location !== undefined) updateData.location = location;
    if (privacy !== undefined) updateData.privacy = privacy;
    if (category !== undefined) updateData.category = category;
    if (userName !== undefined) updateData.userName = userName;
    if (userAvatar !== undefined) updateData.userAvatar = userAvatar;
    if (media !== undefined) updateData.media = media;
    if (Object.keys(updateData).length === 0) {
      return res.json({ success: true, post, message: '无修改' });
    }
    const authorId = String(post.userId || post.user_id || '');
    if (updateData.media && Array.isArray(updateData.media)) {
      updateData.media = await processPlazaMedia(updateData.media, authorId);
    }
    const updated = await updatePost(postId, updateData);
    if (updated && updated.media && updated.media.length) {
      updated.media = await resolveMediaUrls(updated.media);
    }
    res.json({ success: true, post: updated, message: '修改成功' });
  } catch (error) {
    Logger.error('Update plaza post error', { error: error.message });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, error.message || '编辑失败'));
  }
});

/**
 * DELETE /api/plaza/posts/:id
 * 删除笔记（需登录，仅作者或管理员可删除）
 */
router.delete('/posts/:id', requireAuth, async (req, res) => {
  try {
    const user = req.user;
    const postId = req.params.id;
    const post = await getPostById(postId);
    if (!post) {
      return res.status(404).json(createError(ERROR_CODES.NOT_FOUND, '笔记不存在'));
    }
    if (!canModifyPost(post, user)) {
      return res.status(403).json(createError(ERROR_CODES.FORBIDDEN, '无权删除该笔记'));
    }
    await deletePost(postId);
    res.json({ success: true, message: '已删除' });
  } catch (error) {
    Logger.error('Delete plaza post error', { error: error.message });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, error.message || '删除失败'));
  }
});

module.exports = router;
