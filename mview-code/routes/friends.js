// 好友相关路由
const express = require('express');
const router = express.Router();
const path = require('path');
const fs = require('fs');

// 依赖注入
const { requireAuth, optionalAuth } = require('../middleware/auth');
const { createError, ERROR_CODES } = require('../utils/error-handler');
const Logger = require('../utils/logger');
const { getPool } = require('../models/db');
const { listFriendsByUser, findFriendship, createFriendship, removeFriendship, findUserByPhone, sendFriendRequest, getPendingFriendRequests, getSentFriendRequests, acceptFriendRequest, rejectFriendRequest, setFriendRemark } = require('../models/friend');
const { listGroupsByUser, createGroup, updateGroup, deleteGroup, getGroupById, getGroupMemberIds, getGroupMemberAvatarUrls, addMembersToGroup, removeMembersFromGroup, verifyGroupOwnership } = require('../models/friend-group');
const { listAssetsByUser, getAssetById } = require('../models/asset');
const { createFriendShares, listReceivedShares, markShareAsRead, deleteFriendShare, listFriendSharesByUser, cancelFriendShare } = require('../models/friend-share');
const { findById, ensureSystemServiceUser, isSystemServiceUser } = require('../models/user');
const storageService = require('../services/storage.service');
const minioService = require('../services/minio.service');

// 辅助函数：清除用户缓存
// 注意：实际的缓存清除应该在server.js中统一管理
// 这里只记录日志，实际的清除操作会在server.js中通过clearUserCache函数完成
async function clearUserCache(req) {
  try {
    const userId = req.user?.id;
    if (userId) {
      Logger.info('Request to clear user cache', { userId });
      // 实际的缓存清除在server.js中通过clearUserCache函数完成
      // 这里只记录日志，避免重复实现
    }
  } catch (error) {
    Logger.warn('Failed to clear user cache', { error: error.message });
  }
}

// ==================== 亲友管理 API ====================

// 添加前重复检查：检查手机号/智能体是否已是好友或已有待处理请求
router.get('/check', requireAuth, async (req, res) => {
  try {
    const userId = req.user.id;
    const { phone, agent_id } = req.query;
    
    if (!phone && !agent_id) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '请提供手机号或智能体ID'));
    }
    
    let friendUser = null;
    if (agent_id) {
      const { ensureAgentUser } = require('../models/agent-user');
      const { isAgentFriend } = require('../models/agent-friend');
      try {
        const agentUserId = await ensureAgentUser(parseInt(agent_id));
        friendUser = await findById(agentUserId);
        if (friendUser) {
          const alreadyFriend = await isAgentFriend(userId, parseInt(agent_id));
          return res.json({
            success: true,
            status: alreadyFriend ? 'already_friend' : 'none',
            message: alreadyFriend ? '该智能体已经是您的好友' : null
          });
        }
      } catch (e) {
        return res.json({ success: true, status: 'none', message: null });
      }
    } else if (phone) {
      if (!/^1[3-9]\d{9}$/.test(phone)) {
        return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '手机号格式不正确'));
      }
      friendUser = await findUserByPhone(phone);
      if (!friendUser) {
        return res.json({ success: true, status: 'user_not_found', message: '未找到该手机号对应的用户' });
      }
      if (friendUser.id === userId) {
        return res.json({ success: true, status: 'self', message: '不能添加自己为亲友' });
      }
      
      const existing = await findFriendship(userId, friendUser.id, true, true);
      if (existing && existing.status === 1) {
        return res.json({ success: true, status: 'already_friend', message: '该用户已经是您的亲友' });
      }
      if (existing && existing.status === 2) {
        return res.json({ success: true, status: 'pending', message: '已发送好友请求，等待对方验证' });
      }
      const reverseExisting = await findFriendship(friendUser.id, userId, true, true);
      if (reverseExisting && reverseExisting.status === 2) {
        return res.json({ success: true, status: 'pending_reverse', message: '对方已向您发送好友请求，请先处理该请求' });
      }
      return res.json({ success: true, status: 'none', message: null });
    }
    res.json({ success: true, status: 'none', message: null });
  } catch (error) {
    Logger.error('Friend check error', { error: error.message });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '检查失败'));
  }
});

// 获取亲友列表
router.get('/', requireAuth, async (req, res) => {
  try {
    const userId = req.user.id;
    const friends = await listFriendsByUser(userId);
    
    // 处理头像URL（如果是MinIO路径，生成presigned URL）
    const friendsWithUrls = await Promise.all(friends.map(async (friend) => {
      let avatarUrl = friend.avatar_url || null;
      
      if (avatarUrl) {
        if (storageService.isMinioEnabled() && !avatarUrl.startsWith('http')) {
          try {
            avatarUrl = await minioService.presignedGet(avatarUrl, 3600);
          } catch (error) {
            Logger.warn('Failed to generate presigned URL for friend avatar', { avatarUrl, error: error.message });
            avatarUrl = null;
          }
        } else if (!avatarUrl.startsWith('http')) {
          const rel = avatarUrl.startsWith('/') ? avatarUrl.slice(1) : avatarUrl;
          if (rel.startsWith('avatars/')) {
            const localPath = path.join(process.cwd(), rel);
            avatarUrl = fs.existsSync(localPath) ? `/${rel}` : null;
          } else {
            avatarUrl = `/${rel}`;
          }
        }
      }
      
      const { getAgentIdFromUserId, getAgentIdFromPhone } = require('../models/agent-user');
      const agentId = getAgentIdFromUserId(friend.friend_id) || getAgentIdFromPhone(friend.phone);
      
      return {
        id: friend.friend_id,
        phone: friend.phone,
        nickname: friend.nickname || friend.phone || '用户',
        remark: friend.remark || null,
        avatarUrl,
        createdAt: friend.created_at,
        isAgent: friend.isAgent || false,
        agentId: agentId || null
      };
    }));
    
    // 🔧 添加系统客服助手到好友列表（固定在最前面）
    // 无论是否能查询到用户，都添加客服助手（因为ID=0是固定的系统用户）
    try {
      await ensureSystemServiceUser(); // 确保系统客服用户存在（即使查询失败也继续）
    } catch (error) {
      Logger.warn('Failed to ensure system service user', { error: error.message });
    }
    
    // 直接添加系统客服助手，不依赖查询结果（因为ID=0是系统保留的）
    friendsWithUrls.unshift({
      id: 0,
      phone: 'system-service',
      nickname: '客服助手',
      avatarUrl: null, // 使用默认图标，前端会特殊处理
      createdAt: new Date(),
      isService: true // 标记为系统客服，前端可以特殊处理样式
    });
    
    res.json({
      success: true,
      friends: friendsWithUrls
    });
  } catch (error) {
    Logger.error('Get friends error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '获取亲友列表失败'));
  }
});

// 添加亲友
router.post('/', requireAuth, async (req, res) => {
  try {
    const userId = req.user.id;
    const { phone, agent_id } = req.body;
    
    let friendUser;
    
    // 支持通过智能体ID添加
    if (agent_id) {
      const { ensureAgentUser } = require('../models/agent-user');
      try {
        const agentUserId = await ensureAgentUser(parseInt(agent_id));
        // 获取虚拟用户信息
        friendUser = await findById(agentUserId);
        if (!friendUser) {
          return res.status(404).json(createError(ERROR_CODES.USER_NOT_FOUND, '智能体虚拟用户创建失败'));
        }
      } catch (error) {
        Logger.error('Create agent user error', { error: error.message, agentId: agent_id });
        return res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '创建智能体虚拟用户失败: ' + error.message));
      }
    } else if (phone) {
      // 原有的通过手机号添加逻辑
      if (!/^1[3-9]\d{9}$/.test(phone)) {
        return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '手机号格式不正确'));
      }
      
      // 查找目标用户
      friendUser = await findUserByPhone(phone);
      if (!friendUser) {
        return res.status(404).json(createError(ERROR_CODES.USER_NOT_FOUND, '未找到该手机号对应的用户'));
      }
    } else {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '手机号或智能体ID不能为空'));
    }
    
    // 不能添加自己为亲友
    if (friendUser.id === userId) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '不能添加自己为亲友'));
    }
    
    // 对于智能体，直接添加为好友（不需要验证）
    if (agent_id) {
      try {
        await createFriendship(userId, friendUser.id);
        
        Logger.operation('FRIEND_ADD_AGENT', userId, { friendId: friendUser.id, agentId: agent_id });
        
        res.json({
          success: true,
          message: '智能体已添加为好友',
          friend: {
            id: friendUser.id,
            phone: friendUser.phone,
            nickname: friendUser.nickname || friendUser.phone || '用户',
            avatarUrl: friendUser.avatar_url || null,
            isAgent: true,
            agentId: parseInt(agent_id)
          }
        });
        return;
      } catch (error) {
        if (error.message === '该用户已经是您的亲友') {
          return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, error.message));
        }
        throw error;
      }
    }
    
    // 普通用户：发送好友请求（需要对方验证）
    try {
      await sendFriendRequest(userId, friendUser.id);
      
      Logger.operation('FRIEND_REQUEST_SEND', userId, { friendId: friendUser.id, friendPhone: phone });
      
      res.json({
        success: true,
        message: '好友请求已发送，等待对方验证',
        friend: {
          id: friendUser.id,
          phone: friendUser.phone,
          nickname: friendUser.nickname || friendUser.phone || '用户',
          avatarUrl: friendUser.avatar_url || null
        }
      });
    } catch (error) {
      if (error.message === '该用户已经是您的亲友') {
        return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, error.message));
      }
      if (error.message === '已发送好友请求，等待对方验证') {
        return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, error.message));
      }
      throw error;
    }
  } catch (error) {
    Logger.error('Add friend error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '添加亲友失败'));
  }
});

// 获取待处理的好友请求（别人发给我的）
router.get('/requests/pending', requireAuth, async (req, res) => {
  try {
    const userId = req.user.id;
    const requests = await getPendingFriendRequests(userId);
    
    // 额外验证：在前端返回前再次过滤，确保不会返回用户自己发送的请求
    // 这可以防止数据库中有旧的双向记录导致的问题
    const filteredRequests = requests.filter(request => {
      // 确保 requesterId 不是当前用户（防止自己看到自己发送的请求）
      return request.requester_id !== userId;
    });
    
    // 处理头像URL
    const requestsWithUrls = await Promise.all(filteredRequests.map(async (request) => {
      let avatarUrl = request.avatar_url || null;
      
      if (avatarUrl) {
        if (storageService.isMinioEnabled() && !avatarUrl.startsWith('http')) {
          try {
            avatarUrl = await minioService.presignedGet(avatarUrl, 3600);
          } catch (error) {
            Logger.warn('Failed to generate presigned URL for request avatar', { avatarUrl, error: error.message });
            avatarUrl = null;
          }
        } else if (!avatarUrl.startsWith('http') && !avatarUrl.startsWith('/')) {
          // 本地模式：确保有前导斜杠
          avatarUrl = `/${avatarUrl}`;
        }
      }
      
      return {
        id: request.id,
        requesterId: request.requester_id,
        phone: request.phone,
        nickname: request.nickname || request.phone || '用户',
        avatarUrl,
        createdAt: request.created_at
      };
    }));
    
    res.json({
      success: true,
      requests: requestsWithUrls
    });
  } catch (error) {
    Logger.error('Get pending friend requests error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '获取待处理好友请求失败'));
  }
});

// 获取我发送的待处理请求
router.get('/requests/sent', requireAuth, async (req, res) => {
  try {
    const userId = req.user.id;
    const requests = await getSentFriendRequests(userId);
    
    // 处理头像URL
    const requestsWithUrls = await Promise.all(requests.map(async (request) => {
      let avatarUrl = request.avatar_url || null;
      
      if (avatarUrl) {
        if (storageService.isMinioEnabled() && !avatarUrl.startsWith('http')) {
          try {
            avatarUrl = await minioService.presignedGet(avatarUrl, 3600);
          } catch (error) {
            Logger.warn('Failed to generate presigned URL for sent request avatar', { avatarUrl, error: error.message });
            avatarUrl = null;
          }
        } else if (!avatarUrl.startsWith('http') && !avatarUrl.startsWith('/')) {
          // 本地模式：确保有前导斜杠
          avatarUrl = `/${avatarUrl}`;
        }
      }
      
      return {
        id: request.id,
        friendId: request.friend_id,
        phone: request.phone,
        nickname: request.nickname || request.phone || '用户',
        avatarUrl,
        createdAt: request.created_at
      };
    }));
    
    res.json({
      success: true,
      requests: requestsWithUrls
    });
  } catch (error) {
    Logger.error('Get sent friend requests error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '获取已发送好友请求失败'));
  }
});

// 同意好友请求
router.post('/requests/:requesterId/accept', requireAuth, async (req, res) => {
  try {
    const userId = req.user.id;
    const requesterId = Number(req.params.requesterId);
    
    if (!requesterId || isNaN(requesterId)) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '请求者ID无效'));
    }
    
    // 不能同意自己发送的请求
    if (requesterId === userId) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '不能同意自己发送的好友请求'));
    }
    
    // 检查是否存在待处理的好友请求（必须是别人发给我的）
    // 检查方向：requesterId -> userId (别人发给我)
    const friendship = await findFriendship(requesterId, userId, true, false);
    if (!friendship || friendship.status !== 2) {
      return res.status(404).json(createError(ERROR_CODES.NOT_FOUND, '未找到待处理的好友请求'));
    }
    
    // 额外验证：确保这不是我发送给别人的请求
    // 检查反向：userId -> requesterId (我发给别人)
    const reverseFriendship = await findFriendship(userId, requesterId, true, false);
    if (reverseFriendship && reverseFriendship.status === 2) {
      // 如果存在反向记录，检查创建时间
      // 如果反向记录的创建时间更早或相同，说明是我主动发送的，不应该同意
      if (reverseFriendship.created_at <= friendship.created_at) {
        return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '不能同意自己发送的好友请求'));
      }
    }
    
    await acceptFriendRequest(userId, requesterId);
    
    Logger.operation('FRIEND_REQUEST_ACCEPT', userId, { requesterId });
    
    res.json({
      success: true,
      message: '已同意好友请求'
    });
  } catch (error) {
    Logger.error('Accept friend request error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '同意好友请求失败'));
  }
});

// 拒绝好友请求
router.post('/requests/:requesterId/reject', requireAuth, async (req, res) => {
  try {
    const userId = req.user.id;
    const requesterId = Number(req.params.requesterId);
    
    if (!requesterId || isNaN(requesterId)) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '请求者ID无效'));
    }
    
    // 不能拒绝自己发送的请求
    if (requesterId === userId) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '不能拒绝自己发送的好友请求'));
    }
    
    // 检查是否存在待处理的好友请求（必须是别人发给我的）
    const friendship = await findFriendship(requesterId, userId, true, false);
    if (!friendship || friendship.status !== 2) {
      return res.status(404).json(createError(ERROR_CODES.NOT_FOUND, '未找到待处理的好友请求'));
    }
    
    await rejectFriendRequest(userId, requesterId);
    
    Logger.operation('FRIEND_REQUEST_REJECT', userId, { requesterId });
    
    res.json({
      success: true,
      message: '已拒绝好友请求'
    });
  } catch (error) {
    Logger.error('Reject friend request error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '拒绝好友请求失败'));
  }
});

// 更新好友备注
router.patch('/:friendId/remark', requireAuth, async (req, res) => {
  try {
    const userId = req.user.id;
    const friendId = Number(req.params.friendId);
    const { remark } = req.body || {};
    
    if (!friendId || isNaN(friendId)) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '亲友ID无效'));
    }
    
    const updated = await setFriendRemark(userId, friendId, typeof remark === 'string' ? remark : '');
    
    if (!updated) {
      return res.status(404).json(createError(ERROR_CODES.FRIEND_NOT_FOUND, '未找到该亲友关系'));
    }
    
    res.json({ success: true, message: '备注已更新', remark: (remark || '').trim() || null });
  } catch (error) {
    Logger.error('Update friend remark error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '更新备注失败'));
  }
});

// 移除亲友
router.delete('/:friendId', requireAuth, async (req, res) => {
  try {
    const userId = req.user.id;
    const friendId = Number(req.params.friendId);
    
    if (!friendId || isNaN(friendId)) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '亲友ID无效'));
    }
    
    const removed = await removeFriendship(userId, friendId);
    
    if (!removed) {
      return res.status(404).json(createError(ERROR_CODES.FRIEND_NOT_FOUND, '未找到该亲友关系'));
    }
    
    Logger.operation('FRIEND_REMOVE', userId, { friendId });
    
    res.json({
      success: true,
      message: '移除亲友成功'
    });
  } catch (error) {
    Logger.error('Remove friend error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '移除亲友失败'));
  }
});

// ==================== 亲友群聊管理 API ====================

// 获取我的群聊列表
router.get('/groups', requireAuth, async (req, res) => {
  try {
    const userId = req.user.id;
    Logger.info('Get friend groups request', { userId });
    const groups = await listGroupsByUser(userId);
    
    Logger.info('Groups found for user', { userId, groupCount: groups.length, groupIds: groups.map(g => g.id) });
    
    // 获取每个群聊的成员数量和头像（用于拼图展示）
    const groupsWithMembers = await Promise.all(groups.map(async (group) => {
      const [memberIds, avatarUrls] = await Promise.all([
        getGroupMemberIds(group.id),
        getGroupMemberAvatarUrls(group.id)
      ]);
      Logger.info('Group members', { groupId: group.id, groupName: group.name, memberCount: memberIds.length, memberIds });
      return {
        ...group,
        memberCount: memberIds.length,
        memberAvatarUrls: avatarUrls || []
      };
    }));
    
    Logger.info('Get friend groups success', { userId, count: groupsWithMembers.length });
    
    res.json({
      success: true,
      groups: groupsWithMembers
    });
  } catch (error) {
    Logger.error('Get friend groups error', { error: error.message, stack: error.stack, userId: req.user?.id });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '获取群列表失败'));
  }
});

// 创建群聊
router.post('/groups', requireAuth, async (req, res) => {
  try {
    const userId = req.user.id;
    const { name, description, color, friendIds } = req.body;
    
    if (!name || !name.trim()) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '群名称不能为空'));
    }
    
    // 创建分组
    const groupId = await createGroup(userId, {
      name: name.trim(),
      description: description || null,
      color: color || '#667eea'
    });
    
    // 如果有指定成员，添加成员
    if (friendIds && Array.isArray(friendIds) && friendIds.length > 0) {
      // 验证这些用户是否真的是好友
      const friends = await listFriendsByUser(userId);
      const friendIdsSet = new Set(friends.map(f => f.friend_id));
      // 修复问题9：过滤掉自己的ID（不能添加自己为成员，创建者默认已在群聊中）
      const validFriendIds = friendIds
        .filter(id => friendIdsSet.has(id))
        .filter(id => id !== userId);
      
      if (validFriendIds.length > 0) {
        await addMembersToGroup(groupId, validFriendIds);
      }
    }
    
    // 获取完整的分组信息
    const group = await getGroupById(groupId, userId);
    
    Logger.operation('FRIEND_GROUP_CREATE', userId, { groupId, name });
    
    res.json({
      success: true,
      message: '创建分组成功',
      group
    });
  } catch (error) {
    Logger.error('Create friend group error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '创建分组失败'));
  }
});

// 获取分组详情
router.get('/groups/:groupId', requireAuth, async (req, res) => {
  try {
    const userId = req.user.id;
    const groupId = Number(req.params.groupId);
    
    if (!groupId || isNaN(groupId)) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '分组ID无效'));
    }
    
    const group = await getGroupById(groupId, userId);
    
    if (!group) {
      return res.status(404).json(createError(ERROR_CODES.FRIEND_NOT_FOUND, '分组不存在或不属于当前用户'));
    }
    
    // 处理群成员头像 URL（MinIO 预签名或本地路径前缀），与好友列表一致
    if (group.members && group.members.length > 0) {
      group.members = await Promise.all(group.members.map(async (m) => {
        let avatarUrl = m.avatar_url || null;
        if (avatarUrl) {
          if (storageService.isMinioEnabled() && !avatarUrl.startsWith('http')) {
            try {
              avatarUrl = await minioService.presignedGet(avatarUrl, 3600);
            } catch (error) {
              Logger.warn('Failed to generate presigned URL for group member avatar', { avatarUrl, error: error.message });
              avatarUrl = null;
            }
          } else if (!avatarUrl.startsWith('http') && !avatarUrl.startsWith('/')) {
            avatarUrl = `/${avatarUrl}`;
          }
        }
        return {
          friend_id: m.friend_id,
          phone: m.phone,
          nickname: m.nickname,
          avatar_url: m.avatar_url,
          avatarUrl
        };
      }));
    }
    
    res.json({
      success: true,
      group
    });
  } catch (error) {
    Logger.error('Get friend group error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '获取分组详情失败'));
  }
});

// 更新分组
router.put('/groups/:groupId', requireAuth, async (req, res) => {
  try {
    const userId = req.user.id;
    const groupId = Number(req.params.groupId);
    const { name, description, color } = req.body;
    
    if (!groupId || isNaN(groupId)) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '分组ID无效'));
    }
    
    const updated = await updateGroup(groupId, userId, {
      name: name ? name.trim() : undefined,
      description: description !== undefined ? description : undefined,
      color
    });
    
    if (!updated) {
      return res.status(404).json(createError(ERROR_CODES.NOT_FOUND, '群不存在或不属于当前用户'));
    }
    
    Logger.operation('GROUP_UPDATE', userId, { groupId });
    
    res.json({
      success: true,
      message: '更新群成功'
    });
  } catch (error) {
    Logger.error('Update group error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '更新群失败'));
  }
});

// 删除群聊
router.delete('/groups/:groupId', requireAuth, async (req, res) => {
  try {
    const userId = req.user.id;
    const groupId = Number(req.params.groupId);
    
    if (!groupId || isNaN(groupId)) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '群ID无效'));
    }
    
    const deleted = await deleteGroup(groupId, userId);
    
    if (!deleted) {
      return res.status(404).json(createError(ERROR_CODES.NOT_FOUND, '群不存在或不属于当前用户'));
    }
    
    Logger.operation('GROUP_DELETE', userId, { groupId });
    
    res.json({
      success: true,
      message: '删除群成功'
    });
  } catch (error) {
    Logger.error('Delete group error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '删除群失败'));
  }
});

// 添加成员到群聊
router.post('/groups/:groupId/members', requireAuth, async (req, res) => {
  try {
    const userId = req.user.id;
    const groupId = Number(req.params.groupId);
    const { friendIds } = req.body;
    
    if (!groupId || isNaN(groupId)) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '分组ID无效'));
    }
    
    if (!friendIds || !Array.isArray(friendIds) || friendIds.length === 0) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '亲友ID列表不能为空'));
    }
    
    // 验证分组所有权
    const isOwner = await verifyGroupOwnership(groupId, userId);
    if (!isOwner) {
      return res.status(404).json(createError(ERROR_CODES.FRIEND_NOT_FOUND, '分组不存在或不属于当前用户'));
    }
    
    // 验证这些用户是否真的是好友
    const friends = await listFriendsByUser(userId);
    const friendIdsSet = new Set(friends.map(f => f.friend_id));
    // 修复问题9：过滤掉自己的ID（不能添加自己为成员，创建者默认已在群聊中）
    let validFriendIds = friendIds.filter(id => friendIdsSet.has(id));
    validFriendIds = validFriendIds.filter(id => id !== userId);
    const invalidFriendIds = friendIds.filter(id => !friendIdsSet.has(id) || id === userId);
    
    if (invalidFriendIds.length > 0) {
      const selfIncluded = invalidFriendIds.includes(userId);
      const errorMsg = selfIncluded 
        ? '不能添加自己为成员（创建者默认已在群中）'
        : `以下用户不是您的好友: ${invalidFriendIds.filter(id => id !== userId).join(', ')}`;
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, errorMsg));
    }
    
    if (validFriendIds.length === 0) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '没有有效的成员（不能添加自己）'));
    }
    
    const addedCount = await addMembersToGroup(groupId, validFriendIds);
    
    Logger.operation('FRIEND_GROUP_ADD_MEMBERS', userId, { 
      groupId, 
      addedCount, 
      validFriendIds,
      totalRequested: friendIds.length 
    });
    
    // 验证成员是否真的被添加
    const memberIds = await getGroupMemberIds(groupId);
    Logger.info('Group members after adding', { 
      groupId, 
      memberCount: memberIds.length, 
      memberIds 
    });
    
    res.json({
      success: true,
      message: `成功添加 ${addedCount} 个成员`,
      addedCount,
      memberIds // 返回当前所有成员ID，便于调试
    });
  } catch (error) {
    Logger.error('Add members to group error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '添加成员失败'));
  }
});

// 退出群聊（普通成员退出，创建者不可用需用解散）
router.post('/groups/:groupId/leave', requireAuth, async (req, res) => {
  try {
    const userId = req.user.id;
    const groupId = Number(req.params.groupId);
    if (!groupId || isNaN(groupId)) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '群ID无效'));
    }
    const isOwner = await verifyGroupOwnership(groupId, userId);
    if (isOwner) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '群主请使用解散该群'));
    }
    const { removeMembersFromGroup } = require('../models/friend-group');
    const removed = await removeMembersFromGroup(groupId, [userId]);
    if (removed === 0) {
      return res.status(404).json(createError(ERROR_CODES.NOT_FOUND, '您不是该群成员'));
    }
    Logger.operation('GROUP_LEAVE', userId, { groupId });
    res.json({ success: true, message: '已退出群聊' });
  } catch (error) {
    Logger.error('Leave group error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '退出群聊失败'));
  }
});

// 从群聊移除成员
router.delete('/groups/:groupId/members', requireAuth, async (req, res) => {
  try {
    const userId = req.user.id;
    const groupId = Number(req.params.groupId);
    const { friendIds } = req.body;
    
    if (!groupId || isNaN(groupId)) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '分组ID无效'));
    }
    
    if (!friendIds || !Array.isArray(friendIds) || friendIds.length === 0) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '亲友ID列表不能为空'));
    }
    
    // 验证分组所有权
    const isOwner = await verifyGroupOwnership(groupId, userId);
    if (!isOwner) {
      return res.status(404).json(createError(ERROR_CODES.FRIEND_NOT_FOUND, '分组不存在或不属于当前用户'));
    }
    
    const removedCount = await removeMembersFromGroup(groupId, friendIds);
    
    Logger.operation('FRIEND_GROUP_REMOVE_MEMBERS', userId, { groupId, removedCount });
    
    res.json({
      success: true,
      message: `成功移除 ${removedCount} 个成员`,
      removedCount
    });
  } catch (error) {
    Logger.error('Remove members from group error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '移除成员失败'));
  }
});

// ==================== 好友分享 API ====================

// 创建好友分享
router.post('/shares', requireAuth, async (req, res) => {
  try {
    const userId = req.user.id;
    const { friendIds, groupIds, assetId, message } = req.body;
    
    if (!assetId) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '资源ID不能为空'));
    }
    
    // 验证资源属于当前用户
    const assets = await listAssetsByUser(userId);
    const asset = assets.find(a => a.id === assetId);
    if (!asset) {
      return res.status(404).json(createError(ERROR_CODES.ASSET_NOT_FOUND, '资源不存在或不属于当前用户'));
    }
    
    // 收集所有要分享的好友ID
    let finalFriendIds = [];
    
    // 处理单个好友分享
    if (friendIds && Array.isArray(friendIds) && friendIds.length > 0) {
      finalFriendIds = [...friendIds];
    }
    
    // 处理群聊分享（同一个好友可以在多个群聊中，需要去重）
    if (groupIds && Array.isArray(groupIds) && groupIds.length > 0) {
      for (const groupId of groupIds) {
        // 验证群聊所有权
        const isOwner = await verifyGroupOwnership(groupId, userId);
        if (!isOwner) {
          continue; // 跳过不属于当前用户的群聊
        }
        
        // 获取群聊的所有成员ID
        const memberIds = await getGroupMemberIds(groupId);
        finalFriendIds = [...finalFriendIds, ...memberIds];
      }
    }
    
    // 去重（同一个好友可能在多个群聊中）
    finalFriendIds = [...new Set(finalFriendIds)];
    
    if (finalFriendIds.length === 0) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '请选择要分享的好友或群'));
    }
    
    // 修复问题2：验证好友关系（只允许分享给正常状态的好友，不包括已删除的好友）
    const friends = await listFriendsByUser(userId);
    const friendIdsSet = new Set(friends.map(f => f.friend_id));
    let validFriendIds = finalFriendIds.filter(id => friendIdsSet.has(id));
    const invalidFriendIds = finalFriendIds.filter(id => !friendIdsSet.has(id));
    
    // 修复问题8：过滤掉自己的ID（不能分享给自己）
    validFriendIds = validFriendIds.filter(id => id !== userId);
    
    if (invalidFriendIds.length > 0) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, `以下用户不是您的好友或已删除: ${invalidFriendIds.join(', ')}`));
    }
    
    if (validFriendIds.length === 0) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '没有有效的分享对象（不能分享给自己）'));
    }
    
    // 创建好友分享
    const result = await createFriendShares(userId, validFriendIds, assetId, message);
    const { shareIds, stats } = result;
    
    Logger.operation('FRIEND_SHARE_CREATE', userId, { friendIds: validFriendIds, groupIds, assetId, shareIds, stats });
    
    // 清除缓存，以便分享标记能够及时更新
    await clearUserCache(req);
    
    // 构建提示消息
    let message_parts = [];
    if (stats.created > 0) message_parts.push(`新分享 ${stats.created} 个`);
    if (stats.restored > 0) message_parts.push(`恢复 ${stats.restored} 个`);
    if (stats.skipped > 0) message_parts.push(`已存在 ${stats.skipped} 个`);
    const message_text = message_parts.length > 0 
      ? message_parts.join('，') 
      : `成功分享给 ${validFriendIds.length} 个好友`;
    
    res.json({
      success: true,
      message: message_text,
      shareIds,
      sharedCount: validFriendIds.length,
      stats
    });
  } catch (error) {
    Logger.error('Create friend share error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '创建好友分享失败'));
  }
});

// 接收者触发创建分享记录（用于聊天中点击资产消息时自动创建分享记录）
router.post('/shares/create-from-message', requireAuth, async (req, res) => {
  try {
    const receiverId = req.user.id; // 当前用户是接收者
    const { assetId, senderId, message } = req.body;
    
    if (!assetId || !senderId) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '资产ID和发送者ID不能为空'));
    }
    
    // 验证好友关系
    const friendship = await findFriendship(receiverId, senderId);
    if (!friendship) {
      return res.status(403).json(createError(ERROR_CODES.FORBIDDEN, '只能为好友创建分享记录'));
    }
    
    // 验证资产属于发送者（不是接收者）
    const asset = await getAssetById(assetId);
    if (!asset) {
      return res.status(404).json(createError(ERROR_CODES.ASSET_NOT_FOUND, '资产不存在'));
    }
    
    if (asset.userId !== senderId) {
      return res.status(403).json(createError(ERROR_CODES.FORBIDDEN, '资产不属于发送者'));
    }
    
    // 检查是否已存在分享记录
    const existingShares = await listReceivedShares(receiverId);
    const existingShare = existingShares.find(s => 
      Number(s.asset_id || s.assetId) === Number(assetId) && 
      Number(s.user_id || s.shareUser?.id) === Number(senderId)
    );
    
    if (existingShare) {
      // 如果已存在，返回现有的分享ID
      return res.json({
        success: true,
        shareId: existingShare.id,
        message: '分享记录已存在',
        created: false
      });
    }
    
    // 代表发送者创建分享记录（senderId 是分享者，receiverId 是接收者）
    const result = await createFriendShares(senderId, [receiverId], assetId, message || null);
    const shareId = result.shareIds[0];
    
    Logger.operation('FRIEND_SHARE_CREATE_FROM_MESSAGE', receiverId, { 
      senderId, 
      assetId, 
      shareId,
      created: result.stats.created > 0
    });
    
    res.json({
      success: true,
      shareId,
      message: '分享记录创建成功',
      created: true
    });
  } catch (error) {
    Logger.error('Create share from message error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '创建分享记录失败'));
  }
});

// 获取我收到的分享列表
router.get('/shares/received', requireAuth, async (req, res) => {
  try {
    const userId = req.user.id;
    const shares = await listReceivedShares(userId);
    
    // 处理头像URL
    const sharesWithUrls = await Promise.all(shares.map(async (share) => {
      let avatarUrl = share.share_user_avatar || null;
      let thumbnailUrl = share.thumbnail_url || null;
      
      if (avatarUrl && storageService.isMinioEnabled() && !avatarUrl.startsWith('http')) {
        try {
          avatarUrl = await minioService.presignedGet(avatarUrl, 3600);
        } catch (error) {
          Logger.warn('Failed to generate presigned URL for avatar', { error: error.message });
        }
      }
      
      if (thumbnailUrl && storageService.isMinioEnabled() && !thumbnailUrl.startsWith('http')) {
        // 本地开发环境下，使用代理端点（避免CORS和端口问题）
        // 生产环境可以使用 presigned URL
        const useProxy = process.env.USE_SHARE_PROXY === 'true' || 
                        (process.env.NODE_ENV !== 'production' && process.env.USE_SHARE_PROXY !== 'false');
        if (useProxy) {
          // 本地开发：使用代理端点
          thumbnailUrl = `/api/friends/shares/${share.id}/thumbnail`;
        } else {
          // 生产环境：使用presigned URL
          try {
            const presignedUrl = await minioService.presignedGet(thumbnailUrl, 3600);
            thumbnailUrl = presignedUrl;
          } catch (error) {
            Logger.warn('Failed to generate presigned URL for thumbnail', { error: error.message });
            // 回退到代理端点
            thumbnailUrl = `/api/friends/shares/${share.id}/thumbnail`;
          }
        }
      } else if (thumbnailUrl && !thumbnailUrl.startsWith('/') && !thumbnailUrl.startsWith('http')) {
        thumbnailUrl = `/${thumbnailUrl}`;
      }
      
      return {
        id: share.id,
        assetId: share.asset_id,
        assetName: share.asset_name,
        assetType: share.asset_type,
        size: share.size,
        thumbnailUrl,
        shareUser: {
          id: share.share_user_id,
          nickname: share.share_user_nickname,
          avatarUrl
        },
        message: share.message,
        status: share.status,
        createdAt: share.created_at
      };
    }));
    
    res.json({
      success: true,
      shares: sharesWithUrls
    });
  } catch (error) {
    Logger.error('List received shares error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '获取收到的分享列表失败'));
  }
});

// 标记分享为已读
router.put('/shares/:id/read', requireAuth, async (req, res) => {
  try {
    const userId = req.user.id;
    const shareId = Number(req.params.id);
    
    if (!shareId || isNaN(shareId)) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '分享ID无效'));
    }
    
    const updated = await markShareAsRead(shareId, userId);
    
    if (!updated) {
      return res.status(404).json(createError(ERROR_CODES.SHARE_NOT_FOUND, '分享不存在或已读'));
    }
    
    res.json({
      success: true,
      message: '标记已读成功'
    });
  } catch (error) {
    Logger.error('Mark share as read error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '标记已读失败'));
  }
});

// 删除收到的分享
router.delete('/shares/:id', requireAuth, async (req, res) => {
  try {
    const userId = req.user.id;
    const shareId = Number(req.params.id);
    
    if (!shareId || isNaN(shareId)) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '分享ID无效'));
    }
    
    const deleted = await deleteFriendShare(shareId, userId);
    
    if (!deleted) {
      return res.status(404).json(createError(ERROR_CODES.SHARE_NOT_FOUND, '分享不存在'));
    }
    
    res.json({
      success: true,
      message: '删除分享成功'
    });
  } catch (error) {
    Logger.error('Delete friend share error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '删除分享失败'));
  }
});

// 取消分享给好友（分享者取消）
router.delete('/shares/:id/cancel', requireAuth, async (req, res) => {
  try {
    const userId = req.user.id;
    const shareId = Number(req.params.id);
    
    if (!shareId || isNaN(shareId)) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '分享ID无效'));
    }
    
    const cancelled = await cancelFriendShare(shareId, userId);
    
    if (!cancelled) {
      return res.status(404).json(createError(ERROR_CODES.SHARE_NOT_FOUND, '分享不存在或不属于当前用户'));
    }
    
    Logger.operation('FRIEND_SHARE_CANCEL', userId, { shareId });
    
    // 清除缓存，以便分享标记能够及时更新
    await clearUserCache(req);
    
    res.json({
      success: true,
      message: '取消分享成功'
    });
  } catch (error) {
    Logger.error('Cancel friend share error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '取消分享失败'));
  }
});

// 获取好友分享的文件（仅查看，不允许下载）
router.get('/shares/:id/view', requireAuth, async (req, res) => {
  try {
    const userId = req.user.id;
    const shareId = Number(req.params.id);
    
    if (!shareId || isNaN(shareId)) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '分享ID无效'));
    }
    
    // 修复问题3：验证分享是否存在且属于当前用户（接收者）
    // 使用LEFT JOIN以处理文件已删除的情况
    const pool = getPool();
    const [rows] = await pool.execute(`
      SELECT 
        fs.*, 
        a.name, 
        a.type, 
        a.size, 
        a.oss_key, 
        a.thumbnail_url, 
        a.bg_color, 
        a.camera_view, 
        a.composition_data AS compositionData,
        CASE WHEN a.id IS NULL THEN 0 ELSE 1 END as asset_exists
      FROM friend_shares fs
      LEFT JOIN assets a ON fs.asset_id = a.id
      WHERE fs.id = ? AND fs.friend_id = ? AND fs.status != 2
    `, [shareId, userId]);
    
    if (rows.length === 0) {
      return res.status(404).json(createError(ERROR_CODES.SHARE_NOT_FOUND, '分享不存在或已被取消'));
    }
    
    // 如果文件已删除，返回特殊提示
    if (rows[0].asset_exists === 0) {
      return res.status(404).json(createError(ERROR_CODES.SHARE_NOT_FOUND, '分享的文件已删除'));
    }
    
    const share = rows[0];
    
    // 标记为已读
    if (share.status === 0) {
      await markShareAsRead(shareId, userId);
    }
    
    // 生成文件访问URL（只读，不允许下载）
    let fileUrl = null;
    let thumbnailUrl = share.thumbnail_url || null;
    
    // 解析 camera_view JSON 字符串
    let cameraView = null;
    if (share.camera_view) {
      try {
        cameraView = typeof share.camera_view === 'string' ? JSON.parse(share.camera_view) : share.camera_view;
        Logger.info('Friend share camera_view parsed', { shareId, cameraView });
      } catch (e) {
        Logger.warn('Failed to parse camera_view for friend share', { shareId, error: e.message, rawCameraView: share.camera_view });
        cameraView = null;
      }
    } else {
      Logger.info('Friend share has no camera_view', { shareId });
    }
    
    // 解析 composition_data JSON 字符串
    let compositionData = null;
    if (share.compositionData) {
      try {
        compositionData = typeof share.compositionData === 'string' ? JSON.parse(share.compositionData) : share.compositionData;
        Logger.info('Friend share compositionData parsed', { shareId, hasCompositionData: !!compositionData });
        
        // 如果是组合类型，需要为主模型生成访问URL
        if (share.type === 'composition' && compositionData && compositionData.mainModel) {
          const mainAssetId = compositionData.mainModel.assetId;
          Logger.info('组合类型好友分享，获取主模型URL', { mainAssetId });
          
          try {
            // 获取主模型资产信息（可能属于分享者，不属于当前用户）
            const [mainAssetRows] = await pool.execute(`
              SELECT id, name, oss_key, type, size
              FROM assets
              WHERE id = ?
            `, [mainAssetId]);
            
            if (mainAssetRows.length > 0) {
              const mainAsset = mainAssetRows[0];
              Logger.info('找到主模型资产', { id: mainAsset.id, name: mainAsset.name, ossKey: mainAsset.oss_key });
              
              // 为主模型生成presigned URL
              if (mainAsset.oss_key && storageService.isMinioEnabled()) {
                try {
                  const mainModelUrl = await minioService.presignedGet(mainAsset.oss_key, 3600);
                  // 将主模型URL添加到compositionData中
                  compositionData.mainModel.fileUrl = mainModelUrl;
                  compositionData.mainModel.ossKey = mainAsset.oss_key;
                  Logger.info('为主模型生成了presigned URL', { mainAssetId, url: mainModelUrl });
                } catch (presignError) {
                  Logger.warn('Failed to generate presigned URL for main model', { error: presignError.message });
                }
              }
            } else {
              Logger.warn('主模型资产不存在', { mainAssetId });
            }
          } catch (mainAssetError) {
            Logger.warn('Failed to get main asset for composition', { error: mainAssetError.message });
          }
        }
      } catch (e) {
        Logger.warn('Failed to parse compositionData for friend share', { shareId, error: e.message });
        compositionData = null;
      }
    }
    
    Logger.info('Friend share view settings', { 
      shareId, 
      bgColor: share.bg_color, 
      cameraView: cameraView,
      assetId: share.asset_id,
      assetName: share.name,
      assetType: share.type,
      hasCompositionData: !!compositionData
    });
    
    if (share.oss_key) {
      if (storageService.isMinioEnabled()) {
        try {
          // 生成presigned URL，但设置Content-Disposition为inline（仅查看）
          fileUrl = await minioService.presignedGet(share.oss_key, 3600);
          if (thumbnailUrl && !thumbnailUrl.startsWith('http')) {
            thumbnailUrl = await minioService.presignedGet(thumbnailUrl, 3600);
          }
        } catch (error) {
          Logger.warn('Failed to generate presigned URL for friend share', { error: error.message });
        }
      } else {
        // 本地文件模式
        fileUrl = `/files/${share.oss_key}`;
        if (thumbnailUrl && !thumbnailUrl.startsWith('/')) {
          thumbnailUrl = `/${thumbnailUrl}`;
        }
      }
    }
    
    const responseData = {
      success: true,
      share: {
        id: share.id,
        asset: {
          id: share.asset_id,
          name: share.name,
          type: share.type,
          size: share.size,
          fileUrl, // 只读URL，不允许下载（组合类型资产可能为null）
          thumbnailUrl,
          bgColor: share.bg_color || null,
          cameraView: cameraView,
          compositionData: compositionData // 组合数据（仅用于composition类型）
        },
        message: share.message,
        createdAt: share.created_at
      }
    };
    
    Logger.info('Friend share view API response', { 
      shareId, 
      assetId: responseData.share.asset.id,
      bgColor: responseData.share.asset.bgColor,
      cameraView: responseData.share.asset.cameraView 
    });
    
    res.json(responseData);
  } catch (error) {
    Logger.error('Get friend share view error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '获取分享文件失败'));
  }
});

// 代理好友分享缩略图访问
router.get('/shares/:id/thumbnail', optionalAuth, async (req, res) => {
  try {
    // optionalAuth 中间件会从 Authorization header 或 cookie 中读取 token
    // 如果 token 有效，会设置 req.user
    let userId = null;
    if (req.user && req.user.id) {
      userId = req.user.id;
      Logger.info('Friend share thumbnail: Using authenticated user', { shareId: req.params.id, userId });
    } else {
      Logger.warn('Friend share thumbnail: No authenticated user', { shareId: req.params.id });
      return res.status(401).json(createError(ERROR_CODES.UNAUTHORIZED, '需要登录'));
    }
    
    const shareId = Number(req.params.id);
    
    if (!shareId || isNaN(shareId)) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '分享ID无效'));
    }
    
    // 验证分享是否存在且属于当前用户（接收者），并获取资产缩略图、主文件及类型（用于 2D 图片无缩略图时回退主文件）
    const pool = getPool();
    const [rows] = await pool.execute(`
      SELECT fs.*, a.thumbnail_url, a.oss_key, a.name as asset_name, a.type as asset_type
      FROM friend_shares fs
      JOIN assets a ON fs.asset_id = a.id
      WHERE fs.id = ? AND fs.friend_id = ? AND fs.status != 2
    `, [shareId, userId]);
    
    if (rows.length === 0) {
      Logger.warn('Friend share thumbnail: share not found', { shareId, userId });
      return res.status(404).json(createError(ERROR_CODES.SHARE_NOT_FOUND, '分享不存在或已被取消'));
    }
    
    const share = rows[0];
    let thumbnailUrl = share.thumbnail_url;
    const ossKey = share.oss_key || null;
    const assetName = (share.asset_name || '').toLowerCase();
    const assetType = share.asset_type || '';
    const isImageAsset = /\.(jpg|jpeg|png|gif|webp|bmp)$/i.test(assetName) || /^image\//i.test(assetType);
    
    // 2D 图片无缩略图时：用主文件（oss_key）作为缩略图，避免聊天里只显示占位
    if (!thumbnailUrl && isImageAsset && ossKey) {
      thumbnailUrl = ossKey;
      Logger.info('Friend share thumbnail: using main file for image asset (no thumbnail)', { shareId, ossKey: ossKey.substring(0, 50) });
    }
    
    if (!thumbnailUrl) {
      Logger.warn('Friend share thumbnail: thumbnail URL is empty', { shareId, userId });
      return res.status(404).json(createError(ERROR_CODES.FILE_NOT_FOUND, '缩略图不存在'));
    }
    
    Logger.info('Friend share thumbnail request', { shareId, userId, thumbnailUrl: thumbnailUrl.substring(0, 60), isMinioEnabled: storageService.isMinioEnabled() });
    
    // 从MinIO获取缩略图（或主文件）
    if (storageService.isMinioEnabled() && !thumbnailUrl.startsWith('http')) {
      const Minio = require('minio');
      const minioClient = new Minio.Client({
        endPoint: process.env.MINIO_ENDPOINT || 'localhost',
        port: parseInt(process.env.MINIO_PORT || '9000', 10),
        useSSL: String(process.env.MINIO_USE_SSL || 'false') === 'true',
        accessKey: process.env.MINIO_ACCESS_KEY || 'minioadmin',
        secretKey: process.env.MINIO_SECRET_KEY || 'minioadmin'
      });
      const bucketName = process.env.MINIO_BUCKET || '3d-album-files';
      try {
        const stat = await minioClient.statObject(bucketName, thumbnailUrl);
        res.setHeader('Content-Type', stat.metaData['content-type'] || 'image/jpeg');
        res.setHeader('Content-Length', stat.size);
        res.setHeader('Cache-Control', 'public, max-age=86400');
        res.setHeader('Access-Control-Allow-Origin', '*');
        const stream = await minioClient.getObject(bucketName, thumbnailUrl);
        stream.pipe(res);
      } catch (error) {
        if (isImageAsset && ossKey && ossKey !== thumbnailUrl) {
          try {
            const stat = await minioClient.statObject(bucketName, ossKey);
            res.setHeader('Content-Type', stat.metaData['content-type'] || 'image/jpeg');
            res.setHeader('Content-Length', stat.size);
            res.setHeader('Cache-Control', 'public, max-age=86400');
            res.setHeader('Access-Control-Allow-Origin', '*');
            const stream = await minioClient.getObject(bucketName, ossKey);
            stream.pipe(res);
            return;
          } catch (fallbackErr) {
            Logger.warn('Friend share thumbnail fallback to main file failed', { ossKey: ossKey.substring(0, 50), error: fallbackErr.message });
          }
        }
        Logger.warn('Proxy friend share thumbnail error', { error: error.message, thumbnailUrl });
        res.status(404).json(createError(ERROR_CODES.FILE_NOT_FOUND, '缩略图访问失败'));
      }
    } else {
      // 本地文件模式
      let filePath = path.join(__dirname, '..', thumbnailUrl.startsWith('/') ? thumbnailUrl.substring(1) : thumbnailUrl);
      if (!fs.existsSync(filePath) && isImageAsset && ossKey) {
        const mainPath = path.join(__dirname, '..', ossKey.startsWith('/') ? ossKey.substring(1) : ossKey);
        if (fs.existsSync(mainPath)) {
          filePath = mainPath;
          Logger.info('Friend share thumbnail: using main file (local, thumbnail missing)', { shareId });
        }
      }
      if (!fs.existsSync(filePath)) {
        Logger.warn('Friend share thumbnail file not found', { filePath, thumbnailUrl, shareId });
        return res.status(404).json(createError(ERROR_CODES.FILE_NOT_FOUND, '缩略图不存在'));
      }
      res.sendFile(filePath);
    }
  } catch (error) {
    Logger.error('Proxy friend share thumbnail error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '缩略图访问失败'));
  }
});

// 获取好友分享数量（用于删除好友时的提示）
router.get('/shares/friend/:friendId/count', requireAuth, async (req, res) => {
  try {
    const userId = req.user.id;
    const friendId = Number(req.params.friendId);
    
    if (!friendId || isNaN(friendId)) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '好友ID无效'));
    }
    
    const pool = getPool();
    const [rows] = await pool.execute(`
      SELECT COUNT(*) as count
      FROM friend_shares
      WHERE ((user_id = ? AND friend_id = ?) OR (user_id = ? AND friend_id = ?))
        AND status != 2
    `, [userId, friendId, friendId, userId]);
    
    res.json({
      success: true,
      count: rows[0].count
    });
  } catch (error) {
    Logger.error('Get friend share count error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '获取分享数量失败'));
  }
});

// 修复问题5：获取资产的活跃分享数量（用于删除文件时的提示）
router.get('/shares/asset/:assetId/count', requireAuth, async (req, res) => {
  try {
    const userId = req.user.id;
    const assetId = Number(req.params.assetId);
    
    if (!assetId || isNaN(assetId)) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '资产ID无效'));
    }
    
    // 验证资产属于当前用户
    const assets = await listAssetsByUser(userId);
    const asset = assets.find(a => a.id === assetId);
    if (!asset) {
      return res.status(404).json(createError(ERROR_CODES.ASSET_NOT_FOUND, '资源不存在或不属于当前用户'));
    }
    
    const { countActiveSharesByAsset } = require('../models/friend-share');
    const count = await countActiveSharesByAsset(assetId);
    
    res.json({
      success: true,
      count
    });
  } catch (error) {
    Logger.error('Get asset share count error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '获取分享数量失败'));
  }
});

// ==================== 用户推荐 API ====================

/**
 * GET /api/friends/recommended
 * 获取推荐用户（真人用户推荐）
 * 
 * Query参数:
 *   type: 推荐类型
 *     - 'may-know': 可能认识的人（基于共同好友）
 *     - 'want-know': 想认识的人（基于兴趣匹配）
 *     - 'nearby': 附近的人（基于活跃度，近期活跃用户）
 *   limit: 返回数量（默认10，最大50）
 */
router.get('/recommended', requireAuth, async (req, res) => {
  try {
    const userId = req.user.id;
    const type = req.query.type || 'may-know';
    const limit = Math.min(50, Math.max(1, parseInt(req.query.limit, 10) || 10));
    const pool = getPool();

    let users = [];

    if (type === 'may-know') {
      // 可能认识的人：基于共同好友推荐
      // 查找：我的好友的好友，且不是我的好友，且不是我自己
      const [rows] = await pool.execute(`
        SELECT DISTINCT
          u.id,
          u.phone,
          u.nickname,
          u.avatar_url,
          COUNT(DISTINCT f2.friend_id) as mutual_friends_count,
          us.last_active_at
        FROM friends f1
        INNER JOIN friends f2 ON f1.friend_id = f2.user_id
        INNER JOIN users u ON f2.friend_id = u.id
        LEFT JOIN user_stats us ON u.id = us.user_id
        WHERE f1.user_id = ?
          AND f1.status = 1
          AND f2.status = 1
          AND u.id != ?
          AND u.id >= 0
          AND u.phone NOT LIKE 'agent_%'
          -- 排除已经是我的好友
          AND NOT EXISTS (
            SELECT 1 FROM friends f3
            WHERE f3.user_id = ? AND f3.friend_id = u.id AND f3.status = 1
          )
          -- 排除已发送的请求
          AND NOT EXISTS (
            SELECT 1 FROM friends f4
            WHERE f4.user_id = ? AND f4.friend_id = u.id AND f4.status = 2
          )
        GROUP BY u.id, u.phone, u.nickname, u.avatar_url, us.last_active_at
        HAVING mutual_friends_count > 0
        ORDER BY mutual_friends_count DESC, us.last_active_at DESC
        LIMIT ?
      `, [userId, userId, userId, userId, limit]);

      users = rows.map(row => ({
        id: row.id,
        phone: row.phone,
        nickname: row.nickname || row.phone || '用户',
        avatarUrl: row.avatar_url,
        mutualFriendsCount: row.mutual_friends_count,
        lastActiveAt: row.last_active_at
      }));

    } else if (type === 'want-know') {
      // 想认识的人：基于兴趣匹配（从localStorage的user_interests_获取，这里简化处理）
      // 优先推荐：活跃度高、注册时间较新的用户
      const [rows] = await pool.execute(`
        SELECT DISTINCT
          u.id,
          u.phone,
          u.nickname,
          u.avatar_url,
          us.last_active_at,
          us.total_online_time,
          u.created_at
        FROM users u
        LEFT JOIN user_stats us ON u.id = us.user_id
        WHERE u.id != ?
          AND u.id >= 0
          AND u.phone NOT LIKE 'agent_%'
          -- 排除已经是我的好友
          AND NOT EXISTS (
            SELECT 1 FROM friends f1
            WHERE f1.user_id = ? AND f1.friend_id = u.id AND f1.status = 1
          )
          -- 排除已发送的请求
          AND NOT EXISTS (
            SELECT 1 FROM friends f2
            WHERE f2.user_id = ? AND f2.friend_id = u.id AND f2.status = 2
          )
          -- 优先推荐近期活跃的用户（7天内活跃）
          AND (us.last_active_at IS NULL OR us.last_active_at >= DATE_SUB(NOW(), INTERVAL 7 DAY))
        ORDER BY 
          us.last_active_at DESC,
          us.total_online_time DESC,
          u.created_at DESC
        LIMIT ?
      `, [userId, userId, userId, limit]);

      users = rows.map(row => ({
        id: row.id,
        phone: row.phone,
        nickname: row.nickname || row.phone || '用户',
        avatarUrl: row.avatar_url,
        lastActiveAt: row.last_active_at,
        totalOnlineTime: row.total_online_time || 0
      }));

    } else if (type === 'nearby') {
      // 附近的人：基于活跃度（近期活跃用户，类似"附近"的概念）
      const [rows] = await pool.execute(`
        SELECT DISTINCT
          u.id,
          u.phone,
          u.nickname,
          u.avatar_url,
          us.last_active_at,
          us.today_online_time,
          TIMESTAMPDIFF(HOUR, us.last_active_at, NOW()) as hours_since_active
        FROM users u
        LEFT JOIN user_stats us ON u.id = us.user_id
        WHERE u.id != ?
          AND u.id >= 0
          AND u.phone NOT LIKE 'agent_%'
          -- 排除已经是我的好友
          AND NOT EXISTS (
            SELECT 1 FROM friends f1
            WHERE f1.user_id = ? AND f1.friend_id = u.id AND f1.status = 1
          )
          -- 排除已发送的请求
          AND NOT EXISTS (
            SELECT 1 FROM friends f2
            WHERE f2.user_id = ? AND f2.friend_id = u.id AND f2.status = 2
          )
          -- 优先推荐24小时内活跃的用户
          AND (us.last_active_at IS NULL OR us.last_active_at >= DATE_SUB(NOW(), INTERVAL 24 HOUR))
        ORDER BY 
          us.last_active_at DESC,
          us.today_online_time DESC
        LIMIT ?
      `, [userId, userId, userId, limit]);

      users = rows.map(row => ({
        id: row.id,
        phone: row.phone,
        nickname: row.nickname || row.phone || '用户',
        avatarUrl: row.avatar_url,
        lastActiveAt: row.last_active_at,
        hoursSinceActive: row.hours_since_active
      }));
    }

    // 处理头像URL
    const usersWithUrls = await Promise.all(users.map(async (user) => {
      let avatarUrl = user.avatarUrl || null;
      
      if (avatarUrl) {
        if (storageService.isMinioEnabled() && !avatarUrl.startsWith('http')) {
          try {
            avatarUrl = await minioService.presignedGet(avatarUrl, 3600);
          } catch (error) {
            Logger.warn('Failed to generate presigned URL for recommended user avatar', { avatarUrl, error: error.message });
            avatarUrl = null;
          }
        } else if (!avatarUrl.startsWith('http')) {
          const rel = avatarUrl.startsWith('/') ? avatarUrl.slice(1) : avatarUrl;
          if (rel.startsWith('avatars/')) {
            const localPath = path.join(process.cwd(), rel);
            avatarUrl = fs.existsSync(localPath) ? `/${rel}` : null;
          } else {
            avatarUrl = `/${rel}`;
          }
        }
      }
      
      return {
        ...user,
        avatarUrl
      };
    }));

    res.json({
      success: true,
      users: usersWithUrls,
      type,
      count: usersWithUrls.length
    });
  } catch (error) {
    Logger.error('Get recommended users error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '获取推荐用户失败'));
  }
});

// ============================
// 亲密度评分（用户 ↔ 智能体）
// ============================
router.get('/intimacy/:agentId', requireAuth, async (req, res) => {
  try {
    const userId = req.user.id;
    const agentId = parseInt(req.params.agentId, 10);
    if (!agentId || isNaN(agentId)) {
      return res.status(400).json({ success: false, error: '无效的 agentId' });
    }
    const { getRelationshipScore } = require('../services/relationship-score');
    const result = await getRelationshipScore(userId, agentId);
    res.json({ success: true, ...result });
  } catch (error) {
    Logger.error('Get intimacy score error', { error: error.message });
    res.status(500).json({ success: false, error: '获取亲密度失败' });
  }
});

// ============================
// 密友订阅（扣心意 = 积分，记录订阅）
// ============================
router.post('/close-friend/subscribe', requireAuth, async (req, res) => {
  try {
    const userId = req.user.id;
    const { agentId, months, hearts, subscriptionType } = req.body;
    const aid = parseInt(agentId, 10);
    const mon = parseInt(months, 10);
    const hrt = parseInt(hearts, 10);
    if (!aid || isNaN(aid) || aid <= 0) return res.status(400).json({ success: false, error: '无效的智能体' });
    if (![1, 3, 12].includes(mon)) return res.status(400).json({ success: false, error: '无效的时长' });
    const PRICE_MAP = {
      'continuous-1': 8, 'continuous-3': 15, 'continuous-12': 48,
      'once-1': 10, 'once-3': 20, 'once-12': 60
    };
    const st = subscriptionType === 'continuous' ? 'continuous' : 'once';
    const expectedHearts = PRICE_MAP[st + '-' + mon];
    if (!expectedHearts || hrt !== expectedHearts) {
      return res.status(400).json({ success: false, error: '心意值不匹配，请刷新后重试' });
    }
    const pointsToDeduct = hrt * 100;
    const { getPointsBalance, deductPoints } = require('../models/points');
    const balance = await getPointsBalance(userId);
    if (balance < pointsToDeduct) {
      return res.status(400).json({ success: false, error: '心意不足（需 ' + hrt + ' 心意，当前约 ' + Math.floor(balance / 100) + ' 心意），请先充值' });
    }

    const pool = getPool();
    await pool.execute(`
      CREATE TABLE IF NOT EXISTS close_friend_subscriptions (
        id INT AUTO_INCREMENT PRIMARY KEY,
        user_id INT NOT NULL,
        agent_id INT NOT NULL,
        subscription_type VARCHAR(20) NOT NULL DEFAULT 'once',
        months INT NOT NULL DEFAULT 1,
        hearts INT NOT NULL DEFAULT 0,
        points_deducted INT NOT NULL DEFAULT 0,
        starts_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        expires_at DATETIME NOT NULL,
        status TINYINT NOT NULL DEFAULT 1,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        INDEX idx_user_agent (user_id, agent_id),
        INDEX idx_expires (expires_at)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
    `);

    const now = new Date();
    const expiresAt = new Date(now);
    expiresAt.setMonth(expiresAt.getMonth() + mon);

    const [existing] = await pool.execute(
      'SELECT id, expires_at FROM close_friend_subscriptions WHERE user_id = ? AND agent_id = ? AND status = 1 AND expires_at > NOW() ORDER BY expires_at DESC LIMIT 1',
      [userId, aid]
    );
    let newExpiresAt = expiresAt;
    if (existing.length > 0) {
      const oldExpires = new Date(existing[0].expires_at);
      if (oldExpires > now) {
        newExpiresAt = new Date(oldExpires);
        newExpiresAt.setMonth(newExpiresAt.getMonth() + mon);
      }
    }

    const { getAgentById } = require('../models/ai-agents');
    const agent = await getAgentById(aid);
    const agentName = agent ? (agent.agent_name || '智能体#' + aid) : '智能体#' + aid;
    const typeLabel = st === 'continuous' ? '连续' : '';
    const desc = '密友订阅：' + agentName + '（' + typeLabel + mon + '个月，' + hrt + ' 心意）';

    await deductPoints(userId, pointsToDeduct, 'close_friend_subscribe', desc, aid);

    await pool.execute(
      'INSERT INTO close_friend_subscriptions (user_id, agent_id, subscription_type, months, hearts, points_deducted, starts_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, NOW(), ?)',
      [userId, aid, st, mon, hrt, pointsToDeduct, newExpiresAt]
    );

    // 以智能体口吻生成感谢消息：把「订阅了密友」告诉大模型，让智能体回复一句感谢并写入聊天
    const agentUserId = -aid;
    const { sendMessage } = require('../models/message');
    const fallbackThank = agent && agent.agent_name
      ? `谢谢你的心意～成为我的密友后，我会更用心回复你，语音和照片也会对你开放哦。${agent.agent_name}会一直陪着你的～`
      : '谢谢你的心意～成为我的密友后，我会更用心回复你，语音和照片也会对你开放哦～';
    let thankYouMessage = fallbackThank;
    try {
      const subDesc = (st === 'continuous' ? '连续' : '') + mon + '个月';
      const systemPrompt = (agent && agent.system_prompt ? agent.system_prompt : `你是${agentName}。`) +
        '\n\n[当前任务] 用户刚刚成为了你的密友（订阅了' + subDesc + '）。请用你的口吻回复一句简短的感谢（1-3句话）。只输出给用户看的回复，不要输出思考过程、标签或解释。';
      const userPrompt = '用户刚刚成为了你的密友（订阅了' + subDesc + '）。请用你的口吻回复一句简短的感谢。';
      let providers = await (require('../models/llm-config').getAllEnabledLLMProviders)();
      if (agent && agent.llm_provider_key) {
        const { getLLMProviderConfig } = require('../models/llm-config');
        const agentProvider = await getLLMProviderConfig(agent.llm_provider_key);
        if (agentProvider && agentProvider.enabled) {
          providers = [agentProvider, ...providers.filter(p => p.providerKey !== agent.llm_provider_key)];
        }
      } else {
        const { getDefaultChatProvider } = require('../models/llm-config');
        const defaultProvider = await getDefaultChatProvider();
        if (defaultProvider) {
          providers = [defaultProvider, ...providers.filter(p => p.providerKey !== defaultProvider.providerKey)];
        }
      }
      if (providers.length > 0) {
        const { callLLMAPI } = require('./admin');
        const { stripThinkTags, parseAndStripMemoryTags } = require('../services/agent-prompt-builder');
        const llmRes = await Promise.race([
          callLLMAPI({
            provider: providers[0],
            messages: [
              { role: 'system', content: systemPrompt },
              { role: 'user', content: userPrompt }
            ],
            referenceImageUrl: null,
            referenceImageUrls: null,
            selfImageUrls: null,
            tools: null
          }),
          new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), 10000))
        ]);
        if (llmRes && llmRes.success && (llmRes.content || llmRes.optimizedPrompt)) {
          const raw = (llmRes.content || llmRes.optimizedPrompt || '').trim();
          const parsed = parseAndStripMemoryTags(stripThinkTags(raw));
          const text = (parsed && parsed.cleanText) ? parsed.cleanText.trim() : raw.trim();
          if (text && text.length > 0 && text.length < 500) thankYouMessage = text;
        }
      }
    } catch (llmErr) {
      Logger.warn('密友感谢语LLM生成失败，使用默认文案', { userId, agentId: aid, error: llmErr && llmErr.message });
    }
    try {
      await sendMessage(agentUserId, userId, thankYouMessage, 1);
    } catch (msgErr) {
      Logger.warn('密友订阅感谢消息写入失败，不影响订阅结果', { userId, agentId: aid, error: msgErr.message });
    }

    Logger.operation('CLOSE_FRIEND_SUBSCRIBED', userId, { agentId: aid, months: mon, hearts: hrt, type: st, expiresAt: newExpiresAt.toISOString() });
    res.json({ success: true, message: '密友订阅成功', expiresAt: newExpiresAt.toISOString().substring(0, 10), thankYouMessage: thankYouMessage || undefined });
  } catch (error) {
    Logger.error('Close friend subscribe error', { error: error.message });
    if (error.message === 'Insufficient points') {
      return res.status(400).json({ success: false, error: '积分不足，请先充值' });
    }
    res.status(500).json({ success: false, error: error.message || '订阅失败' });
  }
});

// 查询密友状态
router.get('/close-friend/status/:agentId', requireAuth, async (req, res) => {
  try {
    const userId = req.user.id;
    const agentId = parseInt(req.params.agentId, 10);
    if (!agentId || isNaN(agentId)) return res.json({ success: true, isCloseFriend: false });
    const pool = getPool();
    try {
      const [rows] = await pool.execute(
        'SELECT expires_at, subscription_type FROM close_friend_subscriptions WHERE user_id = ? AND agent_id = ? AND status = 1 AND expires_at > NOW() ORDER BY expires_at DESC LIMIT 1',
        [userId, agentId]
      );
      if (rows.length > 0) {
        return res.json({ success: true, isCloseFriend: true, expiresAt: rows[0].expires_at, subscriptionType: rows[0].subscription_type });
      }
    } catch (e) {
      if (e.code !== 'ER_NO_SUCH_TABLE') throw e;
    }
    res.json({ success: true, isCloseFriend: false });
  } catch (error) {
    Logger.error('Get close friend status error', { error: error.message });
    res.json({ success: true, isCloseFriend: false });
  }
});

module.exports = router;
