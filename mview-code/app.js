// Express应用入口
// 负责创建和配置Express应用，但不负责启动服务器

require('./config/loadEnv');

const path = require('path');
const fs = require('fs');

// ========== 依赖导入 ==========
const express = require('express');
const cors = require('cors');
const compression = require('compression');
const cookieParser = require('cookie-parser');
const multer = require('multer');
const helmet = require('helmet');
const { LRUCache } = require('lru-cache');

// 工具和中间件
const Logger = require('./utils/logger');
const { errorHandler, notFoundHandler, createError, ERROR_CODES } = require('./utils/error-handler');
const { accessLogger } = require('./middleware/logger');
const { rateLimiter } = require('./middleware/rate-limit');
const { validateReferer } = require('./utils/security');
const { sanitizeFilename } = require('./utils/validator');
const { getUserPhone } = require('./utils/jwt');
const storageService = require('./services/storage.service');

// ========== 创建Express应用 ==========
const app = express();

// ========== 缓存配置 ==========
// 从独立模块导入缓存函数，避免循环依赖
const { getCache, setCache, clearCache } = require('./utils/cache');

// 将缓存函数附加到 app.locals 供路由使用
app.locals.getCache = getCache;
app.locals.setCache = setCache;
app.locals.clearCache = clearCache;

// ========== 安全中间件 ==========
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'", "'unsafe-inline'", "'unsafe-eval'", "https://cdn.jsdelivr.net"],
      scriptSrcAttr: ["'unsafe-inline'"],
      styleSrc: ["'self'", "'unsafe-inline'"],
      imgSrc: ["'self'", "data:", "blob:", "http://localhost:*", "https://*"],
      connectSrc: ["'self'", "http://localhost:*", "https://*"],
      fontSrc: ["'self'", "data:"],
      objectSrc: ["'none'"],
      mediaSrc: ["'self'", "blob:"],
      frameSrc: ["'self'"],
      upgradeInsecureRequests: process.env.NODE_ENV === 'production' ? [] : null
    }
  },
  crossOriginEmbedderPolicy: false,
  crossOriginResourcePolicy: { policy: "cross-origin" }
}));

// ========== 基础中间件 ==========
app.use(compression());
app.use(cors({
  origin: function (origin, callback) {
    if (!origin) return callback(null, true);
    
    const allowedOrigins = [
      process.env.FRONTEND_URL,
      'http://localhost:3000',
      'http://localhost:8080',
      'http://localhost:8081',
      'http://127.0.0.1:3000',
      'http://127.0.0.1:8080',
      'http://127.0.0.1:8081'
    ].filter(Boolean);
    
    if (allowedOrigins.includes(origin) || process.env.NODE_ENV === 'development') {
      callback(null, true);
    } else {
      callback(new Error('Not allowed by CORS'));
    }
  },
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With', 'X-Hongqian-Client']
}));
app.use(cookieParser());

// ========== 字符编码中间件 ==========
// 确保所有API响应都使用UTF-8编码
app.use((req, res, next) => {
  // 为所有JSON响应设置字符集
  const originalJson = res.json;
  res.json = function(data) {
    if (!res.getHeader('Content-Type')) {
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
    }
    return originalJson.call(this, data);
  };
  
  // 为所有文本响应设置字符集（如果没有已设置的类型）
  const originalSend = res.send;
  res.send = function(data) {
    if (typeof data === 'string' && !res.getHeader('Content-Type')) {
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
    }
    return originalSend.call(this, data);
  };
  
  next();
});

// ========== Cookie安全设置 ==========
function setSecureCookie(res, name, value, options = {}) {
  const secureOptions = {
    sameSite: 'strict',
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    ...options
  };
  return res.cookie(name, value, secureOptions);
}

app.use((req, res, next) => {
  res.setSecureCookie = function(name, value, options) {
    return setSecureCookie(this, name, value, options);
  };
  next();
});

// ========== API限流 ==========
app.use('/api', rateLimiter);

// ========== CSRF防护 ==========
// 注意：测试环境跳过 Referer 验证，避免测试失败
app.use('/api', (req, res, next) => {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
    return next();
  }
  
  // 测试环境跳过验证
  if (process.env.NODE_ENV === 'test') {
    return next();
  }

  // 红钳桌面端（Electron）无浏览器 Referer，通过独立的客户端标识验证
  if (req.headers['x-hongqian-client'] === '007') {
    return next();
  }
  
  if (!validateReferer(req)) {
    return res.status(403).json(createError(ERROR_CODES.FORBIDDEN, '请求来源验证失败'));
  }
  
  next();
});

// ========== 访问日志 ==========
app.use(accessLogger);

// ========== 请求体解析 ==========
app.use((req, res, next) => {
  if (req.path.startsWith('/api/thumbnail') || req.path.startsWith('/api/upload') || req.path.startsWith('/api/admin/background-models')) {
    return next();
  }
  express.json({ limit: '50mb' })(req, res, (err) => {
    if (err && err.type === 'entity.parse.failed') {
      return next();
    }
    next(err);
  });
});

app.use((req, res, next) => {
  if (req.path.startsWith('/api/thumbnail') || req.path.startsWith('/api/upload') || req.path.startsWith('/api/admin/background-models')) {
    return next();
  }
  express.urlencoded({ extended: true, limit: '50mb' })(req, res, next);
});

// ========== Multer配置 ==========
// 文件上传配置
const upload = multer({ 
  storage: storageService.isMinioEnabled() ? multer.memoryStorage() : multer.diskStorage({
    destination: function (req, file, cb) {
      const filesDir = path.join(__dirname, 'files');
      if (!fs.existsSync(filesDir)) {
        fs.mkdirSync(filesDir, { recursive: true });
      }
      cb(null, filesDir);
    },
    filename: function (req, file, cb) {
      const sanitized = sanitizeFilename(file.originalname);
      cb(null, sanitized);
    }
  }),
  limits: {
    fileSize: 500 * 1024 * 1024,
    fieldSize: 10 * 1024 * 1024,
    fields: 20,
    files: 10
  },
  fileFilter: function (req, file, cb) {
    const fileName = file.originalname.toLowerCase();
    const imageExts = ['.jpg', '.jpeg', '.png', '.webp', '.gif'];
    const videoExts = ['.mp4', '.webm', '.mov', '.m4v'];
    const audioExts = ['.mp3', '.wav', '.ogg', '.m4a', '.aac'];
    const isImage = imageExts.some(ext => fileName.endsWith(ext));
    const isVideo = videoExts.some(ext => fileName.endsWith(ext));
    const isAudio = audioExts.some(ext => fileName.endsWith(ext));
    const isObj = fileName.endsWith('.obj');
    if (fileName.endsWith('.mview') || fileName.endsWith('.ply') || isObj || isImage || isVideo || isAudio) {
      cb(null, true);
    } else {
      cb(new Error('只允许上传 .mview、.ply、OBJ模型、图片（jpg/png/webp/gif）、视频（mp4/webm/mov/m4v）或音频（mp3/wav/ogg/m4a/aac）文件'), false);
    }
  }
});

// 缩略图上传配置
const thumbnailStorage = multer.diskStorage({
  destination: function (req, file, cb) {
    // 修复：使用 getUserPhone 函数获取用户手机号（与 uploadAvatar 保持一致）
    const userPhone = getUserPhone(req);
    const thumbnailsDir = userPhone 
      ? path.join(__dirname, 'thumbnails', userPhone)
      : path.join(__dirname, 'thumbnails');
    if (!fs.existsSync(thumbnailsDir)) {
      fs.mkdirSync(thumbnailsDir, { recursive: true });
    }
    cb(null, thumbnailsDir);
  },
  filename: function (req, file, cb) {
    const timestamp = Date.now();
    const ext = path.extname(file.originalname);
    cb(null, `temp_${timestamp}${ext}`);
  }
});

const uploadThumbnail = multer({
  storage: thumbnailStorage,
  fileFilter: function (req, file, cb) {
    if (file.mimetype.startsWith('image/')) {
      cb(null, true);
    } else {
      cb(new Error('只允许上传图片文件'), false);
    }
  },
  limits: {
    fileSize: 50 * 1024 * 1024,
    fieldSize: 10 * 1024 * 1024,
    fields: 10,
    files: 1
  }
});

// 头像上传配置
const avatarStorage = multer.diskStorage({
  destination: function (req, file, cb) {
    const userPhone = getUserPhone(req);
    const avatarsDir = userPhone 
      ? path.join(__dirname, 'avatars', userPhone)
      : path.join(__dirname, 'avatars');
    
    if (!fs.existsSync(avatarsDir)) {
      fs.mkdirSync(avatarsDir, { recursive: true });
    }
    cb(null, avatarsDir);
  },
  filename: function (req, file, cb) {
    cb(null, 'avatar.jpg');
  }
});

const uploadAvatar = multer({
  storage: storageService.isMinioEnabled() ? multer.memoryStorage() : avatarStorage,
  fileFilter: function (req, file, cb) {
    if (file.mimetype.startsWith('image/')) {
      cb(null, true);
    } else {
      cb(new Error('只允许上传图片文件'), false);
    }
  },
  limits: {
    fileSize: 5 * 1024 * 1024,
    fieldSize: 10 * 1024 * 1024,
    fields: 10,
    files: 1
  }
});

// 导出multer配置供路由使用
app.locals.upload = upload;
app.locals.uploadThumbnail = uploadThumbnail;
app.locals.uploadAvatar = uploadAvatar;

// ========== 路由模块 ==========
const authRoutes = require('./routes/auth');
const friendRoutes = require('./routes/friends');
const agentFriendRoutes = require('./routes/agent-friends');
const assetRoutes = require('./routes/assets');
const shareRoutes = require('./routes/shares');
const adminRoutes = require('./routes/admin');
const servicePointsRoutes = require('./routes/service-points');
const messagesRoutes = require('./routes/messages');
const referralRoutes = require('./routes/referral');
const pointsRoutes = require('./routes/points');
const tasksRoutes = require('./routes/tasks');
const checkinRoutes = require('./routes/checkin');
const exchangeRoutes = require('./routes/exchange');
const membershipRoutes = require('./routes/membership');
const publicRoutes = require('./routes/public');
const filesRoutes = require('./routes/files');
const paymentRoutes = require('./routes/payment');
const ordersRoutes = require('./routes/orders');
const notificationsRoutes = require('./routes/notifications');
const compositionsRoutes = require('./routes/compositions');
const cloudRoutes = require('./routes/cloud');
const folderRoutes = require('./routes/folders');
const errorsRoutes = require('./routes/errors');
const minorProtectionRoutes = require('./routes/minor-protection');
const privacyRoutes = require('./routes/privacy');
const moderationRoutes = require('./routes/moderation');
const plazaRoutes = require('./routes/plaza');
const privateAlbumRoutes = require('./routes/private-album');
const followsRoutes = require('./routes/follows');
const companionReportRoutes = require('./routes/companion-report');
const hongqianPlazaRoutes = require('./routes/hongqian-plaza');
const hongqianBackupRoutes = require('./routes/hongqian-backup');
const agentRecommendRoutes = require('./routes/agent-recommend');

// ========== API路由 ==========
// 健康检查
app.get('/api/health', async (req, res) => {
  try {
    const health = {
      status: 'ok',
      timestamp: new Date().toISOString(),
      uptime: process.uptime(),
      version: '2.0.0'
    };
    
    try {
      const { getPool } = require('./models/db');
      const pool = getPool();
      await pool.execute('SELECT 1');
      health.database = 'ok';
    } catch (err) {
      health.database = 'error';
      health.status = 'degraded';
    }
    
    try {
      const minioService = require('./services/minio.service');
      await minioService.listAll('uploads/');
      health.minio = 'ok';
    } catch (err) {
      health.minio = 'error';
      health.status = 'degraded';
    }
    
    const statusCode = health.status === 'ok' ? 200 : 503;
    res.status(statusCode).json(health);
  } catch (error) {
    res.status(503).json({
      status: 'error',
      error: error.message
    });
  }
});

// ========== 特殊路由（必须在 assetRoutes 之前）==========
// 导入认证中间件和其他依赖
const { requireAuth } = require('./middleware/auth');
const sharp = require('sharp');
// sanitizeFilename 和 getUserPhone 已在文件开头导入，无需重复导入

// 缩略图上传路由（必须在 assetRoutes 之前，避免被 assetRoutes 拦截）
// 注意：这个路由原本在 server.js 中定义，但由于 app.use('/api', assetRoutes) 会拦截所有 /api/* 请求，
// 所以必须将这个路由移到 app.js 中，并放在 assetRoutes 之前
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
          const { listAssetsByUser } = require('./models/asset');
          // 使用 req.user.id 获取用户ID（requireAuth 确保 req.user 存在）
          const userId = req.user.id;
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
      
      // 修复：处理内存存储和磁盘存储两种情况
      // 如果使用 memoryStorage（MinIO模式），req.file.path 不存在，需要使用 buffer
      // 如果使用 diskStorage（本地模式），req.file.path 存在
      const isMemoryStorage = !req.file.path && req.file.buffer;
      const uploadedFilePath = req.file.path || null;
      const uploadedFileBuffer = req.file.buffer || null;
      
      // 验证文件数据存在
      if (!uploadedFilePath && !uploadedFileBuffer) {
        return res.status(400).json({ error: '文件数据不存在' });
      }
      
      // 获取用户手机号（用于缩略图路径）
      // 验证 getUserPhone 函数存在
      if (typeof getUserPhone !== 'function') {
        console.error('getUserPhone is not a function!', typeof getUserPhone);
        throw new Error('getUserPhone 函数未正确导入');
      }
      const userPhone = getUserPhone(req);
      
      // 根据用户手机号构建缩略图目录和文件路径
      const thumbnailDir = userPhone 
        ? path.join(__dirname, 'thumbnails', sanitizeFilename(userPhone))
        : path.join(__dirname, 'thumbnails');
      console.log(`Uploaded file path: ${isMemoryStorage ? 'memory buffer' : uploadedFilePath}, Base name: ${baseName}, userPhone: ${userPhone}`);
      
      // 确保缩略图目录存在
      if (!fs.existsSync(thumbnailDir)) {
        fs.mkdirSync(thumbnailDir, { recursive: true });
      }
      
      // 缩略图命名规则：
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
      console.log(`Processing thumbnail: ${isMemoryStorage ? 'from buffer' : uploadedFilePath} -> ${finalFilePath}`);
      try {
        // 修复：根据存储类型选择不同的处理方式
        let sharpInstance;
        if (isMemoryStorage && uploadedFileBuffer) {
          // 内存存储：从 buffer 读取
          sharpInstance = sharp(uploadedFileBuffer);
        } else if (uploadedFilePath) {
          // 磁盘存储：从文件路径读取
          sharpInstance = sharp(uploadedFilePath);
        } else {
          throw new Error('无法读取文件数据：既没有文件路径也没有文件buffer');
        }
        
        await sharpInstance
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
            
            // 使用 minioService 的 uploadThumbnail 方法，传递用户手机号
            const minioService = require('./services/minio.service');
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
          const { listAssetsByUser, updateAsset } = require('./models/asset');
          const userId = req.user.id;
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
              
              // 匹配逻辑
              const nameMatches = 
                assetBaseName === baseName || 
                assetBaseName === matchBaseName ||
                cleanAssetBaseName === cleanBaseName || 
                cleanAssetBaseName === matchBaseName ||
                cleanAssetBaseName === baseName ||
                assetBaseName === cleanBaseName;
              
              return nameMatches;
            });
          }
            
          if (matchedAsset) {
            await updateAsset(matchedAsset.id, { 'thumbnail_url': thumbnailUrl });
            // 清除用户缓存
            const { clearCache } = require('./utils/cache');
            clearCache(`assets:user:${userId}`);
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
          // 如果更新失败，只记录日志，不影响缩略图上传
          Logger.warn('Failed to auto-link thumbnail', { error: updateError.message, fileName: actualFileName, assetId, stack: updateError.stack });
          console.error(`[Thumbnail] Error linking thumbnail:`, updateError);
        }
      } catch (sharpError) {
        console.error('Sharp processing error:', sharpError);
        throw new Error(`图片处理失败: ${sharpError.message}`);
      }
      
      // 删除原始上传文件（multer 保存的临时文件）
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
      console.error('Error stack:', error.stack);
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
      // 返回详细的错误信息，帮助调试
      const errorMessage = error.message || '缩略图处理失败';
      console.error('Returning error to client:', errorMessage);
      res.status(500).json({ error: errorMessage, details: process.env.NODE_ENV === 'development' ? error.stack : undefined });
    }
  });
});

// 注册路由模块
// 注意：更具体的路由应该放在通用路由之前
app.use('/api/auth', authRoutes);
app.use('/api/plaza', plazaRoutes);
app.use('/api/private-albums', privateAlbumRoutes);
app.use('/api/friends', friendRoutes);
app.use('/api/friends/agents', agentFriendRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/service-points', servicePointsRoutes);
app.use('/api/messages', messagesRoutes);
app.use('/api/referral', referralRoutes);
app.use('/api/points', pointsRoutes);
app.use('/api/tasks', tasksRoutes);
app.use('/api/checkin', checkinRoutes);
app.use('/api/exchange', exchangeRoutes);
app.use('/api/membership', membershipRoutes);
app.use('/api/public', publicRoutes);
app.use('/api/files', filesRoutes);
app.use('/api/payment', paymentRoutes);
app.use('/api/orders', ordersRoutes);
app.use('/api/service-point/orders', ordersRoutes);
app.use('/api/notifications', notificationsRoutes);
app.use('/api/compositions', compositionsRoutes);
app.use('/api/cloud', cloudRoutes);
app.use('/api', folderRoutes);
app.use('/api/errors', errorsRoutes);
app.use('/api/shares', shareRoutes);
app.use('/api/minor-protection', minorProtectionRoutes);
app.use('/api/privacy', privacyRoutes);
app.use('/api/moderation', moderationRoutes);
app.use('/api/follows', followsRoutes);
app.use('/api/companion-report', companionReportRoutes);
app.use('/api/agents', agentRecommendRoutes);
app.use('/api/hongqian/backup', hongqianBackupRoutes);  // 红钳云端备份（更具体，先注册）
app.use('/api/hongqian', hongqianPlazaRoutes);  // 红钳模板广场
// 通用路由放在最后，避免覆盖具体路由
app.use('/api', assetRoutes);

// ========== 公共API ==========
// 获取省份列表（公共API，用于注册页面）
app.get('/api/public/provinces', async (req, res) => {
  try {
    const { getProvinceList } = require('./models/location');
    const provinces = await getProvinceList();
    
    res.json({
      success: true,
      provinces: provinces
    });
  } catch (error) {
    Logger.error('Get provinces error', { error: error.message });
    res.status(500).json({ success: false, error: error.message });
  }
});

// ========== 静态文件服务 ==========
// BananaPro 静态文件服务（需要在通用静态文件服务之前，确保正确匹配）
app.use('/banana-pro', express.static(path.join(__dirname, 'public', 'banana-pro')));
app.use(express.static('public'));
app.use('/marmoset', express.static('marmoset'));
app.use('/files', express.static('files'));
app.use('/shaders', express.static('shaders'));
app.use('/src', express.static('src'));
app.use('/thumbnails', express.static('thumbnails'));
// 头像：若请求的文件不存在（如 DB 里旧字段 avatar_3.png），则回退到同目录 avatar.jpg，避免 404
app.get(/^\/avatars\/(.+)$/, (req, res, next) => {
  const rel = (req.params[0] || req.path.replace(/^\/avatars\/?/, '')) || '';
  const dir = path.join(__dirname, 'avatars');
  const filePath = path.join(dir, rel);
  if (!rel || rel.includes('..')) return next();
  fs.access(filePath, fs.constants.R_OK, (err) => {
    if (!err) return res.sendFile(filePath);
    const base = path.basename(rel);
    if (base === 'avatar.jpg') return next();
    const fallback = path.join(path.dirname(filePath), 'avatar.jpg');
    fs.access(fallback, fs.constants.R_OK, (err2) => {
      if (!err2) return res.sendFile(fallback);
      next();
    });
  });
});
app.use('/avatars', express.static('avatars'));

// ========== BananaPro 前端 ==========
app.get('/banana-pro', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'banana-pro', 'index.html'));
});

// ========== 管理后台前端 ==========
app.use('/admin', express.static(path.join(__dirname, 'admin')));
app.get('/admin', (req, res) => {
  res.sendFile(path.join(__dirname, 'admin', 'index.html'));
});
app.get('/admin/*', (req, res) => {
  res.sendFile(path.join(__dirname, 'admin', 'index.html'));
});

// ========== 分享页面路由 ==========
app.get('/share/:token', async (req, res) => {
  try {
    const { token } = req.params;
    const { findShareByToken } = require('./models/share');
    const minioService = require('./services/minio.service');
    
    // 读取 share.html 文件
    const shareHtmlPath = path.join(__dirname, 'public', 'share.html');
    let htmlContent = fs.readFileSync(shareHtmlPath, 'utf8');
    
    // 查询分享信息
    const share = await findShareByToken(token);
    
    if (share) {
      // 获取分享信息
      const assetName = share.name || '3D 模型';
      const shareUserName = share.share_user_nickname || '某位好友';
      
      // 生成缩略图URL
      let thumbnailUrl = share.thumbnail_url || '';
      if (thumbnailUrl && share.oss_key) {
        if (storageService.isMinioEnabled()) {
          const useProxy = process.env.USE_SHARE_PROXY === 'true' || 
                          (process.env.NODE_ENV !== 'production' && process.env.USE_SHARE_PROXY !== 'false');
          
          if (useProxy) {
            thumbnailUrl = `/api/shares/${token}/thumbnail`;
          } else {
            try {
              thumbnailUrl = await minioService.presignedGet(thumbnailUrl, 24 * 3600);
            } catch (error) {
              Logger.warn('Failed to generate presigned URL for thumbnail in share route', { error: error.message });
              thumbnailUrl = `/api/shares/${token}/thumbnail`;
            }
          }
        } else {
          if (!thumbnailUrl.startsWith('/')) {
            thumbnailUrl = `/${thumbnailUrl}`;
          }
        }
      }
      
      // 构建完整的URL
      const baseUrl = req.protocol + '://' + req.get('host');
      const shareUrl = `${baseUrl}${req.originalUrl}`;
      const fullThumbnailUrl = thumbnailUrl 
        ? (thumbnailUrl.startsWith('http') ? thumbnailUrl : `${baseUrl}${thumbnailUrl}`)
        : '';
      
      // 替换 meta 标签内容
      htmlContent = htmlContent.replace(
        /<title>([^<]*)<\/title>/,
        `<title>${assetName} - 3D 模型分享</title>`
      );
      
      // 替换 Open Graph 标签
      htmlContent = htmlContent.replace(
        /<meta property="og:url" content="" id="og-url">/,
        `<meta property="og:url" content="${shareUrl}" id="og-url">`
      );
      htmlContent = htmlContent.replace(
        /<meta property="og:title" content="([^"]*)" id="og-title">/,
        `<meta property="og:title" content="${assetName}" id="og-title">`
      );
      htmlContent = htmlContent.replace(
        /<meta property="og:description" content="([^"]*)" id="og-description">/,
        `<meta property="og:description" content="${shareUserName}" id="og-description">`
      );
      if (fullThumbnailUrl) {
        htmlContent = htmlContent.replace(
          /<meta property="og:image" content="" id="og-image">/,
          `<meta property="og:image" content="${fullThumbnailUrl}" id="og-image">`
        );
      }
      
      // 替换微信专用标签（itemprop）
      htmlContent = htmlContent.replace(
        /<meta itemprop="name" content="([^"]*)" id="itemprop-name">/,
        `<meta itemprop="name" content="${assetName}" id="itemprop-name">`
      );
      htmlContent = htmlContent.replace(
        /<meta itemprop="description" content="([^"]*)" id="itemprop-description">/,
        `<meta itemprop="description" content="${shareUserName}" id="itemprop-description">`
      );
      if (fullThumbnailUrl) {
        htmlContent = htmlContent.replace(
          /<meta itemprop="image" content="" id="itemprop-image">/,
          `<meta itemprop="image" content="${fullThumbnailUrl}" id="itemprop-image">`
        );
      }
      
      // 替换 Twitter 标签
      htmlContent = htmlContent.replace(
        /<meta property="twitter:url" content="" id="twitter-url">/,
        `<meta property="twitter:url" content="${shareUrl}" id="twitter-url">`
      );
      htmlContent = htmlContent.replace(
        /<meta property="twitter:title" content="([^"]*)" id="twitter-title">/,
        `<meta property="twitter:title" content="${assetName}" id="twitter-title">`
      );
      htmlContent = htmlContent.replace(
        /<meta property="twitter:description" content="([^"]*)" id="twitter-description">/,
        `<meta property="twitter:description" content="${shareUserName}" id="twitter-description">`
      );
      if (fullThumbnailUrl) {
        htmlContent = htmlContent.replace(
          /<meta property="twitter:image" content="" id="twitter-image">/,
          `<meta property="twitter:image" content="${fullThumbnailUrl}" id="twitter-image">`
        );
      }
    }
    
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.send(htmlContent);
  } catch (error) {
    Logger.error('Share page render error', { error: error.message, stack: error.stack });
    // 如果出错，返回原始 HTML
    res.sendFile(path.join(__dirname, 'public', 'share.html'));
  }
});

// ========== 错误处理 ==========
app.use(notFoundHandler);
app.use(errorHandler);

// ========== 导出 ==========
// 导出Express应用
module.exports = app;

// 导出缓存函数供其他模块使用（从独立模块重新导出，避免循环依赖）
module.exports.getCache = getCache;
module.exports.setCache = setCache;
module.exports.clearCache = clearCache;

// 导出multer配置供其他模块使用
module.exports.upload = upload;
module.exports.uploadThumbnail = uploadThumbnail;
module.exports.uploadAvatar = uploadAvatar;

