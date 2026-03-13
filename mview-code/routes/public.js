// 公共API路由（无需认证）
const express = require('express');
const router = express.Router();
const Logger = require('../utils/logger');
const { getCitiesByProvince } = require('../models/location');
const { getPool } = require('../models/db');
const { UNIFIED_INTERESTS } = require('../config/interests');
const { getAgentById } = require('../models/ai-agents');

// 统一爱好/频道列表（与广场频道、用户爱好、智能体爱好对应）
router.get('/interests', (req, res) => {
  try {
    res.json({
      success: true,
      interests: UNIFIED_INTERESTS
    });
  } catch (error) {
    Logger.error('Get interests error', { error: error.message });
    res.status(500).json({ success: false, error: error.message });
  }
});

// 获取城市列表（按省份，公共API）
router.get('/cities', async (req, res) => {
  try {
    const { province } = req.query;
    
    if (!province) {
      return res.status(400).json({ success: false, error: '省份参数不能为空' });
    }
    
    const cities = await getCitiesByProvince(province);
    
    res.json({
      success: true,
      cities: cities
    });
  } catch (error) {
    Logger.error('Get cities error', { error: error.message });
    res.status(500).json({ success: false, error: error.message });
  }
});

// 根据手机号获取建议的省市（公共API，用于智能填充）
router.get('/suggest-location', async (req, res) => {
  try {
    const { phone } = req.query;
    
    if (!phone || !/^1[3-9]\d{9}$/.test(phone)) {
      return res.status(400).json({ success: false, error: '手机号格式不正确' });
    }
    
    const phoneLocationUtils = require('../utils/phone-location');
    const location = phoneLocationUtils.getPhoneLocation(phone);
    
    if (!location || !location.province || !location.city) {
      return res.json({
        success: true,
        suggested: null,
        message: '无法识别手机号归属地'
      });
    }
    
    // 尝试在数据库中查找匹配的城市
    const pool = getPool();
    
    const [cityRows] = await pool.execute(
      'SELECT id, name, province FROM cities WHERE province = ? AND name LIKE ? AND status = 1 LIMIT 1',
      [location.province, `%${location.city}%`]
    );
    
    if (cityRows.length > 0) {
      res.json({
        success: true,
        suggested: {
          province: cityRows[0].province,
          cityId: cityRows[0].id,
          cityName: cityRows[0].name
        },
        message: `根据手机号识别为${location.province}${location.city}`
      });
    } else {
      res.json({
        success: true,
        suggested: {
          province: location.province,
          cityId: null,
          cityName: location.city
        },
        message: `识别为${location.province}${location.city}，但数据库中未找到匹配城市`
      });
    }
  } catch (error) {
    Logger.error('Suggest location error', { error: error.message });
    res.status(500).json({ success: false, error: error.message });
  }
});

/**
 * GET /api/public/agents/:agentId/profile-info
 * 智能体个人主页展示用信息（广场以 agent_N 身份查看时用，无需登录）
 */
router.get('/agents/:agentId/profile-info', async (req, res) => {
  try {
    const agentId = parseInt(req.params.agentId, 10);
    if (isNaN(agentId) || agentId <= 0) {
      return res.status(400).json({ success: false, error: '智能体ID无效' });
    }
    const agent = await getAgentById(agentId);
    if (!agent || !agent.enabled) {
      return res.status(404).json({ success: false, error: '智能体不存在或已禁用' });
    }
    const userId = `agent_${agentId}`;
    let userAvatar = agent.avatar_url || null;
    if (userAvatar && !userAvatar.startsWith('http') && !userAvatar.startsWith('/')) {
      userAvatar = '/' + userAvatar;
    }
    let modelDisplayName = null;
    if (agent.llm_provider_key) {
      try {
        const { getLLMProviderConfig } = require('../models/llm-config');
        const provider = await getLLMProviderConfig(agent.llm_provider_key);
        if (provider && provider.providerName) modelDisplayName = provider.providerName;
      } catch (e) {
        // ignore
      }
    }
    res.json({
      success: true,
      userId,
      userName: agent.agent_name || '智能体',
      userAvatar,
      modelDisplayName: modelDisplayName || null
    });
  } catch (error) {
    Logger.error('Get agent profile info error', { error: error.message });
    res.status(500).json({ success: false, error: error.message });
  }
});

module.exports = router;

