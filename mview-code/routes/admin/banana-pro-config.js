/**
 * 管理后台：BananaPro API 配置管理（获取/列表/更新/创建）
 */
const express = require('express');
const router = express.Router();
const { requireAuth, requireAdmin, optionalAuth } = require('../../middleware/auth');
const Logger = require('../../utils/logger');
const { getCurrentUserId } = require('../../utils/request-context');
const { getApiConfig, getAllApiConfigs, updateApiConfig, createApiConfig } = require('../../models/banana-pro-config');

// 获取 BananaPro API 配置（公开接口，供 BananaPro 前端使用）
router.get('/banana-pro/config/:configKey', optionalAuth, async (req, res) => {
  try {
    const { configKey } = req.params;
    const config = await getApiConfig(configKey);
    if (!config) {
      return res.status(404).json({
        success: false,
        error: '配置不存在或已禁用'
      });
    }
    const result = {
      apiKey: config.apiKey,
      apiKeys: config.apiKeys,
      baseUrl: config.baseUrl,
      baseUrls: config.baseUrls
    };
    res.json({ success: true, config: result });
  } catch (error) {
    Logger.error('获取BananaPro API配置失败:', error);
    res.status(500).json({ success: false, error: '获取配置失败' });
  }
});

// 获取所有 BananaPro API 配置（管理员）
router.get('/banana-pro/configs', requireAuth, requireAdmin, async (req, res) => {
  try {
    const configs = await getAllApiConfigs();
    res.json({ success: true, configs });
  } catch (error) {
    Logger.error('获取所有BananaPro API配置失败:', error);
    res.status(500).json({ success: false, error: '获取配置列表失败' });
  }
});

// 更新 BananaPro API 配置（管理员）
router.put('/banana-pro/config/:configKey', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { configKey } = req.params;
    const configData = req.body;
    const userId = await getCurrentUserId(req);
    if (configData.configName && typeof configData.configName !== 'string') {
      return res.status(400).json({ success: false, error: '配置名称必须是字符串' });
    }
    if (configData.apiKeys && !Array.isArray(configData.apiKeys)) {
      return res.status(400).json({ success: false, error: 'API密钥数组格式错误' });
    }
    if (configData.baseUrls && !Array.isArray(configData.baseUrls)) {
      return res.status(400).json({ success: false, error: 'API端点数组格式错误' });
    }
    const success = await updateApiConfig(configKey, configData, userId);
    if (!success) {
      return res.status(404).json({ success: false, error: '配置不存在或更新失败' });
    }
    res.json({ success: true, message: '配置更新成功' });
  } catch (error) {
    Logger.error('更新BananaPro API配置失败:', error);
    res.status(500).json({ success: false, error: '更新配置失败' });
  }
});

// 创建 BananaPro API 配置（管理员）
router.post('/banana-pro/config', requireAuth, requireAdmin, async (req, res) => {
  try {
    const configData = req.body;
    const userId = await getCurrentUserId(req);
    if (!configData.configKey || !configData.configName) {
      return res.status(400).json({ success: false, error: '配置键和配置名称不能为空' });
    }
    if (!configData.apiKey && !configData.apiKeys) {
      return res.status(400).json({ success: false, error: '至少需要配置一个API密钥' });
    }
    if (!configData.baseUrl && !configData.baseUrls) {
      return res.status(400).json({ success: false, error: '至少需要配置一个API端点' });
    }
    try {
      await createApiConfig(configData, userId);
      res.json({ success: true, message: '配置创建成功' });
    } catch (error) {
      if (error.code === 'ER_DUP_ENTRY') {
        return res.status(409).json({ success: false, error: '配置键已存在' });
      }
      throw error;
    }
  } catch (error) {
    Logger.error('创建BananaPro API配置失败:', error);
    res.status(500).json({
      success: false,
      error: error.message || '创建配置失败',
      details: error.code || 'UNKNOWN_ERROR'
    });
  }
});

module.exports = router;
