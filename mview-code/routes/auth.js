// 认证相关路由
const express = require('express');
const router = express.Router();
const multer = require('multer');
const path = require('path');

// 依赖注入
const { requireAuth, optionalAuth } = require('../middleware/auth');
const { createError, ERROR_CODES } = require('../utils/error-handler');
const Logger = require('../utils/logger');
const { generateTokens, verifyRefreshToken, extractToken, getAccessTokenMaxAgeMs } = require('../utils/jwt');
const { getPool } = require('../models/db');
const { ensureLocalUser, ensureSystemServiceUser, findByPhone, findByPhoneWithPassword, createUser, updateUser } = require('../models/user');
const { listAssetsByUser } = require('../models/asset');
const { findUserByReferralCode, createReferral } = require('../models/referral');
const { getUserMembership } = require('../models/membership');
const storageService = require('../services/storage.service');
const minioService = require('../services/minio.service');
const smsService = require('../services/sms.service');
const sessionService = require('../services/session.service');
const loginLimitService = require('../services/login-limit.service');
const tokenBlacklistService = require('../services/token-blacklist.service');
const userCacheService = require('../services/user-cache.service');
const { ensureUserStats, recordUserActivity } = require('../models/user-stats');
const { trackUserActivity } = require('../middleware/user-activity-tracker');
const { smsRateLimit } = require('../middleware/sms-rate-limit');
const { recordUserConsent } = require('../models/user-consent');
const minorProtectionService = require('../services/minor-protection.service');

// 配置 multer 用于头像上传
const uploadAvatar = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 5 * 1024 * 1024 // 5MB
  },
  fileFilter: (req, file, cb) => {
    const allowedTypes = ['image/jpeg', 'image/jpg', 'image/png', 'image/webp'];
    if (allowedTypes.includes(file.mimetype)) {
      cb(null, true);
    } else {
      cb(new Error('只支持 JPG、PNG、WebP 格式的图片'));
    }
  }
});

// 辅助函数：获取用户手机号
function getUserPhone(req) {
  return req.user?.phone || null;
}

/**
 * 发送验证码
 * POST /api/auth/send-code
 */
router.post('/send-code', smsRateLimit, async (req, res) => {
  try {
    // 规范化手机号（去除空格）
    const phone = req.body.phone ? String(req.body.phone).trim() : null;
    const isLocalDevAccount = process.env.AUTH_MODE === 'local' && phone === 'local';
    
    if (!phone || (!isLocalDevAccount && !/^1[3-9]\d{9}$/.test(phone))) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '手机号格式不正确'));
    }
    
    // 本地开发账号直接返回固定验证码，无需存储
    if (isLocalDevAccount) {
      Logger.operation('SEND_CODE_LOCAL', null, { phone, ip: req.ip });
      return res.json({ success: true, message: '本地开发账号无需短信验证码', code: '123456', isNewUser: false });
    }
    
    // 检查用户是否已注册
    const pool = getPool();
    const [users] = await pool.execute('SELECT id FROM users WHERE phone = ?', [phone]);
    const isNewUser = users.length === 0;
    
    // 生成6位验证码（本地模式：固定123456，生产模式：随机）
    const code = process.env.AUTH_MODE === 'local' ? '123456' : Math.floor(100000 + Math.random() * 900000).toString();
    
    // 发送验证码（本地模式：固定123456，生产模式：真实短信）
    await smsService.sendCode(phone);
    
    // 存储验证码（10分钟过期）
    console.log(`[routes/auth] 准备存储验证码: phone="${phone}", code="${code}", AUTH_MODE=${process.env.AUTH_MODE}`);
    await sessionService.setCode(phone, code, 600);
    console.log(`[routes/auth] 验证码存储完成: phone="${phone}"`);
    
    Logger.operation('SEND_CODE', null, { phone, ip: req.ip, isNewUser });
    
    res.json({ 
      success: true, 
      message: isNewUser ? '验证码已发送，新用户注册请选择所在城市' : '验证码已发送',
      isNewUser,
      // 本地开发模式：返回验证码（方便测试）
      ...(process.env.AUTH_MODE === 'local' && { code: '123456' })
    });
  } catch (error) {
    Logger.error('Send code error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '发送验证码失败: ' + error.message));
  }
});

/**
 * 验证码登录/注册
 * POST /api/auth/login
 * 支持：手机号+验证码、系统账号+密码
 */
router.post('/login', async (req, res) => {
  try {
    // 规范化手机号和验证码（去除空格）
    const phone = req.body.phone ? String(req.body.phone).trim() : null;
    const code = req.body.code ? String(req.body.code).trim() : null;
    const password = req.body.password ? String(req.body.password).trim() : null; // 新增：密码字段（用于系统账号登录）
    
    if (!phone) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '手机号不能为空'));
    }
    
    const isLocalDevAccount = process.env.AUTH_MODE === 'local' && phone === 'local';
    const isSystemServiceAccount = (phone && phone.toLowerCase().trim() === 'system-service'); // 系统客服账号（不区分大小写）
    
    // 系统账号使用密码登录，不需要验证码
    if (isSystemServiceAccount) {
      if (!password) {
        return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '系统账号需要提供密码'));
      }
      
      // 确保系统账号存在
      await ensureSystemServiceUser();
      
      // 查找系统账号（含 password 字段，用于校验）- 使用规范化的 phone
      const systemPhone = 'system-service';
      const user = await findByPhoneWithPassword(systemPhone);
      if (!user) {
        return res.status(400).json(createError(ERROR_CODES.INVALID_CREDENTIALS, '系统账号不存在'));
      }
      
      // 验证密码
      const bcrypt = require('bcrypt');
      const passwordMatch = user.password && await bcrypt.compare(password, user.password);
      if (!passwordMatch) {
        Logger.operation('SYSTEM_LOGIN_FAILED', null, { phone, ip: req.ip, reason: '密码错误' });
        return res.status(400).json(createError(ERROR_CODES.INVALID_CREDENTIALS, '密码错误'));
      }
      
      // 密码正确，生成 Token
      Logger.operation('SYSTEM_LOGIN_SUCCESS', user.id, { phone, ip: req.ip });
      
      // 生成访问令牌和刷新令牌（使用与普通登录一致的 generateTokens）
      const { accessToken, refreshToken } = generateTokens({ userId: user.id, phone: user.phone, role: user.role });
      
      // 保存刷新令牌到数据库（可选，取决于您的token管理策略）
      try {
        await saveRefreshToken(user.id, refreshToken);
      } catch (error) {
        Logger.warn('Failed to save refresh token for system account', { userId: user.id, error: error.message });
      }
      
      // 预热用户缓存，确保紧接着的 /api/auth/me 能命中缓存（userId=0 的查询已支持）
      userCacheService.clearUserCache(user.id);
      try {
        await userCacheService.getUserById(user.id);
      } catch (err) {
        Logger.warn('Failed to warm up user cache after system login', { userId: user.id, error: err.message });
      }
      
      return res.json({
        success: true,
        message: '系统账号登录成功',
        token: accessToken,
        refreshToken: refreshToken,
        accessToken: accessToken,
        user: {
          id: user.id,
          phone: user.phone,
          nickname: user.nickname || '系统账号',
          avatarUrl: user.avatar_url || '/images/service-avatar.png',
          role: user.role,
          status: user.status,
          isSystemAccount: true
        }
      });
    }
    
    // 非系统账号：需要验证码
    if (!code) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '验证码不能为空'));
    }
    
    // 1. 检查是否被锁定（本地开发账号跳过，isLocalDevAccount 已在上面声明）
    if (!isLocalDevAccount) {
      const lockoutInfo = await loginLimitService.checkLockout(phone);
      if (lockoutInfo && lockoutInfo.locked) {
        Logger.operation('LOGIN_BLOCKED', null, {
          phone,
          ip: req.ip,
          remainingMinutes: lockoutInfo.remainingMinutes,
          attempts: lockoutInfo.attempts
        });
        return res.status(429).json(createError(
          ERROR_CODES.TOO_MANY_REQUESTS,
          `登录失败次数过多，请${lockoutInfo.remainingMinutes}分钟后再试`
        ));
      }
    }
    
    let user;
    let isNewUser = false;
    
    if (isLocalDevAccount) {
      if (code !== '123456') {
        return res.status(400).json(createError(ERROR_CODES.INVALID_CODE, '验证码错误'));
      }
      // 确保本地测试用户存在并拥有管理员权限
      const localUserId = await ensureLocalUser();
      
      // 强制确保 local 用户拥有超级管理员权限
      await updateUser(localUserId, {
        role: 1,
        admin_level: 3,
        status: 1
      });
      
      // 清除缓存，确保获取最新数据
      userCacheService.clearUserCache(localUserId);
      
      user = await findByPhone(phone);
      if (!user && localUserId) {
        user = await findByPhone(phone);
      }
      
      Logger.info('Local dev account login', { userId: localUserId, admin_level: user?.admin_level });
      
      await loginLimitService.clearFailedAttempts(phone);
    } else {
      // 2. 验证验证码
      console.log(`[routes/auth] 准备验证验证码: phone="${phone}", code="${code}", AUTH_MODE=${process.env.AUTH_MODE}`);
      const storedCode = await sessionService.getCode(phone);
      console.log(`[routes/auth] 获取到的验证码: phone="${phone}", storedCode="${storedCode}", inputCode="${code}"`);
      if (!storedCode) {
        // 记录失败
        await loginLimitService.recordFailedAttempt(phone);
        Logger.operation('LOGIN_FAILED', null, { phone, ip: req.ip, reason: '验证码已过期' });
        return res.status(400).json(createError(ERROR_CODES.CODE_EXPIRED, '验证码已过期，请重新获取'));
      }
      
      if (storedCode !== code) {
        // 验证码错误，记录失败
        await loginLimitService.recordFailedAttempt(phone);
        Logger.operation('LOGIN_FAILED', null, { phone, ip: req.ip, reason: '验证码错误' });
        
        // 再次检查是否达到锁定阈值
        const newLockoutInfo = await loginLimitService.checkLockout(phone);
        if (newLockoutInfo && newLockoutInfo.locked) {
          return res.status(429).json(createError(
            ERROR_CODES.TOO_MANY_REQUESTS,
            `登录失败次数过多，请${newLockoutInfo.remainingMinutes}分钟后再试`
          ));
        }
        
        return res.status(400).json(createError(ERROR_CODES.INVALID_CODE, '验证码错误'));
      }
      
      // 3. 验证码正确，删除验证码
      await sessionService.deleteCode(phone);
      
      // 4. 清除登录失败记录（登录成功）
      await loginLimitService.clearFailedAttempts(phone);
      
      // 5. 查找或创建用户
      user = await findByPhone(phone);
      if (!user) {
        // 新用户注册
        const { referralCode, cityId } = req.body; // 从请求中获取推荐码和城市ID
        
        // 新用户必须提供城市ID
        if (!cityId) {
          return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '新用户注册需要选择所在城市'));
        }
        
        // 验证城市ID是否存在
        const pool = getPool();
        const [cityCheck] = await pool.execute('SELECT id, name, province FROM cities WHERE id = ? AND status = 1', [cityId]);
        if (cityCheck.length === 0) {
          return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '所选城市不存在或已停用'));
        }
        
        let referredBy = null;
        
        // 如果提供了推荐码，查找推荐人
        if (referralCode) {
          const referrer = await findUserByReferralCode(referralCode);
          if (referrer) {
            referredBy = referrer.id;
          }
        }
        
        // 创建用户，设置推荐人和城市
        const userId = await createUser({ phone, referredBy, cityId });
        user = await findByPhone(phone);
        isNewUser = true;
        
        // 初始化用户统计记录
        await ensureUserStats(userId).catch(err => {
          Logger.warn('Failed to initialize user stats for new user', { userId, error: err.message });
        });

        if (storageService.isMinioEnabled()) {
          try {
            await storageService.ensureUserRoot(phone);
          } catch (error) {
            Logger.warn('Failed to initialize MinIO folder for new user', { phone, error: error.message });
          }
        }
        
        // 如果使用了推荐码，创建推荐记录并发放积分
        if (referredBy) {
          const pointsAwarded = 200; // 推荐注册奖励200积分
          await createReferral(referredBy, userId, pointsAwarded);
          Logger.operation('REFERRAL_CREATED', referredBy, { refereeId: userId, refereePhone: phone, pointsAwarded });
        }
        
        Logger.operation('USER_REGISTER', userId, { 
          phone, 
          ip: req.ip, 
          referredBy,
          cityId,
          cityName: cityCheck[0].name,
          province: cityCheck[0].province
        });
      }
    }
    
    if (!user) {
      return res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '登录失败: 未找到用户')); 
    }
    
    // 确保本地测试账号拥有管理员权限
    if (user.phone === 'local' && (user.role !== 1 || user.admin_level !== 3)) {
      try {
        await updateUser(user.id, { role: 1, admin_level: 3, status: 1 });
        userCacheService.clearUserCache(user.id);
        user.role = 1;
        user.admin_level = 3;
      } catch (error) {
        Logger.warn('Failed to elevate local user privileges', { error: error.message });
      }
    }
    
    // 🔧 修复：登录成功后立即预热用户缓存，避免后续验证时缓存未命中
    // 清除旧缓存，然后立即预热缓存，确保后续 /api/auth/me 调用能命中缓存
    userCacheService.clearUserCache(user.id);
    // 预热缓存：立即获取一次用户信息，触发缓存写入
    try {
      await userCacheService.getUserById(user.id);
    } catch (error) {
      Logger.warn('Failed to warm up user cache after login', { userId: user.id, error: error.message });
    }
    
    // 6. 记录用户同意（如果是新用户或同意状态变化）
    // 隐私政策版本号
    const PRIVACY_POLICY_VERSION = 'v1.0';
    const USER_AGREEMENT_VERSION = 'v1.0';
    
    try {
      // 检查是否已同意当前版本
      const { hasUserConsented } = require('../models/user-consent');
      const hasPrivacyConsent = await hasUserConsented(user.id, 'privacy_policy', PRIVACY_POLICY_VERSION);
      const hasAgreementConsent = await hasUserConsented(user.id, 'user_agreement', USER_AGREEMENT_VERSION);
      
      // 如果未同意，记录同意（新用户或政策更新）
      if (!hasPrivacyConsent) {
        await recordUserConsent(
          user.id,
          'privacy_policy',
          PRIVACY_POLICY_VERSION,
          req.ip,
          req.headers['user-agent'] || ''
        );
        Logger.operation('USER_CONSENT_RECORDED', user.id, {
          consentType: 'privacy_policy',
          version: PRIVACY_POLICY_VERSION
        });
      }
      
      if (!hasAgreementConsent) {
        await recordUserConsent(
          user.id,
          'user_agreement',
          USER_AGREEMENT_VERSION,
          req.ip,
          req.headers['user-agent'] || ''
        );
        Logger.operation('USER_CONSENT_RECORDED', user.id, {
          consentType: 'user_agreement',
          version: USER_AGREEMENT_VERSION
        });
      }
    } catch (error) {
      // 记录同意失败不影响登录流程，但记录错误日志
      Logger.warn('Failed to record user consent', {
        userId: user.id,
        error: error.message
      });
    }
    
    // 7. 检查用户状态
    if (user.status !== 1) {
      return res.status(403).json(createError(ERROR_CODES.USER_DISABLED, '用户已被禁用'));
    }
    
    // 8. 生成JWT Token（双Token机制）
    const { accessToken, refreshToken } = generateTokens({
      userId: user.id,
      phone: user.phone,
      role: user.role || 0
    });

    if (storageService.isMinioEnabled() && user.phone) {
      storageService.ensureUserRoot(user.phone).catch(error => {
        Logger.warn('Failed to ensure MinIO folder on login', { phone: user.phone, error: error.message });
      });
    }
    
    // 处理头像URL（如果是MinIO路径，生成presigned URL）
    let avatarUrl = user.avatar_url;
    if (avatarUrl && !avatarUrl.startsWith('http') && !avatarUrl.startsWith('/') && storageService.isMinioEnabled()) {
      try {
        if (avatarUrl.startsWith('avatars/')) {
          const presignedUrl = await minioService.presignedGet(avatarUrl, 3600);
          avatarUrl = presignedUrl;
        }
      } catch (error) {
        Logger.warn('Failed to generate presigned URL for avatar during login', { avatarUrl, error: error.message });
        // 如果生成失败，尝试使用本地路径
        if (avatarUrl.startsWith('avatars/')) {
          avatarUrl = `/${avatarUrl}`;
        }
      }
    } else if (avatarUrl && !avatarUrl.startsWith('http') && !avatarUrl.startsWith('/')) {
      // 本地模式，确保有前导斜杠
      avatarUrl = `/${avatarUrl}`;
    }
    
    Logger.operation('USER_LOGIN', user.id, { phone, ip: req.ip });
    
    // 确保用户统计记录存在（登录时初始化，兼容现有用户）
    await ensureUserStats(user.id).catch(err => {
      Logger.warn('Failed to ensure user stats on login', { userId: user.id, error: err.message });
    });
    
    // 记录登录活动
    await recordUserActivity(user.id, 0).catch(err => {
      Logger.warn('Failed to record login activity', { userId: user.id, error: err.message });
    });
    
    // 检查未成年人限制信息（不阻止登录，但返回限制信息）
    let minorRestrictions = null;
    try {
      const minorInfo = await minorProtectionService.checkIfMinor(user.id);
      if (minorInfo.isMinor) {
        const usageCheck = await minorProtectionService.checkDailyUsageLimit(user.id);
        const timeCheck = await minorProtectionService.checkTimeRestriction(user.id);
        const consentCheck = await minorProtectionService.checkGuardianConsent(user.id);
        
        minorRestrictions = {
          isMinor: true,
          remainingMinutes: usageCheck.remainingMinutes || 0,
          limitMinutes: usageCheck.limitMinutes || 90,
          isTimeRestricted: timeCheck.isRestricted || false,
          hasGuardianConsent: consentCheck.hasConsent || false
        };
      }
    } catch (error) {
      Logger.warn('Failed to check minor restrictions on login', { userId: user.id, error: error.message });
    }
    
    // 设置 cookie（用于图片请求等场景，与 JWT_EXPIRES_IN 一致）
    res.cookie('token', accessToken, {
      httpOnly: true, // 防止 XSS 攻击
      secure: process.env.NODE_ENV === 'production', // 生产环境使用 HTTPS
      sameSite: 'strict', // 防止 CSRF
      maxAge: getAccessTokenMaxAgeMs()
    });
    
    res.json({
      success: true,
      token: accessToken, // 向后兼容：保留 token 字段
      accessToken,
      refreshToken,
      user: {
        id: user.id,
        phone: user.phone,
        nickname: user.nickname,
        avatarUrl: avatarUrl,
        role: user.role || 0,
        adminLevel: user.admin_level || 0,
        admin_level: user.admin_level || 0, // 兼容旧字段
        adminCityId: user.admin_city_id || null,
        admin_city_id: user.admin_city_id || null,
        adminOutletId: user.admin_outlet_id || null,
        admin_outlet_id: user.admin_outlet_id || null,
        storageQuota: user.storage_quota,
        storageUsed: user.storage_used,
        bio: user.bio || null,
        email: user.email || null
      },
      minorRestrictions // 未成年人限制信息
    });
  } catch (error) {
    Logger.error('Login error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '登录失败: ' + error.message));
  }
});

/**
 * 心跳API - 用于追踪用户在线时长
 * POST /api/auth/heartbeat
 */
router.post('/heartbeat', requireAuth, trackUserActivity, async (req, res) => {
  try {
    // 记录用户活动（心跳间隔通常为30-60秒）
    // trackUserActivity 中间件已经处理了在线时长更新
    res.json({ success: true, timestamp: Date.now() });
  } catch (error) {
    Logger.error('Heartbeat error', { userId: req.user?.id, error: error.message });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '心跳记录失败'));
  }
});

/**
 * 获取当前用户信息
 * GET /api/auth/me
 */
router.get('/me', requireAuth, trackUserActivity, async (req, res) => {
  try {
    // 🔒 数据隔离：验证 req.user.id 是否正确
    const requestedUserId = req.user.id;
    Logger.info('Get user info request', { 
      requestedUserId, 
      reqUserPhone: req.user.phone,
      tokenUserId: req.user.id 
    });
    
    // 使用缓存服务获取用户信息
    const user = await userCacheService.getUserById(requestedUserId);
    if (!user) {
      Logger.error('User not found in cache/database', { requestedUserId });
      return res.status(404).json(createError(ERROR_CODES.USER_NOT_FOUND));
    }
    
    // 🔒 数据隔离：双重验证，确保返回的用户ID与请求的ID一致（Number 比较，兼容 id=0 及 DB 返回字符串）
    if (Number(user.id) !== Number(requestedUserId)) {
      Logger.error('User ID mismatch detected!', { 
        requestedUserId, 
        returnedUserId: user.id,
        returnedPhone: user.phone 
      });
      // 清除可能错误的缓存
      userCacheService.clearUserCache(requestedUserId);
      userCacheService.clearUserCache(user.id);
      return res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '用户数据错误，请重新登录'));
    }
    
    Logger.info('User info retrieved successfully', { 
      userId: user.id, 
      phone: user.phone, 
      nickname: user.nickname 
    });
    
    if (user.phone === 'local' && (user.role !== 1 || user.admin_level !== 3)) {
      try {
        await updateUser(user.id, { role: 1, admin_level: 3, status: 1 });
        userCacheService.clearUserCache(user.id);
        user.role = 1;
        user.admin_level = 3;
      } catch (error) {
        Logger.warn('Failed to elevate local user privileges (me)', { error: error.message });
      }
    }
    
    // 处理头像URL（如果是MinIO路径，生成presigned URL）
    let avatarUrl = user.avatar_url;
    if (avatarUrl && !avatarUrl.startsWith('http') && !avatarUrl.startsWith('/') && storageService.isMinioEnabled()) {
      try {
        if (avatarUrl.startsWith('avatars/')) {
          const presignedUrl = await minioService.presignedGet(avatarUrl, 3600);
          avatarUrl = presignedUrl;
        }
      } catch (error) {
        Logger.warn('Failed to generate presigned URL for avatar', { avatarUrl, error: error.message });
        // 如果生成失败，尝试使用本地路径
        if (avatarUrl.startsWith('avatars/')) {
          avatarUrl = `/${avatarUrl}`;
        }
      }
    } else if (avatarUrl && !avatarUrl.startsWith('http') && !avatarUrl.startsWith('/')) {
      // 本地模式，确保有前导斜杠
      avatarUrl = `/${avatarUrl}`;
    }
    
    // 获取会员信息
    let membership = null;
    try {
      membership = await getUserMembership(user.id);
    } catch (error) {
      Logger.warn('Failed to get membership info', { userId: user.id, error: error.message });
    }
    
    // 获取城市和网点名称（如果存在）
    let cityName = null;
    let outletName = null;
    if (user.city_id || user.outlet_id) {
      try {
        const pool = getPool();
        if (user.city_id) {
          const [cityRows] = await pool.execute('SELECT name FROM cities WHERE id = ?', [user.city_id]);
          if (cityRows.length > 0) {
            cityName = cityRows[0].name;
          }
        }
        if (user.outlet_id) {
          const [outletRows] = await pool.execute('SELECT name FROM outlets WHERE id = ?', [user.outlet_id]);
          if (outletRows.length > 0) {
            outletName = outletRows[0].name;
          }
        }
      } catch (error) {
        Logger.warn('Failed to get city/outlet names', { userId: user.id, error: error.message });
      }
    }
    
    res.json({
      success: true,
      user: {
        id: user.id,
        phone: user.phone,
        nickname: user.nickname,
        avatarUrl: avatarUrl,
        role: user.role || 0,
        adminLevel: user.admin_level || 0,
        admin_level: user.admin_level || 0,
        adminCityId: user.admin_city_id || null,
        admin_city_id: user.admin_city_id || null,
        adminOutletId: user.admin_outlet_id || null,
        admin_outlet_id: user.admin_outlet_id || null,
        storageQuota: user.storage_quota,
        storageUsed: user.storage_used,
        bio: user.bio || null,
        email: user.email || null,
        createdAt: user.created_at,
        membership: membership,
        // 添加积分字段
        points: user.points !== null && user.points !== undefined ? Number(user.points) : 0,
        // 添加城市和网点信息
        city_id: user.city_id || null,
        outlet_id: user.outlet_id || null,
        city_name: cityName,
        outlet_name: outletName,
        membership_level: user.membership_level || 0
      }
    });
  } catch (error) {
    Logger.error('Get user info error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '获取用户信息失败'));
  }
});

/**
 * Token刷新接口
 * POST /api/auth/refresh
 */
router.post('/refresh', async (req, res) => {
  try {
    const { refreshToken } = req.body;
    
    if (!refreshToken) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, 'Refresh Token不能为空'));
    }
    
    // 验证Refresh Token
    const decoded = verifyRefreshToken(refreshToken);
    if (!decoded) {
      return res.status(401).json(createError(ERROR_CODES.UNAUTHORIZED, 'Refresh Token无效或已过期'));
    }
    
    // 🔒 数据隔离：验证 Token 中的 userId（注意：userId=0 是合法的系统账号）
    if (decoded.userId === undefined || decoded.userId === null) {
      Logger.error('Refresh token missing userId', { decoded });
      return res.status(401).json(createError(ERROR_CODES.UNAUTHORIZED, 'Token格式错误'));
    }
    
    // 检查用户是否存在且状态正常（使用缓存）
    const user = await userCacheService.getUserById(decoded.userId);
    if (!user) {
      Logger.error('User not found during token refresh', { tokenUserId: decoded.userId });
      return res.status(401).json(createError(ERROR_CODES.USER_NOT_FOUND, '用户不存在'));
    }
    
    // 🔒 数据隔离：双重验证，确保缓存的用户ID与Token中的ID一致（用 Number 比较，兼容 userId=0）
    if (Number(user.id) !== Number(decoded.userId)) {
      Logger.error('User ID mismatch during token refresh!', { 
        tokenUserId: decoded.userId, 
        cachedUserId: user.id,
        cachedPhone: user.phone 
      });
      // 清除可能错误的缓存
      userCacheService.clearUserCache(decoded.userId);
      userCacheService.clearUserCache(user.id);
      return res.status(401).json(createError(ERROR_CODES.UNAUTHORIZED, '用户数据错误，请重新登录'));
    }
    
    if (user.status !== 1) {
      return res.status(403).json(createError(ERROR_CODES.USER_DISABLED, '用户已被禁用'));
    }
    
    Logger.info('Token refresh success', { userId: user.id, phone: user.phone });
    
    // 生成新的Access Token
    const { accessToken } = generateTokens({
      userId: user.id,
      phone: user.phone,
      role: user.role || 0
    });
    
    Logger.operation('TOKEN_REFRESHED', user.id, { ip: req.ip });
    
    // 更新 cookie（重要！确保img标签等请求也能使用新token，与 JWT_EXPIRES_IN 一致）
    res.cookie('token', accessToken, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'strict',
      maxAge: getAccessTokenMaxAgeMs()
    });
    
    res.json({
      success: true,
      token: accessToken, // 向后兼容
      accessToken
    });
  } catch (error) {
    Logger.error('Refresh token error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '刷新Token失败'));
  }
});

/**
 * 退出登录（将Token加入黑名单）
 * POST /api/auth/logout
 */
router.post('/logout', requireAuth, async (req, res) => {
  try {
    // 获取Token并加入黑名单
    const token = extractToken(req);
    if (token) {
      await tokenBlacklistService.addToBlacklist(token);
    }
    
    Logger.operation('USER_LOGOUT', req.user.id, { ip: req.ip });
    // 清除 cookie
    res.clearCookie('token');
    res.json({ success: true, message: '已退出登录' });
  } catch (error) {
    Logger.error('Logout error', { error: error.message });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '退出登录失败'));
  }
});

/**
 * 修改用户资料（昵称、个人简介、邮箱）
 * PUT /api/auth/profile
 */
router.put('/profile', requireAuth, async (req, res) => {
  try {
    Logger.info('Profile update request', { userId: req.user.id, body: req.body });
    const { nickname, bio, email } = req.body;
    
    const updates = {};
    
    if (nickname !== undefined) {
      if (!nickname || typeof nickname !== 'string') {
        return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '昵称不能为空'));
      }
      if (nickname.length > 50) {
        return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '昵称长度不能超过50个字符'));
      }
      updates.nickname = nickname;
    }
    
    if (bio !== undefined) {
      if (typeof bio !== 'string') {
        return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '个人简介格式不正确'));
      }
      if (bio.length > 200) {
        return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '个人简介长度不能超过200个字符'));
      }
      updates.bio = bio;
    }
    
    if (email !== undefined) {
      if (email && typeof email === 'string') {
        // 简单的邮箱格式验证
        const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
        if (!emailRegex.test(email)) {
          return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '邮箱格式不正确'));
        }
        if (email.length > 100) {
          return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '邮箱长度不能超过100个字符'));
        }
      }
      updates.email = email || null;
    }
    
    if (Object.keys(updates).length === 0) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '没有需要更新的字段'));
    }
    
    // 更新用户信息
    await updateUser(req.user.id, updates);
    
    // 清除用户缓存
    userCacheService.clearUserCache(req.user.id);
    
    Logger.operation('USER_UPDATE_PROFILE', req.user.id, { fields: Object.keys(updates) });
    
    res.json({ 
      success: true, 
      message: '资料修改成功',
      ...updates
    });
  } catch (error) {
    Logger.error('Update profile error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '修改资料失败'));
  }
});

/**
 * 上传头像
 * POST /api/auth/avatar
 */
router.post('/avatar', requireAuth, uploadAvatar.single('avatar'), async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '没有选择文件'));
    }
    
    const userId = req.user.id;
    const userPhone = getUserPhone(req);
    
    let avatarUrl;
    
    // 使用固定的文件名：avatar.jpg
    const avatarFileName = 'avatar.jpg';
    
    if (storageService.isMinioEnabled() && req.file.buffer) {
      // MinIO模式：上传到MinIO
      const avatarKey = userPhone 
        ? `avatars/${userPhone}/${avatarFileName}`
        : `avatars/${avatarFileName}`;
      
      // 上传到MinIO（使用minioService的方法）
      const uploadResult = await minioService.uploadAvatar(
        req.file.buffer,
        avatarFileName,
        'image/jpeg', // 统一使用 JPG 格式
        userPhone
      );
      
      avatarUrl = uploadResult.ossKey;
    } else {
      // 本地模式：使用本地路径
      avatarUrl = userPhone 
        ? `/avatars/${userPhone}/${avatarFileName}`
        : `/avatars/${avatarFileName}`;
    }
    
    // 更新用户信息
    await updateUser(userId, { avatar_url: avatarUrl });
    
    // 清除用户缓存
    userCacheService.clearUserCache(userId);
    
    Logger.operation('USER_UPDATE_AVATAR', userId, { avatarUrl });
    
    res.json({ 
      success: true, 
      message: '头像上传成功',
      avatarUrl 
    });
  } catch (error) {
    Logger.error('Upload avatar error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '上传头像失败'));
  }
});

/**
 * 获取用户统计信息
 * GET /api/auth/statistics
 */
router.get('/statistics', requireAuth, async (req, res) => {
  try {
    const userId = req.user.id;
    
    // 获取文件列表
    const assets = await listAssetsByUser(userId);
    
    // 统计信息
    const statistics = {
      totalFiles: assets.length,
      totalFolders: 0,
      totalSize: 0,
      filesByType: {
        mview: 0,
        ply: 0,
        image: 0,
        video: 0,
        audio: 0,
        file: 0
      },
      storageUsed: 0,
      storageQuota: 0,
      storagePercent: 0
    };
    
    // 统计文件夹数量（通过OSS key前缀判断）
    const folderSet = new Set();
    assets.forEach(asset => {
      if (asset.ossKey) {
        const parts = asset.ossKey.split('/');
        // 如果是 uploads/{phone}/{folder}/... 格式，提取文件夹名
        if (parts.length > 3 && parts[0] === 'uploads') {
          const folderName = parts[2];
          if (folderName && folderName !== '.trash') {
            folderSet.add(folderName);
          }
        }
      }
    });
    statistics.totalFolders = folderSet.size;
    
    // 统计文件大小和类型
    assets.forEach(asset => {
      if (asset.size) {
        statistics.totalSize += asset.size;
      }
      if (asset.type) {
        if (statistics.filesByType.hasOwnProperty(asset.type)) {
          statistics.filesByType[asset.type]++;
        } else {
          statistics.filesByType.file++;
        }
      }
    });
    
    // 获取用户存储配额和使用情况
    const user = await userCacheService.getUserById(userId);
    if (user) {
      statistics.storageUsed = user.storage_used || 0;
      statistics.storageQuota = user.storage_quota || 0;
      if (statistics.storageQuota > 0) {
        statistics.storagePercent = Math.round((statistics.storageUsed / statistics.storageQuota) * 100);
      }
    }
    
    Logger.operation('USER_STATISTICS', userId, { 
      totalFiles: statistics.totalFiles,
      totalFolders: statistics.totalFolders
    });
    
    res.json({
      success: true,
      statistics
    });
  } catch (error) {
    Logger.error('Get user statistics error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '获取统计信息失败'));
  }
});

/**
 * 修改手机号（需要验证码验证）
 * 修复问题11：修改手机号后自动迁移所有相关数据（MinIO文件和数据库路径）
 * PUT /api/auth/phone
 */
router.put('/phone', requireAuth, async (req, res) => {
  try {
    const { newPhone, code } = req.body;
    const userId = req.user.id;
    const oldPhone = req.user.phone;
    
    if (!newPhone || !code) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '新手机号和验证码不能为空'));
    }
    
    if (!/^1[3-9]\d{9}$/.test(newPhone)) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '手机号格式不正确'));
    }
    
    // 如果新旧手机号相同，直接返回成功
    if (oldPhone === newPhone) {
      return res.json({ 
        success: true, 
        message: '手机号未变化',
        phone: newPhone 
      });
    }
    
    // 验证验证码
    const storedCode = await sessionService.getCode(newPhone);
    if (!storedCode) {
      return res.status(400).json(createError(ERROR_CODES.CODE_EXPIRED, '验证码已过期，请重新获取'));
    }
    
    if (storedCode !== code) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_CODE, '验证码错误'));
    }
    
    // 检查新手机号是否已被使用
    const existingUser = await findByPhone(newPhone);
    if (existingUser && existingUser.id !== userId) {
      return res.status(400).json(createError(ERROR_CODES.DUPLICATE_ENTRY, '该手机号已被使用'));
    }
    
    // 验证码正确，删除验证码
    await sessionService.deleteCode(newPhone);
    
    // 如果没有旧手机号（可能是首次设置），直接更新
    if (!oldPhone) {
      await updateUser(userId, { phone: newPhone });
      userCacheService.clearUserCache(userId);
      Logger.operation('USER_UPDATE_PHONE', userId, { oldPhone: null, newPhone });
      return res.json({ 
        success: true, 
        message: '手机号设置成功',
        phone: newPhone 
      });
    }
    
    // 修复问题11：迁移MinIO文件和数据库路径
    const { sanitizeFilename } = require('../utils/validator');
    const { updateAsset } = require('../models/asset');
    
    const oldPhoneSanitized = sanitizeFilename(oldPhone);
    const newPhoneSanitized = sanitizeFilename(newPhone);
    
    // 需要迁移的路径前缀
    const pathsToMigrate = [
      { src: `uploads/${oldPhoneSanitized}/`, dst: `uploads/${newPhoneSanitized}/` },
      { src: `thumbnails/${oldPhoneSanitized}/`, dst: `thumbnails/${newPhoneSanitized}/` },
      { src: `avatars/${oldPhoneSanitized}/`, dst: `avatars/${newPhoneSanitized}/` }
    ];
    
    Logger.info('Starting phone number migration', { 
      userId, 
      oldPhone, 
      newPhone,
      oldPhoneSanitized,
      newPhoneSanitized
    });
    
    // 1. 复制MinIO文件到新路径
    let totalFilesCopied = 0;
    for (const { src, dst } of pathsToMigrate) {
      try {
        const copiedCount = await minioService.copyPrefix(src, dst);
        totalFilesCopied += copiedCount;
        Logger.info('Copied MinIO files', { src, dst, count: copiedCount });
      } catch (copyError) {
        // 如果源路径不存在（用户没有该类型的文件），忽略错误
        if (copyError.code !== 'NoSuchKey' && copyError.message && !copyError.message.includes('not found')) {
          Logger.warn('Failed to copy MinIO files', { src, dst, error: copyError.message });
        }
      }
    }
    
    // 2. 获取用户的所有资产
    const assets = await listAssetsByUser(userId);
    let updatedAssetsCount = 0;
    let updatedThumbnailsCount = 0;
    
    // 3. 批量更新数据库中的路径
    for (const asset of assets) {
      let updated = false;
      const updates = {};
      
      // 更新 oss_key
      if (asset.ossKey && asset.ossKey.startsWith(`uploads/${oldPhoneSanitized}/`)) {
        updates['oss_key'] = asset.ossKey.replace(
          `uploads/${oldPhoneSanitized}/`,
          `uploads/${newPhoneSanitized}/`
        );
        updated = true;
      }
      
      // 更新 thumbnail_url
      if (asset.thumbnailUrl && asset.thumbnailUrl.startsWith(`thumbnails/${oldPhoneSanitized}/`)) {
        updates['thumbnail_url'] = asset.thumbnailUrl.replace(
          `thumbnails/${oldPhoneSanitized}/`,
          `thumbnails/${newPhoneSanitized}/`
        );
        updated = true;
      }
      
      if (updated) {
        await updateAsset(asset.id, updates);
        if (updates['oss_key']) updatedAssetsCount++;
        if (updates['thumbnail_url']) updatedThumbnailsCount++;
      }
    }
    
    // 4. 更新用户头像路径（如果有）
    const user = await findById(userId);
    if (user && user.avatar_url && user.avatar_url.startsWith(`avatars/${oldPhoneSanitized}/`)) {
      const newAvatarUrl = user.avatar_url.replace(
        `avatars/${oldPhoneSanitized}/`,
        `avatars/${newPhoneSanitized}/`
      );
      await updateUser(userId, { 
        phone: newPhone,
        avatar_url: newAvatarUrl
      });
    } else {
      // 只更新手机号
      await updateUser(userId, { phone: newPhone });
    }
    
    // 5. 创建新路径的.keep文件（确保文件夹存在）
    try {
      await minioService.ensureUserRoot(newPhone);
    } catch (keepError) {
      Logger.warn('Failed to create .keep file for new phone', { 
        newPhone, 
        error: keepError.message 
      });
    }
    
    // 6. 清除用户缓存
    userCacheService.clearUserCache(userId);
    
    Logger.operation('USER_UPDATE_PHONE', userId, { 
      oldPhone, 
      newPhone,
      filesCopied: totalFilesCopied,
      assetsUpdated: updatedAssetsCount,
      thumbnailsUpdated: updatedThumbnailsCount
    });
    
    res.json({ 
      success: true, 
      message: '手机号修改成功，所有文件已迁移',
      phone: newPhone,
      migration: {
        filesCopied: totalFilesCopied,
        assetsUpdated: updatedAssetsCount,
        thumbnailsUpdated: updatedThumbnailsCount
      }
    });
  } catch (error) {
    Logger.error('Update phone error', { 
      error: error.message, 
      stack: error.stack,
      userId: req.user?.id,
      oldPhone: req.user?.phone,
      newPhone: req.body?.newPhone
    });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '修改手机号失败: ' + error.message));
  }
});

/**
 * 红钳桌面端专用：验证码登录/注册
 * POST /api/auth/verify-code
 * Body: { phone, code }
 *
 * 与 /login 的区别：
 *  - 仅支持 X-Hongqian-Client: 007 的请求
 *  - 新用户注册无需 cityId（模板广场场景不需要城市信息）
 *  - 返回 { ok, token, user } 格式（兼容 hongqian-cloud.js 客户端）
 */
router.post('/verify-code', async (req, res) => {
  // 仅允许红钳桌面端客户端
  if (req.headers['x-hongqian-client'] !== '007') {
    return res.status(403).json({ ok: false, error: '非法客户端' })
  }

  try {
    const phone = req.body.phone ? String(req.body.phone).trim() : null
    const code  = req.body.code  ? String(req.body.code).trim()  : null

    if (!phone || !/^1[3-9]\d{9}$/.test(phone)) {
      return res.status(400).json({ ok: false, error: '手机号格式不正确' })
    }
    if (!code) {
      return res.status(400).json({ ok: false, error: '验证码不能为空' })
    }

    // 检查账号是否被锁定
    const lockoutInfo = await loginLimitService.checkLockout(phone)
    if (lockoutInfo && lockoutInfo.locked) {
      return res.status(429).json({ ok: false, error: `登录失败次数过多，请${lockoutInfo.remainingMinutes}分钟后再试` })
    }

    // 验证验证码
    const storedCode = await sessionService.getCode(phone)
    if (!storedCode) {
      await loginLimitService.recordFailedAttempt(phone)
      return res.status(400).json({ ok: false, error: '验证码已过期，请重新获取' })
    }
    if (storedCode !== code) {
      await loginLimitService.recordFailedAttempt(phone)
      const newLockout = await loginLimitService.checkLockout(phone)
      if (newLockout && newLockout.locked) {
        return res.status(429).json({ ok: false, error: `登录失败次数过多，请${newLockout.remainingMinutes}分钟后再试` })
      }
      return res.status(400).json({ ok: false, error: '验证码错误' })
    }

    // 验证码正确：清除验证码 & 失败记录
    await sessionService.deleteCode(phone)
    await loginLimitService.clearFailedAttempts(phone)

    // 查找或创建用户（新用户不要求 cityId）
    let user = await findByPhone(phone)
    if (!user) {
      const userId = await createUser({ phone, cityId: null })
      user = await findByPhone(phone)
      Logger.operation('HONGQIAN_REGISTER', userId, { phone, ip: req.ip })
    } else {
      Logger.operation('HONGQIAN_LOGIN', user.id, { phone, ip: req.ip })
    }

    if (user.status !== 1) {
      return res.status(403).json({ ok: false, error: '用户已被禁用' })
    }

    // 生成 JWT
    const { accessToken, refreshToken } = generateTokens({
      userId: user.id,
      phone: user.phone,
      role: user.role || 0
    })

    return res.json({
      ok: true,
      token: accessToken,
      accessToken,
      refreshToken,
      user: {
        id: user.id,
        phone: user.phone,
        nickname: user.nickname || null,
        avatar_url: user.avatar_url || null,
        role: user.role || 0,
      }
    })
  } catch (error) {
    Logger.error('[auth/verify-code] 红钳登录失败:', { error: error.message, stack: error.stack })
    res.status(500).json({ ok: false, error: '登录失败，请稍后重试' })
  }
})

module.exports = router;

