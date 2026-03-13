/**
 * 红钳云端备份 API
 * 供 牛马红钳007 桌面端调用：上传备份、获取最新备份、恢复备份
 *
 * 路由前缀: /api/hongqian/backup
 * 认证方式: 全部需要 JWT（用户已登录）
 *
 * 备份数据以 JSON 存入 MySQL，单用户最多保留 5 个版本
 */

const express = require('express')
const router  = express.Router()
const { requireAuth } = require('../middleware/auth')
const Logger  = require('../utils/logger')
const { getPool } = require('../models/db')

const MAX_BACKUPS_PER_USER = 5
const MAX_PAYLOAD_SIZE     = 8 * 1024 * 1024 // 8 MB

function requireHongqianClient(req, res, next) {
  if (req.headers['x-hongqian-client'] !== '007') {
    return res.status(403).json({ ok: false, error: '非法客户端' })
  }
  next()
}

// ─── 建表（自愈）─────────────────────────────────────────────────────────────

async function ensureBackupTable() {
  const pool = getPool()
  try {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS hongqian_backups (
        id          BIGINT PRIMARY KEY AUTO_INCREMENT,
        user_id     VARCHAR(64)  NOT NULL COMMENT '用户ID',
        version     INT          NOT NULL DEFAULT 1 COMMENT '备份版本号',
        device_name VARCHAR(200) DEFAULT '' COMMENT '设备名称',
        summary     VARCHAR(500) DEFAULT '' COMMENT '摘要（对话数/记忆条数等）',
        payload     LONGTEXT     NOT NULL COMMENT '备份数据 JSON',
        size_bytes  BIGINT       DEFAULT 0 COMMENT '原始大小（字节）',
        created_at  DATETIME     DEFAULT CURRENT_TIMESTAMP,
        INDEX idx_user      (user_id),
        INDEX idx_user_ver  (user_id, version DESC)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='红钳桌面端云端备份'
    `)
  } catch (e) {
    Logger.warn('[hongqian-backup] 建表失败（可忽略）:', e.message)
  }
}

let _tableReady = false
async function ensureOnce() {
  if (_tableReady) return
  await ensureBackupTable()
  _tableReady = true
}

// ─── POST /upload — 上传备份 ─────────────────────────────────────────────────

router.post('/upload', requireHongqianClient, requireAuth, async (req, res) => {
  await ensureOnce()
  try {
    const userId = String(req.user.id)
    const { payload, deviceName, summary } = req.body || {}

    if (!payload || typeof payload !== 'object') {
      return res.status(400).json({ ok: false, error: '缺少 payload' })
    }

    const raw = JSON.stringify(payload)
    if (raw.length > MAX_PAYLOAD_SIZE) {
      return res.status(413).json({ ok: false, error: `备份数据过大（${(raw.length / 1024 / 1024).toFixed(1)} MB），上限 ${MAX_PAYLOAD_SIZE / 1024 / 1024} MB` })
    }

    const pool = getPool()

    // 获取当前最大版本号
    const [rows] = await pool.query(
      'SELECT MAX(version) AS maxVer FROM hongqian_backups WHERE user_id = ?',
      [userId]
    )
    const nextVer = (rows[0]?.maxVer || 0) + 1

    // 写入新备份
    await pool.query(
      `INSERT INTO hongqian_backups (user_id, version, device_name, summary, payload, size_bytes)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [userId, nextVer, (deviceName || '').slice(0, 200), (summary || '').slice(0, 500), raw, raw.length]
    )

    // 只保留最近 N 个版本
    const [old] = await pool.query(
      `SELECT id FROM hongqian_backups WHERE user_id = ? ORDER BY version DESC LIMIT 999 OFFSET ?`,
      [userId, MAX_BACKUPS_PER_USER]
    )
    if (old.length) {
      const ids = old.map(r => r.id)
      await pool.query('DELETE FROM hongqian_backups WHERE id IN (?)', [ids])
    }

    Logger.operation('HONGQIAN_BACKUP_UPLOAD', userId, { version: nextVer, sizeBytes: raw.length })

    res.json({ ok: true, version: nextVer, sizeBytes: raw.length })
  } catch (err) {
    Logger.error('[hongqian-backup] upload failed:', { error: err.message, stack: err.stack })
    res.status(500).json({ ok: false, error: '备份上传失败' })
  }
})

// ─── GET /latest — 获取最新备份元信息（不含 payload，用于判断是否有备份可恢复）─

router.get('/latest', requireHongqianClient, requireAuth, async (req, res) => {
  await ensureOnce()
  try {
    const userId = String(req.user.id)
    const pool = getPool()

    const [rows] = await pool.query(
      `SELECT id, version, device_name, summary, size_bytes, created_at
       FROM hongqian_backups WHERE user_id = ? ORDER BY version DESC LIMIT 1`,
      [userId]
    )

    if (!rows.length) {
      return res.json({ ok: true, backup: null })
    }

    res.json({ ok: true, backup: rows[0] })
  } catch (err) {
    Logger.error('[hongqian-backup] latest failed:', { error: err.message })
    res.status(500).json({ ok: false, error: '获取备份信息失败' })
  }
})

// ─── GET /list — 获取所有备份版本列表（不含 payload）─────────────────────────

router.get('/list', requireHongqianClient, requireAuth, async (req, res) => {
  await ensureOnce()
  try {
    const userId = String(req.user.id)
    const pool = getPool()

    const [rows] = await pool.query(
      `SELECT id, version, device_name, summary, size_bytes, created_at
       FROM hongqian_backups WHERE user_id = ? ORDER BY version DESC`,
      [userId]
    )

    res.json({ ok: true, backups: rows })
  } catch (err) {
    Logger.error('[hongqian-backup] list failed:', { error: err.message })
    res.status(500).json({ ok: false, error: '获取备份列表失败' })
  }
})

// ─── GET /restore — 下载最新备份完整 payload ────────────────────────────────

router.get('/restore', requireHongqianClient, requireAuth, async (req, res) => {
  await ensureOnce()
  try {
    const userId = String(req.user.id)
    const version = req.query.version ? Number(req.query.version) : null
    const pool = getPool()

    let sql, params
    if (version) {
      sql = 'SELECT payload, version, created_at FROM hongqian_backups WHERE user_id = ? AND version = ? LIMIT 1'
      params = [userId, version]
    } else {
      sql = 'SELECT payload, version, created_at FROM hongqian_backups WHERE user_id = ? ORDER BY version DESC LIMIT 1'
      params = [userId]
    }

    const [rows] = await pool.query(sql, params)
    if (!rows.length) {
      return res.status(404).json({ ok: false, error: '没有找到备份' })
    }

    let payload
    try {
      payload = typeof rows[0].payload === 'string' ? JSON.parse(rows[0].payload) : rows[0].payload
    } catch {
      return res.status(500).json({ ok: false, error: '备份数据损坏' })
    }

    Logger.operation('HONGQIAN_BACKUP_RESTORE', userId, { version: rows[0].version })

    res.json({
      ok: true,
      version: rows[0].version,
      created_at: rows[0].created_at,
      payload
    })
  } catch (err) {
    Logger.error('[hongqian-backup] restore failed:', { error: err.message })
    res.status(500).json({ ok: false, error: '恢复备份失败' })
  }
})

module.exports = router
