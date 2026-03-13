/**
 * 私密相册API
 * 用户：我的相册 CRUD；对方相册查看。智能体：管理员代管或 agent_id 关联。
 */

const express = require('express');
const router = express.Router();
const { requireAuth, requireAdmin } = require('../middleware/auth');
const { createError, ERROR_CODES } = require('../utils/error-handler');
const Logger = require('../utils/logger');
const { getPool } = require('../models/db');
const {
  getAlbumsByOwner,
  getAlbumById,
  createAlbum,
  updateAlbum,
  deleteAlbum,
  addAlbumMedia,
  removeAlbumMedia,
  updateMediaOrder,
  getFirstMediaOssKeyByAlbumIds,
  getRequiredHearts,
  setRequiredHearts,
  hasUnlocked,
  createUnlock,
  hasUnlockedAlbum,
  createUnlockAlbum,
  getAlbumStatsForOwner,
  getSingleAlbumStats
} = require('../models/private-album');
const { getPointsBalance, deductPoints, awardPoints } = require('../models/points');
const minioService = require('../services/minio.service');
const { sendMessage } = require('../models/message');
const { findById: findUserById } = require('../models/user');

/** 表不存在时自动创建（自愈），避免未执行 SQL 时 500 */
async function ensurePrivateAlbumsTable() {
  const pool = getPool();
  try {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS private_albums (
        id INT PRIMARY KEY AUTO_INCREMENT,
        owner_type ENUM('user','agent') NOT NULL,
        owner_id INT NOT NULL,
        name VARCHAR(100) NOT NULL DEFAULT '未命名相册',
        cover_oss_key VARCHAR(500) DEFAULT NULL,
        required_hearts INT NOT NULL DEFAULT 0 COMMENT '打开本相册所需心意(0=免费)',
        purchase_message VARCHAR(500) DEFAULT NULL COMMENT '用户购买后发给购买者的一段话',
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        INDEX idx_owner (owner_type, owner_id),
        INDEX idx_created_at (created_at)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='私密相册'
    `);
    await pool.query(`
      CREATE TABLE IF NOT EXISTS private_album_media (
        id INT PRIMARY KEY AUTO_INCREMENT,
        album_id INT NOT NULL,
        oss_key VARCHAR(500) NOT NULL,
        media_type ENUM('image','video') DEFAULT 'image',
        sort_order INT DEFAULT 0,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        INDEX idx_album_id (album_id),
        FOREIGN KEY (album_id) REFERENCES private_albums(id) ON DELETE CASCADE
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='私密相册媒体'
    `);
    await pool.query(`
      CREATE TABLE IF NOT EXISTS private_album_unlocks (
        id INT PRIMARY KEY AUTO_INCREMENT,
        viewer_user_id INT NOT NULL,
        owner_type ENUM('user','agent') NOT NULL,
        owner_id INT NOT NULL,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        UNIQUE KEY uniq_viewer_owner (viewer_user_id, owner_type, owner_id),
        INDEX idx_viewer (viewer_user_id),
        INDEX idx_owner (owner_type, owner_id)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='私密相册解锁记录'
    `);
    await pool.query(`
      CREATE TABLE IF NOT EXISTS album_unlocks (
        id INT PRIMARY KEY AUTO_INCREMENT,
        viewer_user_id INT NOT NULL,
        album_id INT NOT NULL,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        UNIQUE KEY uniq_viewer_album (viewer_user_id, album_id),
        INDEX idx_viewer (viewer_user_id),
        INDEX idx_album (album_id)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='按相册解锁记录'
    `);
    try {
      await pool.query('ALTER TABLE private_albums ADD COLUMN required_hearts INT NOT NULL DEFAULT 0 COMMENT \'打开本相册所需心意(0=免费)\' AFTER cover_oss_key');
    } catch (alterE) {
      if (alterE.code !== 'ER_DUP_FIELDNAME') Logger.warn('ALTER private_albums.required_hearts', { error: alterE.message });
    }
    try {
      await pool.query('ALTER TABLE private_albums ADD COLUMN purchase_message VARCHAR(500) DEFAULT NULL COMMENT \'用户购买后发给购买者的一段话\' AFTER required_hearts');
    } catch (alterE) {
      if (alterE.code !== 'ER_DUP_FIELDNAME') Logger.warn('ALTER private_albums.purchase_message', { error: alterE.message });
    }
    Logger.info('private_albums / private_album_media / private_album_unlocks / album_unlocks 表已就绪');
  } catch (e) {
    Logger.error('ensurePrivateAlbumsTable failed', { error: e.message, code: e.code });
    throw e;
  }
}

/** 1 心意 = 100 积分 */
const HEARTS_TO_POINTS = 100;

/** 将相册列表中的 coverOssKey 转为 url；媒体列表 ossKey 转 url */
async function resolveAlbumCovers(albums) {
  if (!Array.isArray(albums)) return albums;
  for (const a of albums) {
    if (a.coverOssKey) {
      try {
        a.coverUrl = await minioService.presignedGet(a.coverOssKey, 7 * 24 * 3600);
      } catch (e) {
        a.coverUrl = null;
      }
    } else {
      a.coverUrl = null;
    }
  }
  return albums;
}

async function resolveMediaUrls(mediaList) {
  if (!Array.isArray(mediaList)) return mediaList;
  for (const m of mediaList) {
    if (m.ossKey) {
      try {
        m.url = await minioService.presignedGet(m.ossKey, 7 * 24 * 3600);
      } catch (e) {
        m.url = null;
      }
    }
  }
  return mediaList;
}

/** 为相册列表补充首图 URL（用于无封面时展示模糊首图） */
async function resolveFirstMediaUrls(albums) {
  if (!Array.isArray(albums) || albums.length === 0) return albums;
  const ids = albums.map((a) => a.id).filter(Boolean);
  const firstMap = await getFirstMediaOssKeyByAlbumIds(ids);
  for (const a of albums) {
    const aid = a.id != null ? Number(a.id) : a.id;
    const ossKey = aid != null ? firstMap.get(aid) : undefined;
    if (ossKey) {
      a.firstMediaOssKey = ossKey;
      try {
        a.firstMediaUrl = await minioService.presignedGet(ossKey, 7 * 24 * 3600);
      } catch (e) {
        a.firstMediaUrl = null;
      }
    } else {
      a.firstMediaUrl = null;
    }
  }
  return albums;
}

/** 上传 base64 到 MinIO，返回 ossKey（支持图片与视频） */
async function uploadBase64ToMinio(dataUrl, prefix, index) {
  if (!dataUrl || typeof dataUrl !== 'string' || !dataUrl.startsWith('data:')) return null;
  const match = dataUrl.match(/^data:([^;]+);base64,(.+)$/);
  if (!match) return null;
  const mime = (match[1] || 'image/jpeg').toLowerCase();
  let ext = 'jpg';
  if (mime.includes('png')) ext = 'png';
  else if (mime.includes('gif')) ext = 'gif';
  else if (mime.includes('webp')) ext = 'webp';
  else if (mime.includes('video/mp4') || mime === 'video/mp4') ext = 'mp4';
  else if (mime.includes('video/webm')) ext = 'webm';
  else if (mime.includes('video/')) ext = 'mp4';
  const buf = Buffer.from(match[2], 'base64');
  const objectName = `${prefix}/${Date.now()}-${index}.${ext}`;
  await minioService.uploadToPath(objectName, buf, mime);
  return objectName;
}

/** 解析当前请求的相册拥有者：用户本人 或 管理员代管智能体(forAgent) */
function getAlbumOwner(req) {
  const forAgent = req.query.forAgent || (req.body && req.body.forAgent);
  const agentId = forAgent != null ? parseInt(forAgent, 10) : NaN;
  if (!isNaN(agentId) && req.user && req.user.role === 1) {
    return { ownerType: 'agent', ownerId: agentId };
  }
  return { ownerType: 'user', ownerId: req.user.id };
}

// ---------- 查看对方相册（须在 /:id 之前定义，避免被匹配） ----------

/** 获取对方的相册列表（仅元信息）；每个相册带 requiredHearts 与 unlocked */
router.get('/partner/:ownerType/:ownerId', requireAuth, async (req, res) => {
  try {
    const ownerType = req.params.ownerType === 'agent' ? 'agent' : 'user';
    const ownerId = parseInt(req.params.ownerId, 10);
    if (isNaN(ownerId)) return res.status(400).json(createError(ERROR_CODES.INVALID_PARAMS, 'ownerId 无效'));
    const viewerId = req.user.id;
    let albums;
    try {
      albums = await getAlbumsByOwner(ownerType, ownerId);
    } catch (e) {
      if (e.code === 'ER_NO_SUCH_TABLE') {
        await ensurePrivateAlbumsTable();
        albums = await getAlbumsByOwner(ownerType, ownerId);
      } else throw e;
    }
    const withUnlocked = await Promise.all(albums.map(async (a) => {
      let unlocked = false;
      try {
        unlocked = await hasUnlockedAlbum(viewerId, a.id);
      } catch (err) {
        if (err.code === 'ER_NO_SUCH_TABLE') await ensurePrivateAlbumsTable();
        unlocked = await hasUnlockedAlbum(viewerId, a.id);
      }
      return { ...a, unlocked };
    }));
    await resolveAlbumCovers(withUnlocked);
    await resolveFirstMediaUrls(withUnlocked);
    res.json({ list: withUnlocked });
  } catch (e) {
    Logger.error('GET /api/private-albums/partner/:ownerType/:ownerId', { error: e.message });
    res.status(500).json(createError(ERROR_CODES.SERVER_ERROR, '获取对方相册失败'));
  }
});

/** 获取对方某本相册的详情（含媒体 URL）；若本相册设置了心意且未解锁则 402 */
router.get('/partner/:ownerType/:ownerId/albums/:albumId', requireAuth, async (req, res) => {
  try {
    const ownerType = req.params.ownerType === 'agent' ? 'agent' : 'user';
    const ownerId = parseInt(req.params.ownerId, 10);
    const albumId = parseInt(req.params.albumId, 10);
    if (isNaN(ownerId) || isNaN(albumId)) return res.status(400).json(createError(ERROR_CODES.INVALID_PARAMS, '参数无效'));
    let album;
    try {
      album = await getAlbumById(albumId, ownerType, ownerId);
    } catch (e) {
      if (e.code === 'ER_NO_SUCH_TABLE') {
        await ensurePrivateAlbumsTable();
        album = await getAlbumById(albumId, ownerType, ownerId);
      } else throw e;
    }
    if (!album) return res.status(404).json(createError(ERROR_CODES.NOT_FOUND, '相册不存在'));
    const requiredHearts = album.requiredHearts || 0;
    if (requiredHearts > 0) {
      let unlocked = false;
      try {
        unlocked = await hasUnlockedAlbum(req.user.id, albumId);
      } catch (err) {
        if (err.code === 'ER_NO_SUCH_TABLE') await ensurePrivateAlbumsTable();
        unlocked = await hasUnlockedAlbum(req.user.id, albumId);
      }
      if (!unlocked) {
        return res.status(402).json({ ...createError(ERROR_CODES.INVALID_REQUEST, '需支付心意才能查看本相册'), needUnlock: true, requiredHearts });
      }
    }
    await resolveAlbumCovers([album]);
    await resolveMediaUrls(album.media || []);
    res.json(album);
  } catch (e) {
    Logger.error('GET partner album detail', { error: e.message });
    res.status(500).json(createError(ERROR_CODES.SERVER_ERROR, '获取相册失败'));
  }
});

/** 支付心意解锁对方某本相册（扣积分，1心意=100积分）；按相册解锁 */
router.post('/partner/:ownerType/:ownerId/albums/:albumId/unlock', requireAuth, async (req, res) => {
  try {
    const ownerType = req.params.ownerType === 'agent' ? 'agent' : 'user';
    const ownerId = parseInt(req.params.ownerId, 10);
    const albumId = parseInt(req.params.albumId, 10);
    if (isNaN(ownerId) || isNaN(albumId)) return res.status(400).json(createError(ERROR_CODES.INVALID_PARAMS, '参数无效'));
    const viewerId = req.user.id;
    let album;
    try {
      album = await getAlbumById(albumId, ownerType, ownerId);
    } catch (e) {
      if (e.code === 'ER_NO_SUCH_TABLE') {
        await ensurePrivateAlbumsTable();
        album = await getAlbumById(albumId, ownerType, ownerId);
      } else throw e;
    }
    if (!album) return res.status(404).json(createError(ERROR_CODES.NOT_FOUND, '相册不存在'));
    const requiredHearts = album.requiredHearts || 0;
    if (requiredHearts <= 0) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '该相册免费，无需支付'));
    }
    let unlocked = false;
    try {
      unlocked = await hasUnlockedAlbum(viewerId, albumId);
    } catch (err) {
      if (err.code === 'ER_NO_SUCH_TABLE') await ensurePrivateAlbumsTable();
      unlocked = await hasUnlockedAlbum(viewerId, albumId);
    }
    if (unlocked) return res.json({ ok: true, message: '已解锁' });
    const pointsToDeduct = requiredHearts * HEARTS_TO_POINTS;
    const balance = await getPointsBalance(viewerId);
    if (balance < pointsToDeduct) {
      return res.status(400).json(createError(ERROR_CODES.INSUFFICIENT_POINTS, `心意不足，需要 ${requiredHearts} 心意（${pointsToDeduct} 积分），当前约 ${Math.floor(balance / HEARTS_TO_POINTS)} 心意`));
    }
    Logger.info('相册解锁扣积分', { viewerId, albumId, pointsToDeduct, balanceBefore: balance });
    await deductPoints(viewerId, pointsToDeduct, 'album_unlock', `解锁相册 ${albumId}`, albumId);
    Logger.info('相册解锁扣积分完成', { viewerId, albumId });
    await createUnlockAlbum(viewerId, albumId);
    // 收益归属：用户相册收益给本人，智能体相册收益给智能体创建者
    let recipientUserId = null;
    if (ownerType === 'user') {
      recipientUserId = ownerId;
    } else if (ownerType === 'agent') {
      try {
        const { getAgentById } = require('../models/ai-agents');
        const agent = await getAgentById(ownerId);
        if (agent && agent.created_by != null && agent.created_by > 0) recipientUserId = agent.created_by;
      } catch (e) {
        Logger.warn('获取智能体创建者失败，收益未发放', { ownerId, error: e.message });
      }
    }
    if (recipientUserId && recipientUserId !== viewerId) {
      try {
        await awardPoints(recipientUserId, pointsToDeduct, 'album_income', `相册 ${albumId} 解锁收益`, albumId);
        Logger.info('相册解锁收益已发放', { albumId, recipientUserId, points: pointsToDeduct });
      } catch (e) {
        Logger.error('相册解锁收益发放失败', { albumId, recipientUserId, error: e.message });
      }
    } else if (recipientUserId === viewerId) {
      Logger.warn('相册解锁：购买者与相册所有者相同，不重复发放收益', { viewerId, albumId });
    }
    let ownerName = 'TA';
    if (ownerType === 'user') {
      try {
        const u = await findUserById(ownerId);
        if (u && u.nickname) ownerName = String(u.nickname).trim();
      } catch (e) {}
    } else {
      try {
        const { getAgentById } = require('../models/ai-agents');
        const agent = await getAgentById(ownerId);
        if (agent && agent.name) ownerName = String(agent.name).trim();
      } catch (e) {}
    }
    const albumName = (album.name || '未命名相册').trim();
    const senderId = ownerType === 'user' ? ownerId : -ownerId;
    const systemContent = '您已购买' + ownerName + '的私密相册《' + albumName + '》，点击右上角相册可查看全部照片';
    try {
      await sendMessage(senderId, viewerId, systemContent, 4);
    } catch (e) {
      Logger.warn('相册解锁系统提醒发送失败', { viewerId, error: e.message });
    }
    const purchaseMsg = (album.purchaseMessage || '').trim();
    if (purchaseMsg.length > 0) {
      try {
        await sendMessage(senderId, viewerId, purchaseMsg, 1);
      } catch (e) {
        Logger.warn('相册购买后文案发送失败', { senderId, viewerId, error: e.message });
      }
    }
    res.json({ ok: true, requiredHearts });
  } catch (e) {
    Logger.error('POST /api/private-albums/partner/.../albums/:albumId/unlock', { error: e.message });
    res.status(500).json(createError(ERROR_CODES.SERVER_ERROR, '解锁失败'));
  }
});

// ---------- 用户相册打开门槛设置（仅当前用户） ----------

/** 获取当前用户的「打开我的相册所需心意」设置 */
router.get('/settings', requireAuth, async (req, res) => {
  try {
    const requiredHearts = await getRequiredHearts('user', req.user.id);
    res.json({ requiredHearts });
  } catch (e) {
    Logger.error('GET /api/private-albums/settings', { error: e.message });
    res.status(500).json(createError(ERROR_CODES.SERVER_ERROR, '获取设置失败'));
  }
});

/** 设置当前用户的「打开我的相册所需心意」（0=免费） */
router.put('/settings', requireAuth, async (req, res) => {
  try {
    const { requiredHearts } = req.body || {};
    const h = await setRequiredHearts('user', req.user.id, requiredHearts);
    res.json({ requiredHearts: h });
  } catch (e) {
    Logger.error('PUT /api/private-albums/settings', { error: e.message });
    res.status(500).json(createError(ERROR_CODES.SERVER_ERROR, '保存设置失败'));
  }
});

// ---------- 本人相册（用户：owner_type=user, owner_id=req.user.id） ----------

/** 获取我的相册销售统计（每本相册解锁人数与收益）；管理员可传 ?forAgent=agentId */
router.get('/stats', requireAuth, async (req, res) => {
  try {
    const { ownerType, ownerId } = getAlbumOwner(req);
    let stats;
    try {
      stats = await getAlbumStatsForOwner(ownerType, ownerId);
    } catch (e) {
      if (e.code === 'ER_NO_SUCH_TABLE') {
        await ensurePrivateAlbumsTable();
        stats = await getAlbumStatsForOwner(ownerType, ownerId);
      } else throw e;
    }
    res.json({ list: stats });
  } catch (e) {
    Logger.error('GET /api/private-albums/stats', { error: e.message });
    res.status(500).json(createError(ERROR_CODES.SERVER_ERROR, '获取相册统计失败'));
  }
});

/** 获取我的相册列表（管理员可传 ?forAgent=agentId 查智能体相册） */
router.get('/', requireAuth, async (req, res) => {
  try {
    const { ownerType, ownerId } = getAlbumOwner(req);
    let albums;
    try {
      albums = await getAlbumsByOwner(ownerType, ownerId);
    } catch (e) {
      if (e.code === 'ER_NO_SUCH_TABLE') {
        await ensurePrivateAlbumsTable();
        albums = await getAlbumsByOwner(ownerType, ownerId);
      } else throw e;
    }
    await resolveAlbumCovers(albums);
    await resolveFirstMediaUrls(albums);
    res.json({ list: albums });
  } catch (e) {
    Logger.error('GET /api/private-albums', { error: e.message });
    res.status(500).json(createError(ERROR_CODES.SERVER_ERROR, '获取相册列表失败'));
  }
});

/** 获取单本相册详情（含媒体）（管理员可传 ?forAgent=agentId） */
router.get('/:id', requireAuth, async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (isNaN(id)) return res.status(400).json(createError(ERROR_CODES.INVALID_PARAMS, '相册ID无效'));
    const { ownerType, ownerId } = getAlbumOwner(req);
    let album;
    try {
      album = await getAlbumById(id, ownerType, ownerId);
    } catch (e) {
      if (e.code === 'ER_NO_SUCH_TABLE') {
        await ensurePrivateAlbumsTable();
        album = await getAlbumById(id, ownerType, ownerId);
      } else throw e;
    }
    if (!album) return res.status(404).json(createError(ERROR_CODES.NOT_FOUND, '相册不存在'));
    await resolveAlbumCovers([album]);
    await resolveMediaUrls(album.media || []);
    try {
      const stats = await getSingleAlbumStats(id);
      album.unlockCount = stats.unlockCount;
      album.revenuePoints = stats.revenuePoints;
    } catch (e) {}
    res.json(album);
  } catch (e) {
    Logger.error('GET /api/private-albums/:id', { error: e.message });
    res.status(500).json(createError(ERROR_CODES.SERVER_ERROR, '获取相册失败'));
  }
});

/** 创建相册（管理员可传 body.forAgent=agentId 为智能体创建） */
router.post('/', requireAuth, async (req, res) => {
  try {
    const { name } = req.body || {};
    const { ownerType, ownerId } = getAlbumOwner(req);
    let id;
    try {
      id = await createAlbum(ownerType, ownerId, name);
    } catch (e) {
      if (e.code === 'ER_NO_SUCH_TABLE') {
        await ensurePrivateAlbumsTable();
        id = await createAlbum(ownerType, ownerId, name);
      } else throw e;
    }
    res.status(201).json({ id, name: name || '未命名相册' });
  } catch (e) {
    Logger.error('POST /api/private-albums', { error: e.message });
    res.status(500).json(createError(ERROR_CODES.SERVER_ERROR, '创建相册失败'));
  }
});

/** 更新相册（管理员可传 body.forAgent=agentId；支持 name, coverOssKey, requiredHearts, purchaseMessage） */
router.put('/:id', requireAuth, async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (isNaN(id)) return res.status(400).json(createError(ERROR_CODES.INVALID_PARAMS, '相册ID无效'));
    const { name, coverOssKey, requiredHearts, purchaseMessage } = req.body || {};
    const { ownerType, ownerId } = getAlbumOwner(req);
    const updates = {};
    if (name !== undefined) updates.name = name;
    if (coverOssKey !== undefined) updates.coverOssKey = coverOssKey;
    if (requiredHearts !== undefined) updates.requiredHearts = requiredHearts;
    if (purchaseMessage !== undefined) updates.purchaseMessage = purchaseMessage;
    if (Object.keys(updates).length) {
      try {
        await updateAlbum(id, ownerType, ownerId, updates);
      } catch (e) {
        if (e.code === 'ER_NO_SUCH_TABLE' || e.code === 'ER_BAD_FIELD_ERROR') {
          await ensurePrivateAlbumsTable();
          await updateAlbum(id, ownerType, ownerId, updates);
        } else {
          throw e;
        }
      }
    }
    res.json({ ok: true });
  } catch (e) {
    Logger.error('PUT /api/private-albums/:id', { error: e.message });
    res.status(500).json(createError(ERROR_CODES.SERVER_ERROR, '更新相册失败'));
  }
});

/** 删除相册（管理员可传 body.forAgent 或 query.forAgent） */
router.delete('/:id', requireAuth, async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (isNaN(id)) return res.status(400).json(createError(ERROR_CODES.INVALID_PARAMS, '相册ID无效'));
    const { ownerType, ownerId } = getAlbumOwner(req);
    const ok = await deleteAlbum(id, ownerType, ownerId);
    if (!ok) return res.status(404).json(createError(ERROR_CODES.NOT_FOUND, '相册不存在'));
    res.json({ ok: true });
  } catch (e) {
    Logger.error('DELETE /api/private-albums/:id', { error: e.message });
    res.status(500).json(createError(ERROR_CODES.SERVER_ERROR, '删除相册失败'));
  }
});

/** 相册内添加媒体（不走资产：body 传 data base64 直接上传 MinIO，或传 ossKey；管理员可传 forAgent） */
router.post('/:id/media', requireAuth, async (req, res) => {
  try {
    const albumId = parseInt(req.params.id, 10);
    const body = req.body;
    if (!body || typeof body !== 'object') {
      Logger.warn('POST /api/private-albums/:id/media 请求体为空', { albumId, hasBody: !!body });
      return res.status(400).json(createError(ERROR_CODES.INVALID_PARAMS, '请求体无效（可能因请求体过大被截断，请尝试较小图片）'));
    }
    const bodyKeys = Object.keys(body);
    const dataLen = typeof body.data === 'string' ? body.data.length : 0;
    Logger.info('POST /api/private-albums/:id/media 开始', { albumId, userId: req.user?.id, bodyKeys, dataLen });
    if (isNaN(albumId)) return res.status(400).json(createError(ERROR_CODES.INVALID_PARAMS, '相册ID无效'));
    const { ownerType, ownerId } = getAlbumOwner(req);
    Logger.info('相册拥有者信息', { ownerType, ownerId, albumId });
    const { ossKey, data, mediaType } = body;
    let finalOssKey = ossKey;
    if (!finalOssKey && data) {
      Logger.info('开始上传 base64 到 MinIO', { dataSize: data?.length, mediaType, albumId });
      try {
        finalOssKey = await uploadBase64ToMinio(data, `private-albums/${ownerType}_${ownerId}`, Date.now());
        Logger.info('MinIO 上传成功', { ossKey: finalOssKey, albumId });
      } catch (uploadErr) {
        Logger.error('MinIO 上传失败', { error: uploadErr.message, stack: uploadErr.stack, albumId });
        return res.status(500).json(createError(ERROR_CODES.SERVER_ERROR, 'MinIO 上传失败: ' + uploadErr.message));
      }
    }
    if (!finalOssKey) return res.status(400).json(createError(ERROR_CODES.INVALID_PARAMS, '请提供 ossKey 或 data'));
    let mediaId;
    try {
      mediaId = await addAlbumMedia(albumId, ownerType, ownerId, finalOssKey, mediaType || 'image');
      Logger.info('媒体记录已创建', { mediaId, albumId, ossKey: finalOssKey });
    } catch (e) {
      if (e.code === 'ER_NO_SUCH_TABLE') {
        await ensurePrivateAlbumsTable();
        mediaId = await addAlbumMedia(albumId, ownerType, ownerId, finalOssKey, mediaType || 'image');
      } else throw e;
    }
    if (!mediaId) return res.status(404).json(createError(ERROR_CODES.NOT_FOUND, '相册不存在'));
    res.status(201).json({ id: mediaId, ossKey: finalOssKey });
  } catch (e) {
    Logger.error('POST /api/private-albums/:id/media 失败', { error: e.message, stack: e.stack, albumId: req.params.id });
    res.status(500).json(createError(ERROR_CODES.SERVER_ERROR, '添加失败: ' + e.message));
  }
});

/** 相册内媒体排序（body: { mediaIds: [id1, id2, ...] }，按数组顺序为 sort_order） */
router.put('/:id/media/reorder', requireAuth, async (req, res) => {
  try {
    const albumId = parseInt(req.params.id, 10);
    const { mediaIds } = req.body || {};
    if (isNaN(albumId) || !Array.isArray(mediaIds)) return res.status(400).json(createError(ERROR_CODES.INVALID_PARAMS, '参数无效'));
    const { ownerType, ownerId } = getAlbumOwner(req);
    await updateMediaOrder(albumId, ownerType, ownerId, mediaIds);
    res.json({ ok: true });
  } catch (e) {
    Logger.error('PUT /api/private-albums/:id/media/reorder', { error: e.message });
    res.status(500).json(createError(ERROR_CODES.SERVER_ERROR, '排序失败'));
  }
});

/** 相册内删除媒体（管理员可传 query.forAgent） */
router.delete('/:id/media/:mediaId', requireAuth, async (req, res) => {
  try {
    const albumId = parseInt(req.params.id, 10);
    const mediaId = parseInt(req.params.mediaId, 10);
    if (isNaN(albumId) || isNaN(mediaId)) return res.status(400).json(createError(ERROR_CODES.INVALID_PARAMS, '参数无效'));
    const { ownerType, ownerId } = getAlbumOwner(req);
    const ok = await removeAlbumMedia(mediaId, albumId, ownerType, ownerId);
    if (!ok) return res.status(404).json(createError(ERROR_CODES.NOT_FOUND, '媒体或相册不存在'));
    res.json({ ok: true });
  } catch (e) {
    Logger.error('DELETE /api/private-albums/:id/media/:mediaId', { error: e.message });
    res.status(500).json(createError(ERROR_CODES.SERVER_ERROR, '删除失败'));
  }
});

module.exports = router;
