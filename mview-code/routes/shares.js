// 分享相关路由
const express = require('express');
const router = express.Router();
const path = require('path');
const fs = require('fs');
const { getPool } = require('../models/db');
const { listAssetsByUser } = require('../models/asset');
const { createShare, findShareByToken, listSharesByUser, updateShare, deleteShare, incrementViewCount, incrementDownloadCount, verifySharePassword } = require('../models/share');
const { listFriendSharesByUser } = require('../models/friend-share');
const { createComment, listCommentsByShare, getCommentById, deleteComment } = require('../models/comment');
const { toggleLike, isLiked, getLikeCount, getLikeList } = require('../models/like');
const { incrementShareCount } = require('../models/user-stats');
const storageService = require('../services/storage.service');
const minioService = require('../services/minio.service');
const Logger = require('../utils/logger');
const { createError, ERROR_CODES } = require('../utils/error-handler');
const { requireAuth, optionalAuth } = require('../middleware/auth');
const QRCode = require('qrcode');

// 获取当前用户ID（从req.user获取，不fallback到本地用户）
async function getCurrentUserId(req) {
  if (req.user && req.user.id) {
    return req.user.id;
  }
  return null;
}

// 缓存相关函数（从独立模块导入，避免循环依赖）
const { getCache, setCache, clearCache } = require('../utils/cache');

// 清除用户缓存
async function clearUserCache(req) {
  try {
    const userId = await getCurrentUserId(req);
    if (userId) {
      clearCache(`assets:user:${userId}`);
    } else {
      // 🔒 数据隔离：如果无法获取用户ID，只记录日志，不清除缓存
      Logger.warn('clearUserCache: Cannot get userId, skipping cache clear', {
        path: req.path,
        hasUser: !!req.user
      });
    }
  } catch (error) {
    Logger.error('clearUserCache error', { error: error.message });
    // 不再清除所有缓存，避免影响其他用户
  }
}

// 调试中间件：记录所有 /api/shares 请求
router.use((req, res, next) => {
  Logger.info('=== /api/shares REQUEST ===', { method: req.method, path: req.path, url: req.url, originalUrl: req.originalUrl });
  next();
});

// ==================== 创建分享 ====================

// 创建资源分享
router.post('/', requireAuth, async (req, res) => {
  try {
    const userId = req.user.id;
    const { assetId, shareType = 2, password, expiresAt, allowDownload = false, allowComment = false } = req.body;
    
    Logger.info('Create share request', { userId, assetId, shareType, hasPassword: !!password, expiresAt, allowDownload, allowComment });
    
    if (!assetId) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '资源ID不能为空'));
    }
    
    // 验证资源属于当前用户
    const assets = await listAssetsByUser(userId);
    const asset = assets.find(a => a.id === assetId);
    if (!asset) {
      return res.status(404).json(createError(ERROR_CODES.ASSET_NOT_FOUND, '资源不存在或不属于当前用户'));
    }
    
    // 处理日期格式：将 ISO 格式转换为 MySQL 格式
    let processedExpiresAt = null;
    if (expiresAt) {
      try {
        const dateObj = new Date(expiresAt);
        if (!isNaN(dateObj.getTime())) {
          // 转换为 MySQL DATETIME 格式：YYYY-MM-DD HH:MM:SS
          const year = dateObj.getFullYear();
          const month = String(dateObj.getMonth() + 1).padStart(2, '0');
          const day = String(dateObj.getDate()).padStart(2, '0');
          const hours = String(dateObj.getHours()).padStart(2, '0');
          const minutes = String(dateObj.getMinutes()).padStart(2, '0');
          const seconds = String(dateObj.getSeconds()).padStart(2, '0');
          processedExpiresAt = `${year}-${month}-${day} ${hours}:${minutes}:${seconds}`;
        } else {
          Logger.warn('Invalid expiresAt date format', { expiresAt });
        }
      } catch (error) {
        Logger.warn('Error processing expiresAt', { expiresAt, error: error.message });
      }
    }
    
    // 创建分享
    let shareId;
    try {
      Logger.info('Attempting to create share', { 
        userId, 
        assetId, 
        shareType, 
        hasPassword: !!password,
        passwordLength: password ? password.length : 0,
        expiresAt: processedExpiresAt,
        allowDownload,
        allowComment
      });
      
      shareId = await createShare(userId, assetId, {
        shareType,
        password: password || null,
        expiresAt: processedExpiresAt,
        allowDownload,
        allowComment
      });
      
      Logger.info('Share created successfully', { shareId });
      
      if (!shareId || shareId <= 0) {
        throw new Error('Invalid share ID returned: ' + shareId);
      }
      
      // 更新分享次数统计
      incrementShareCount(userId).catch(err => {
        Logger.warn('Failed to increment share count', { userId, shareId, error: err.message });
      });
    } catch (dbError) {
      Logger.error('Database error creating share', { 
        error: dbError.message, 
        stack: dbError.stack,
        code: dbError.code,
        errno: dbError.errno,
        sqlState: dbError.sqlState,
        sqlMessage: dbError.sqlMessage,
        userId,
        assetId,
        shareType,
        hasPassword: !!password,
        expiresAt: processedExpiresAt
      });
      throw dbError;
    }
    
    // 重新查询获取完整信息（直接查询，不使用 status 过滤，因为刚创建）
    Logger.info('Proceeding to query share after creation', { shareId, userId });
    
    let pool;
    try {
      pool = getPool();
      Logger.info('Pool obtained successfully', { shareId });
    } catch (poolError) {
      Logger.error('Failed to get pool', { 
        error: poolError.message, 
        stack: poolError.stack,
        shareId 
      });
      throw poolError;
    }
    
    Logger.info('Querying share after creation', { shareId, userId });
    
    let shareRows;
    try {
      [shareRows] = await pool.execute(`
        SELECT s.*, a.name as asset_name, a.type as asset_type
        FROM shares s
        JOIN assets a ON s.asset_id = a.id
        WHERE s.id = ? AND s.user_id = ?
      `, [shareId, userId]);
      
      Logger.info('Share query result', { shareId, rowCount: shareRows.length });
      
      if (shareRows.length === 0) {
        Logger.error('Share not found after creation', { shareId, userId });
        return res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '创建分享失败，无法获取分享信息'));
      }
      
      const newShare = shareRows[0];
      Logger.info('Share data retrieved', { 
        shareId: newShare.id, 
        shareToken: newShare.share_token,
        assetName: newShare.asset_name,
        hasShareToken: !!newShare.share_token
      });
      
      if (!newShare.share_token) {
        Logger.error('Share token is missing', { shareId, newShare });
        return res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '创建分享失败，分享令牌缺失'));
      }
      
      const baseUrl = req.protocol + '://' + req.get('host');
      const shareUrl = `${baseUrl}/share/${newShare.share_token}`;
      
      Logger.info('Share URL generated', { shareUrl });
      
      // 生成二维码
      let qrcodeUrl = null;
      try {
        Logger.info('Generating QR code', { shareUrl });
        const qrcodeDataUrl = await QRCode.toDataURL(shareUrl);
        qrcodeUrl = qrcodeDataUrl;
        Logger.info('QR code generated successfully');
      } catch (qrError) {
        Logger.warn('Failed to generate QR code', { error: qrError.message, stack: qrError.stack });
      }
      
      Logger.operation('SHARE_CREATE', userId, { assetId, shareType, shareId });
      
      // 清除缓存，以便分享标记能够及时更新
      await clearUserCache(req);
      
      Logger.info('Sending share response', { shareId, shareUrl, hasQrcode: !!qrcodeUrl });
      
      const responseData = {
        success: true,
        share: {
          id: shareId,
          shareToken: newShare.share_token,
          shareUrl,
          qrcodeUrl,
          expiresAt: newShare.expires_at,
          allowDownload: newShare.allow_download,
          allowComment: newShare.allow_comment
        }
      };
      
      Logger.info('Response data prepared', { shareId, shareUrl });
      res.json(responseData);
      Logger.info('Response sent successfully', { shareId });
    } catch (queryError) {
      Logger.error('Error querying share after creation', {
        error: queryError.message,
        stack: queryError.stack,
        code: queryError.code,
        errno: queryError.errno,
        sqlState: queryError.sqlState,
        sqlMessage: queryError.sqlMessage,
        shareId,
        userId
      });
      throw queryError;
    }
  } catch (error) {
    Logger.error('Create share error', { 
      error: error.message, 
      stack: error.stack,
      userId: req.user?.id,
      assetId: req.body?.assetId,
      body: req.body
    });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '创建分享失败: ' + error.message));
  }
});

// ==================== 获取我的分享列表 ====================

// 获取我的分享列表（必须在 /api/shares/:token 之前定义，避免路由冲突）
router.get('/my', requireAuth, async (req, res) => {
  Logger.info('=== ROUTE /api/shares/my MATCHED ===', { method: req.method, path: req.path, userId: req.user?.id });
  try {
    Logger.info('GET /api/shares/my - Request received', { userId: req.user.id });
    const userId = req.user.id;
    
    // 获取公开链接分享
    const shares = await listSharesByUser(userId);
    
    const baseUrl = req.protocol + '://' + req.get('host');
    const sharesWithUrl = shares.map(share => ({
      id: share.id,
      assetId: share.asset_id,
      assetName: share.asset_name,
      assetType: share.asset_type,
      shareType: 'link', // 公开链接
      shareUrl: `${baseUrl}/share/${share.share_token}`,
      viewCount: share.view_count,
      downloadCount: share.download_count,
      expiresAt: share.expires_at,
      createdAt: share.created_at
    }));
    
    // 获取好友分享（按资源分组）
    const friendShares = await listFriendSharesByUser(userId);
    
    // 处理好友分享的头像URL
    const friendSharesWithUrls = await Promise.all(friendShares.map(async (share) => {
      let avatarUrl = share.friend_avatar || null;
      
      if (avatarUrl && storageService.isMinioEnabled() && !avatarUrl.startsWith('http')) {
        try {
          avatarUrl = await minioService.presignedGet(avatarUrl, 3600);
        } catch (error) {
          Logger.warn('Failed to generate presigned URL for friend avatar', { error: error.message });
        }
      } else if (avatarUrl && !avatarUrl.startsWith('/') && !avatarUrl.startsWith('http')) {
        avatarUrl = `/${avatarUrl}`;
      }
      
      return {
        id: share.id,
        assetId: share.asset_id,
        assetName: share.asset_name,
        assetType: share.asset_type,
        shareType: 'friend', // 好友分享
        friendId: share.friend_id,
        friendName: share.friend_nickname || share.friend_phone || '用户',
        friendPhone: share.friend_phone,
        friendAvatar: avatarUrl,
        message: share.message,
        status: share.status, // 0=未读, 1=已读, 2=已取消
        createdAt: share.created_at
      };
    }));
    
    // 合并两种分享类型
    res.json({
      success: true,
      shares: [...sharesWithUrl, ...friendSharesWithUrls]
    });
  } catch (error) {
    Logger.error('List my shares error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '获取分享列表失败'));
  }
});

// ==================== 查看分享详情 ====================

// 查看分享详情（无需登录）
router.get('/:token', async (req, res) => {
  Logger.info('=== ROUTE /api/shares/:token MATCHED ===', { method: req.method, path: req.path, token: req.params.token });
  try {
    const { token } = req.params;
    
    // 防止将 'my' 误匹配为 token
    if (token === 'my') {
      Logger.warn('GET /api/shares/my was matched by /api/shares/:token route', { token });
      return res.status(404).json(createError(ERROR_CODES.SHARE_NOT_FOUND, '路由匹配错误，请使用 /api/shares/my'));
    }
    
    Logger.info('GET /api/shares/:token - Request received', { token });
    const share = await findShareByToken(token);
    
    if (!share) {
      return res.status(404).json(createError(ERROR_CODES.SHARE_NOT_FOUND, '分享不存在或已过期'));
    }
    
    // 生成资源访问URL
    let assetUrl = null;
    let thumbnailUrl = share.thumbnail_url;
    
    if (share.oss_key) {
      if (storageService.isMinioEnabled()) {
        // 根据环境选择策略：
        // - 本地开发：使用代理端点（避免CORS和端口问题）
        // - 生产环境：使用presigned URL（性能更好，减少服务器负载）
        const useProxy = process.env.USE_SHARE_PROXY === 'true' || 
                        (process.env.NODE_ENV !== 'production' && process.env.USE_SHARE_PROXY !== 'false');
        
        if (useProxy) {
          // 本地开发模式：使用代理端点
          assetUrl = `/api/shares/${token}/file`;
          if (thumbnailUrl && !thumbnailUrl.startsWith('http')) {
            thumbnailUrl = `/api/shares/${token}/thumbnail`;
          }
        } else {
          // 生产环境：使用presigned URL（性能更好）
          try {
            // 分享链接使用更长的过期时间（24小时），确保用户可以正常查看
            assetUrl = await minioService.presignedGet(share.oss_key, 24 * 3600);
            if (thumbnailUrl && !thumbnailUrl.startsWith('http')) {
              thumbnailUrl = await minioService.presignedGet(thumbnailUrl, 24 * 3600);
            }
          } catch (error) {
            Logger.warn('Failed to generate presigned URL for share, falling back to proxy', { 
              error: error.message,
              ossKey: share.oss_key 
            });
            // 如果生成失败，回退到代理端点
            assetUrl = `/api/shares/${token}/file`;
            if (thumbnailUrl && !thumbnailUrl.startsWith('http')) {
              thumbnailUrl = `/api/shares/${token}/thumbnail`;
            }
          }
        }
      } else {
        // 本地文件模式
        assetUrl = `/files/${share.oss_key}`;
        if (thumbnailUrl && !thumbnailUrl.startsWith('/')) {
          thumbnailUrl = `/${thumbnailUrl}`;
        }
      }
    }
    
    // 解析 camera_view JSON 字符串
    let cameraView = null;
    if (share.camera_view) {
      try {
        cameraView = typeof share.camera_view === 'string' ? JSON.parse(share.camera_view) : share.camera_view;
      } catch (e) {
        Logger.warn('Failed to parse camera_view for share', { shareId: share.id, error: e.message });
        cameraView = null;
      }
    }
    
    res.json({
      success: true,
      share: {
        id: share.id,
        asset: {
          id: share.asset_id,
          name: share.name,
          type: share.type,
          size: share.size,
          thumbnailUrl,
          bgColor: share.bg_color || null,
          cameraView: cameraView
        },
        shareUser: {
          nickname: share.share_user_nickname,
          avatarUrl: share.share_user_avatar,
          referralCode: share.share_user_referral_code || null
        },
        requiresPassword: !!share.password,
        allowDownload: share.allow_download,
        allowComment: share.allow_comment,
        viewCount: share.view_count,
        downloadCount: share.download_count,
        createdAt: share.created_at,
        assetUrl
      }
    });
  } catch (error) {
    Logger.error('Get share error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '获取分享信息失败'));
  }
});

// ==================== 分享文件访问 ====================

// 代理分享文件访问（无需登录，但需要验证分享有效性）
router.get('/:token/file', async (req, res) => {
  try {
    const { token } = req.params;
    const share = await findShareByToken(token);
    
    if (!share) {
      return res.status(404).json(createError(ERROR_CODES.SHARE_NOT_FOUND, '分享不存在或已过期'));
    }
    
    // 检查分享是否过期
    if (share.expires_at && new Date(share.expires_at) < new Date()) {
      return res.status(403).json(createError(ERROR_CODES.SHARE_EXPIRED, '分享已过期'));
    }
    
    // 检查分享状态
    if (share.status !== 1) {
      return res.status(403).json(createError(ERROR_CODES.SHARE_NOT_FOUND, '分享已失效'));
    }
    
    if (!share.oss_key) {
      return res.status(404).json(createError(ERROR_CODES.FILE_NOT_FOUND, '文件不存在'));
    }
    
    // 从MinIO获取文件流
    if (storageService.isMinioEnabled()) {
      try {
        const Minio = require('minio');
        const minioClient = new Minio.Client({
          endPoint: process.env.MINIO_ENDPOINT || 'localhost',
          port: parseInt(process.env.MINIO_PORT || '9001', 10),
          useSSL: String(process.env.MINIO_USE_SSL || 'false') === 'true',
          accessKey: process.env.MINIO_ACCESS_KEY || 'minioadmin',
          secretKey: process.env.MINIO_SECRET_KEY || 'minioadmin'
        });
        const bucketName = process.env.MINIO_BUCKET || '3d-album-files';
        
        // 获取文件对象信息
        const stat = await minioClient.statObject(bucketName, share.oss_key);
        
        // 根据文件扩展名确定 Content-Type
        let contentType = stat.metaData['content-type'] || 'application/octet-stream';
        const fileName = share.name || share.oss_key;
        if (fileName.toLowerCase().endsWith('.mview')) {
          contentType = 'application/octet-stream'; // MVIEW文件使用二进制流
        } else if (fileName.toLowerCase().endsWith('.ply')) {
          contentType = 'application/octet-stream'; // PLY文件使用二进制流
        }
        
        // 设置响应头
        res.setHeader('Content-Type', contentType);
        res.setHeader('Content-Length', stat.size);
        res.setHeader('Content-Disposition', `inline; filename="${encodeURIComponent(share.name)}"`);
        res.setHeader('Cache-Control', 'public, max-age=86400'); // 24小时缓存
        res.setHeader('Access-Control-Allow-Origin', '*'); // 允许跨域访问
        
        // 流式传输文件
        const stream = await minioClient.getObject(bucketName, share.oss_key);
        stream.pipe(res);
        
        // 记录下载（如果允许）
        if (share.allow_download) {
          await incrementDownloadCount(share.id);
        }
      } catch (error) {
        Logger.error('Proxy share file error', { error: error.message, stack: error.stack, ossKey: share.oss_key });
        res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '文件访问失败'));
      }
    } else {
      // 本地文件模式
      const filePath = path.join(__dirname, '..', 'files', share.oss_key);
      if (!fs.existsSync(filePath)) {
        return res.status(404).json(createError(ERROR_CODES.FILE_NOT_FOUND, '文件不存在'));
      }
      res.sendFile(filePath);
    }
  } catch (error) {
    Logger.error('Proxy share file error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '文件访问失败'));
  }
});

// 代理分享缩略图访问
router.get('/:token/thumbnail', async (req, res) => {
  try {
    const { token } = req.params;
    const share = await findShareByToken(token);
    
    if (!share) {
      return res.status(404).json(createError(ERROR_CODES.SHARE_NOT_FOUND, '分享不存在或已过期'));
    }
    
    const thumbnailUrl = share.thumbnail_url;
    if (!thumbnailUrl) {
      return res.status(404).json(createError(ERROR_CODES.FILE_NOT_FOUND, '缩略图不存在'));
    }
    
    // 从MinIO获取缩略图
    if (storageService.isMinioEnabled() && !thumbnailUrl.startsWith('http')) {
      try {
        const Minio = require('minio');
        const minioClient = new Minio.Client({
          endPoint: process.env.MINIO_ENDPOINT || 'localhost',
          port: parseInt(process.env.MINIO_PORT || '9001', 10),
          useSSL: String(process.env.MINIO_USE_SSL || 'false') === 'true',
          accessKey: process.env.MINIO_ACCESS_KEY || 'minioadmin',
          secretKey: process.env.MINIO_SECRET_KEY || 'minioadmin'
        });
        const bucketName = process.env.MINIO_BUCKET || '3d-album-files';
        
        const stat = await minioClient.statObject(bucketName, thumbnailUrl);
        res.setHeader('Content-Type', stat.metaData['content-type'] || 'image/jpeg');
        res.setHeader('Content-Length', stat.size);
        res.setHeader('Cache-Control', 'public, max-age=86400');
        
        const stream = await minioClient.getObject(bucketName, thumbnailUrl);
        stream.pipe(res);
      } catch (error) {
        Logger.warn('Proxy share thumbnail error', { error: error.message, thumbnailUrl });
        res.status(404).json(createError(ERROR_CODES.FILE_NOT_FOUND, '缩略图访问失败'));
      }
    } else {
      // 本地文件模式
      const filePath = path.join(__dirname, '..', thumbnailUrl.startsWith('/') ? thumbnailUrl.substring(1) : thumbnailUrl);
      if (!fs.existsSync(filePath)) {
        return res.status(404).json(createError(ERROR_CODES.FILE_NOT_FOUND, '缩略图不存在'));
      }
      res.sendFile(filePath);
    }
  } catch (error) {
    Logger.error('Proxy share thumbnail error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '缩略图访问失败'));
  }
});

// ==================== 分享管理 ====================

// 记录分享访问（无需登录）
router.post('/:token/view', async (req, res) => {
  try {
    const { token } = req.params;
    const { password } = req.body;
    
    const share = await findShareByToken(token);
    if (!share) {
      return res.status(404).json(createError(ERROR_CODES.SHARE_NOT_FOUND, '分享不存在或已过期'));
    }
    
    // 如果设置了密码，验证密码
    if (share.password) {
      if (!password) {
        return res.status(403).json(createError(ERROR_CODES.SHARE_PASSWORD_REQUIRED, '此分享需要密码'));
      }
      const isValid = await verifySharePassword(token, password);
      if (!isValid) {
        return res.status(403).json(createError(ERROR_CODES.INVALID_SHARE_PASSWORD, '密码错误'));
      }
    }
    
    // 增加查看次数
    await incrementViewCount(share.id);
    
    res.json({
      success: true,
      message: '访问记录成功'
    });
  } catch (error) {
    Logger.error('Record share view error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '记录访问失败'));
  }
});

// 更新分享设置
router.put('/:id', requireAuth, async (req, res) => {
  try {
    const userId = req.user.id;
    const shareId = Number(req.params.id);
    const { password, expiresAt, allowDownload, allowComment } = req.body;
    
    if (!shareId || isNaN(shareId)) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '分享ID无效'));
    }
    
    const updated = await updateShare(shareId, userId, {
      password,
      expiresAt,
      allowDownload,
      allowComment
    });
    
    if (!updated) {
      return res.status(404).json(createError(ERROR_CODES.SHARE_NOT_FOUND, '分享不存在或不属于当前用户'));
    }
    
    Logger.operation('SHARE_UPDATE', userId, { shareId });
    
    res.json({
      success: true,
      message: '更新分享设置成功'
    });
  } catch (error) {
    Logger.error('Update share error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '更新分享设置失败'));
  }
});

// 删除分享
router.delete('/:id', requireAuth, async (req, res) => {
  try {
    const userId = req.user.id;
    const shareId = Number(req.params.id);
    
    if (!shareId || isNaN(shareId)) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '分享ID无效'));
    }
    
    const deleted = await deleteShare(shareId, userId);
    
    if (!deleted) {
      return res.status(404).json(createError(ERROR_CODES.SHARE_NOT_FOUND, '分享不存在或不属于当前用户'));
    }
    
    Logger.operation('SHARE_DELETE', userId, { shareId });
    
    // 清除缓存，以便分享标记能够及时更新
    await clearUserCache(req);
    
    res.json({
      success: true,
      message: '删除分享成功'
    });
  } catch (error) {
    Logger.error('Delete share error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '删除分享失败'));
  }
});

// ==================== 分享评论 API ====================

// 创建评论
router.post('/:token/comments', async (req, res) => {
  try {
    const { token } = req.params;
    const { nickname, content } = req.body;
    
    if (!content || !content.trim()) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '评论内容不能为空'));
    }
    
    // 验证分享存在且允许评论
    const share = await findShareByToken(token);
    if (!share) {
      return res.status(404).json(createError(ERROR_CODES.SHARE_NOT_FOUND, '分享不存在或已过期'));
    }
    
    if (!share.allow_comment) {
      return res.status(403).json(createError(ERROR_CODES.INVALID_REQUEST, '该分享不允许评论'));
    }
    
    // 获取用户ID（如果已登录）
    const userId = req.user ? req.user.id : null;
    const commentNickname = nickname || (req.user ? req.user.nickname : '匿名用户') || '匿名用户';
    
    // 创建评论
    const commentId = await createComment(share.id, userId, commentNickname, content.trim());
    
    Logger.operation('COMMENT_CREATE', userId || 0, { shareId: share.id, commentId });
    
    // 获取创建的评论
    const comment = await getCommentById(commentId);
    
    res.json({
      success: true,
      comment: {
        id: comment.id,
        shareId: comment.share_id,
        userId: comment.user_id,
        nickname: comment.nickname,
        content: comment.content,
        avatarUrl: comment.avatar_url || null,
        createdAt: comment.created_at
      }
    });
  } catch (error) {
    Logger.error('Create comment error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '发表评论失败'));
  }
});

// 获取评论列表
router.get('/:token/comments', async (req, res) => {
  try {
    const { token } = req.params;
    const page = parseInt(req.query.page) || 1;
    const pageSize = parseInt(req.query.pageSize) || 20;
    
    // 验证分享存在
    const share = await findShareByToken(token);
    if (!share) {
      return res.status(404).json(createError(ERROR_CODES.SHARE_NOT_FOUND, '分享不存在或已过期'));
    }
    
    // 获取评论列表
    const result = await listCommentsByShare(share.id, page, pageSize);
    
    res.json({
      success: true,
      comments: result.comments.map(c => ({
        id: c.id,
        shareId: c.share_id,
        userId: c.user_id,
        nickname: c.nickname,
        content: c.content,
        avatarUrl: c.avatar_url || null,
        createdAt: c.created_at
      })),
      total: result.total,
      page: result.page,
      pageSize: result.pageSize
    });
  } catch (error) {
    Logger.error('Get comments error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '获取评论列表失败'));
  }
});

// ==================== 分享点赞 API ====================

// 点赞/取消点赞
router.post('/:token/like', optionalAuth, async (req, res) => {
  try {
    const { token } = req.params;
    
    // 验证分享存在
    const share = await findShareByToken(token);
    if (!share) {
      return res.status(404).json(createError(ERROR_CODES.SHARE_NOT_FOUND, '分享不存在或已过期'));
    }
    
    // 获取用户ID（如果已登录）
    const userId = req.user ? req.user.id : null;
    
    // 如果没有登录，使用IP地址作为匿名标识（简化处理，实际可以使用更复杂的匿名ID）
    if (!userId) {
      // 匿名用户不能点赞（可选：如果需要支持匿名点赞，可以使用IP或其他标识）
      return res.status(401).json(createError(ERROR_CODES.UNAUTHORIZED, '请先登录后再点赞'));
    }
    
    // 切换点赞状态
    const result = await toggleLike(share.id, userId);
    
    // 获取更新后的点赞数
    const likeCount = await getLikeCount(share.id);
    
    Logger.operation('SHARE_LIKE', userId, { shareId: share.id, action: result.action });
    
    res.json({
      success: true,
      liked: result.liked,
      likeCount,
      message: result.liked ? '点赞成功' : '取消点赞成功'
    });
  } catch (error) {
    Logger.error('Toggle like error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '操作失败'));
  }
});

// 获取点赞信息
router.get('/:token/likes', optionalAuth, async (req, res) => {
  try {
    const { token } = req.params;
    
    // 验证分享存在
    const share = await findShareByToken(token);
    if (!share) {
      return res.status(404).json(createError(ERROR_CODES.SHARE_NOT_FOUND, '分享不存在或已过期'));
    }
    
    // 获取点赞数
    const likeCount = await getLikeCount(share.id);
    
    // 检查当前用户是否已点赞
    let userLiked = false;
    if (req.user) {
      userLiked = await isLiked(share.id, req.user.id);
    }
    
    // 获取点赞列表（可选，用于显示点赞用户）
    const likeList = await getLikeList(share.id, 10);
    
    res.json({
      success: true,
      likeCount,
      userLiked,
      likes: likeList.map(l => ({
        id: l.id,
        userId: l.user_id,
        nickname: l.nickname || '匿名用户',
        avatarUrl: l.avatar_url || null,
        createdAt: l.created_at
      }))
    });
  } catch (error) {
    Logger.error('Get likes error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '获取点赞信息失败'));
  }
});

module.exports = router;

