/**
 * 红钳模板广场 API
 * 供 牛马红钳007 桌面端调用：浏览、发布、订阅社区模板
 *
 * 路由前缀: /api/hongqian
 * 认证方式:
 *   - 公开浏览：无需认证，但需要 X-Hongqian-Client: 1 请求头（防爬虫）
 *   - 发布模板：需要 JWT（用户已注册）
 */

const express = require('express');
const router = express.Router();
const { requireAuth, optionalAuth } = require('../middleware/auth');
const { createError, ERROR_CODES } = require('../utils/error-handler');
const Logger = require('../utils/logger');
const { getPool } = require('../models/db');

// ─── 常量 ────────────────────────────────────────────────────────────────────

const HONGQIAN_CATEGORIES = {
  squad: '小队模板',         // 红钳小队（多 Agent 协作）
  quick_task: '快捷任务',    // 快捷任务入口卡片
  soul: 'AI 角色人格',       // SOUL.md / 系统提示词
  cron: '定时任务',          // 自动执行模板
  security: '安全配置',      // 安全预设
}

// ─── 建表（自愈）─────────────────────────────────────────────────────────────

async function ensureHongqianTables() {
  const pool = getPool()
  try {
    // 主模板表（复用/扩展 ai_agent_templates 的 category 字段）
    await pool.query(`
      CREATE TABLE IF NOT EXISTS hongqian_community_templates (
        id          BIGINT PRIMARY KEY AUTO_INCREMENT,
        publisher_id VARCHAR(64)  NOT NULL COMMENT '发布者用户ID',
        publisher_name VARCHAR(100) DEFAULT '' COMMENT '发布者昵称',
        publisher_avatar VARCHAR(500) DEFAULT NULL,
        category    VARCHAR(50)  NOT NULL DEFAULT 'squad' COMMENT '模板分类',
        title       VARCHAR(200) NOT NULL COMMENT '模板标题',
        description TEXT         COMMENT '模板描述',
        icon        VARCHAR(10)  DEFAULT '🦞' COMMENT 'emoji 图标',
        color       VARCHAR(20)  DEFAULT '#1677ff',
        payload     JSON         NOT NULL COMMENT '模板完整配置（JSON）',
        tags        JSON         DEFAULT NULL COMMENT '标签数组',
        use_count   INT          DEFAULT 0  COMMENT '被使用次数',
        like_count  INT          DEFAULT 0  COMMENT '点赞数',
        is_featured TINYINT(1)   DEFAULT 0  COMMENT '是否精选',
        is_public   TINYINT(1)   DEFAULT 1  COMMENT '是否公开',
        status      ENUM('pending','approved','rejected') DEFAULT 'approved',
        created_at  DATETIME     DEFAULT CURRENT_TIMESTAMP,
        updated_at  DATETIME     DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        INDEX idx_category   (category),
        INDEX idx_publisher  (publisher_id),
        INDEX idx_use_count  (use_count DESC),
        INDEX idx_featured   (is_featured),
        INDEX idx_status     (status)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='红钳社区模板广场'
    `)

    // 点赞记录（防重复点赞）
    await pool.query(`
      CREATE TABLE IF NOT EXISTS hongqian_template_likes (
        id          BIGINT PRIMARY KEY AUTO_INCREMENT,
        template_id BIGINT      NOT NULL,
        user_id     VARCHAR(64) NOT NULL,
        created_at  DATETIME    DEFAULT CURRENT_TIMESTAMP,
        UNIQUE KEY uq_user_template (user_id, template_id),
        INDEX idx_template (template_id)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='红钳模板点赞记录'
    `)
  } catch (e) {
    Logger.warn('[hongqian-plaza] 建表失败（可忽略）:', e.message)
  }
}

// 首次请求时建表
let _tableEnsured = false
async function ensureOnce() {
  if (_tableEnsured) return
  await ensureHongqianTables()
  _tableEnsured = true
}

// ─── 中间件：轻量客户端验证（防爬虫）────────────────────────────────────────

function requireHongqianClient(req, res, next) {
  const clientHeader = req.headers['x-hongqian-client']
  if (!clientHeader || clientHeader !== '007') {
    return res.status(403).json({ ok: false, error: '非法客户端' })
  }
  next()
}

// ─── 路由 ─────────────────────────────────────────────────────────────────────

/**
 * GET /api/hongqian/templates
 * 浏览模板列表
 * Query: category, sort(hot|new), page, limit, keyword
 */
router.get('/templates', requireHongqianClient, optionalAuth, async (req, res) => {
  await ensureOnce()
  try {
    const { category, sort = 'hot', page = 1, limit = 20, keyword } = req.query
    const offset = (Math.max(1, parseInt(page)) - 1) * Math.min(50, parseInt(limit))
    const pageSize = Math.min(50, parseInt(limit) || 20)

    let sql = `SELECT id, publisher_name, publisher_avatar, category, title, description, icon, color,
                      tags, use_count, like_count, is_featured, created_at
               FROM hongqian_community_templates
               WHERE is_public = 1 AND status = 'approved'`
    const params = []

    if (category && HONGQIAN_CATEGORIES[category]) {
      sql += ` AND category = ?`
      params.push(category)
    }
    if (keyword) {
      sql += ` AND (title LIKE ? OR description LIKE ?)`
      params.push(`%${keyword}%`, `%${keyword}%`)
    }

    sql += sort === 'new' ? ` ORDER BY created_at DESC` : ` ORDER BY is_featured DESC, use_count DESC, like_count DESC`
    sql += ` LIMIT ? OFFSET ?`
    params.push(pageSize, offset)

    const pool = getPool()
    const [rows] = await pool.execute(sql, params)

    // 如果已登录，标记用户是否点过赞
    let likedIds = new Set()
    if (req.user?.id) {
      const ids = rows.map(r => r.id)
      if (ids.length) {
        const [likes] = await pool.execute(
          `SELECT template_id FROM hongqian_template_likes WHERE user_id = ? AND template_id IN (${ids.map(() => '?').join(',')})`,
          [String(req.user.id), ...ids]
        )
        likedIds = new Set(likes.map(l => l.template_id))
      }
    }

    const templates = rows.map(r => ({
      ...r,
      tags: r.tags ? JSON.parse(r.tags) : [],
      liked: likedIds.has(r.id),
    }))

    res.json({ ok: true, data: templates, page: parseInt(page), limit: pageSize })
  } catch (e) {
    Logger.error('[hongqian-plaza] 获取模板列表失败:', e)
    res.status(500).json({ ok: false, error: '服务器错误' })
  }
})

/**
 * GET /api/hongqian/templates/:id
 * 获取模板完整配置（payload）
 */
router.get('/templates/:id', requireHongqianClient, async (req, res) => {
  await ensureOnce()
  try {
    const pool = getPool()
    const [rows] = await pool.execute(
      `SELECT * FROM hongqian_community_templates WHERE id = ? AND is_public = 1 AND status = 'approved'`,
      [req.params.id]
    )
    if (!rows[0]) return res.status(404).json({ ok: false, error: '模板不存在' })

    const tpl = rows[0]
    tpl.payload = tpl.payload ? JSON.parse(tpl.payload) : {}
    tpl.tags = tpl.tags ? JSON.parse(tpl.tags) : []

    // 使用次数 +1（异步，不阻塞响应）
    pool.execute(`UPDATE hongqian_community_templates SET use_count = use_count + 1 WHERE id = ?`, [tpl.id]).catch(() => {})

    res.json({ ok: true, data: tpl })
  } catch (e) {
    Logger.error('[hongqian-plaza] 获取模板详情失败:', e)
    res.status(500).json({ ok: false, error: '服务器错误' })
  }
})

/**
 * POST /api/hongqian/templates
 * 发布模板（需要登录）
 * Body: { category, title, description, icon, color, payload, tags }
 */
router.post('/templates', requireHongqianClient, requireAuth, async (req, res) => {
  await ensureOnce()
  try {
    const { category, title, description, icon = '🦞', color = '#1677ff', payload, tags = [] } = req.body

    if (!title?.trim()) return res.status(400).json({ ok: false, error: '模板标题不能为空' })
    if (!payload || typeof payload !== 'object') return res.status(400).json({ ok: false, error: 'payload 格式错误' })
    if (!HONGQIAN_CATEGORIES[category]) return res.status(400).json({ ok: false, error: '无效的模板分类' })

    const pool = getPool()
    const userId = String(req.user.id)
    const userName = req.user.nickname || req.user.username || req.user.phone || '匿名用户'
    const userAvatar = req.user.avatar_url || null

    const [result] = await pool.execute(
      `INSERT INTO hongqian_community_templates
       (publisher_id, publisher_name, publisher_avatar, category, title, description, icon, color, payload, tags)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [userId, userName, userAvatar, category, title.trim(), description || '', icon, color,
       JSON.stringify(payload), JSON.stringify(tags)]
    )

    Logger.info(`[hongqian-plaza] 用户 ${userId} 发布模板: ${title}`)
    res.json({ ok: true, id: result.insertId, message: '发布成功，感谢分享！' })
  } catch (e) {
    Logger.error('[hongqian-plaza] 发布模板失败:', e)
    res.status(500).json({ ok: false, error: '服务器错误' })
  }
})

/**
 * POST /api/hongqian/templates/:id/like
 * 点赞/取消点赞（需要登录）
 */
router.post('/templates/:id/like', requireHongqianClient, requireAuth, async (req, res) => {
  await ensureOnce()
  try {
    const pool = getPool()
    const templateId = req.params.id
    const userId = String(req.user.id)

    // 检查是否已点赞
    const [existing] = await pool.execute(
      `SELECT id FROM hongqian_template_likes WHERE user_id = ? AND template_id = ?`,
      [userId, templateId]
    )

    if (existing[0]) {
      // 取消点赞
      await pool.execute(`DELETE FROM hongqian_template_likes WHERE user_id = ? AND template_id = ?`, [userId, templateId])
      await pool.execute(`UPDATE hongqian_community_templates SET like_count = GREATEST(0, like_count - 1) WHERE id = ?`, [templateId])
      res.json({ ok: true, liked: false })
    } else {
      // 点赞
      await pool.execute(`INSERT IGNORE INTO hongqian_template_likes (user_id, template_id) VALUES (?, ?)`, [userId, templateId])
      await pool.execute(`UPDATE hongqian_community_templates SET like_count = like_count + 1 WHERE id = ?`, [templateId])
      res.json({ ok: true, liked: true })
    }
  } catch (e) {
    Logger.error('[hongqian-plaza] 点赞失败:', e)
    res.status(500).json({ ok: false, error: '服务器错误' })
  }
})

/**
 * GET /api/hongqian/categories
 * 获取分类列表
 */
router.get('/categories', requireHongqianClient, (req, res) => {
  res.json({
    ok: true,
    data: Object.entries(HONGQIAN_CATEGORIES).map(([key, name]) => ({ key, name }))
  })
})

/**
 * GET /api/hongqian/featured
 * 获取精选模板（首页推荐）
 */
router.get('/featured', requireHongqianClient, async (req, res) => {
  await ensureOnce()
  try {
    const pool = getPool()
    const [rows] = await pool.execute(
      `SELECT id, publisher_name, publisher_avatar, category, title, description, icon, color,
              tags, use_count, like_count, is_featured, created_at
       FROM hongqian_community_templates
       WHERE is_public = 1 AND status = 'approved' AND is_featured = 1
       ORDER BY use_count DESC LIMIT 10`
    )
    res.json({
      ok: true,
      data: rows.map(r => ({ ...r, tags: r.tags ? JSON.parse(r.tags) : [] }))
    })
  } catch (e) {
    Logger.error('[hongqian-plaza] 获取精选失败:', e)
    res.status(500).json({ ok: false, error: '服务器错误' })
  }
})

/**
 * DELETE /api/hongqian/templates/:id
 * 删除自己发布的模板（需要登录）
 */
router.delete('/templates/:id', requireHongqianClient, requireAuth, async (req, res) => {
  await ensureOnce()
  try {
    const pool = getPool()
    const userId = String(req.user.id)
    const [result] = await pool.execute(
      `DELETE FROM hongqian_community_templates WHERE id = ? AND publisher_id = ?`,
      [req.params.id, userId]
    )
    if (result.affectedRows === 0) return res.status(404).json({ ok: false, error: '模板不存在或无权删除' })
    res.json({ ok: true })
  } catch (e) {
    Logger.error('[hongqian-plaza] 删除模板失败:', e)
    res.status(500).json({ ok: false, error: '服务器错误' })
  }
})

/**
 * GET /api/hongqian/my-templates
 * 获取我发布的模板（需要登录）
 */
router.get('/my-templates', requireHongqianClient, requireAuth, async (req, res) => {
  await ensureOnce()
  try {
    const pool = getPool()
    const [rows] = await pool.execute(
      `SELECT id, category, title, description, icon, color, tags, use_count, like_count, status, created_at
       FROM hongqian_community_templates WHERE publisher_id = ?
       ORDER BY created_at DESC LIMIT 100`,
      [String(req.user.id)]
    )
    res.json({
      ok: true,
      data: rows.map(r => ({ ...r, tags: r.tags ? JSON.parse(r.tags) : [] }))
    })
  } catch (e) {
    Logger.error('[hongqian-plaza] 获取我的模板失败:', e)
    res.status(500).json({ ok: false, error: '服务器错误' })
  }
})

module.exports = router
