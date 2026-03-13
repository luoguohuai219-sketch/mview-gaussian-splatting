/**
 * 智能体好友管理路由
 * 专门处理智能体作为好友的管理，与普通好友分开
 */

const express = require('express');
const router = express.Router();
const { requireAuth } = require('../middleware/auth');
const { createError, ERROR_CODES } = require('../utils/error-handler');
const Logger = require('../utils/logger');
const {
  listAgentFriendsByUser,
  addAgentAsFriend,
  removeAgentFriend,
  isAgentFriend
} = require('../models/agent-friend');
const { getLLMProviderConfigByKey } = require('../models/llm-config');
const { getAgentLocation } = require('../models/ai-agent-location');
const storageService = require('../services/storage.service');
const minioService = require('../services/minio.service');

// 获取智能体好友列表（含按 AI 模型分类所需的 llm_provider_key / llm_provider_name）
router.get('/', requireAuth, async (req, res) => {
  try {
    const userId = req.user.id;
    const agentFriends = await listAgentFriendsByUser(userId);
    
    // 处理头像URL、地区（供智能体发布动态时作为默认地点），并带上 llm_provider_key
    const friendsWithUrls = await Promise.all(agentFriends.map(async (friend) => {
      let avatarUrl = friend.avatar_url || null;
      
      if (avatarUrl) {
        if (storageService.isMinioEnabled() && !avatarUrl.startsWith('http')) {
          try {
            avatarUrl = await minioService.presignedGet(avatarUrl, 3600);
          } catch (error) {
            Logger.warn('Failed to generate presigned URL for agent friend avatar', { avatarUrl, error: error.message });
            avatarUrl = null;
          }
        } else if (!avatarUrl.startsWith('http') && !avatarUrl.startsWith('/')) {
          avatarUrl = `/${avatarUrl}`;
        }
      }
      
      const llmKey = friend.agentInfo?.llm_provider_key || null;
      let locationDisplay = null;
      try {
        const loc = await getAgentLocation(friend.agentId);
        if (loc) {
          const parts = [loc.continent_name, loc.country_name, loc.city_name, loc.region_name, loc.district_name].filter(Boolean);
          locationDisplay = parts.length ? parts.join(' ') : null;
        }
      } catch (e) {
        // 地区表可能不存在，忽略
      }
      return {
        id: friend.friend_id,
        phone: friend.phone,
        nickname: friend.agentInfo?.agent_name || friend.nickname || '智能体',
        avatarUrl,
        createdAt: friend.created_at,
        isAgent: true,
        agentId: friend.agentId,
        llm_provider_key: llmKey,
        agentInfo: friend.agentInfo ? {
          agent_key: friend.agentInfo.agent_key,
          agent_name: friend.agentInfo.agent_name,
          description: friend.agentInfo.description,
          behavior_mode: friend.agentInfo.behavior_mode,
          personality: friend.agentInfo.personality,
          llm_provider_key: llmKey
        } : null,
        locationDisplay
      };
    }));
    
    // 批量解析模型显示名，便于前端按「使用的 AI 模型」分类展示
    const providerKeys = [...new Set(friendsWithUrls.map(f => f.llm_provider_key).filter(Boolean))];
    const keyToName = {};
    await Promise.all(providerKeys.map(async (key) => {
      try {
        const config = await getLLMProviderConfigByKey(key);
        keyToName[key] = config?.providerName || key;
      } catch (e) {
        keyToName[key] = key;
      }
    }));
    friendsWithUrls.forEach((f) => {
      f.llm_provider_name = f.llm_provider_key ? (keyToName[f.llm_provider_key] || f.llm_provider_key) : '未设置模型';
    });
    
    res.json({
      success: true,
      friends: friendsWithUrls,
      count: friendsWithUrls.length
    });
  } catch (error) {
    Logger.error('Get agent friends error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '获取智能体好友列表失败'));
  }
});

// 添加智能体为好友
router.post('/', requireAuth, async (req, res) => {
  try {
    const userId = req.user.id;
    const { agent_id } = req.body;
    
    if (!agent_id) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '智能体ID不能为空'));
    }
    
    const agentId = parseInt(agent_id);
    if (isNaN(agentId)) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '智能体ID格式不正确'));
    }
    
    try {
      const friend = await addAgentAsFriend(userId, agentId);
      
      Logger.operation('AGENT_FRIEND_ADD', userId, { agentId: agentId, friendId: friend.id });
      
      res.json({
        success: true,
        message: '智能体已添加为好友',
        friend: friend
      });
    } catch (error) {
      if (error.message === '该智能体已经是您的好友') {
        return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, error.message));
      }
      throw error;
    }
  } catch (error) {
    Logger.error('Add agent friend error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '添加智能体好友失败: ' + error.message));
  }
});

// 移除智能体好友
router.delete('/:agentId', requireAuth, async (req, res) => {
  try {
    const userId = req.user.id;
    const agentId = parseInt(req.params.agentId);
    
    if (isNaN(agentId)) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '智能体ID格式不正确'));
    }
    
    await removeAgentFriend(userId, agentId);
    
    Logger.operation('AGENT_FRIEND_REMOVE', userId, { agentId: agentId });
    
    res.json({
      success: true,
      message: '智能体好友已移除'
    });
  } catch (error) {
    Logger.error('Remove agent friend error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '移除智能体好友失败'));
  }
});

// 检查智能体是否已经是好友
router.get('/check/:agentId', requireAuth, async (req, res) => {
  try {
    const userId = req.user.id;
    const agentId = parseInt(req.params.agentId);
    
    if (isNaN(agentId)) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '智能体ID格式不正确'));
    }
    
    const isFriend = await isAgentFriend(userId, agentId);
    
    res.json({
      success: true,
      isFriend: isFriend
    });
  } catch (error) {
    Logger.error('Check agent friend error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '检查智能体好友状态失败'));
  }
});

module.exports = router;
