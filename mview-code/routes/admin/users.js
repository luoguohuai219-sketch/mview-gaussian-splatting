/**
 * 管理后台：用户管理（列表、导出、详情、资产、好友、更新、删除、批量操作）
 */
const express = require('express');
const router = express.Router();
const XLSX = require('xlsx');
const { requireAuth, requireAdmin } = require('../../middleware/auth');
const { createError, ERROR_CODES } = require('../../utils/error-handler');
const Logger = require('../../utils/logger');
const { getPool } = require('../../models/db');
const { getUserDetail } = require('../../models/admin');
const { getUserListWithLocation, filterUserQueryByAdminLevel } = require('../../models/location');
const { listAssetsByUser } = require('../../models/asset');
const { listFoldersByUser } = require('../../models/folder');
const { listFriendsByUser } = require('../../models/friend');
const { updateUser, ensureSystemServiceUser } = require('../../models/user');
const storageService = require('../../services/storage.service');
const minioService = require('../../services/minio.service');
const userCacheService = require('../../services/user-cache.service');

// 导出用户列表（Excel/CSV）
router.get('/users/export', requireAuth, requireAdmin, async (req, res) => {
  try {
    const format = req.query.format || 'excel'; // 'excel' or 'csv'
    const fields = req.query.fields ? req.query.fields.split(',') : null; // 自定义字段
    
    // 构建查询选项
    const queryOptions = { 
      page: 1, 
      pageSize: 100000, // 获取所有数据
      search: req.query.search || '',
      userType: req.query.userType || null,
      role: req.query.role !== undefined ? parseInt(req.query.role) : null,
      status: req.query.status !== undefined ? parseInt(req.query.status) : null,
      province: req.query.province || null,
      cityId: req.query.cityId || null,
      outletId: req.query.outletId || null,
      unassigned: req.query.unassigned === 'true'
    };
    
    // 根据管理员权限自动过滤查询选项
    const filteredOptions = filterUserQueryByAdminLevel(req.user, queryOptions);
    
    if (filteredOptions === null) {
      // 普通用户无权限
      return res.status(403).json(createError(ERROR_CODES.FORBIDDEN, '无权限访问'));
    }
    
    // 获取所有用户数据（不分页）
    const result = await getUserListWithLocation(filteredOptions);
    
    // 定义所有可用字段及其显示名称
    const allFields = {
      id: '用户ID',
      phone: '手机号',
      nickname: '昵称',
      role: '角色',
      status: '状态',
      points: '积分',
      membership_level: '会员等级',
      storage_quota: '存储配额',
      storage_used: '已用存储',
      province_name: '省份',
      city_name: '城市',
      outlet_name: '网点',
      created_at: '注册时间',
      updated_at: '更新时间'
    };
    
    // 确定要导出的字段
    const exportFields = fields && fields.length > 0 
      ? fields.filter(f => allFields[f]) 
      : Object.keys(allFields);
    
    // 准备数据
    const exportData = result.users.map(user => {
      const row = {};
      exportFields.forEach(field => {
        let value = user[field];
        
        // 格式化特殊字段
        if (field === 'role') {
          value = value === 1 ? '管理员' : '普通用户';
        } else if (field === 'status') {
          value = value === 1 ? '正常' : '禁用';
        } else if (field === 'membership_level') {
          const levels = { 0: '普通', 1: '会员', 2: '高级会员' };
          value = levels[value] || '普通';
        } else if (field === 'storage_quota' || field === 'storage_used') {
          // 格式化存储大小
          if (value) {
            const bytes = parseInt(value);
            if (bytes >= 1024 * 1024 * 1024) {
              value = (bytes / (1024 * 1024 * 1024)).toFixed(2) + ' GB';
            } else if (bytes >= 1024 * 1024) {
              value = (bytes / (1024 * 1024)).toFixed(2) + ' MB';
            } else if (bytes >= 1024) {
              value = (bytes / 1024).toFixed(2) + ' KB';
            } else {
              value = bytes + ' B';
            }
          } else {
            value = '0 B';
          }
        } else if (field === 'created_at' || field === 'updated_at') {
          // 格式化日期
          if (value) {
            value = new Date(value).toLocaleString('zh-CN');
          }
        }
        
        row[allFields[field]] = value || '';
      });
      return row;
    });
    
    if (format === 'csv') {
      // CSV格式
      const headers = exportFields.map(f => allFields[f]);
      const csvRows = [
        headers.join(','),
        ...exportData.map(row => 
          headers.map(h => {
            const val = row[h] || '';
            // CSV转义：如果包含逗号、引号或换行，需要用引号包裹
            if (val.toString().includes(',') || val.toString().includes('"') || val.toString().includes('\n')) {
              return `"${val.toString().replace(/"/g, '""')}"`;
            }
            return val;
          }).join(',')
        )
      ];
      
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="用户列表_${new Date().toISOString().split('T')[0]}.csv"`);
      res.send('\ufeff' + csvRows.join('\n')); // 添加BOM以支持Excel正确显示中文
    } else {
      // Excel格式
      const worksheet = XLSX.utils.json_to_sheet(exportData);
      const workbook = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(workbook, worksheet, '用户列表');
      
      // 设置列宽
      const colWidths = exportFields.map(() => ({ wch: 15 }));
      worksheet['!cols'] = colWidths;
      
      const excelBuffer = XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' });
      
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.setHeader('Content-Disposition', `attachment; filename="用户列表_${new Date().toISOString().split('T')[0]}.xlsx"`);
      res.send(excelBuffer);
    }
    
    Logger.operation('ADMIN_EXPORT_USERS', req.user.id, { format, fields: exportFields, count: exportData.length });
  } catch (error) {
    Logger.error('Admin export users error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '导出用户列表失败'));
  }
});

// 获取用户列表（管理员）
router.get('/users', requireAuth, requireAdmin, async (req, res) => {
  try {
    // 添加 no-cache 头，防止浏览器缓存
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
    
    const page = parseInt(req.query.page) || 1;
    const pageSize = parseInt(req.query.pageSize) || 20;
    const search = req.query.search || '';
    const searchFields = req.query.searchFields ? req.query.searchFields.split(',') : null;
    const userType = req.query.userType || null; // 'normal' | 'agent'
    const role = req.query.role !== undefined ? parseInt(req.query.role) : null;
    const status = req.query.status !== undefined ? parseInt(req.query.status) : null;
    const membershipLevel = req.query.membershipLevel !== undefined ? parseInt(req.query.membershipLevel) : null;
    const pointsMin = req.query.pointsMin !== undefined ? parseInt(req.query.pointsMin) : null;
    const pointsMax = req.query.pointsMax !== undefined ? parseInt(req.query.pointsMax) : null;
    const createdFrom = req.query.createdFrom || null;
    const createdTo = req.query.createdTo || null;
    const storageUsedMin = req.query.storageUsedMin !== undefined ? parseInt(req.query.storageUsedMin) : null;
    const storageUsedMax = req.query.storageUsedMax !== undefined ? parseInt(req.query.storageUsedMax) : null;
    const province = req.query.province || null;
    const cityId = req.query.cityId || null;
    const outletId = req.query.outletId || null;
    const unassigned = req.query.unassigned === 'true';
    
    // 构建查询选项
    const queryOptions = { 
      page, 
      pageSize, 
      search,
      searchFields,
      userType,
      role, 
      status,
      membershipLevel,
      pointsMin,
      pointsMax,
      createdFrom,
      createdTo,
      storageUsedMin,
      storageUsedMax,
      province, 
      cityId, 
      outletId,
      unassigned
    };
    
    // 根据管理员权限自动过滤查询选项
    // 城市管理员只能查看自己城市的用户，网点管理员只能查看自己网点的用户
    const filteredOptions = filterUserQueryByAdminLevel(req.user, queryOptions);
    
    if (filteredOptions === null) {
      // 普通用户无权限
      return res.status(403).json(createError(ERROR_CODES.FORBIDDEN, '无权限访问'));
    }
    
    console.log('Admin GET /users - userType:', req.query.userType, '-> filteredOptions.userType:', filteredOptions.userType);
    console.log('Admin get users with filters:', { 
      original: queryOptions,
      filtered: filteredOptions,
      adminLevel: req.user.admin_level,
      adminCityId: req.user.admin_city_id,
      adminOutletId: req.user.admin_outlet_id
    });
    
    const result = await getUserListWithLocation(filteredOptions);
    
    Logger.operation('ADMIN_GET_USERS', req.user.id, { page, pageSize, search, role, status, province, cityId, outletId, unassigned });
    
    // 最严格的数据验证：确保所有用户数据都包含必需字段
    if (result.users && result.users.length > 0) {
      result.users.forEach((user, index) => {
        // 强制确保 points 字段存在且为数字（多重检查）
        if (!('points' in user) || user.points === undefined || user.points === null || isNaN(user.points)) {
          Logger.error('❌ CRITICAL: User missing or invalid points field', { 
            userId: user.id, 
            phone: user.phone, 
            index,
            originalPoints: user.points,
            pointsType: typeof user.points,
            hasPoints: 'points' in user,
            allKeys: Object.keys(user)
          });
          // 强制设置
          user.points = 0;
        } else {
          user.points = Number(user.points);
        }
        
        // 确保 membership_level 存在且为数字
        if (!('membership_level' in user) || user.membership_level === undefined || user.membership_level === null || isNaN(user.membership_level)) {
          user.membership_level = 0;
        } else {
          user.membership_level = Number(user.membership_level);
        }
        
        // 确保 admin_level 存在且为数字
        if (!('admin_level' in user) || user.admin_level === undefined || user.admin_level === null || isNaN(user.admin_level)) {
          user.admin_level = 0;
        } else {
          user.admin_level = Number(user.admin_level);
        }
      });
      
      // 最终验证：检查序列化前的数据
      const firstUser = result.users[0];
      const testJson = JSON.stringify(firstUser);
      const parsedBack = JSON.parse(testJson);
      
      Logger.info('✅ API Response - Data validation', {
        userId: firstUser.id,
        phone: firstUser.phone,
        pointsBeforeJson: firstUser.points,
        pointsType: typeof firstUser.points,
        hasPoints: 'points' in firstUser,
        jsonString: testJson.substring(0, 200),
        pointsAfterJson: parsedBack.points,
        pointsAfterJsonType: typeof parsedBack.points
      });
      
      // 如果JSON序列化后丢失了points字段，强制重新设置
      if (!('points' in parsedBack) || parsedBack.points === undefined) {
        Logger.error('❌ CRITICAL: points field lost during JSON serialization!');
        result.users.forEach(user => {
          if (!('points' in user)) {
            user.points = 0;
          }
        });
      }
    }
    
    // 使用显式的JSON序列化，确保字段不丢失
    const responseData = {
      success: true,
      users: result.users || [],
      total: result.total || 0,
      page: result.page || 1,
      pageSize: result.pageSize || 20,
      totalPages: result.totalPages || 0,
      unassignedCount: result.unassignedCount || 0
    };
    
    res.json(responseData);
  } catch (error) {
    Logger.error('Admin get users error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '获取用户列表失败'));
  }
});

// 获取用户详情（管理员）
router.get('/users/:id', requireAuth, requireAdmin, async (req, res) => {
  try {
    // 添加 no-cache 头，防止浏览器缓存
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
    
    const userId = parseInt(req.params.id, 10);
    // 注意：userId=0 是合法的（系统账号 system-service）
    if (Number.isNaN(userId)) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '用户ID无效'));
    }
    
    const user = await getUserDetail(userId);
    
    if (!user) {
      return res.status(404).json(createError(ERROR_CODES.USER_NOT_FOUND, '用户不存在'));
    }
    
    Logger.operation('ADMIN_GET_USER_DETAIL', req.user.id, { userId });
    
    res.json({
      success: true,
      user
    });
  } catch (error) {
    Logger.error('Admin get user detail error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '获取用户详情失败'));
  }
});

// 获取用户资产列表（管理员查看模式）
router.get('/users/:id/assets', requireAuth, requireAdmin, async (req, res) => {
  try {
    const targetUserId = parseInt(req.params.id, 10);
    // 注意：targetUserId=0 是合法的（系统账号）
    if (Number.isNaN(targetUserId)) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '用户ID无效'));
    }
    
    // 验证目标用户存在
    const targetUser = await getUserDetail(targetUserId);
    if (!targetUser) {
      return res.status(404).json(createError(ERROR_CODES.USER_NOT_FOUND, '用户不存在'));
    }
    
    // 检查是否包含订单源素材（默认不包含）
    const includeOrderSource = req.query.includeOrderSource === 'true';
    console.log(`[Admin/ViewUserData] 用户 ${targetUserId}，包含订单源素材: ${includeOrderSource}`);
    
    // 获取目标用户的所有资产
    let rows;
    if (includeOrderSource) {
      // 如果需要包含订单源素材，查询所有资产
      const pool = getPool();
      const [allRows] = await pool.execute(
        `SELECT 
           id,
           name,
           type,
           size,
           oss_key AS ossKey,
           thumbnail_url AS thumbnailUrl,
           local_missing AS localMissing,
           processing_status AS processingStatus,
           processing_source AS processingSource,
           processing_notes AS processingNotes,
           processing_updated_at AS processingUpdatedAt,
           last_processed_by AS processingUpdatedBy,
           processed_at AS processedAt,
           bg_color AS bgColor,
           camera_view AS cameraView,
           order_no AS orderNo,
           is_order_source AS isOrderSource,
           created_at AS createdAt
         FROM assets 
         WHERE user_id=?
         ORDER BY is_order_source DESC, created_at DESC`,
        [targetUserId]
      );
      rows = allRows;
      console.log(`[Admin/ViewUserData] 包含订单源素材：用户 ${targetUserId} 共有 ${rows.length} 个资产记录`);
    } else {
      // 默认：只查询用户可见的资产（与 /api/assets 相同的逻辑）
      rows = await listAssetsByUser(targetUserId);
      console.log(`[Admin/ViewUserData] 不包含订单源素材：用户 ${targetUserId} 共有 ${rows.length} 个资产记录`);
    }
    
    // 批量查询分享状态
    const assetIds = rows.map(r => r.id);
    const shareStatusMap = new Map();
    
    if (assetIds.length > 0 && targetUserId) {
      try {
        const pool = getPool();
        const [publicShares] = await pool.execute(
          'SELECT asset_id FROM shares WHERE asset_id IN (' + assetIds.map(() => '?').join(',') + ') AND status = 1',
          assetIds
        );
        const [friendShares] = await pool.execute(
          'SELECT asset_id FROM friend_shares WHERE asset_id IN (' + assetIds.map(() => '?').join(',') + ') AND status != 2',
          assetIds
        );
        
        publicShares.forEach(s => shareStatusMap.set(s.asset_id, { hasPublicShare: true, hasFriendShare: false }));
        friendShares.forEach(s => {
          const existing = shareStatusMap.get(s.asset_id) || { hasPublicShare: false, hasFriendShare: false };
          existing.hasFriendShare = true;
          shareStatusMap.set(s.asset_id, existing);
        });
      } catch (shareError) {
        Logger.warn('Failed to query share status for admin view', { error: shareError.message });
      }
    }
    
    // 获取文件夹列表
    const folders = await listFoldersByUser(targetUserId);
    
    // 构建响应数据（格式与 /api/assets 一致）
    // 使用与 /api/assets 相同的过滤逻辑，确保一致性
    const mapped = await Promise.all(
      rows
        .filter(r => {
          // 过滤掉 .keep 文件
          if (r.name === '.keep' || (r.ossKey && r.ossKey.endsWith('/.keep'))) return false;
          // 过滤掉缩略图文件（在 thumbnails/ 前缀下的文件）
          if (r.ossKey && r.ossKey.startsWith('thumbnails/')) return false;
          // 过滤掉以 _scr.jpg 结尾的缩略图文件（即使不在 thumbnails/ 前缀下）
          if (r.name && r.name.endsWith('_scr.jpg')) return false;
          // 过滤掉头像文件（在 avatars/ 前缀下的文件）
          if (r.ossKey && r.ossKey.startsWith('avatars/')) return false;
          // 过滤掉文件名为 avatar.jpg 的文件（无论路径）
          if (r.name === 'avatar.jpg') return false;
          
          // 过滤掉 OBJ 模型的贴图文件（根据 ModelView 命名规范）
          if (r.name) {
            const fileName = r.name.toLowerCase();
            
            // 首先确保 OBJ 文件不被过滤（必须在贴图检查之前）
            if (fileName.endsWith('.obj')) {
              console.log(`[Admin/ViewUserData] ✅ 保留 OBJ 文件: ${r.name} (类型: ${r.type}, id: ${r.id})`);
              return true; // OBJ 文件直接返回 true，不进行后续检查
            }
            
            // 过滤掉 MTL 材质文件（OBJ 的材质文件）
            if (fileName.endsWith('.mtl')) {
              console.log(`[Admin/ViewUserData] 过滤 MTL 文件: ${r.name}`);
              return false;
            }
            
            // 检查是否是贴图文件（根据命名规范，不依赖类型）
            // 注意：只检查图片类型的文件，避免误判其他文件
            if (r.type === 'image') {
              const textureSuffixes = [
                '_d', '_n', '_s', '_r', '_m', '_ao', '_e', '_h',
                '_diffuse', '_normal', '_specular', '_roughness', 
                '_metallic', '_metalness', '_ambient', '_occlusion', 
                '_emissive', '_height', '_displacement', '_bump',
                'base_color', 'basecolor'
              ];
              
              // 获取文件名（不含扩展名）
              const lastDotIndex = fileName.lastIndexOf('.');
              if (lastDotIndex > 0) {
                const nameWithoutExt = fileName.substring(0, lastDotIndex);
                
                // 检查是否以贴图后缀结尾
                const isTexture = textureSuffixes.some(suffix => 
                  nameWithoutExt.endsWith(suffix.toLowerCase())
                );
                
                if (isTexture) {
                  // 这是贴图文件，过滤掉
                  console.log(`[Admin/ViewUserData] 过滤贴图文件: ${r.name} (类型: ${r.type})`);
                  return false;
                }
              }
            }
          }
          
          return true;
        })
        .map(async (r) => {
          const shareStatus = shareStatusMap.get(r.id) || { hasPublicShare: false, hasFriendShare: false };
          
          let thumbnailUrl = r.thumbnailUrl || null;
          
          // 优先使用 API 端点，确保认证和权限正确
          if (r.id) {
            // 使用资产ID生成缩略图URL，避免文件名包含空格等特殊字符导致的问题
            // 这个端点会处理认证和权限，并自动生成正确的缩略图URL
            thumbnailUrl = `/api/assets/${r.id}/thumbnail`;
          } else if (thumbnailUrl && !thumbnailUrl.startsWith('http') && !thumbnailUrl.startsWith('/') && storageService.isMinioEnabled()) {
            // 如果资产ID不存在，尝试使用原始缩略图URL
            try {
              thumbnailUrl = await minioService.presignedGet(thumbnailUrl, 3600);
            } catch (error) {
              Logger.warn('Failed to generate presigned URL for thumbnail', { thumbnailUrl, error: error.message });
              thumbnailUrl = null;
            }
          } else if (thumbnailUrl && !thumbnailUrl.startsWith('/') && !thumbnailUrl.startsWith('http')) {
            thumbnailUrl = `/${thumbnailUrl}`;
          }
          
          // 解析 camera_view JSON 字符串
          let cameraView = null;
          if (r.cameraView) {
            try {
              cameraView = JSON.parse(r.cameraView);
            } catch (e) {
              Logger.warn('Failed to parse camera_view for asset:', r.id, e);
            }
          }
          
          return {
            id: r.id,
            name: r.name,
            type: r.type,
            size: r.size,
            ossKey: r.ossKey,
            thumbnailUrl,
            bgColor: r.bgColor || null,
            cameraView,
            createdAt: r.createdAt,
            shareStatus,
            isOrderSource: r.isOrderSource || 0, // 订单资产状态：0=已接收, 1=订单源素材, 2=待接收
            orderNo: r.orderNo || null // 关联订单号（如果是订单相关资产）
          };
        })
    );
    
    // 统计订单源素材数量
    const orderSourceCount = mapped.filter(a => a.isOrderSource === 1).length;
    const pendingCount = mapped.filter(a => a.isOrderSource === 2).length;
    const normalCount = mapped.filter(a => (a.isOrderSource === 0 || a.isOrderSource === null)).length;
    
    console.log(`[Admin/ViewUserData] 过滤后剩余 ${mapped.length} 个资产（普通: ${normalCount}, 待接收: ${pendingCount}, 订单源素材: ${orderSourceCount}），${folders.length} 个文件夹`);
    console.log(`[Admin/ViewUserData] 前5个资产示例:`, mapped.slice(0, 5).map(a => ({ id: a.id, name: a.name, type: a.type, isOrderSource: a.isOrderSource })));
    
    Logger.operation('ADMIN_VIEW_USER_DATA', req.user.id, { 
      targetUserId, 
      targetUserPhone: targetUser.phone,
      assetCount: mapped.length,
      folderCount: folders.length,
      totalAssetsBeforeFilter: rows.length,
      includeOrderSource: includeOrderSource,
      orderSourceCount: orderSourceCount,
      pendingCount: pendingCount,
      normalCount: normalCount
    });
    
    res.json({
      success: true,
      assets: mapped,
      folders: folders.map(f => f.name),
      user: {
        id: targetUser.id,
        phone: targetUser.phone,
        nickname: targetUser.nickname
      }
    });
  } catch (error) {
    Logger.error('Admin view user assets error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '获取用户数据失败: ' + (error.message || '未知错误')));
  }
});

// 获取用户好友列表（管理员查看模式）
router.get('/users/:id/friends', requireAuth, requireAdmin, async (req, res) => {
  try {
    const targetUserId = parseInt(req.params.id, 10);
    // 注意：targetUserId=0 是合法的（系统账号）
    if (Number.isNaN(targetUserId)) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '用户ID无效'));
    }
    
    // 验证目标用户存在
    const targetUser = await getUserDetail(targetUserId);
    if (!targetUser) {
      return res.status(404).json(createError(ERROR_CODES.USER_NOT_FOUND, '用户不存在'));
    }
    
    // 获取目标用户的好友列表
    const friends = await listFriendsByUser(targetUserId);
    
    // 处理头像URL
    const friendsWithUrls = await Promise.all(friends.map(async (friend) => {
      let avatarUrl = friend.friend_avatar_url || null;
      if (avatarUrl) {
        if (storageService.isMinioEnabled() && !avatarUrl.startsWith('http')) {
          try {
            avatarUrl = await minioService.presignedGet(avatarUrl, 3600);
          } catch (error) {
            Logger.warn('Failed to generate presigned URL for friend avatar', { avatarUrl, error: error.message });
            avatarUrl = null;
          }
        } else if (!avatarUrl.startsWith('http') && !avatarUrl.startsWith('/')) {
          avatarUrl = `/${avatarUrl}`;
        }
      }
      
      return {
        id: friend.friend_id,
        phone: friend.friend_phone,
        nickname: friend.friend_nickname || friend.friend_phone || '用户',
        avatarUrl
      };
    }));
    
    // 🔧 添加系统客服助手到好友列表（固定在最前面）
    try {
      await ensureSystemServiceUser();
    } catch (error) {
      Logger.warn('Failed to ensure system service user in admin view', { error: error.message });
    }
    
    friendsWithUrls.unshift({
      id: 0,
      phone: 'system-service',
      nickname: '客服助手',
      avatarUrl: null,
      isService: true
    });
    
    Logger.operation('ADMIN_VIEW_USER_FRIENDS', req.user.id, { 
      targetUserId, 
      targetUserPhone: targetUser.phone,
      friendCount: friendsWithUrls.length
    });
    
    res.json({
      success: true,
      friends: friendsWithUrls
    });
  } catch (error) {
    Logger.error('Admin view user friends error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '获取用户好友列表失败: ' + (error.message || '未知错误')));
  }
});

// 更新用户（管理员）
router.put('/users/:id', requireAuth, requireAdmin, async (req, res) => {
  try {
    const userId = parseInt(req.params.id, 10);
    const { status, role, storageQuota, cityId, outletId, adminLevel, adminCityId, adminOutletId, pointsAdjustment, membershipLevel } = req.body;
    // 注意：userId=0 是合法的（系统账号 system-service）
    if (Number.isNaN(userId)) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '用户ID无效'));
    }
    
    const isSelfEdit = userId === req.user.id;
    
    const updates = {};
    
    // 危险字段：状态、角色、管理员级别 - 不能修改自己的
    if (status !== undefined) {
      if (isSelfEdit) {
        return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '不能修改自己的状态，请由其他管理员代为修改'));
      }
      if (status !== 0 && status !== 1) {
        return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '状态值无效'));
      }
      updates.status = status;
    }
    
    if (role !== undefined) {
      if (isSelfEdit) {
        return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '不能修改自己的角色，请由其他管理员代为修改'));
      }
      if (role !== 0 && role !== 1) {
        return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '角色值无效'));
      }
      updates.role = role;
    }
    
    if (storageQuota !== undefined) {
      const quota = parseInt(storageQuota);
      if (isNaN(quota) || quota < 0) {
        return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '存储配额无效'));
      }
      updates.storage_quota = quota;
    }
    
    // 支持更新城市和网点
    if (cityId !== undefined) {
      const parsedCityId = cityId === null ? null : parseInt(cityId);
      if (cityId !== null && (isNaN(parsedCityId) || parsedCityId < 0)) {
        return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '城市ID无效'));
      }
      updates.city_id = parsedCityId;
    }
    
    if (outletId !== undefined) {
      const parsedOutletId = outletId === null ? null : parseInt(outletId);
      if (outletId !== null && (isNaN(parsedOutletId) || parsedOutletId < 0)) {
        return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '网点ID无效'));
      }
      updates.outlet_id = parsedOutletId;
    }
    
    // 支持更新管理员级别（仅超级管理员可操作，且不能修改自己的级别）
    if (adminLevel !== undefined && req.user.admin_level === 3) {
      if (isSelfEdit) {
        return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '不能修改自己的管理员级别，请由其他超级管理员代为修改'));
      }
      const parsedAdminLevel = parseInt(adminLevel);
      if (isNaN(parsedAdminLevel) || parsedAdminLevel < 0 || parsedAdminLevel > 3) {
        return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '管理员级别无效'));
      }
      updates.admin_level = parsedAdminLevel;
    }
    
    if (adminCityId !== undefined && req.user.admin_level === 3) {
      const parsedAdminCityId = adminCityId === null ? null : parseInt(adminCityId);
      if (adminCityId !== null && (isNaN(parsedAdminCityId) || parsedAdminCityId < 0)) {
        return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '管理员城市ID无效'));
      }
      updates.admin_city_id = parsedAdminCityId;
    }
    
    if (adminOutletId !== undefined && req.user.admin_level === 3) {
      const parsedAdminOutletId = adminOutletId === null ? null : parseInt(adminOutletId);
      if (adminOutletId !== null && (isNaN(parsedAdminOutletId) || parsedAdminOutletId < 0)) {
        return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '管理员网点ID无效'));
      }
      updates.admin_outlet_id = parsedAdminOutletId;
    }
    
    // 支持更新会员等级（仅管理员可操作，普通用户默认为1=标准版）
    if (membershipLevel !== undefined && membershipLevel !== null && membershipLevel !== '') {
      const parsedMembershipLevel = parseInt(membershipLevel);
      if (isNaN(parsedMembershipLevel) || parsedMembershipLevel < 1 || parsedMembershipLevel > 3) {
        return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '会员等级无效（1=标准版，2=高级版，3=专业版）'));
      }
      updates.membership_level = parsedMembershipLevel;
      
      // 如果更新了会员等级，同时更新存储配额（根据会员等级表）
      try {
        const { getMembershipLevel } = require('../../models/membership');
        const levelInfo = await getMembershipLevel(parsedMembershipLevel);
        if (levelInfo && levelInfo.storage_quota) {
          updates.storage_quota = levelInfo.storage_quota;
        }
      } catch (error) {
        Logger.warn('Failed to get membership level info for storage quota update', { membershipLevel: parsedMembershipLevel, error: error.message });
      }
    }
    
    // 处理积分调整（如果提供）
    let pointsAdjustmentValue = null;
    if (pointsAdjustment !== undefined && pointsAdjustment !== null && pointsAdjustment !== '') {
      // 严格验证：必须是纯整数字符串（允许负号）
      const pointsStr = String(pointsAdjustment).trim();
      if (!/^-?\d+$/.test(pointsStr)) {
        return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '积分调整值必须是整数'));
      }
      pointsAdjustmentValue = parseInt(pointsStr, 10);
      if (isNaN(pointsAdjustmentValue)) {
        return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '积分调整值无效'));
      }
    }
    
    if (Object.keys(updates).length === 0 && pointsAdjustmentValue === null) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '没有需要更新的字段'));
    }
    
    // 如果有其他更新，先更新用户信息
    if (Object.keys(updates).length > 0) {
      const success = await updateUser(userId, updates);
      if (!success) {
        return res.status(404).json(createError(ERROR_CODES.USER_NOT_FOUND, '用户不存在'));
      }
    }
    
    // 处理积分调整（允许自己修改自己的积分）
    if (pointsAdjustmentValue !== null) {
      const { awardPoints, deductPoints } = require('../../models/points');
      try {
        if (pointsAdjustmentValue > 0) {
          await awardPoints(
            userId,
            pointsAdjustmentValue,
            'admin_adjustment',
            `管理员手动增加积分: +${pointsAdjustmentValue}`,
            null
          );
        } else if (pointsAdjustmentValue < 0) {
          const absAdjustment = Math.abs(pointsAdjustmentValue);
          await deductPoints(
            userId,
            absAdjustment,
            'admin_adjustment',
            `管理员手动扣除积分: -${absAdjustment}`,
            null
          );
        }
      } catch (error) {
        Logger.error('Failed to adjust user points', { userId, pointsAdjustment, error: error.message });
        return res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, `积分调整失败: ${error.message}`));
      }
    }
    
    // 清除用户缓存
    userCacheService.clearUserCache(userId);
    
    Logger.operation('ADMIN_UPDATE_USER', req.user.id, { userId, updates });
    
    res.json({
      success: true,
      message: '更新成功'
    });
  } catch (error) {
    Logger.error('Admin update user error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '更新用户失败'));
  }
});

// 删除用户（管理员）
router.delete('/users/:id', requireAuth, requireAdmin, async (req, res) => {
  try {
    const userId = parseInt(req.params.id);
    
    if (!userId || isNaN(userId)) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '用户ID无效'));
    }
    
    // 不能删除自己
    if (userId === req.user.id) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '不能删除自己'));
    }
    
    const pool = getPool();
    
    // 检查用户是否存在
    const [users] = await pool.query('SELECT id, phone FROM users WHERE id = ?', [userId]);
    if (users.length === 0) {
      return res.status(404).json(createError(ERROR_CODES.USER_NOT_FOUND, '用户不存在'));
    }
    
    // 删除用户相关数据
    await pool.query('DELETE FROM shares WHERE user_id = ?', [userId]);
    await pool.query('DELETE FROM friends WHERE user_id = ? OR friend_id = ?', [userId, userId]);
    await pool.query('DELETE FROM friend_shares WHERE user_id = ? OR friend_id = ?', [userId, userId]);
    // files表不存在，已移除
    await pool.query('DELETE FROM users WHERE id = ?', [userId]);
    
    // 清除用户缓存
    userCacheService.clearUserCache(userId);
    
    Logger.operation('ADMIN_DELETE_USER', req.user.id, { userId, phone: users[0].phone });
    
    res.json({
      success: true,
      message: '删除成功'
    });
  } catch (error) {
    Logger.error('Admin delete user error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '删除用户失败'));
  }
});

// 批量删除用户（管理员）
router.post('/users/batch-delete', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { userIds } = req.body;
    
    if (!Array.isArray(userIds) || userIds.length === 0) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '用户ID列表无效'));
    }
    
    // 过滤掉自己的ID
    const filteredIds = userIds.filter(id => parseInt(id) !== req.user.id);
    
    if (filteredIds.length === 0) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '不能删除自己'));
    }
    
    const pool = getPool();
    let successCount = 0;
    let failCount = 0;
    
    for (const userId of filteredIds) {
      try {
        const id = parseInt(userId);
        if (isNaN(id)) {
          failCount++;
          continue;
        }
        
        // 检查用户是否存在
        const [users] = await pool.query('SELECT id FROM users WHERE id = ?', [id]);
        if (users.length === 0) {
          failCount++;
          continue;
        }
        
        // 删除用户相关数据
        await pool.query('DELETE FROM shares WHERE user_id = ?', [id]);
        await pool.query('DELETE FROM friends WHERE user_id = ? OR friend_id = ?', [id, id]);
        await pool.query('DELETE FROM friend_shares WHERE user_id = ? OR friend_id = ?', [id, id]);
        // files表不存在，已移除
        await pool.query('DELETE FROM users WHERE id = ?', [id]);
        
        // 清除用户缓存
        userCacheService.clearUserCache(id);
        
        successCount++;
      } catch (error) {
        Logger.error('Batch delete user error', { userId, error: error.message });
        failCount++;
      }
    }
    
    Logger.operation('ADMIN_BATCH_DELETE_USERS', req.user.id, { successCount, failCount });
    
    res.json({
      success: true,
      message: `成功删除 ${successCount} 个用户${failCount > 0 ? `，失败 ${failCount} 个` : ''}`,
      successCount,
      failCount
    });
  } catch (error) {
    Logger.error('Admin batch delete users error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '批量删除用户失败'));
  }
});

// 获取批量用户信息（管理员）- 用于预览
router.post('/users/batch-info', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { userIds } = req.body;
    
    if (!Array.isArray(userIds) || userIds.length === 0) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '用户ID列表无效'));
    }
    
    const pool = getPool();
    const filteredIds = userIds.map(id => parseInt(id)).filter(id => !isNaN(id));
    
    if (filteredIds.length === 0) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '没有有效的用户ID'));
    }
    
    const placeholders = filteredIds.map(() => '?').join(',');
    const [users] = await pool.execute(
      `SELECT id, phone, nickname, role, status FROM users WHERE id IN (${placeholders}) ORDER BY id`,
      filteredIds
    );
    
    res.json({
      success: true,
      users
    });
  } catch (error) {
    Logger.error('Admin batch get user info error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '获取用户信息失败'));
  }
});

// 批量更新用户状态（管理员）- 优化版本
router.post('/users/batch-update-status', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { userIds, status } = req.body;
    
    if (!Array.isArray(userIds) || userIds.length === 0) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '用户ID列表无效'));
    }
    
    if (status !== 0 && status !== 1) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '状态值无效'));
    }
    
    // 过滤掉自己的ID
    const filteredIds = userIds.filter(id => parseInt(id) !== req.user.id).map(id => parseInt(id));
    
    if (filteredIds.length === 0) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '没有有效的用户ID'));
    }
    
    const pool = getPool();
    
    // 使用单个SQL语句批量更新
    const placeholders = filteredIds.map(() => '?').join(',');
    const [result] = await pool.execute(
      `UPDATE users SET status = ? WHERE id IN (${placeholders})`,
      [status, ...filteredIds]
    );
    
    // 批量清除用户缓存
    filteredIds.forEach(id => userCacheService.clearUserCache(id));
    
    Logger.operation('ADMIN_BATCH_UPDATE_STATUS', req.user.id, { 
      count: result.affectedRows, 
      status,
      userIds: filteredIds 
    });
    
    res.json({
      success: true,
      message: `成功更新 ${result.affectedRows} 个用户状态`,
      affectedCount: result.affectedRows
    });
  } catch (error) {
    Logger.error('Admin batch update status error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '批量更新状态失败'));
  }
});

// 批量设置城市和网点（管理员）- 完全按照编辑用户功能的逻辑实现
router.post('/users/batch-set-city', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { userIds, cityId, outletId } = req.body;
    
    if (!Array.isArray(userIds) || userIds.length === 0) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '用户ID列表无效'));
    }
    
    const filteredIds = userIds.map(id => parseInt(id)).filter(id => !isNaN(id));
    
    if (filteredIds.length === 0) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '没有有效的用户ID'));
    }
    
    const pool = getPool();
    
    // 完全按照编辑用户功能的逻辑处理 cityId 和 outletId
    const updates = {};
    
    // 处理城市ID（与编辑功能完全一致）
    if (cityId !== undefined) {
      const parsedCityId = cityId === null ? null : parseInt(cityId);
      if (cityId !== null && (isNaN(parsedCityId) || parsedCityId < 0)) {
        return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '城市ID无效'));
      }
      updates.city_id = parsedCityId;
    }
    
    // 处理网点ID（与编辑功能完全一致）
    if (outletId !== undefined) {
      const parsedOutletId = outletId === null ? null : parseInt(outletId);
      if (outletId !== null && (isNaN(parsedOutletId) || parsedOutletId < 0)) {
        return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '网点ID无效'));
      }
      updates.outlet_id = parsedOutletId;
    }
    
    // 如果没有要更新的字段，返回错误
    if (Object.keys(updates).length === 0) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '没有要更新的字段'));
    }
    
    // 构建更新SQL（与编辑功能完全一致）
    const updateFields = Object.keys(updates).map(key => `${key} = ?`).join(', ');
    const updateValues = Object.values(updates);
    const placeholders = filteredIds.map(() => '?').join(',');
    
    const sql = `UPDATE users SET ${updateFields} WHERE id IN (${placeholders})`;
    const params = [...updateValues, ...filteredIds];
    
    Logger.info('批量设置城市和网点 - SQL执行', { 
      sql,
      params,
      updates,
      userIds: filteredIds
    });
    
    const [result] = await pool.execute(sql, params);
    
    // 批量清除用户缓存
    filteredIds.forEach(id => userCacheService.clearUserCache(id));
    
    // 构建成功消息
    let message = `成功为 ${result.affectedRows} 个用户`;
    const updateMessages = [];
    if (updates.city_id !== undefined) {
      if (updates.city_id === null) {
        updateMessages.push('清除城市');
      } else {
        const [cities] = await pool.execute('SELECT name FROM cities WHERE id = ?', [updates.city_id]);
        const cityName = cities.length > 0 ? cities[0].name : `城市ID:${updates.city_id}`;
        updateMessages.push(`设置城市：${cityName}`);
      }
    }
    if (updates.outlet_id !== undefined) {
      if (updates.outlet_id === null) {
        updateMessages.push('清除网点');
      } else {
        const [outlets] = await pool.execute('SELECT name FROM outlets WHERE id = ?', [updates.outlet_id]);
        const outletName = outlets.length > 0 ? outlets[0].name : `网点ID:${updates.outlet_id}`;
        updateMessages.push(`设置网点：${outletName}`);
      }
    }
    message += updateMessages.join('，');
    
    Logger.operation('ADMIN_BATCH_SET_CITY_AND_OUTLET', req.user.id, { 
      count: result.affectedRows, 
      updates,
      userIds: filteredIds 
    });
    
    res.json({
      success: true,
      message: message,
      affectedCount: result.affectedRows
    });
  } catch (error) {
    Logger.error('Admin batch set city error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '批量设置城市和网点失败'));
  }
});

// 批量设置网点（管理员）- 优化版本
router.post('/users/batch-set-outlet', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { userIds, outletId } = req.body;
    
    if (!Array.isArray(userIds) || userIds.length === 0) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '用户ID列表无效'));
    }
    
    if (!outletId) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '网点ID无效'));
    }
    
    const filteredIds = userIds.map(id => parseInt(id)).filter(id => !isNaN(id));
    
    if (filteredIds.length === 0) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '没有有效的用户ID'));
    }
    
    const pool = getPool();
    
    // 验证网点是否存在，并获取对应的城市ID
    const [outlets] = await pool.execute(
      'SELECT id, name, city_id FROM outlets WHERE id = ?', 
      [outletId]
    );
    if (outlets.length === 0) {
      return res.status(404).json(createError(ERROR_CODES.NOT_FOUND, '网点不存在'));
    }
    
    const outlet = outlets[0];
    
    // 使用单个SQL语句批量更新（同时更新city_id和outlet_id）
    const placeholders = filteredIds.map(() => '?').join(',');
    const [result] = await pool.execute(
      `UPDATE users SET city_id = ?, outlet_id = ? WHERE id IN (${placeholders})`,
      [outlet.city_id, outletId, ...filteredIds]
    );
    
    // 批量清除用户缓存
    filteredIds.forEach(id => userCacheService.clearUserCache(id));
    
    Logger.operation('ADMIN_BATCH_SET_OUTLET', req.user.id, { 
      count: result.affectedRows, 
      outletId,
      outletName: outlet.name,
      cityId: outlet.city_id,
      userIds: filteredIds 
    });
    
    res.json({
      success: true,
      message: `成功为 ${result.affectedRows} 个用户设置网点：${outlet.name}`,
      affectedCount: result.affectedRows
    });
  } catch (error) {
    Logger.error('Admin batch set outlet error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '批量设置网点失败'));
  }
});

module.exports = router;
