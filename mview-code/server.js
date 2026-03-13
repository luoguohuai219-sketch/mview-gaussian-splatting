// 服务器启动文件
// Express应用配置已迁移到 app.js

require('./config/loadEnv');
const config = require('./config');

const path = require('path');
const fs = require('fs');

// ========== 全局错误处理 ==========
// 处理未捕获的异常
process.on('uncaughtException', (error) => {
  console.error('❌ Uncaught Exception:', error);
  console.error('Stack:', error.stack);
  // 不要退出进程，尝试继续运行
});

// 处理未处理的Promise拒绝
process.on('unhandledRejection', (reason, promise) => {
  console.error('❌ Unhandled Rejection at:', promise);
  console.error('Reason:', reason);
  // 不要退出进程，尝试继续运行
});

// 优雅地处理进程终止信号
process.on('SIGTERM', () => {
  console.log('📡 SIGTERM signal received: closing server gracefully');
  if (serverInstance) {
    serverInstance.close(() => {
      console.log('✅ Server closed');
      process.exit(0);
    });
  }
});

process.on('SIGINT', () => {
  console.log('\n📡 SIGINT signal received: closing server gracefully');
  if (serverInstance) {
    serverInstance.close(() => {
      console.log('✅ Server closed');
      process.exit(0);
    });
  } else {
    process.exit(0);
  }
});

// 导入Express应用（从app.js）
const app = require('./app');

// 导入云端路由模块的 autoCleanTrash 函数供定时任务使用
const { autoCleanTrash } = require('./routes/cloud');

// 其他依赖（path 和 fs 已在文件开头声明，这里不再重复）
const storageService = require('./services/storage.service');
const minioService = require('./services/minio.service');
const { ensureLocalUser, findByPhone, createUser, updateUser } = require('./models/user');
const { createAsset, listAssetsByUser, getAssetById, existsByOssKey, existsByOssKeys, listAllOssKeys, deleteByIds, updateAsset, batchUpdateLocalMissing, existsByName, existsByNames, updateAssetProcessing } = require('./models/asset');
const { createFolder: createFolderRecord, listFoldersByUser, deleteFolder: deleteFolderRecord, renameFolder: renameFolderRecord, findFolderByUserAndName } = require('./models/folder');
const { listFriendsByUser, findFriendship, createFriendship, removeFriendship, findUserByPhone, sendFriendRequest, getPendingFriendRequests, getSentFriendRequests, acceptFriendRequest, rejectFriendRequest } = require('./models/friend');
const { listGroupsByUser, createGroup, updateGroup, deleteGroup, getGroupById, getGroupMemberIds, addMembersToGroup, removeMembersFromGroup, verifyGroupOwnership } = require('./models/friend-group');
const { createShare, findShareByToken, listSharesByUser, updateShare, deleteShare, incrementViewCount, incrementDownloadCount, verifySharePassword } = require('./models/share');
const { createComment, listCommentsByShare, getCommentById, deleteComment, getCommentCount } = require('./models/comment');
const { toggleLike, isLiked, getLikeCount, getLikeList } = require('./models/like');
const { getPool } = require('./models/db');
const { createFriendShares, listReceivedShares, markShareAsRead, deleteFriendShare, listFriendSharesByUser, cancelFriendShare, cancelSharesByAsset, countActiveSharesByAsset, getUnreadShareCount } = require('./models/friend-share');
const { getOrCreateReferralCode, findUserByReferralCode, createReferral, getReferralStats } = require('./models/referral');
const { createBackgroundModel, listBackgroundModels, getBackgroundModelById, updateBackgroundModel, deleteBackgroundModel, getBackgroundModelCategories, upsertCategory, deleteCategory, updateCategoryVisibility, renameCategory, reorderCategories } = require('./models/background-model');
const { createModelComposition, listCompositionsByAsset, getDefaultComposition, getCompositionById, updateModelComposition, deleteModelComposition } = require('./models/model-composition');
const { sendMessage, getChatHistory, markMessagesAsRead, getUnreadMessageCount, getUnreadCount, getRecentChats, getConversationList, deleteMessage } = require('./models/message');
const QRCode = require('qrcode');
const { getCurrentUserId, getUserPhone, getUserPathPrefix, extractFolderNameFromOssKey } = require('./utils/request-context');

const sharp = require('sharp');
const { validateFilename, validateFolderName, validateId, validateOssKey } = require('./middleware/validation');
const { errorHandler, notFoundHandler, createError, ERROR_CODES } = require('./utils/error-handler');
const { requireAuth, requireAdmin, optionalAuth } = require('./middleware/auth');
const { generateToken, generateTokens, verifyRefreshToken, extractToken } = require('./utils/jwt');
const smsService = require('./services/sms.service');
const sessionService = require('./services/session.service');
const { sanitizeFilename } = require('./utils/validator');
const Logger = require('./utils/logger');
const { accessLogger } = require('./middleware/logger');
const { rateLimiter } = require('./middleware/rate-limit');
const { smsRateLimit } = require('./middleware/sms-rate-limit');
const loginLimitService = require('./services/login-limit.service');
const tokenBlacklistService = require('./services/token-blacklist.service');
const userCacheService = require('./services/user-cache.service');
const { trackUserActivity } = require('./middleware/user-activity-tracker');
const { ensureUserStats, recordUserActivity, incrementShareCount, incrementConsumption, resetTodayStats, resetWeekStats, resetMonthStats, initializeAllUserStats } = require('./models/user-stats');
const { 
  getProvinceList, 
  getCitiesByProvince, 
  getCityList, 
  getOutletList,
  getOutletById,
  createOutlet,
  updateOutlet,
  suggestOutletCode,
  getOutletDistribution,
  getUserListWithLocation
} = require('./models/location');

const PROCESSING_STATUS = Object.freeze({
  READY: 0,
  PENDING: 1,
  PROCESSING: 2,
  COMPLETED: 3
});

const PROCESSING_SOURCE = Object.freeze({
  USER_DIRECT: 0,
  USER_PENDING: 1,
  BRANCH_UPLOAD: 2,
  ADMIN_PROCESSED: 3
});

const ALLOWED_PROCESSING_STATUS = new Set(Object.values(PROCESSING_STATUS));
const ALLOWED_PROCESSING_SOURCE = new Set(Object.values(PROCESSING_SOURCE));

function sanitizeProcessingValue(value, allowed, defaultValue) {
  if (value === undefined || value === null || value === '') {
    return defaultValue;
  }
  const parsed = parseInt(value, 10);
  if (Number.isNaN(parsed) || !allowed.has(parsed)) {
    return defaultValue;
  }
  return parsed;
}

function sanitizeProcessingNotes(notes) {
  if (notes === undefined || notes === null) {
    return null;
  }
  const str = notes.toString().trim();
  if (!str) {
    return null;
  }
  return str.length > 255 ? str.slice(0, 255) : str;
}

const PORT = config.port;

// 从app.js导入缓存和multer函数
const { getCache, setCache, clearCache, upload } = require('./app');

// 清除指定用户的所有缓存（辅助函数）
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

// ========== 中间件和路由配置 ==========
// 注意：基础中间件（helmet, compression, cors, cookieParser等）和主要路由模块
// 已在 app.js 中配置，这里只保留 server.js 特有的路由

// ========== 其他路由（消息、积分等） ==========
// 服务网点相关路由已迁移到 routes/service-points.js
// 以下代码已删除，所有服务网点相关的路由（/api/service-points/*）现在由 routes/service-points.js 模块处理

// 公共API路由已迁移到 routes/public.js
// 以下代码已删除，所有公共API相关的路由（/api/public/*）现在由 routes/public.js 模块处理

// 认证相关路由已迁移到 routes/auth.js
// 所有认证相关的路由（/api/auth/*）现在由 routes/auth.js 模块处理

// 好友相关路由已迁移到 routes/friends.js
// 所有好友相关的路由（/api/friends/*）现在由 routes/friends.js 模块处理

// ==================== 分享系统 API ====================
// 分享相关路由已迁移到 routes/shares.js
// 以下代码已删除，所有分享相关的路由（/api/shares/*）现在由 routes/shares.js 模块处理

// 好友相关路由已迁移到 routes/friends.js
// 所有好友相关的路由（/api/friends/*）现在由 routes/friends.js 模块处理

// ==================== 分享系统 API ====================
// 分享相关路由已迁移到 routes/shares.js
// 以下代码已删除，所有分享相关的路由（/api/shares/*）现在由 routes/shares.js 模块处理

// 获取我的分享列表（已迁移到 routes/shares.js）
// 以下代码已删除，所有分享相关的路由（/api/shares/*）现在由 routes/shares.js 模块处理

// 查看分享详情（已迁移到 routes/shares.js）
// 以下代码已删除，所有分享相关的路由（/api/shares/*）现在由 routes/shares.js 模块处理

// 代理分享文件访问（已迁移到 routes/shares.js）
// 以下代码已删除，所有分享相关的路由（/api/shares/*）现在由 routes/shares.js 模块处理

// ==================== 好友分享 API ====================
// 好友相关路由已迁移到 routes/friends.js
// 以下代码已删除，所有好友相关的路由（/api/friends/*）现在由 routes/friends.js 模块处理

// 好友相关路由已迁移到 routes/friends.js
// 以下代码已删除，所有好友相关的路由（/api/friends/*）现在由 routes/friends.js 模块处理

// ==================== 分享评论 API ====================
// 分享相关路由已迁移到 routes/shares.js
// 以下代码已删除，所有分享相关的路由（/api/shares/*）现在由 routes/shares.js 模块处理

// 创建评论（已迁移到 routes/shares.js）
// 分享评论API（已迁移到 routes/shares.js）
// 获取评论列表（已迁移到 routes/shares.js）
// 以下代码已删除，所有分享相关的路由（/api/shares/*）现在由 routes/shares.js 模块处理

// 好友相关路由已迁移到 routes/friends.js
// 以下代码已删除，所有好友相关的路由（/api/friends/*）现在由 routes/friends.js 模块处理

// ==================== 分享系统 API ====================
// 分享相关路由已迁移到 routes/shares.js
// 以下代码已删除，所有分享相关的路由（/api/shares/*）现在由 routes/shares.js 模块处理

// 好友相关路由已迁移到 routes/friends.js
// 以下代码已删除，所有好友相关的路由（/api/friends/*）现在由 routes/friends.js 模块处理

// ==================== 推荐注册系统 API ====================

// 推荐系统相关路由已迁移到 routes/referral.js
// 以下代码已删除，所有推荐相关的路由（/api/referral/*）现在由 routes/referral.js 模块处理

// 好友相关路由已迁移到 routes/friends.js
// 以下代码已删除，所有好友相关的路由（/api/friends/*）现在由 routes/friends.js 模块处理

// ==================== 分享系统 API ====================

// 调试中间件：记录所有 /api/shares 请求
// 调试中间件已迁移到 routes/shares.js
// 以下代码已删除，所有分享相关的路由（/api/shares/*）现在由 routes/shares.js 模块处理

// ==================== 好友聊天 API ====================

// 消息相关路由已迁移到 routes/messages.js
// 以下代码已删除，所有消息相关的路由（/api/messages/*）现在由 routes/messages.js 模块处理

// 好友相关路由已迁移到 routes/friends.js
// 以下代码已删除，所有好友相关的路由（/api/friends/*）现在由 routes/friends.js 模块处理

// ==================== 分享系统 API ====================
// 分享相关路由已迁移到 routes/shares.js
// 以下代码已删除，所有分享相关的路由（/api/shares/*）现在由 routes/shares.js 模块处理

// 调试中间件（已迁移到 routes/shares.js）
// 保留此注释以便查找

// 创建资源分享（已迁移到 routes/shares.js）
// 以下代码已删除，所有分享相关的路由（/api/shares/*）现在由 routes/shares.js 模块处理

// 获取我的分享列表（已迁移到 routes/shares.js）
// 以下代码已删除，所有分享相关的路由（/api/shares/*）现在由 routes/shares.js 模块处理

// 查看分享详情（已迁移到 routes/shares.js）
// 以下代码已删除，所有分享相关的路由（/api/shares/*）现在由 routes/shares.js 模块处理

// 代理分享文件访问（已迁移到 routes/shares.js）
// 以下代码已删除，所有分享相关的路由（/api/shares/*）现在由 routes/shares.js 模块处理

// 代理分享缩略图访问（已迁移到 routes/shares.js）
// 以下代码已删除，所有分享相关的路由（/api/shares/*）现在由 routes/shares.js 模块处理

// 好友相关路由已迁移到 routes/friends.js
// 以下代码已删除，所有好友相关的路由（/api/friends/*）现在由 routes/friends.js 模块处理

// ==================== 推荐注册系统 API ====================
// 推荐系统相关路由已迁移到 routes/referral.js
// 以下代码已删除，所有推荐相关的路由（/api/referral/*）现在由 routes/referral.js 模块处理

// 修改手机号路由已迁移到 routes/auth.js

// ==================== 文件管理API ====================
// 文件管理相关路由已迁移到 routes/files.js
// 以下代码已删除，所有文件管理相关的路由（/api/files/*）现在由 routes/files.js 模块处理

// 资产相关路由已迁移到 routes/assets.js
// 以下代码已删除，所有资产相关的路由（/api/upload, /api/assets/*）现在由 routes/assets.js 模块处理

// ==================== 管理员后台 API ====================

const { getUserList, getSystemStatistics, getUserDetail } = require('./models/admin');


// ==================== 积分系统 API ====================
// 积分系统相关路由已迁移到 routes/points.js
// 以下代码已删除，所有积分相关的路由（/api/points/balance, /api/points/history, /api/points/leaderboard）现在由 routes/points.js 模块处理

// ==================== 任务系统 API ====================
// 任务系统相关路由已迁移到 routes/tasks.js
// 以下代码已删除，所有任务相关的路由（/api/tasks/*）现在由 routes/tasks.js 模块处理

// 任务推荐路由已迁移到 routes/tasks.js

// ==================== 签到系统 API ====================
// 签到系统相关路由已迁移到 routes/checkin.js
// 以下代码已删除，所有签到相关的路由（/api/checkin/*）现在由 routes/checkin.js 模块处理

// ==================== 兑换系统 API ====================
// 兑换系统相关路由已迁移到 routes/exchange.js
// 以下代码已删除，所有兑换相关的路由（/api/exchange/*）现在由 routes/exchange.js 模块处理

// ==================== 会员系统 API ====================
// 会员系统相关路由已迁移到 routes/membership.js
// 以下代码已删除，所有会员相关的路由（/api/membership/*）现在由 routes/membership.js 模块处理

// ==================== 积分充值 API ====================
// 积分充值相关路由已迁移到 routes/points.js
// 以下代码已删除，所有积分充值相关的路由（/api/points/recharge/*）现在由 routes/points.js 模块处理

// ==================== 支付系统 API ====================
// 支付系统相关路由已迁移到 routes/payment.js
// 以下代码已删除，所有支付相关的路由（/api/payment/*）现在由 routes/payment.js 模块处理

// ==================== 订单系统 API ====================
// 订单系统相关路由已迁移到 routes/orders.js
// 以下代码已删除，所有订单相关的路由（/api/orders/*）现在由 routes/orders.js 模块处理


// 网点上传素材到订单（已迁移到 routes/orders.js）

// ===== 资产接收相关接口 =====
// 资产相关路由已迁移到 routes/assets.js
// 以下代码已删除，所有资产相关的路由（/api/assets/*）现在由 routes/assets.js 模块处理

// ===== 通知相关接口 =====
// 通知系统相关路由已迁移到 routes/notifications.js
// 以下代码已删除，所有通知相关的路由（/api/notifications/*）现在由 routes/notifications.js 模块处理

// 批量下载订单源素材（打包为ZIP）
// ==================== 管理员 API ====================

// 导出用户列表（Excel/CSV）
// Users export route has been migrated to routes/admin.js

// ==================== 模型组合管理 API ====================
// 组合管理相关路由已迁移到 routes/compositions.js
// 以下代码已删除，所有组合相关的路由（/api/compositions/*）现在由 routes/compositions.js 模块处理

// 资产组合相关路由已迁移到 routes/assets.js
// 以下代码已删除，所有资产组合相关的路由（/api/assets/:id/compositions/*）现在由 routes/assets.js 模块处理




// 云端资产管理路由已迁移到 routes/cloud.js

// 资产相关路由已迁移到 routes/assets.js
// 以下代码已删除，所有资产相关的路由（/api/assets/*, /api/presign, /api/upload）现在由 routes/assets.js 模块处理

// 资产贴图路由已迁移到 routes/assets.js

// 云端文件夹管理路由已迁移到 routes/cloud.js

// 云端文件夹重命名路由已迁移到 routes/cloud.js

// 云端文件夹删除路由已迁移到 routes/cloud.js

// 辅助函数已迁移到 routes/cloud.js

// 云端删除资产路由已迁移到 routes/cloud.js

// 回收站管理路由已迁移到 routes/cloud.js

// 回收站恢复路由已迁移到 routes/cloud.js

// 保存资产视图设置（背景色和视角）（已迁移到 routes/assets.js）
// 以下代码已删除，所有资产视图设置相关的路由（/api/assets/:id/view-settings）现在由 routes/assets.js 模块处理

// 回收站永久删除路由已迁移到 routes/cloud.js

// 回收站自动清理函数已迁移到 routes/cloud.js，从该模块导入

// 定时任务（回收站清理、订单取消、会员提醒、会员自动续费）已迁移到 jobs/ 目录
if (!config.isTest) {
  require('./jobs').start();
}

// 云端重命名路由已迁移到 routes/cloud.js

// 云端移动路由已迁移到 routes/cloud.js

// 列出云端（MinIO/OSS）资产（已迁移到 routes/assets.js）
// 获取云端资产列表（支持可选认证：如果已登录则只返回该用户的数据，否则返回空数据）
// 以下代码已删除，所有资产列表相关的路由（/api/assets）现在由 routes/assets.js 模块处理

// 文件夹 API（创建/重命名/删除）已迁移到 routes/folders.js，在 app.js 挂载为 app.use('/api', folderRoutes)

// 文件管理路由（移动、重命名、删除）已迁移到 routes/files.js

// API 路由：上传缩略图
// 注意：这个路由已迁移到 app.js 中（必须在 assetRoutes 之前注册）
// 以下代码保留作为备份，实际不会执行（因为 app.js 中已经定义了相同路由）
/*
app.post('/api/thumbnail', requireAuth, (req, res, next) => {
  uploadThumbnail.single('thumbnail')(req, res, async (err) => {
    if (err) {
      console.error('Thumbnail upload error:', err);
      // 处理multer错误（包括文件大小超限等）
      if (err.code === 'LIMIT_FILE_SIZE') {
        return res.status(400).json({ error: '文件大小超出限制（最大50MB）' });
      }
      if (err.code === 'LIMIT_UNEXPECTED_FILE') {
        return res.status(400).json({ error: '意外的文件字段' });
      }
      return res.status(400).json({ error: err.message || '缩略图上传失败' });
    }
    
    try {
      if (!req.file) {
        return res.status(400).json({ error: '没有选择图片文件' });
      }

      // 获取文件信息
      const fileName = req.body.fileName;
      const assetId = req.body.assetId ? Number(req.body.assetId) : null;
      
      if (!fileName && !assetId) {
        return res.status(400).json({ error: '缺少 fileName 或 assetId 参数' });
      }
      console.log(`Received fileName from request: "${fileName}", assetId: ${assetId}`);
      
      // 如果提供了 assetId，从数据库获取真实的文件名（从 oss_key 提取）
      let actualFileName = fileName;
      let baseName = fileName ? path.parse(fileName).name : null;
      
      if (assetId) {
        try {
          const userId = await getCurrentUserId(req);
          const assets = await listAssetsByUser(userId);
          const asset = assets.find(a => a.id === assetId);
          if (asset) {
            // 优先使用 oss_key 中的真实文件名（包含 timestamp）
            if (asset.ossKey) {
              // 从 oss_key 提取文件名: uploads/phone/timestamp-filename.ext -> timestamp-filename.ext
              const ossKeyParts = asset.ossKey.split('/');
              const realFileName = ossKeyParts[ossKeyParts.length - 1];
              actualFileName = realFileName;
              baseName = path.parse(realFileName).name;
              console.log(`[Thumbnail] Extracted real fileName from oss_key: ${realFileName}, baseName: ${baseName}`);
            } else {
              // Fallback: 使用数据库中的 name 字段
              actualFileName = asset.name;
              baseName = path.parse(asset.name).name;
              console.log(`[Thumbnail] Using asset.name: ${actualFileName}, baseName: ${baseName}`);
            }
          } else {
            return res.status(404).json({ error: `未找到资产 ID: ${assetId}` });
          }
        } catch (error) {
          console.error(`[Thumbnail] Error fetching asset for assetId ${assetId}:`, error);
          return res.status(500).json({ error: '获取资产信息失败' });
        }
      } else if (!actualFileName) {
        return res.status(400).json({ error: '缺少 fileName 或 assetId 参数' });
      }
      
      if (!baseName) {
        return res.status(400).json({ error: '无法确定文件名' });
      }
      
      const uploadedFilePath = req.file.path;
      
      // 获取用户手机号（用于缩略图路径）
      const userPhone = getUserPhone(req);
      
      // 根据用户手机号构建缩略图目录和文件路径
      const thumbnailDir = userPhone 
        ? path.join(__dirname, 'thumbnails', sanitizeFilename(userPhone))
        : path.join(__dirname, 'thumbnails');
      console.log(`Uploaded file path: ${uploadedFilePath}, Base name: ${baseName}, userPhone: ${userPhone}`);
      
      // 确保缩略图目录存在
      if (!fs.existsSync(thumbnailDir)) {
        fs.mkdirSync(thumbnailDir, { recursive: true });
      }
      
      // 图标命名规则：
      // - 模型文件 (.mview, .ply, .obj, .fbx): {filename}_scr.jpg
      // - 其他文件 (图片/视频/音频): {originalFileName}.jpg (保留timestamp前缀)
      const fileExt = path.extname(actualFileName).toLowerCase();
      const isModelFile = fileExt === '.mview' || fileExt === '.ply' || fileExt === '.obj' || fileExt === '.fbx';
      
      let finalFileName;
      if (isModelFile) {
        // 模型文件：去除扩展名，添加 _scr
        finalFileName = `${baseName}_scr.jpg`;
      } else {
        // 其他文件：保留原始文件名（包括timestamp），只替换扩展名为.jpg
        finalFileName = `${baseName}.jpg`;
      }
      
      const finalFilePath = path.join(thumbnailDir, finalFileName);
      console.log(`[Thumbnail] File type: ${fileExt}, isModelFile: ${isModelFile}, finalFileName: ${finalFileName}`);
      
      // 如果已存在旧的缩略图文件（不同格式），删除它们
      if (fs.existsSync(thumbnailDir)) {
        const existingThumbnails = fs.readdirSync(thumbnailDir);
        existingThumbnails.forEach(oldThumb => {
          const oldThumbBaseName = path.parse(oldThumb).name;
          if (oldThumbBaseName === baseName && oldThumb !== finalFileName) {
            const oldThumbPath = path.join(thumbnailDir, oldThumb);
            if (fs.existsSync(oldThumbPath)) {
              try {
                fs.unlinkSync(oldThumbPath);
                console.log(`Deleted old thumbnail: ${oldThumb}`);
              } catch (deleteError) {
                console.error(`Failed to delete old thumbnail ${oldThumb}:`, deleteError);
              }
            }
          }
        });
      }
      
      // 初始化 thumbnailUrl 变量
      // 本地路径格式：/thumbnails/{phone}/{filename}_scr.jpg 或 /thumbnails/{filename}_scr.jpg
      const localThumbnailPath = userPhone 
        ? `/thumbnails/${sanitizeFilename(userPhone)}/${finalFileName}`
        : `/thumbnails/${finalFileName}`;
      let thumbnailUrl = localThumbnailPath; // 默认本地路径
      
      // 使用 sharp 处理图片：调整为 16:9 比例，高度 180px
      // 宽度 = 180 * 16 / 9 = 320px
      console.log(`Processing thumbnail: ${uploadedFilePath} -> ${finalFilePath}`);
      try {
        await sharp(uploadedFilePath)
          .resize(320, 180, {
            fit: 'cover',  // 裁剪以适应尺寸，保持 16:9
            position: 'center'  // 居中裁剪
          })
          .jpeg({ 
            quality: 85,  // 85% 质量，平衡文件大小和图片质量
            mozjpeg: true  // 使用 mozjpeg 压缩算法（更好的压缩率）
          })
          .toFile(finalFilePath);
        console.log(`Thumbnail processed successfully: ${finalFileName}`);
        
        // 如果启用了 MinIO，将缩略图也上传到 MinIO
        console.log(`[Thumbnail] Checking MinIO status: isEnabled=${storageService.isMinioEnabled()}`);
        if (storageService.isMinioEnabled()) {
          try {
            console.log(`[Thumbnail] Uploading to MinIO: ${finalFileName}`);
            const processedThumbnailBuffer = fs.readFileSync(finalFilePath);
            
            // 获取用户手机号（用于缩略图路径）
            const userPhone = getUserPhone(req);
            
            // 使用 minioService 的 uploadThumbnail 方法，传递用户手机号
            const result = await minioService.uploadThumbnail(processedThumbnailBuffer, finalFileName, 'image/jpeg', userPhone);
            console.log(`[Thumbnail] Successfully uploaded to MinIO: ${result.ossKey}, size=${result.size} bytes`);
            // 使用 MinIO 路径（通过 /api/assets 转换为本地路径）
            thumbnailUrl = result.ossKey;
            Logger.operation('THUMBNAIL_UPLOAD_TO_MINIO', null, {
              thumbnailFileName: finalFileName,
              ossKey: result.ossKey,
              size: result.size
            });
          } catch (minioError) {
            // MinIO 上传失败时，仍然使用本地路径，不影响功能
            console.error(`[Thumbnail] MinIO upload failed:`, minioError);
            Logger.warn('Failed to upload thumbnail to MinIO, using local path', { 
              error: minioError.message, 
              fileName: finalFileName,
              stack: minioError.stack
            });
            // thumbnailUrl 保持为本地路径
          }
        } else {
          console.log(`[Thumbnail] MinIO is disabled, using local path: ${thumbnailUrl}`);
        }
        
        // 自动更新数据库中的thumbnail_url（支持所有文件类型）
        try {
          // 使用 getCurrentUserId 获取正确的用户ID
          const userId = await getCurrentUserId(req);
          let matchedAsset = null;
          
          // 优先使用 assetId 直接查找（如果提供了）
          if (assetId) {
            const assets = await listAssetsByUser(userId);
            matchedAsset = assets.find(a => a.id === assetId);
            if (matchedAsset) {
              console.log(`[Thumbnail] Found asset by ID: ${assetId}, name: ${matchedAsset.name}`);
            }
          }
            
          // 如果没有通过 assetId 找到，尝试通过文件名匹配（适用于所有文件类型）
          if (!matchedAsset && fileName) {
            const assets = await listAssetsByUser(userId);
            
            // 查找匹配的资产（文件名匹配）
            // 考虑文件名可能包含时间戳前缀的情况（如：1762226372167-filea.ply）
            // 对于模型文件的缩略图（_scr.jpg），需要去掉 _scr 后缀再匹配
            matchedAsset = assets.find(a => {
              const assetBaseName = path.parse(a.name).name;
              // 移除时间戳前缀（如果存在）：格式为 "timestamp-filename"
              const cleanAssetBaseName = assetBaseName.replace(/^\d+-/, '');
              
              // 处理缩略图文件名（_scr.jpg）的情况：去掉 _scr 后缀
              let matchBaseName = baseName;
              if (matchBaseName.endsWith('_scr')) {
                matchBaseName = matchBaseName.slice(0, -4); // 去掉 '_scr'
              }
              const cleanBaseName = matchBaseName.replace(/^\d+-/, '');
              
              // 匹配逻辑：
              // 1. baseName 完全匹配（最常见的情况）
              // 2. 去除时间戳后匹配（asset有前缀，baseName没有）
              // 3. cleanBaseName 匹配 cleanAssetBaseName（两者都有前缀）
              // 4. cleanAssetBaseName 匹配 baseName（asset有前缀，baseName没有）
              // 5. 处理 _scr 后缀的情况
              const nameMatches = 
                assetBaseName === baseName || 
                assetBaseName === matchBaseName ||
                cleanAssetBaseName === cleanBaseName || 
                cleanAssetBaseName === matchBaseName ||
                cleanAssetBaseName === baseName ||
                assetBaseName === cleanBaseName;
              
              return nameMatches; // 移除了 extMatches 限制，支持所有文件类型（包括 OBJ、PLY 等）
            });
          }
            
          if (matchedAsset) {
            await updateAsset(matchedAsset.id, { 'thumbnail_url': thumbnailUrl });
            // 清除用户缓存
            await clearUserCache(req);
            Logger.operation('THUMBNAIL_AUTO_LINK', userId, {
              assetId: matchedAsset.id,
              assetName: matchedAsset.name,
              thumbnailUrl: thumbnailUrl,
              fileType: matchedAsset.type || 'unknown'
            });
            console.log(`[Thumbnail] ✅ Updated asset ${matchedAsset.id} (${matchedAsset.type}) thumbnail_url to: ${thumbnailUrl}`);
          } else {
            // 输出更详细的调试信息
            console.warn(`[Thumbnail] ⚠️ No matching asset found for fileName: ${actualFileName}, baseName: ${baseName}, assetId: ${assetId}`);
            const assets = await listAssetsByUser(userId);
            console.warn(`[Thumbnail] User ID: ${userId}, Available assets:`, assets.map(a => ({ 
              id: a.id, 
              name: a.name, 
              type: a.type,
              baseName: path.parse(a.name).name 
            })));
          }
        } catch (updateError) {
          // 如果更新失败，只记录日志，不影响图标上传
          Logger.warn('Failed to auto-link thumbnail', { error: updateError.message, fileName: actualFileName, assetId, stack: updateError.stack });
          console.error(`[Thumbnail] Error linking thumbnail:`, updateError);
        }
      } catch (sharpError) {
        console.error('Sharp processing error:', sharpError);
        // thumbnailUrl 已经初始化为本地路径，即使处理失败也能返回
        throw new Error(`图片处理失败: ${sharpError.message}`);
      }
      
      // 删除原始上传文件（multer 保存的临时文件）
      // 无论文件名是否相同，都要删除原始文件，因为我们已经处理并保存为新文件
      if (fs.existsSync(uploadedFilePath)) {
        // 如果原始文件和最终文件是同一个文件，跳过删除（避免删除刚处理好的文件）
        if (path.resolve(uploadedFilePath) !== path.resolve(finalFilePath)) {
          try {
            fs.unlinkSync(uploadedFilePath);
            console.log(`Deleted original uploaded file: ${uploadedFilePath}`);
          } catch (deleteError) {
            // 删除失败不应该影响成功响应，只记录警告
            console.warn(`Failed to delete original uploaded file ${uploadedFilePath}:`, deleteError.message);
            // 在 Windows 上，文件可能被锁定，稍后重试删除（非阻塞）
            setTimeout(() => {
              try {
                if (fs.existsSync(uploadedFilePath) && path.resolve(uploadedFilePath) !== path.resolve(finalFilePath)) {
                  fs.unlinkSync(uploadedFilePath);
                  console.log(`Retry: Deleted original uploaded file: ${uploadedFilePath}`);
                }
              } catch (retryError) {
                console.warn(`Retry failed to delete ${uploadedFilePath}:`, retryError.message);
              }
            }, 1000);
          }
        }
      }

      // 验证处理后的文件是否存在
      if (!fs.existsSync(finalFilePath)) {
        throw new Error('处理后的文件未生成');
      }

      const finalFileStats = fs.statSync(finalFilePath);
      console.log(`Final thumbnail saved: ${finalFileName}, size: ${finalFileStats.size} bytes`);
      console.log(`[Thumbnail] Final thumbnailUrl for response: ${thumbnailUrl}`);

      res.json({
        success: true,
        message: '缩略图上传并处理成功',
        filename: finalFileName,
        originalname: req.file.originalname,
        size: finalFileStats.size,
        thumbnailUrl: thumbnailUrl,  // 返回最终的缩略图路径（MinIO或本地）
        isMinio: !thumbnailUrl.startsWith('/')  // 标识是否为 MinIO 路径
      });
    } catch (error) {
      console.error('Thumbnail upload processing error:', error);
      // 如果处理失败，尝试清理已上传的文件（非关键操作）
      if (req.file && req.file.path && fs.existsSync(req.file.path)) {
        try {
          // 延迟删除，避免文件锁定问题
          setTimeout(() => {
            try {
              if (fs.existsSync(req.file.path)) {
                fs.unlinkSync(req.file.path);
                console.log(`Cleaned up failed upload: ${req.file.path}`);
              }
            } catch (deleteError) {
              console.warn(`Failed to cleanup ${req.file.path}:`, deleteError.message);
            }
          }, 500);
        } catch (deleteError) {
          console.warn('Cleanup error:', deleteError);
        }
      }
      res.status(500).json({ error: error.message || '缩略图处理失败' });
    }
  });
  });
*/

// ========== 用户排行榜 API ==========



// ========== 静态文件服务和页面路由 ==========
// 注意：静态文件服务、管理后台路由和分享页面路由已在 app.js 中配置
// 错误处理中间件也在 app.js 中配置

let serverInstance = null;

async function startServer() {
  // 测试环境不启动服务器和定时任务
  if (process.env.NODE_ENV === 'test') {
    return null;
  }

  if (serverInstance) {
    return serverInstance;
  }

  // 数据库架构检查（添加超时保护，避免卡住）
  // 如果设置了 SKIP_DB_CHECK 环境变量，跳过数据库检查
  if (!process.env.SKIP_DB_CHECK) {
    try {
      const { ensureDatabaseSchema } = require('./utils/autoMigration');
      // 使用 Promise.race 添加超时保护
      const schemaCheck = Promise.race([
        ensureDatabaseSchema(),
        new Promise((_, reject) => 
          setTimeout(() => reject(new Error('数据库架构检查超时（15秒）')), 15000)
        )
      ]);
      await schemaCheck;
      console.log('✅ 数据库架构检查完成');
    } catch (error) {
      console.error('❌ 数据库架构检查失败:', error.message);
      console.error('   服务器将继续启动，但某些功能可能不可用');
      console.error('   请检查数据库连接配置和数据库服务是否正常运行');
      console.error('   提示：如果数据库检查一直卡住，可以设置环境变量 SKIP_DB_CHECK=true 跳过检查');
      // 不退出进程，允许服务器继续启动（某些功能可能不可用，但至少服务器可以运行）
      // process.exit(1);
    }
  } else {
    console.log('⚠️  跳过数据库架构检查（SKIP_DB_CHECK=true）');
  }

  // HTTPS配置（如果提供了证书）
  const https = require('https');
  const http = require('http');
  let server;
  
  if (process.env.HTTPS_ENABLED === 'true' && process.env.SSL_CERT_PATH && process.env.SSL_KEY_PATH) {
    // 使用HTTPS
    const fs = require('fs');
    try {
      const options = {
        key: fs.readFileSync(process.env.SSL_KEY_PATH),
        cert: fs.readFileSync(process.env.SSL_CERT_PATH)
      };
      server = https.createServer(options, app);
      Logger.info('HTTPS enabled', { certPath: process.env.SSL_CERT_PATH });
    } catch (error) {
      Logger.error('HTTPS configuration failed, falling back to HTTP', { error: error.message });
      server = http.createServer(app);
    }
  } else {
    // 使用HTTP（开发环境）
    server = http.createServer(app);
    if (process.env.NODE_ENV === 'production') {
      Logger.warn('HTTPS not enabled in production! Please configure SSL certificates.');
    }
  }

  // ========== Socket.IO（WebSocket 实时消息）==========
  const { Server } = require('socket.io');
  const jwt = require('jsonwebtoken');
  const io = new Server(server, {
    cors: { origin: true },
    path: '/socket.io/',
    transports: ['websocket', 'polling']
  });
  io.use((socket, next) => {
    const token = socket.handshake.auth.token || socket.handshake.query?.token;
    if (!token) {
      return next(new Error('auth_required'));
    }
    try {
      const decoded = jwt.verify(token, process.env.JWT_SECRET);
      socket.userId = decoded.id;
      socket.join(`user:${decoded.id}`);
      next();
    } catch (e) {
      next(new Error('invalid_token'));
    }
  });
  io.on('connection', (socket) => {
    Logger.info('Socket connected', { userId: socket.userId, socketId: socket.id });
    socket.on('disconnect', (reason) => {
      Logger.info('Socket disconnected', { userId: socket.userId, reason });
    });
  });
  app.set('io', io);
  
  serverInstance = server.listen(PORT, async () => {
    const protocol = process.env.HTTPS_ENABLED === 'true' ? 'https' : 'http';
    console.log(`Mview Gaussian Splatting server running at ${protocol}://localhost:${PORT}`);
    console.log(`Place your .mview, .ply, images (jpg/png/webp/gif), videos (mp4/webm/mov/m4v) and audio (mp3/wav/ogg/m4a/aac) in the 'files' directory`);
    
    // 确保系统客服助手用户存在
    try {
      const { ensureSystemServiceUser } = require('./models/user');
      const systemUserId = await ensureSystemServiceUser();
      console.log(`✅ 系统客服助手用户已确保存在 (ID: ${systemUserId})`);
    } catch (error) {
      console.error('❌ 确保系统客服助手用户失败:', error.message);
    }

    // 启动广场笔记定时自动发布调度
    try {
      const { startPlazaScheduler } = require('./services/plaza-scheduler.service');
      await startPlazaScheduler();
      console.log('✅ 广场笔记定时发布调度已启动');
    } catch (error) {
      console.warn('⚠️  广场定时发布调度启动失败:', error.message);
    }
    
    // 启动时检查数据库字段（composition_data）
    try {
      const pool = getPool();
      // 先检查字段是否存在
      const [columns] = await pool.execute(`
        SELECT COLUMN_NAME 
        FROM INFORMATION_SCHEMA.COLUMNS 
        WHERE TABLE_SCHEMA = ? 
          AND TABLE_NAME = 'assets' 
          AND COLUMN_NAME = 'composition_data'
      `, [process.env.DB_NAME || '3d_album']);
      
      if (columns.length === 0) {
        // 字段不存在，添加它
        await pool.execute(`
          ALTER TABLE assets 
          ADD COLUMN composition_data JSON COMMENT '组合数据（仅用于composition类型资产）'
        `);
        console.log('✅ composition_data 字段已添加');
      } else {
        console.log('✅ composition_data 字段已存在');
      }
    } catch (err) {
      Logger.warn('数据库字段检查失败', { error: err.message });
    }
    
    // 启动时执行一次回收站清理（清理超过30天的文件）
    autoCleanTrash().then(result => {
      if (result.cleaned > 0) {
        Logger.info(`服务器启动时清理回收站：已删除 ${result.cleaned} 个过期文件`);
      }
    }).catch(err => {
      Logger.error('启动时回收站清理失败', { error: err.message });
    });
    
    // 启动日志清理任务
    // 启动时执行一次日志清理
    Logger.cleanOldLogs().then(() => {
      Logger.info('启动时日志清理完成');
    }).catch(err => {
      Logger.error('启动时日志清理失败', { error: err.message });
    });
    
    // 设置定时日志清理（每天凌晨4点）
    // 注意：测试环境不启动定时任务，避免干扰测试
    if (process.env.NODE_ENV !== 'test') {
      const logCleanupInterval = 24 * 60 * 60 * 1000; // 24小时
      setInterval(() => {
        Logger.cleanOldLogs().then(() => {
          Logger.info('定时日志清理完成');
        }).catch(err => {
          Logger.error('定时日志清理失败', { error: err.message });
        });
      }, logCleanupInterval);
      
      Logger.info('日志清理任务已启动', { 
        interval: '24小时',
        retentionDays: process.env.LOG_MAX_DAYS || 5,
        maxFileSize: `${(parseInt(process.env.LOG_MAX_FILE_SIZE || '10485760', 10) / 1024 / 1024).toFixed(2)}MB`,
        maxFiles: process.env.LOG_MAX_FILES || 5,
        compress: process.env.LOG_COMPRESS !== 'false'
      });
    }
    
    // 启动自动备份任务
    const backupService = require('./services/backup.service');
    
    // 立即执行一次备份（如果启用）
    if (process.env.AUTO_BACKUP_ENABLED === 'true') {
      backupService.backupDatabase().then(result => {
        if (result.success) {
          Logger.info('启动时数据库备份完成', { filePath: result.filePath });
        } else {
          Logger.warn('启动时数据库备份失败', { error: result.error });
        }
      }).catch(err => {
        Logger.error('启动时数据库备份异常', { error: err.message });
      });
      
      // 清理过期备份
      backupService.cleanupOldBackups();
      
      // 设置定时备份（每天凌晨2点）
      // 注意：测试环境不启动定时任务，避免干扰测试
      if (process.env.NODE_ENV !== 'test') {
        const backupInterval = 24 * 60 * 60 * 1000; // 24小时
        setInterval(() => {
        backupService.backupDatabase().then(result => {
          if (result.success) {
            Logger.info('定时数据库备份完成', { filePath: result.filePath });
          } else {
            Logger.warn('定时数据库备份失败', { error: result.error });
          }
        }).catch(err => {
          Logger.error('定时数据库备份异常', { error: err.message });
        });
        
        // 清理过期备份
        backupService.cleanupOldBackups();
      }, backupInterval);
      }
      
      Logger.info('自动备份任务已启动', { 
        interval: '24小时',
        retentionDays: process.env.BACKUP_RETENTION_DAYS || 30
      });
    }
    
    // 启动文件一致性检查任务（如果启用）
    if (process.env.FILE_CONSISTENCY_CHECK_ENABLED === 'true') {
      const fileConsistencyService = require('./services/file-consistency.service');
      
      // 立即执行一次检查
      fileConsistencyService.checkFileConsistency().then(result => {
        if (result.missingInMinio.length > 0 || result.missingInDb.length > 0 || result.sizeMismatch.length > 0) {
          Logger.warn('File consistency issues detected on startup', {
            missingInMinio: result.missingInMinio.length,
            missingInDb: result.missingInDb.length,
            sizeMismatch: result.sizeMismatch.length
          });
        } else {
          Logger.info('File consistency check passed on startup');
        }
      }).catch(err => {
        Logger.error('File consistency check failed on startup', { error: err.message });
      });
      
      // 设置定时检查（每天凌晨3点）
      // 注意：测试环境不启动定时任务，避免干扰测试
      if (process.env.NODE_ENV !== 'test') {
        const consistencyCheckInterval = 24 * 60 * 60 * 1000; // 24小时
        setInterval(() => {
        fileConsistencyService.checkFileConsistency().then(result => {
          if (result.missingInMinio.length > 0 || result.missingInDb.length > 0 || result.sizeMismatch.length > 0) {
            Logger.warn('File consistency issues detected', {
              missingInMinio: result.missingInMinio.length,
              missingInDb: result.missingInDb.length,
              sizeMismatch: result.sizeMismatch.length
            });
            
            // 如果启用自动修复，尝试修复
            if (process.env.FILE_CONSISTENCY_AUTO_FIX === 'true') {
              fileConsistencyService.fixFileConsistency({
                fixMissingInDb: true,
                fixMissingInMinio: false // 不自动删除数据库记录
              }).then(fixResult => {
                Logger.info('File consistency auto-fix completed', {
                  fixed: fixResult.fixed,
                  issuesCount: fixResult.issues.length
                });
              });
            }
          } else {
            Logger.info('File consistency check passed');
          }
        }).catch(err => {
          Logger.error('File consistency check failed', { error: err.message });
        });
      }, consistencyCheckInterval);
      }
      
      Logger.info('文件一致性检查任务已启动', { 
        interval: '24小时',
        autoFix: process.env.FILE_CONSISTENCY_AUTO_FIX === 'true'
      });
    }
    
    // 启动订单补偿任务（如果启用）
    if (process.env.ORDER_COMPENSATION_ENABLED === 'true') {
      const orderCompensationService = require('./services/order-compensation.service');
      
      // 立即执行一次补偿检查
      orderCompensationService.batchCompensateOrders({ limit: 50 }).then(result => {
        if (result.fixed > 0) {
          Logger.info('Order compensation completed on startup', {
            total: result.total,
            fixed: result.fixed,
            issuesCount: result.issues.length
          });
        }
      }).catch(err => {
        Logger.error('Order compensation failed on startup', { error: err.message });
      });
      
      // 设置定时补偿（每天凌晨4点）
      // 注意：测试环境不启动定时任务，避免干扰测试
      if (process.env.NODE_ENV !== 'test') {
        const compensationInterval = 24 * 60 * 60 * 1000; // 24小时
        setInterval(() => {
        orderCompensationService.batchCompensateOrders({ limit: 100 }).then(result => {
          if (result.fixed > 0) {
            Logger.info('Order compensation completed', {
              total: result.total,
              fixed: result.fixed,
              issuesCount: result.issues.length
            });
          }
        }).catch(err => {
          Logger.error('Order compensation failed', { error: err.message });
        });
      }, compensationInterval);
      }
      
      Logger.info('订单补偿任务已启动', { interval: '24小时' });
    }
    
    // 启动时执行一次订单超时取消
    const { cancelExpiredOrders } = require('./models/order');
    cancelExpiredOrders().then(cancelledCount => {
      if (cancelledCount > 0) {
        Logger.info(`服务器启动时取消过期订单：已取消 ${cancelledCount} 个过期订单`);
      }
    }).catch(err => {
      Logger.error('启动时订单超时取消失败', { error: err.message });
    });
    
    // 启动订单处理自动化服务
    if (process.env.ORDER_PROCESSOR_ENABLED !== 'false') {
      try {
        const { initOrderProcessor } = require('./services/order-processor.service');
        const orderProcessorConfig = {
          enabled: process.env.ORDER_PROCESSOR_ENABLED !== 'false',
          workDirectory: process.env.ORDER_PROCESSOR_WORK_DIR,
          watchDirectory: process.env.ORDER_PROCESSOR_WATCH_DIR,
          moveToBackup: process.env.ORDER_PROCESSOR_BACKUP !== 'false'
        };
        initOrderProcessor(orderProcessorConfig);
        Logger.info('订单处理自动化服务已启动');
      } catch (err) {
        Logger.error('订单处理自动化服务启动失败', { error: err.message });
      }
    }
    
    // 初始化所有现有用户的统计记录
    initializeAllUserStats().then(count => {
      if (count > 0) {
        Logger.info(`用户统计系统初始化完成：为 ${count} 个用户创建了统计记录`);
      }
    }).catch(err => {
      Logger.error('用户统计系统初始化失败', { error: err.message });
    });
    
    // 启动用户统计定时任务
    // 每天凌晨重置今日统计
    const scheduleDailyReset = () => {
      const now = new Date();
      const tomorrow = new Date(now);
      tomorrow.setDate(tomorrow.getDate() + 1);
      tomorrow.setHours(0, 0, 0, 0);
      const msUntilMidnight = tomorrow.getTime() - now.getTime();
      
      // 注意：测试环境不启动定时任务，避免干扰测试
      if (process.env.NODE_ENV !== 'test') {
        setTimeout(() => {
          resetTodayStats();
          // 之后每天执行一次
          setInterval(resetTodayStats, 24 * 60 * 60 * 1000);
        }, msUntilMidnight);
      }
    };
    
    // 每周一凌晨重置本周统计
    const scheduleWeeklyReset = () => {
      const now = new Date();
      const nextMonday = new Date(now);
      const daysUntilMonday = (8 - now.getDay()) % 7 || 7;
      nextMonday.setDate(now.getDate() + daysUntilMonday);
      nextMonday.setHours(0, 0, 0, 0);
      const msUntilMonday = nextMonday.getTime() - now.getTime();
      
      // 注意：测试环境不启动定时任务，避免干扰测试
      if (process.env.NODE_ENV !== 'test') {
        setTimeout(() => {
          resetWeekStats();
          // 之后每周执行一次
          setInterval(resetWeekStats, 7 * 24 * 60 * 60 * 1000);
        }, msUntilMonday);
      }
    };
    
    // 每月1号凌晨重置本月统计
    const scheduleMonthlyReset = () => {
      const now = new Date();
      const nextMonth = new Date(now);
      nextMonth.setMonth(now.getMonth() + 1, 1);
      nextMonth.setHours(0, 0, 0, 0);
      const msUntilNextMonth = nextMonth.getTime() - now.getTime();
      
      // 注意：测试环境不启动定时任务，避免干扰测试
      if (process.env.NODE_ENV !== 'test') {
        setTimeout(() => {
          resetMonthStats();
          // 之后每月执行一次（约30天）
          setInterval(resetMonthStats, 30 * 24 * 60 * 60 * 1000);
        }, msUntilNextMonth);
      }
    };
    
    scheduleDailyReset();
    scheduleWeeklyReset();
    scheduleMonthlyReset();
    Logger.info('用户统计定时任务已启动');
    
    // ========== 启动统一任务调度器 ==========
    try {
      const { registerTask, startScheduler } = require('./services/task-scheduler');
      
      // 注册已有定时任务
      const { runAgentAutoAdd } = require('./scripts/agent-auto-add-friends');
      const { runHealthCheck } = require('./scripts/daily-agent-health');
      const { calculateAgentQualityScore } = require('./services/agent-quality-scoring');
      const { getPool } = require('./models/db');
      
      // 智能体自动加好友（已由智能推送调度器 smart-push-scheduler 接管，保留凌晨兜底）
      registerTask('agent-auto-add-friends', '02:00', async () => {
        await runAgentAutoAdd();
      });
      
      // 智能体健康检查（每天凌晨3点）
      registerTask('agent-health-check', '03:00', async () => {
        await runHealthCheck();
      });
      
      // 智能体质量评分（每天凌晨4点）
      registerTask('agent-quality-scoring', '04:00', async () => {
        const pool = getPool();
        const [agents] = await pool.execute('SELECT id FROM ai_agents WHERE enabled = 1 AND lifecycle_status = "live"');
        for (const agent of agents) {
          try {
            await calculateAgentQualityScore(agent.id);
          } catch (e) {
            Logger.warn('智能体质量评分失败', { agentId: agent.id, error: e.message });
          }
        }
      });
      
      // 对话抽样审核（每天凌晨5点）
      registerTask('conversation-sampling', '05:00', async () => {
        const { sampleConversations } = require('./services/conversation-audit');
        await sampleConversations({ sampleRate: 0.05, maxSamples: 100 });
      });
      
      // 成本告警检查（每小时）
      registerTask('cost-alert-check', 3600000, async () => {
        const { checkCostAndAlert } = require('./services/cost-budget-manager');
        await checkCostAndAlert();
      });
      
      // 人设漂移检测（每天凌晨6点）
      registerTask('persona-drift-detection', '06:00', async () => {
        const { batchDetectPersonaDrift } = require('./services/persona-drift-monitor');
        await batchDetectPersonaDrift(100);
      });
      
      // 规则引擎执行（每小时）
      registerTask('rule-engine-execution', 3600000, async () => {
        const { runRuleEngine } = require('./services/rule-engine');
        await runRuleEngine('agent');
      });
      
      // 记忆衰减（每天凌晨3:30，模拟人类睡眠中的记忆整理）
      registerTask('memory-decay', '03:30', async () => {
        const { decayMemories } = require('./models/agent-user-memories');
        await decayMemories();
      });
      
      // 启动调度器
      startScheduler();
      Logger.info('统一任务调度器已启动');

      // 启动智能推送调度器（每 5 分钟，根据用户状态有节奏地推送好友请求/消息）
      try {
        const smartPush = require('./services/smart-push-scheduler');
        smartPush.start(io);
        Logger.info('智能推送调度器已启动');
      } catch (spErr) {
        Logger.warn('智能推送调度器启动失败', { error: spErr.message });
      }
    } catch (error) {
      Logger.error('启动任务调度器失败', { error: error.message });
    }
  });

  return serverInstance;
}

if (require.main === module) {
  startServer();
}

module.exports = app;
module.exports.startServer = startServer;
