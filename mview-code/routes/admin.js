// 管理后台相关路由
const express = require('express');
const router = express.Router();
const multer = require('multer');
const path = require('path');
const fs = require('fs');

// 依赖注入
const { requireAuth, requireAdmin, optionalAuth } = require('../middleware/auth');
const { createError, ERROR_CODES } = require('../utils/error-handler');
const Logger = require('../utils/logger');
const { moderateContent } = require('../middleware/content-moderation');
const { getPool } = require('../models/db');
const { getUserList, getSystemStatistics, getUserDetail } = require('../models/admin');
const { getProvinceList, getCitiesByProvince, getCityList, getOutletList, getOutletById, createOutlet, updateOutlet, suggestOutletCode, getOutletDistribution, getOutletStatistics, getCityStatistics, filterUserQueryByAdminLevel } = require('../models/location');
const { getAssetById, existsByName, createAsset, updateAssetProcessing } = require('../models/asset');
const { listCaseAssets, addCaseAsset, removeCaseAsset, updateCaseAssetOrder } = require('../models/case-asset');
const { getOrderByNo } = require('../models/order');
const { findById, isSystemServiceUser } = require('../models/user');
const { getChatHistory } = require('../models/message');
const { createBackgroundModel, listBackgroundModels, getBackgroundModelById, updateBackgroundModel, deleteBackgroundModel, getBackgroundModelCategories, upsertCategory, deleteCategory, updateCategoryVisibility, renameCategory, reorderCategories } = require('../models/background-model');
const { getErrors, getErrorById, resolveError, getErrorStats, deleteError } = require('../models/frontend-error');
const { getApiConfig, getAllApiConfigs, updateApiConfig, createApiConfig } = require('../models/banana-pro-config');
const { 
  getLLMProviderConfig, 
  getLLMProviderConfigByKey,
  getAllLLMProviders, 
  getAllEnabledLLMProviders,
  updateLLMProviderConfig, 
  createLLMProviderConfig,
  getBestAvailableLLMProvider,
  getDefaultChatProvider,
  getDefaultChatProviderKey,
  setDefaultChatProviderKey
} = require('../models/llm-config');
const {
  getAllModelDefinitions,
  getModelDefinition,
  createModelDefinition,
  updateModelDefinition,
  deleteModelDefinition,
  getModelsByVendor
} = require('../models/ai-model-definition');
const {
  getModelProviders,
  getProviderModels,
  addModelProvider,
  updateModelProvider,
  removeModelProvider,
  getBestAvailableProvider
} = require('../models/ai-model-api-mapping');
const { getTtsProviderConfig } = require('../models/tts-provider-config');
const otherServiceApiConfig = require('../models/other-service-api-config');
const {
  getAllFunctionConfigs,
  getFunctionConfig,
  getFunctionModels,
  addFunctionModel,
  updateFunctionModel,
  removeFunctionModel,
  getBestAvailableModel
} = require('../models/ai-function-config');
const { listMemoriesForAdmin, getMemoryCountsByAgentAndUsers } = require('../models/agent-user-memories');
const { 
  createTemplate, 
  getTemplates, 
  getTemplateById, 
  getTemplateByShareCode,
  updateTemplate, 
  deleteTemplate,
  recordTemplateUsage,
  toggleTemplateLike,
  isTemplateLikedByUser,
  getTemplateStats,
  toggleTemplateFavorite,
  isTemplateFavoritedByUser
} = require('../models/banana-pro-template');
const { sanitizeFilename } = require('../utils/validator');
const storageService = require('../services/storage.service');
const minioService = require('../services/minio.service');
const userCacheService = require('../services/user-cache.service');
const archiver = require('archiver');
const XLSX = require('xlsx');

// 处理状态和来源常量
const PROCESSING_STATUS = Object.freeze({
  PENDING: 'pending',
  PROCESSING: 'processing',
  COMPLETED: 'completed',
  FAILED: 'failed',
  CANCELLED: 'cancelled'
});

const PROCESSING_SOURCE = Object.freeze({
  USER_DIRECT: 'user_direct',
  USER_PENDING: 'user_pending',
  ADMIN_PROCESSED: 'admin_processed',
  SYSTEM_AUTO: 'system_auto'
});

const ALLOWED_PROCESSING_STATUS = new Set(Object.values(PROCESSING_STATUS));
const ALLOWED_PROCESSING_SOURCE = new Set(Object.values(PROCESSING_SOURCE));

function sanitizeProcessingValue(value, allowed, defaultValue) {
  if (!value || typeof value !== 'string') return defaultValue;
  const trimmed = value.trim().toLowerCase();
  return allowed.has(trimmed) ? trimmed : defaultValue;
}

function sanitizeProcessingNotes(notes) {
  if (!notes || typeof notes !== 'string') return null;
  const trimmed = notes.trim();
  return trimmed.length > 0 && trimmed.length <= 1000 ? trimmed : null;
}

// 缓存函数（从 app.js 导入）
// 缓存相关函数（从独立模块导入，避免循环依赖）
const { getCache, setCache, clearCache } = require('../utils/cache');
const nanoBananaPromptGuide = require('../config/nano-banana-prompt-guide');

// 获取当前用户ID
async function getCurrentUserId(req) {
  if (req.user && req.user.id) {
    return req.user.id;
  }
  return null;
}

// Multer 配置用于文件上传
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 100 * 1024 * 1024 }, // 100MB
  fileFilter: (req, file, cb) => {
    // 允许所有文件类型（管理员上传）
    cb(null, true);
  }
});

// ==================== 管理后台 API ====================

// 管理端：检查文件一致性
router.get('/consistency/check', requireAuth, requireAdmin, async (req, res) => {
  try {
    const fileConsistencyService = require('../services/file-consistency.service');
    const result = await fileConsistencyService.checkFileConsistency({ limit: 1000 });
    
    res.json({
      success: true,
      ...result,
      summary: {
        totalIssues: result.missingInMinio.length + result.missingInDb.length + result.sizeMismatch.length,
        missingInMinio: result.missingInMinio.length,
        missingInDb: result.missingInDb.length,
        sizeMismatch: result.sizeMismatch.length
      }
    });
  } catch (error) {
    Logger.error('Admin consistency check error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '检查文件一致性失败'));
  }
});

// 管理端：修复文件一致性问题
router.post('/consistency/fix', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { fixMissingInDb = false, fixMissingInMinio = false } = req.body;
    const fileConsistencyService = require('../services/file-consistency.service');
    const result = await fileConsistencyService.fixFileConsistency({
      fixMissingInDb,
      fixMissingInMinio
    });
    
    res.json({
      success: true,
      ...result
    });
  } catch (error) {
    Logger.error('Admin consistency fix error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '修复文件一致性问题失败'));
  }
});

// 管理端：订单补偿
router.post('/orders/compensate', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { orderNo } = req.body;
    const orderCompensationService = require('../services/order-compensation.service');
    
    if (orderNo) {
      // 单个订单补偿
      const result = await orderCompensationService.compensateOrder(orderNo);
      res.json({
        success: true,
        ...result
      });
    } else {
      // 批量补偿
      const result = await orderCompensationService.batchCompensateOrders({ limit: 100 });
      res.json({
        success: true,
        ...result
      });
    }
  } catch (error) {
    Logger.error('Admin order compensate error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '订单补偿失败'));
  }
});

// 管理端：同步MinIO和数据库
router.post('/sync', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { existsByOssKeys, createAsset, listAllOssKeys, deleteByIds, batchUpdateLocalMissing } = require('../models/asset');
    const { sanitizeFilename } = require('../utils/validator');
    const userId = await getCurrentUserId(req);
    const objects = await minioService.listAll('');
    const minioKeys = Array.from(new Set(objects.filter(o => o && o.name && !o.prefix).map(o => o.name)));

    // 批量检查哪些ossKey已存在（优化：一次查询代替N次查询）
    const existingMap = await existsByOssKeys(minioKeys);

    // 增量补录：批量插入新记录（优化：批量插入代替循环插入）
    const detectType = (name) => {
      const n = name.toLowerCase();
      if (n.endsWith('.mview')) return 'mview';
      if (n.endsWith('.ply')) return 'ply';
      if (n.match(/\.(jpg|jpeg|png|webp|gif)$/)) return 'image';
      if (n.match(/\.(mp4|webm|mov|m4v)$/)) return 'video';
      if (n.match(/\.(mp3|wav|ogg|m4a|aac)$/)) return 'audio';
      return 'file';
    };

    const newAssets = [];
    for (const ossKey of minioKeys) {
      if (existingMap.has(ossKey)) continue; // 已存在，跳过
      
      // 跳过 .keep 占位符文件（不添加到数据库）
      if (ossKey.endsWith('/.keep')) continue;
      
      // 跳过缩略图文件（thumbnails/ 前缀下的文件不应该作为独立资产显示）
      if (ossKey.startsWith('thumbnails/')) continue;
      
      // 从ossKey提取文件名，处理时间戳前缀
      // 格式：uploads/{timestamp}-{filename} 或 uploads/{folder}/{timestamp}-{filename}
      let namePart = ossKey.split('/').pop(); // 获取最后一部分
      
      // 如果文件名是 .keep，也跳过
      if (namePart === '.keep') continue;
      
      // 如果是格式 uploads/{timestamp}-{filename}，去掉时间戳前缀
      // 匹配模式：{数字}-{文件名}
      const timestampPattern = /^\d+-(.+)$/;
      if (timestampPattern.test(namePart)) {
        namePart = namePart.replace(timestampPattern, '$1'); // 只保留文件名部分
      }
      
      // 清理文件名，确保与前端上传一致
      const sanitizedName = sanitizeFilename(namePart);
      
      // 获取文件大小（如果可用）
      let fileSize = 0;
      try {
        const obj = objects.find(o => o.name === ossKey);
        if (obj && obj.size) {
          fileSize = obj.size;
        }
      } catch (err) {
        // 忽略获取大小失败的情况
      }
      
      newAssets.push({
        userId,
        name: sanitizedName, // 使用清理后的文件名，与前端上传保持一致
        type: detectType(sanitizedName),
        size: fileSize,
        ossKey,
        thumbnailUrl: null
      });
    }

    // 批量插入新资产（优化：使用事务批量插入）
    let created = 0;
    if (newAssets.length > 0) {
      const pool = getPool();
      const connection = await pool.getConnection();
      try {
        await connection.beginTransaction();
        for (const asset of newAssets) {
          await createAsset(asset);
          created++;
        }
        await connection.commit();
      } catch (error) {
        await connection.rollback();
        throw error;
      } finally {
        connection.release();
      }
    }

    // 失效清理（DB 有但 MinIO 无）
    const dbRows = await listAllOssKeys();
    const minioKeySet = new Set(minioKeys);
    const toDeleteIds = dbRows.filter(r => !minioKeySet.has(r.ossKey)).map(r => r.id);
    
    // 在删除 asset 之前，先删除相关的分享记录（避免外键约束错误）
    if (toDeleteIds.length > 0) {
      const pool = getPool();
      try {
        const placeholders = toDeleteIds.map(() => '?').join(',');
        await pool.execute(`DELETE FROM shares WHERE asset_id IN (${placeholders})`, toDeleteIds);
        await pool.execute(`DELETE FROM friend_shares WHERE asset_id IN (${placeholders})`, toDeleteIds);
        Logger.info('Admin sync - Deleted shares for assets', { assetIds: toDeleteIds, count: toDeleteIds.length });
      } catch (shareDeleteError) {
        Logger.warn('Admin sync - Failed to delete shares', { 
          error: shareDeleteError.message,
          assetIds: toDeleteIds 
        });
      }
    }
    
    const removed = await deleteByIds(toDeleteIds);

    // 标记本地缺失：批量处理（优化：先收集所有更新，再批量执行）
    const filesRoot = path.join(__dirname, '..', 'files');
    // 预先构建本地文件映射（只遍历一次文件系统）
    const localFilesMap = new Map();
    if (fs.existsSync(filesRoot)) {
      function scanLocalFiles(dir) {
        try {
          if (!fs.existsSync(dir)) return;
          const entries = fs.readdirSync(dir, { withFileTypes: true });
          for (const ent of entries) {
            const fullPath = path.join(dir, ent.name);
            if (ent.isDirectory()) {
              scanLocalFiles(fullPath);
            } else if (ent.isFile()) {
              localFilesMap.set(ent.name, true);
            }
          }
        } catch (_) {}
      }
      scanLocalFiles(filesRoot);
    }

    // 批量更新local_missing状态
    const updates = dbRows.map(row => ({
      id: row.id,
      localMissing: localFilesMap.has(row.ossKey ? path.basename(row.ossKey) : row.name) ? 0 : 1
    }));
    await batchUpdateLocalMissing(updates);

    res.json({ success: true, created, removed, scanned: minioKeys.length, updated: updates.length });
  } catch (e) {
    Logger.error('Admin sync error', { error: e.message, stack: e.stack });
    res.status(500).json({ error: '同步失败' });
  }
});

// ==================== 其它服务API管理（天气等） ====================
// 注：放在子路由之前注册，避免被其它路由覆盖
router.get('/other-services-api', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { serviceType } = req.query;
    const list = await otherServiceApiConfig.getAll(serviceType ? { serviceType } : {});
    res.json({ success: true, list });
  } catch (error) {
    Logger.error('获取其它服务API配置失败:', error);
    res.status(500).json({ success: false, error: '获取配置失败' });
  }
});
router.put('/other-services-api/:id', requireAuth, requireAdmin, async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (isNaN(id)) {
      return res.status(400).json({ success: false, error: '无效的 id' });
    }
    const body = req.body || {};
    if (typeof body !== 'object') {
      return res.status(400).json({ success: false, error: '请求体格式错误' });
    }
    const updated = await otherServiceApiConfig.updateById(id, body);
    if (!updated) {
      return res.status(404).json({ success: false, error: '配置不存在' });
    }
    res.json({ success: true, config: updated });
  } catch (error) {
    Logger.error('更新其它服务API配置失败:', error);
    res.status(500).json({ success: false, error: '更新配置失败' });
  }
});

// 子路由：用户管理（列表、导出、详情、资产、好友、更新、删除、批量操作）
router.use('/', require('./admin/users'));

// 子路由：用户文件管理（列表、下载、删除/回收站、管理员上传）
router.use('/', require('./admin/user-files'));

// ==================== 多模型对比试聊（提前注册，避免被带参路由抢占） ====================
router.get('/model-compare/options', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { getAllModelDefinitions } = require('../models/ai-model-definition');
    const { getBestAvailableProvider } = require('../models/ai-model-api-mapping');
    const models = await getAllModelDefinitions({ enabled: true });
    const options = [];
    for (const m of models) {
      const provider = await getBestAvailableProvider(m.model_key);
      if (provider) {
        options.push({
          model_key: m.model_key,
          model_name: m.model_name || m.model_key,
          vendor_name: m.vendor_name || m.vendor
        });
      }
    }
    res.json({ success: true, options });
  } catch (error) {
    Logger.error('获取模型对比选项失败', { error: error.message });
    res.status(500).json({ success: false, error: error.message });
  }
});
router.get('/model-compare/agent-options', requireAuth, requireAdmin, async (req, res) => {
  try {
    const pool = getPool();
    const [rows] = await pool.execute(
      `SELECT id, agent_name, agent_key, avatar_url FROM ai_agents WHERE enabled = 1 ORDER BY priority ASC, id ASC LIMIT 200`
    );
    const options = (rows || []).map(r => ({
      id: r.id,
      agent_name: r.agent_name || ('智能体#' + r.id),
      agent_key: r.agent_key || '',
      avatar_url: r.avatar_url || null
    }));
    res.json({ success: true, options });
  } catch (error) {
    Logger.error('获取智能体对比选项失败', { error: error.message });
    res.status(500).json({ success: false, error: error.message });
  }
});

// POST 多模型对比（单智能体+勾选模型）必须紧跟 GET 注册，避免被带参路由抢占
const MODEL_COMPARE_THREE_KEYS = [
  { key: 'volcengine', label: '豆包 1.8' },
  { key: 'volcengine-2.0-lite', label: '豆包 2.0 Lite' },
  { key: 'volcengine-2.0-pro', label: '豆包 2.0 Pro' },
  { key: 'aliyun', label: '通义千问' }
];
router.post('/model-compare/agent-three-models', requireAuth, requireAdmin, async (req, res) => {
  const { getAgentById } = require('../models/ai-agents');
  try {
    const { agentId: rawAgentId, message, providerKeys: rawProviderKeys } = req.body;
    const agentId = parseInt(rawAgentId, 10);
    if (!message || typeof message !== 'string' || !message.trim()) {
      return res.status(400).json({ success: false, error: '请输入消息内容' });
    }
    if (!Number.isInteger(agentId) || agentId <= 0) {
      return res.status(400).json({ success: false, error: '请选择智能体' });
    }
    const allowedKeys = MODEL_COMPARE_THREE_KEYS.map(m => m.key);
    const selectedKeys = Array.isArray(rawProviderKeys) && rawProviderKeys.length > 0
      ? rawProviderKeys.filter(k => allowedKeys.includes(k))
      : allowedKeys;
    if (selectedKeys.length === 0) {
      return res.status(400).json({ success: false, error: '请至少勾选一个模型' });
    }
    const compareModels = MODEL_COMPARE_THREE_KEYS.filter(m => selectedKeys.includes(m.key));
    const agent = await getAgentById(agentId);
    const displayName = agent ? (agent.agent_name || '智能体#' + agentId) : '智能体#' + agentId;
    if (!agent || !agent.enabled) {
      return res.status(400).json({ success: false, error: agent ? '该智能体未启用' : '智能体不存在' });
    }
    let finalContent = message.trim();
    try {
      const { preprocessForAgent } = require('../services/agent-message-preprocess.service');
      let meta = {};
      try { meta = (typeof agent.metadata === 'string' ? JSON.parse(agent.metadata) : agent.metadata) || {}; } catch (_) {}
      const pre = await preprocessForAgent(finalContent, { relationshipStage: 'close_friend', sensitiveGroupOverrides: meta.sensitive_group_overrides || null });
      if (pre.blocked) {
        return res.status(400).json({ success: false, error: pre.reason || '内容违规被拦截' });
      }
      finalContent = pre.finalContent || finalContent;
    } catch (e) {
      Logger.warn('对比试聊预处理失败', { agentId, error: e.message });
    }
    const messages = [];
    let systemContent = agent.system_prompt || '';
    try {
      const { getAgentTimeAndWeatherContext } = require('../services/agent-context.service');
      const { timeBlock } = await getAgentTimeAndWeatherContext(agentId);
      if (timeBlock) systemContent += (systemContent ? '\n\n' : '') + timeBlock;
    } catch (_) {}
    if (systemContent) messages.push({ role: 'system', content: systemContent });
    messages.push({ role: 'user', content: finalContent });

    const results = await Promise.allSettled(
      compareModels.map(async ({ key, label }) => {
        const provider = await getLLMProviderConfig(key);
        if (!provider) {
          const hint = key === 'volcengine-2.0-pro' ? '（请在 AI模型管理 中配置并启用豆包 2.0 Pro，或运行 scripts/setup-doubao-2.0-pro.js）' : '';
          return { providerKey: key, modelName: label, success: false, error: '未配置或未启用' + hint };
        }
        try {
          const llmResponse = await callLLMAPI({ provider, messages, referenceImageUrl: null, referenceImageUrls: null, selfImageUrls: null, tools: null });
          if (llmResponse.success && (llmResponse.content || llmResponse.optimizedPrompt)) {
            const reply = (llmResponse.content || llmResponse.optimizedPrompt || '').trim();
            return { providerKey: key, modelName: label, success: true, reply };
          }
          return { providerKey: key, modelName: label, success: false, error: llmResponse.error || '无响应' };
        } catch (err) {
          return { providerKey: key, modelName: label, success: false, error: err.message || String(err) };
        }
      })
    );
    const data = results.map((r, i) => {
      if (r.status === 'fulfilled') return r.value;
      return { providerKey: compareModels[i].key, modelName: compareModels[i].label, success: false, error: (r.reason && r.reason.message) ? r.reason.message : '调用异常' };
    });
    res.json({ success: true, agentName: displayName, results: data });
  } catch (error) {
    Logger.error('单智能体三模型对比失败', { error: error.message });
    res.status(500).json({ success: false, error: error.message });
  }
});

// ==================== 订单管理 API ====================

// 批量下载订单源素材
router.post('/orders/batch-download', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { orderNos } = req.body;
    
    if (!orderNos || !Array.isArray(orderNos) || orderNos.length === 0) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '请选择要下载的订单'));
    }
    
    // 设置响应头
    const timestamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, -5);
    const zipFileName = `orders_batch_${timestamp}.zip`;
    
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="${zipFileName}"`);
    res.setHeader('Transfer-Encoding', 'chunked');
    
    // 创建ZIP流
    const archive = archiver('zip', {
      zlib: { level: 6 } // 压缩级别：0-9，6是平衡值
    });
    
    archive.on('error', (err) => {
      Logger.error('Archive error', { error: err.message, stack: err.stack });
    });
    
    archive.on('warning', (err) => {
      if (err.code === 'ENOENT') {
        Logger.warn('Archive warning', { warning: err.message });
      } else {
        Logger.error('Archive error', { error: err.message });
      }
    });
    
    // 将ZIP流输出到响应
    archive.pipe(res);
    
    let successCount = 0;
    let errorCount = 0;
    const filePromises = [];
    
    // 遍历每个订单
    for (const orderNo of orderNos) {
      try {
        // 获取订单信息
        const order = await getOrderByNo(orderNo);
        
        if (!order) {
          Logger.warn('Order not found for batch download', { orderNo });
          errorCount++;
          continue;
        }
        
        const userPhone = order.user_phone || 'unknown';
        const productType = order.product_type;
        let sourceAssets = [];
        
        // 获取源素材
        if (productType === 'service_point_shooting') {
          // 网点拍摄订单：查询独立上传的素材
          const pool = getPool();
          const [rows] = await pool.execute(
            'SELECT * FROM assets WHERE order_no = ? AND is_order_source = 1',
            [orderNo]
          );
          sourceAssets = rows;
        } else if (['figure_generation', 'single_image_model', 'multi_image_video_model'].includes(productType)) {
          // 从资产生成的订单：从remark获取原始资产
          try {
            Logger.info('Processing asset-based order', { orderNo, productType, remark: order.remark });
            const remark = JSON.parse(order.remark || '{}');
            Logger.info('Parsed remark', { orderNo, remark });
            if (remark.assetId) {
              Logger.info('Fetching asset by ID', { orderNo, assetId: remark.assetId });
              const asset = await getAssetById(remark.assetId);
              if (asset) {
                Logger.info('Asset found', { orderNo, assetId: asset.id, assetName: asset.name, ossKey: asset.oss_key || asset.ossKey });
                sourceAssets = [asset];
              } else {
                Logger.warn('Asset not found', { orderNo, assetId: remark.assetId });
              }
            } else {
              Logger.warn('No assetId in remark', { orderNo, remark });
            }
          } catch (e) {
            Logger.error('Parse remark error in batch download', { orderNo, error: e.message, stack: e.stack, remark: order.remark });
          }
        }
        
        if (sourceAssets.length === 0) {
          Logger.warn('No source assets for order', { orderNo, productType });
          errorCount++;
          continue;
        }
        
        // 添加文件到ZIP（使用Promise确保流正确添加）
        for (const asset of sourceAssets) {
          if (!asset.oss_key) {
            Logger.warn('Asset missing oss_key', { orderNo, assetId: asset.id });
            continue;
          }
          
          const filePromise = (async () => {
            try {
              // 从MinIO获取文件流
              const stream = await minioService.getStream(asset.oss_key);
              
              // 文件命名规范：用户手机号_订单号_原文件名
              const fileName = `${userPhone}_${orderNo}_${asset.name}`;
              const filePath = `${userPhone}/${fileName}`;
              
              // 添加到ZIP（archiver会自动处理流）
              archive.append(stream, { name: filePath });
              successCount++;
              
              Logger.info('Added file to ZIP', { orderNo, fileName, filePath, ossKey: asset.oss_key });
              
            } catch (err) {
              Logger.error('Failed to add file to ZIP', { 
                orderNo, 
                assetName: asset.name,
                ossKey: asset.oss_key,
                error: err.message,
                stack: err.stack
              });
              errorCount++;
            }
          })();
          
          filePromises.push(filePromise);
        }
        
      } catch (err) {
        Logger.error('Failed to process order in batch download', { 
          orderNo, 
          error: err.message,
          stack: err.stack
        });
        errorCount++;
      }
    }
    
    // 等待所有文件添加完成
    await Promise.all(filePromises);
    
    Logger.info('All files added to ZIP queue', { 
      successCount, 
      errorCount, 
      totalOrders: orderNos.length,
      totalFiles: filePromises.length
    });
    
    // 检查是否有文件成功添加
    if (successCount === 0) {
      Logger.warn('No files added to ZIP', { 
        orderCount: orderNos.length, 
        errorCount,
        orderNos: orderNos.slice(0, 5) // 只记录前5个订单号
      });
      // 如果响应还没开始，返回错误
      if (!res.headersSent) {
        return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '所选订单没有可下载的源素材。请检查服务器日志了解详情。'));
      }
      // 如果响应已开始，只能关闭archive
      archive.abort();
      return;
    }
    
    // 监听archive事件，确保流正确完成
    archive.on('end', () => {
      Logger.info('ZIP archive finalized successfully', { successCount, errorCount });
    });
    
    archive.on('error', (err) => {
      Logger.error('Archive finalize error', { error: err.message, stack: err.stack });
    });
    
    // 完成打包（archiver会等待所有流读取完成）
    await archive.finalize();
    
    // 更新所有订单的下载时间
    const pool = getPool();
    const now = new Date();
    try {
      await pool.execute(
        'UPDATE orders SET source_downloaded_at = ? WHERE order_no IN (' + orderNos.map(() => '?').join(',') + ')',
        [now, ...orderNos]
      );
      Logger.info('Updated source_downloaded_at for orders', { orderCount: orderNos.length });
    } catch (err) {
      Logger.warn('Failed to update source_downloaded_at', { error: err.message });
      // 不阻止下载流程
    }
    
    Logger.operation('BATCH_DOWNLOAD_ORDERS', req.user.id, { 
      orderCount: orderNos.length,
      successCount,
      errorCount,
      zipFileName
    });
    
  } catch (error) {
    Logger.error('Batch download error', { error: error.message, stack: error.stack });
    
    // 如果响应还没开始，返回错误
    if (!res.headersSent) {
      res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '批量下载失败'));
    }
  }
});

// Tripo 自动生成 3D 模型（单图订单）- 后台异步，可关闭页面
router.post('/orders/:orderNo/tripo-generate', requireAuth, requireAdmin, async (req, res) => {
  const { spawn } = require('child_process');
  const os = require('os');
  const orderNo = req.params.orderNo;
  try {
    const pool = getPool();
    const [orderRows] = await pool.execute(
      'SELECT o.id, o.order_no, o.product_type, o.status, o.remark, o.result_asset_id, o.user_id, u.phone as user_phone FROM orders o LEFT JOIN users u ON o.user_id = u.id WHERE o.order_no = ?',
      [orderNo]
    );
    if (!orderRows || orderRows.length === 0) {
      return res.status(404).json(createError(ERROR_CODES.NOT_FOUND, '订单不存在'));
    }
    const order = orderRows[0];
    if (order.product_type !== 'single_image_model') {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '仅支持单图生成模型订单'));
    }
    if (order.status !== 1) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '订单状态不是待处理'));
    }
    if (order.result_asset_id) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '订单已有处理结果'));
    }
    let remark = {};
    try {
      remark = typeof order.remark === 'string' ? JSON.parse(order.remark || '{}') : (order.remark || {});
    } catch (e) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '订单备注解析失败'));
    }
    const assetId = remark.assetId;
    if (!assetId) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '订单缺少源资产ID'));
    }
    const asset = await getAssetById(assetId);
    if (!asset || !asset.oss_key) {
      return res.status(404).json(createError(ERROR_CODES.NOT_FOUND, '源资产不存在或无法访问'));
    }
    if (!storageService.isMinioEnabled()) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, 'Tripo 自动生成需要启用 MinIO'));
    }
    let tripoCfg = null;
    try {
      const { getTripoConfig } = require('../models/tripo-config');
      tripoCfg = await getTripoConfig();
    } catch (e) {
      Logger.warn('getTripoConfig failed', { error: e.message });
    }
    const tripoEmail = (tripoCfg && tripoCfg.email) ? tripoCfg.email : process.env.TRIPO_EMAIL;
    const tripoPassword = (tripoCfg && tripoCfg.password) ? tripoCfg.password : process.env.TRIPO_PASSWORD;
    if (!tripoEmail || !tripoPassword) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '请在「AI模型管理」→「3D模型生成」中填写 Tripo 邮箱和密码'));
    }
    const scriptPath = path.resolve(__dirname, '../scripts/tripo-automation.js');
    if (!fs.existsSync(scriptPath)) {
      return res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, 'Tripo 自动化脚本不存在，请检查 scripts/tripo-automation.js'));
    }
    const { validateStateTransition } = require('../utils/order-state-machine');
    if (validateStateTransition(order.status, 5).valid) {
      await pool.execute('UPDATE orders SET status = 5, updated_at = NOW() WHERE order_no = ?', [orderNo]);
    }
    res.status(202).json({
      success: true,
      message: '任务已提交，正在后台生成（约 5 分钟）。订单已标记为「处理中」，可关闭此页面，完成后刷新查看',
      async: true
    });
    setImmediate(() => runTripoGenerateJob(orderNo, order, asset).catch(e => {
      Logger.error('Tripo background job error', { orderNo, error: e.message, stack: e.stack });
    }));
  } catch (error) {
    Logger.error('Tripo generate error', { orderNo, error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, error.message || 'Tripo 自动生成失败'));
  }
});

// 混元自动生成 3D 模型（单图订单）- 后台异步
router.post('/orders/:orderNo/hunyuan-generate', requireAuth, requireAdmin, async (req, res) => {
  const orderNo = req.params.orderNo;
  try {
    const pool = getPool();
    const [orderRows] = await pool.execute(
      'SELECT o.id, o.order_no, o.product_type, o.status, o.remark, o.result_asset_id, o.user_id, u.phone as user_phone FROM orders o LEFT JOIN users u ON o.user_id = u.id WHERE o.order_no = ?',
      [orderNo]
    );
    if (!orderRows || orderRows.length === 0) {
      return res.status(404).json(createError(ERROR_CODES.NOT_FOUND, '订单不存在'));
    }
    const order = orderRows[0];
    if (order.product_type !== 'single_image_model') {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '仅支持单图生成模型订单'));
    }
    if (order.status !== 1) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '订单状态不是待处理'));
    }
    if (order.result_asset_id) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '订单已有处理结果'));
    }
    let remark = {};
    try {
      remark = typeof order.remark === 'string' ? JSON.parse(order.remark || '{}') : (order.remark || {});
    } catch (e) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '订单备注解析失败'));
    }
    const assetId = remark.assetId;
    if (!assetId) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '订单缺少源资产ID'));
    }
    const asset = await getAssetById(assetId);
    if (!asset || !asset.oss_key) {
      return res.status(404).json(createError(ERROR_CODES.NOT_FOUND, '源资产不存在或无法访问'));
    }
    if (!storageService.isMinioEnabled()) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '混元自动生成需要启用 MinIO'));
    }
    let tripoCfg = null;
    try {
      const { getTripoConfig } = require('../models/tripo-config');
      tripoCfg = await getTripoConfig();
    } catch (e) { Logger.warn('getTripoConfig failed', { error: e.message }); }
    if (!(tripoCfg && tripoCfg.hunyuanEnabled)) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '请在「AI模型管理」→「3D模型生成」中勾选「启用混元自动生成」'));
    }
    const hasConfigKeys = tripoCfg && tripoCfg.hunyuanSecretId && tripoCfg.hunyuanSecretKey;
    const hasEnvKeys = process.env.TENCENT_SECRET_ID && process.env.TENCENT_SECRET_KEY;
    if (!hasConfigKeys && !hasEnvKeys) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '请配置混元 3D API 密钥：在「3D模型生成」→「混元 3D 配置」中填写 SecretId、SecretKey，或在 .env.local 中配置 TENCENT_SECRET_ID、TENCENT_SECRET_KEY'));
    }
    const { validateStateTransition } = require('../utils/order-state-machine');
    if (validateStateTransition(order.status, 5).valid) {
      await pool.execute('UPDATE orders SET status = 5, updated_at = NOW() WHERE order_no = ?', [orderNo]);
    }
    res.status(202).json({
      success: true,
      message: '任务已提交，正在后台生成（约 1–3 分钟）。订单已标记为「处理中」，可关闭此页面，完成后刷新查看',
      async: true
    });
    const credentials = hasConfigKeys ? { secretId: tripoCfg.hunyuanSecretId, secretKey: tripoCfg.hunyuanSecretKey } : {};
    setImmediate(() => runHunyuanGenerateJob(orderNo, order, asset, credentials).catch(e => {
      Logger.error('Hunyuan background job error', { orderNo, error: e.message, stack: e.stack });
    }));
  } catch (error) {
    Logger.error('Hunyuan generate error', { orderNo, error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, error.message || '混元自动生成失败'));
  }
});

async function runHunyuanGenerateJob(orderNo, order, asset, credentials = {}) {
  const hunyuan3d = require('../services/hunyuan3d.service');
  const https = require('https');
  const http = require('http');
  try {
    const imageUrl = await minioService.presignedGet(asset.oss_key, 24 * 3600);
    const submitRes = await hunyuan3d.submitHunyuanTo3DJob(imageUrl, 'GLB', credentials);
    if (!submitRes.success) {
      throw new Error(submitRes.error || '混元生3D 提交失败');
    }
    const { jobId } = submitRes;
    const maxWait = 5 * 60 * 1000; // 5 分钟
    const pollInterval = 5000; // 5 秒
    const startTime = Date.now();
    let resultUrl = null;
    while (Date.now() - startTime < maxWait) {
      await new Promise(r => setTimeout(r, pollInterval));
      const queryRes = await hunyuan3d.queryHunyuanTo3DJob(jobId, credentials);
      if (!queryRes.success) {
        throw new Error(queryRes.error || '查询任务失败');
      }
      // 专业版 Status: WAIT|RUN|DONE|FAIL
      if (queryRes.status === 'DONE') {
        resultUrl = queryRes.resultUrl;
        if (resultUrl) break;
        throw new Error('混元生3D 专业版返回无结果文件');
      }
      if (queryRes.status === 'FAIL') {
        const msg = queryRes.raw?.ErrorMessage || queryRes.raw?.ErrorCode || '混元生3D 专业版生成失败';
        throw new Error(msg);
      }
    }
    if (!resultUrl) {
      throw new Error('混元生3D 生成超时');
    }
    const genBuffer = await new Promise((resolve, reject) => {
      const urlObj = new URL(resultUrl);
      const client = urlObj.protocol === 'https:' ? https : http;
      client.get(resultUrl, (res) => {
        const chunks = [];
        res.on('data', (ch) => chunks.push(ch));
        res.on('end', () => resolve(Buffer.concat(chunks)));
        res.on('error', reject);
      }).on('error', reject);
    });
    const ext = '.glb';
    const genFile = `hunyuan-${orderNo}-${Date.now()}${ext}`;
    const mime = 'model/gltf-binary';
    const userPhone = order.user_phone || `user_${order.user_id}`;
    const safeName = sanitizeFilename(genFile);
    const result = await minioService.uploadBuffer(order.user_id, genBuffer, safeName, mime, userPhone);
    const { createAsset } = require('../models/asset');
    const { completeOrder } = require('../models/order');
    const { clearCache } = require('../utils/cache');
    const pool = getPool();
    const resultAssetId = await createAsset({
      userId: order.user_id,
      name: safeName,
      type: 'glb',
      size: genBuffer.length,
      ossKey: result.ossKey,
      thumbnailUrl: null,
      orderNo: orderNo,
      isOrderSource: 2
    });
    try {
      const { updateStorageUsed } = require('../models/user');
      await updateStorageUsed(order.user_id, genBuffer.length);
    } catch (e) { Logger.warn('updateStorageUsed failed', { error: e.message }); }
    await completeOrder(orderNo);
    await pool.execute('UPDATE orders SET result_asset_id = ? WHERE order_no = ?', [resultAssetId, orderNo]);
    await pool.execute('UPDATE assets SET is_order_source = 2, user_id = ? WHERE id = ?', [order.user_id, resultAssetId]);
    clearCache(`assets:user:${order.user_id}`);
    Logger.operation('HUNYUAN_GENERATE_SUCCESS', null, { orderNo, resultAssetId });
  } catch (error) {
    Logger.error('Hunyuan background job failed', { orderNo, error: error.message, stack: error.stack });
    try {
      const pool = getPool();
      await pool.execute('UPDATE orders SET status = 1, updated_at = NOW() WHERE order_no = ?', [orderNo]);
    } catch (rollbackErr) {
      Logger.warn('Hunyuan rollback failed', { orderNo, error: rollbackErr.message });
    }
  }
}

async function runTripoGenerateJob(orderNo, order, asset) {
  const { spawn } = require('child_process');
  const os = require('os');
  let tempImagePath = null;
  let outputDir = null;
  try {
    const ext = (asset.name || '').toLowerCase().match(/\.(jpg|jpeg|png|webp)$/) ? path.extname(asset.name) : '.jpg';
    tempImagePath = path.join(os.tmpdir(), `tripo-src-${orderNo}-${Date.now()}${ext}`);
    outputDir = path.join(os.tmpdir(), `tripo-out-${orderNo}-${Date.now()}`);
    const dataStream = await minioService.getStream(asset.oss_key);
    const chunks = [];
    for await (const chunk of dataStream) chunks.push(chunk);
    await fs.promises.mkdir(path.dirname(tempImagePath), { recursive: true });
    await fs.promises.writeFile(tempImagePath, Buffer.concat(chunks));
    await fs.promises.mkdir(outputDir, { recursive: true });
    let tripoCfg = null;
    try {
      const { getTripoConfig } = require('../models/tripo-config');
      tripoCfg = await getTripoConfig();
    } catch (_) {}
    const tripoEmail = (tripoCfg && tripoCfg.email) ? tripoCfg.email : process.env.TRIPO_EMAIL;
    const tripoPassword = (tripoCfg && tripoCfg.password) ? tripoCfg.password : process.env.TRIPO_PASSWORD;
    const scriptPath = path.resolve(__dirname, '../scripts/tripo-automation.js');
    const env = { ...process.env, TRIPO_HEADLESS: 'true', TRIPO_EMAIL: tripoEmail, TRIPO_PASSWORD: tripoPassword };
    await new Promise((resolve, reject) => {
      const proc = spawn('node', [scriptPath, tempImagePath, outputDir], { env, cwd: path.resolve(__dirname, '..') });
      let stderr = '';
      let settled = false;
      const settle = (fn) => { if (settled) return; settled = true; fn(); };
      proc.stderr.on('data', d => { stderr += d.toString(); });
      proc.stdout && proc.stdout.on('data', d => { stderr += d.toString(); });
      const timeout = setTimeout(() => {
        try { proc.kill('SIGTERM'); } catch (_) {}
        settle(() => reject(new Error('Tripo 生成超时（6分钟）')));
      }, 6 * 60 * 1000);
      proc.on('close', (code) => {
        clearTimeout(timeout);
        if (code === 0) settle(() => resolve());
        else settle(() => reject(new Error(`Tripo 脚本退出码 ${code}: ${stderr || '未知错误'}`)));
      });
      proc.on('error', (e) => { clearTimeout(timeout); settle(() => reject(e)); });
    });
    const files = await fs.promises.readdir(outputDir).catch(() => []);
    const genFile = files.find(f => /\.(glb|obj|gltf|fbx)$/i.test(f));
    if (!genFile) {
      throw new Error('未找到生成的 3D 模型文件');
    }
    const genPath = path.join(outputDir, genFile);
    const genBuffer = await fs.promises.readFile(genPath);
    const mimeMap = { '.glb': 'model/gltf-binary', '.obj': 'text/plain', '.gltf': 'model/gltf+json', '.fbx': 'application/octet-stream' };
    const mime = mimeMap[path.extname(genFile).toLowerCase()] || 'application/octet-stream';
    const userPhone = order.user_phone || `user_${order.user_id}`;
    const safeName = sanitizeFilename(genFile);
    const result = await minioService.uploadBuffer(order.user_id, genBuffer, safeName, mime, userPhone);
    const { createAsset } = require('../models/asset');
    const { completeOrder } = require('../models/order');
    const { clearCache } = require('../utils/cache');
    const detectType = (n) => {
      const l = (n || '').toLowerCase();
      if (l.endsWith('.glb') || l.endsWith('.gltf')) return 'glb';
      if (l.endsWith('.obj')) return 'obj';
      if (l.endsWith('.fbx')) return 'fbx';
      return 'file';
    };
    const pool = getPool();
    const resultAssetId = await createAsset({
      userId: order.user_id,
      name: safeName,
      type: detectType(genFile),
      size: genBuffer.length,
      ossKey: result.ossKey,
      thumbnailUrl: null,
      orderNo: orderNo,
      isOrderSource: 2
    });
    try {
      const { updateStorageUsed } = require('../models/user');
      await updateStorageUsed(order.user_id, genBuffer.length);
    } catch (e) { Logger.warn('updateStorageUsed failed', { error: e.message }); }
    await completeOrder(orderNo);
    await pool.execute('UPDATE orders SET result_asset_id = ? WHERE order_no = ?', [resultAssetId, orderNo]);
    await pool.execute('UPDATE assets SET is_order_source = 2, user_id = ? WHERE id = ?', [order.user_id, resultAssetId]);
    clearCache(`assets:user:${order.user_id}`);
    Logger.operation('TRIPO_GENERATE_SUCCESS', null, { orderNo, resultAssetId });
  } catch (error) {
    Logger.error('Tripo background job failed', { orderNo, error: error.message, stack: error.stack });
    // 失败时回滚订单状态到待处理，便于管理员重试
    try {
      const pool = getPool();
      await pool.execute('UPDATE orders SET status = 1, updated_at = NOW() WHERE order_no = ?', [orderNo]);
    } catch (rollbackErr) {
      Logger.warn('Tripo rollback failed', { orderNo, error: rollbackErr.message });
    }
  } finally {
    try {
      if (tempImagePath && fs.existsSync(tempImagePath)) fs.unlinkSync(tempImagePath);
      if (outputDir && fs.existsSync(outputDir)) {
        const files = fs.readdirSync(outputDir);
        files.forEach(f => { try { fs.unlinkSync(path.join(outputDir, f)); } catch (_) {} });
        fs.rmdirSync(outputDir);
      }
    } catch (e) { Logger.warn('Tripo cleanup failed', { error: e.message }); }
  }
}

// 标记订单源素材已下载（单个订单）
router.post('/orders/:orderNo/mark-downloaded', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { orderNo } = req.params;
    const pool = getPool();
    
    // 更新下载时间
    await pool.execute(
      'UPDATE orders SET source_downloaded_at = ? WHERE order_no = ?',
      [new Date(), orderNo]
    );
    
    Logger.operation('MARK_ORDER_DOWNLOADED', req.user.id, { orderNo });
    
    res.json({ success: true, message: '已标记为已下载' });
  } catch (error) {
    Logger.error('Mark order downloaded error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '标记失败'));
  }
});

// 导出订单列表（Excel/CSV）
router.get('/orders/export', requireAuth, requireAdmin, async (req, res) => {
  try {
    const format = req.query.format || 'excel'; // 'excel' or 'csv'
    const fields = req.query.fields ? req.query.fields.split(',') : null; // 自定义字段
    
    const pool = getPool();
    
    // 构建查询条件（与获取订单列表相同）
    const conditions = [];
    const params = [];
    
    if (req.query.status !== undefined && req.query.status !== null && req.query.status !== '') {
      conditions.push('o.status = ?');
      params.push(parseInt(req.query.status, 10));
    }
    
    if (req.query.orderType !== undefined && req.query.orderType !== null && req.query.orderType !== '') {
      conditions.push('o.order_type = ?');
      params.push(parseInt(req.query.orderType, 10));
    }
    
    if (req.query.keyword) {
      conditions.push('(o.order_no LIKE ? OR o.product_name LIKE ? OR u.phone LIKE ? OR u.nickname LIKE ?)');
      const keywordPattern = `%${req.query.keyword}%`;
      params.push(keywordPattern, keywordPattern, keywordPattern, keywordPattern);
    }
    
    if (req.query.userId) {
      conditions.push('o.user_id = ?');
      params.push(parseInt(req.query.userId, 10));
    }
    if (req.query.startDate) {
      conditions.push('DATE(o.created_at) >= ?');
      params.push(req.query.startDate);
    }
    if (req.query.endDate) {
      conditions.push('DATE(o.created_at) <= ?');
      params.push(req.query.endDate);
    }
    
    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    
    // 查询所有订单（不分页）
    const [orders] = await pool.execute(
      `SELECT 
        o.id, o.order_no, o.product_name, o.product_type, o.status, o.order_type,
        o.points_deduction, o.points_cost, o.payment_method, o.transaction_id,
        o.created_at, o.paid_at, o.completed_at, o.cancelled_at,
        o.booking_time, o.remark, o.result_asset_id,
        u.id as user_id, u.phone as user_phone, u.nickname as user_nickname,
        c.name as city_name, p.name as province_name,
        ot.name as outlet_name
      FROM orders o
      LEFT JOIN users u ON o.user_id = u.id
      LEFT JOIN cities c ON u.city_id = c.id
      LEFT JOIN provinces p ON c.province_id = p.id
      LEFT JOIN outlets ot ON u.outlet_id = ot.id
      ${whereClause}
      ORDER BY o.created_at DESC`,
      params
    );
    
    // 定义所有可用字段及其显示名称
    const allFields = {
      order_no: '订单号',
      product_name: '产品名称',
      product_type: '产品类型',
      status: '订单状态',
      order_type: '订单类型',
      points_cost: '积分消耗',
      payment_method: '支付方式',
      transaction_id: '交易ID',
      user_phone: '用户手机号',
      user_nickname: '用户昵称',
      province_name: '省份',
      city_name: '城市',
      outlet_name: '网点',
      booking_time: '预约时间',
      created_at: '创建时间',
      paid_at: '支付时间',
      completed_at: '完成时间',
      cancelled_at: '取消时间',
      remark: '备注'
    };
    
    // 确定要导出的字段
    const exportFields = fields && fields.length > 0 
      ? fields.filter(f => allFields[f]) 
      : Object.keys(allFields);
    
    // 状态映射
    const statusMap = {
      0: '待支付',
      1: '已支付',
      2: '已完成',
      3: '已取消',
      4: '已退款'
    };
    
    const orderTypeMap = {
      1: '会员购买',
      2: '积分充值',
      3: '服务购买'
    };
    
    // 准备数据
    const exportData = orders.map(order => {
      const row = {};
      exportFields.forEach(field => {
        let value = order[field];
        
        // 格式化特殊字段
        if (field === 'status') {
          value = statusMap[value] || '未知';
        } else if (field === 'order_type') {
          value = orderTypeMap[value] || '未知';
        } else if (field === 'points_cost') {
          value = value || 0;
        } else if (field === 'created_at' || field === 'paid_at' || field === 'completed_at' || field === 'cancelled_at' || field === 'booking_time') {
          // 格式化日期
          if (value) {
            value = new Date(value).toLocaleString('zh-CN');
          } else {
            value = '';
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
            // CSV转义
            if (val.toString().includes(',') || val.toString().includes('"') || val.toString().includes('\n')) {
              return `"${val.toString().replace(/"/g, '""')}"`;
            }
            return val;
          }).join(',')
        )
      ];
      
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="订单列表_${new Date().toISOString().split('T')[0]}.csv"`);
      res.send('\ufeff' + csvRows.join('\n')); // 添加BOM以支持Excel正确显示中文
    } else {
      // Excel格式
      const worksheet = XLSX.utils.json_to_sheet(exportData);
      const workbook = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(workbook, worksheet, '订单列表');
      
      // 设置列宽
      const colWidths = exportFields.map(() => ({ wch: 18 }));
      worksheet['!cols'] = colWidths;
      
      const excelBuffer = XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' });
      
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.setHeader('Content-Disposition', `attachment; filename="订单列表_${new Date().toISOString().split('T')[0]}.xlsx"`);
      res.send(excelBuffer);
    }
    
    Logger.operation('ADMIN_EXPORT_ORDERS', req.user.id, { format, fields: exportFields, count: exportData.length });
  } catch (error) {
    Logger.error('Admin export orders error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '导出订单列表失败'));
  }
});

// 获取所有订单列表（管理员）
router.get('/orders', requireAuth, requireAdmin, async (req, res) => {
  try {
    const {
      status,
      orderType,
      keyword,
      startDate,
      endDate,
      page = 1,
      pageSize = 20
    } = req.query;
    
    const pool = getPool();
    
    // 构建查询条件
    const conditions = [];
    const params = [];
    
    if (status !== undefined && status !== null && status !== '') {
      conditions.push('o.status = ?');
      params.push(parseInt(status, 10));
    }
    
    if (orderType !== undefined && orderType !== null && orderType !== '') {
      conditions.push('o.order_type = ?');
      params.push(parseInt(orderType, 10));
    }
    
    if (keyword) {
      conditions.push('(o.order_no LIKE ? OR o.product_name LIKE ? OR u.phone LIKE ? OR u.nickname LIKE ?)');
      const keywordPattern = `%${keyword}%`;
      params.push(keywordPattern, keywordPattern, keywordPattern, keywordPattern);
    }
    
    if (startDate) {
      conditions.push('DATE(o.created_at) >= ?');
      params.push(startDate);
    }
    if (endDate) {
      conditions.push('DATE(o.created_at) <= ?');
      params.push(endDate);
    }
    
    // 支持按用户ID筛选
    if (req.query.userId) {
      conditions.push('o.user_id = ?');
      params.push(parseInt(req.query.userId, 10));
    }
    
    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    
    // 查询总数
    const [countRows] = await pool.execute(
      `SELECT COUNT(*) as total 
       FROM orders o
       LEFT JOIN users u ON o.user_id = u.id
       ${whereClause}`,
      params
    );
    const total = countRows[0].total;

    // 当前筛选条件下的统计（随筛选联动）
    const todayStr = new Date().toISOString().slice(0, 10);
    const [statsRows] = await pool.execute(
      `SELECT 
        COUNT(*) as total,
        SUM(CASE WHEN DATE(o.created_at) = ? THEN 1 ELSE 0 END) as today_count,
        SUM(CASE WHEN DATE(o.created_at) = ? AND o.status IN (1, 2) THEN COALESCE(o.points_deduction, 0) ELSE 0 END) as today_points,
        SUM(CASE WHEN o.status IN (0, 1) THEN 1 ELSE 0 END) as pending_count
       FROM orders o
       LEFT JOIN users u ON o.user_id = u.id
       ${whereClause}`,
      [...params, todayStr, todayStr]
    );
    const stats = statsRows[0] || {};
    const orderStats = {
      total: Number(stats.total) || 0,
      todayCount: Number(stats.today_count) || 0,
      todayPoints: Number(stats.today_points) || 0,
      pendingCount: Number(stats.pending_count) || 0
    };
    
    // 确保分页参数是有效的正整数
    const pageNum = Math.max(1, parseInt(page, 10) || 1);
    const pageSizeNum = Math.max(1, Math.min(100, parseInt(pageSize, 10) || 20));
    const offset = (pageNum - 1) * pageSizeNum;
    
    // 查询订单列表（包含用户信息）
    const [rows] = await pool.execute(
      `SELECT 
        o.*,
        u.phone as user_phone,
        u.nickname as user_nickname,
        o.source_downloaded_at as source_downloaded_at
       FROM orders o
       LEFT JOIN users u ON o.user_id = u.id
       ${whereClause}
       ORDER BY o.created_at DESC 
       LIMIT ${pageSizeNum} OFFSET ${offset}`,
      params
    );
    
    Logger.operation('ADMIN_GET_ORDERS', req.user.id, {
      status, orderType, keyword, page: pageNum, pageSize: pageSizeNum,
      resultCount: rows.length
    });
    
    res.json({
      success: true,
      orders: rows,
      total,
      page: pageNum,
      pageSize: pageSizeNum,
      totalPages: Math.ceil(total / pageSizeNum),
      stats: orderStats
    });
  } catch (error) {
    Logger.error('Admin get orders error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '获取订单列表失败'));
  }
});

// ==================== 背景模型管理 ====================

// 上传背景模型（管理员）
router.post('/background-models', requireAuth, requireAdmin, (req, res, next) => {
  upload.fields([{ name: 'file', maxCount: 1 }, { name: 'thumbnail', maxCount: 1 }])(req, res, (err) => {
    if (err) {
      Logger.error('Multer upload error for background model', { 
        error: err.message, 
        code: err.code, 
        stack: err.stack,
        fieldName: err.field,
        fileSize: err.fileSize,
        limit: err.limit
      });
      if (err.code === 'LIMIT_FILE_SIZE') {
        return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '文件大小超出限制（最大500MB）'));
      }
      if (err.code === 'LIMIT_UNEXPECTED_FILE') {
        return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, `意外的文件字段: ${err.field || '未知'}`));
      }
      if (err.message) {
        return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, err.message));
      }
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '文件上传失败'));
    }
    Logger.debug('Multer upload success for background model', { 
      files: req.files ? Object.keys(req.files) : [],
      bodyFields: req.body ? Object.keys(req.body) : []
    });
    next();
  });
}, moderateContent, async (req, res) => {
  try {
    if (!req.files || !req.files['file'] || req.files['file'].length === 0) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '请选择要上传的文件'));
    }
    
    const modelFile = req.files['file'][0];
    const thumbnailFile = req.files['thumbnail'] && req.files['thumbnail'].length > 0 ? req.files['thumbnail'][0] : null;
    
    const { name, category, description } = req.body;
    if (!name) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '请提供背景模型名称'));
    }
    
    // 检查文件类型
    const fileExt = path.extname(modelFile.originalname).toLowerCase();
    if (fileExt !== '.obj') {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '背景模型必须是OBJ格式'));
    }
    
    const userId = req.user.id;
    const userPhone = req.user.phone || 'admin';
    
    // 上传模型文件到MinIO（直接上传到指定路径）
    const safeName = sanitizeFilename(path.basename(modelFile.originalname));
    // 清理分类名称，移除特殊字符和中文字符问题（保留中文字符但移除危险字符）
    const safeCategory = category ? sanitizeFilename(category) : 'uncategorized';
    const ossKey = `background-models/${safeCategory}/${Date.now()}-${safeName}`;
    
    await minioService.uploadToPath(ossKey, modelFile.buffer, modelFile.mimetype || 'application/octet-stream');
    
    // 上传缩略图到MinIO（如果提供了）
    let thumbnailUrl = null;
    if (thumbnailFile) {
      try {
        const thumbnailExt = path.extname(thumbnailFile.originalname).toLowerCase();
        const safeThumbnailName = sanitizeFilename(path.basename(thumbnailFile.originalname));
        const thumbnailOssKey = `background-models/thumbnails/${Date.now()}-${safeThumbnailName}`;
        
        // 确定缩略图的MIME类型
        let thumbnailMimeType = thumbnailFile.mimetype || 'image/jpeg';
        if (!thumbnailMimeType || thumbnailMimeType === 'application/octet-stream') {
          // 根据文件扩展名推断MIME类型
          if (thumbnailExt === '.png') thumbnailMimeType = 'image/png';
          else if (thumbnailExt === '.jpg' || thumbnailExt === '.jpeg') thumbnailMimeType = 'image/jpeg';
          else if (thumbnailExt === '.webp') thumbnailMimeType = 'image/webp';
          else if (thumbnailExt === '.gif') thumbnailMimeType = 'image/gif';
          else thumbnailMimeType = 'image/jpeg'; // 默认
        }
        
        await minioService.uploadToPath(thumbnailOssKey, thumbnailFile.buffer, thumbnailMimeType);
        thumbnailUrl = thumbnailOssKey;
        Logger.info('Background model thumbnail uploaded successfully', { thumbnailOssKey, size: thumbnailFile.buffer.length });
      } catch (thumbnailError) {
        Logger.error('Failed to upload background model thumbnail', { 
          error: thumbnailError.message, 
          stack: thumbnailError.stack,
          fileName: thumbnailFile.originalname,
          size: thumbnailFile.buffer?.length || 0
        });
        // 缩略图上传失败不影响主模型上传，继续执行
        // 可以选择返回错误或继续（这里选择继续）
      }
    }
    
    // 保存到数据库
    Logger.debug('Preparing to save background model to database', { 
      name, 
      category, 
      description: description?.substring(0, 50) || null,
      ossKey, 
      thumbnailUrl, 
      createdBy: userId 
    });
    
    const modelId = await createBackgroundModel({
      name: name,
      category: category || null,
      description: description || null,
      ossKey: ossKey,
      thumbnailUrl: thumbnailUrl,
      createdBy: userId
    });
    
    Logger.operation('BACKGROUND_MODEL_UPLOAD', userId, { modelId, name, category, hasThumbnail: !!thumbnailUrl });
    
    res.json({
      success: true,
      model: {
        id: modelId,
        name: name,
        category: category,
        ossKey: ossKey,
        thumbnailUrl: thumbnailUrl
      }
    });
  } catch (error) {
    Logger.error('Upload background model error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '上传背景模型失败: ' + (error.message || '未知错误')));
  }
});

// 获取背景模型列表（公开访问，但可以筛选）
router.get('/background-models', optionalAuth, async (req, res) => {
  try {
    const category = req.query.category || null;
    // status: '0'|'1' 按状态过滤；不传默认只返回启用(1)；传空字符串表示查全部（管理员树形用）
    const statusParam = req.query.status;
    let status;
    if (statusParam === '0' || statusParam === '1') status = parseInt(statusParam, 10);
    else if (statusParam === undefined) status = 1;
    else status = undefined; // '' 等表示全部
    const filters = { category };
    if (status !== undefined) filters.status = status;

    // 检查是否是管理员（从token中判断）
    const isAdmin = req.user && (req.user.admin_level > 0 || req.user.role === 1);

    const models = await listBackgroundModels(filters, isAdmin);
    
    // 为每个模型生成presigned URL
    const modelsWithUrls = await Promise.all(
      models.map(async (model) => {
        let url = null;
        let thumbnailUrl = model.thumbnail_url;
        
        try {
          url = await minioService.presignedGet(model.oss_key, 3600);
        } catch (error) {
          Logger.warn('Failed to generate presigned URL for background model', { modelId: model.id, error: error.message });
        }
        
        if (thumbnailUrl && !thumbnailUrl.startsWith('http') && !thumbnailUrl.startsWith('/')) {
          try {
            thumbnailUrl = await minioService.presignedGet(thumbnailUrl, 3600);
          } catch (error) {
            Logger.warn('Failed to generate presigned URL for thumbnail', { modelId: model.id, error: error.message });
            thumbnailUrl = null;
          }
        }
        
        return {
          id: model.id,
          name: model.name,
          category: model.category,
          description: model.description,
          url: url,
          thumbnailUrl: thumbnailUrl,
          createdAt: model.created_at
        };
      })
    );
    
    res.json({ models: modelsWithUrls });
  } catch (error) {
    Logger.error('Get background models error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '获取背景模型列表失败: ' + (error.message || '未知错误')));
  }
});

// 获取背景模型分类列表
router.get('/background-models/categories', optionalAuth, async (req, res) => {
  try {
    // 检查是否是管理员（从token中判断）
    const isAdmin = req.user && (req.user.admin_level > 0 || req.user.role === 1);
    const includeHidden = isAdmin; // 管理员可以看到隐藏分类
    
    const categories = await getBackgroundModelCategories(includeHidden);
    res.json({ categories });
  } catch (error) {
    Logger.error('Get background model categories error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '获取分类列表失败: ' + (error.message || '未知错误')));
  }
});

// 创建或更新分类（管理员）
router.post('/background-models/categories', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { name, description, isHidden } = req.body;
    if (!name) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '分类名称不能为空'));
    }
    
    await upsertCategory(name, description, isHidden ? 1 : 0);
    
    Logger.operation('BACKGROUND_MODEL_CATEGORY_UPSERT', req.user.id, { name, isHidden });
    res.json({ success: true });
  } catch (error) {
    Logger.error('Upsert background model category error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '保存分类失败: ' + (error.message || '未知错误')));
  }
});

// 更新分类隐藏状态（管理员）
router.put('/background-models/categories/:name/visibility', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { name } = req.params;
    const { isHidden } = req.body;
    
    await updateCategoryVisibility(name, isHidden ? 1 : 0);
    
    Logger.operation('BACKGROUND_MODEL_CATEGORY_VISIBILITY', req.user.id, { name, isHidden });
    res.json({ success: true });
  } catch (error) {
    Logger.error('Update category visibility error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '更新分类可见性失败: ' + (error.message || '未知错误')));
  }
});

// 重命名分类（管理员）
router.put('/background-models/categories/:oldName', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { oldName } = req.params;
    const { newName } = req.body;
    
    if (!newName) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '新名称不能为空'));
    }
    
    await renameCategory(oldName, newName);
    
    Logger.operation('BACKGROUND_MODEL_CATEGORY_RENAME', req.user.id, { oldName, newName });
    res.json({ success: true });
  } catch (error) {
    Logger.error('Rename category error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '重命名分类失败: ' + (error.message || '未知错误')));
  }
});

// 删除分类（管理员）
router.delete('/background-models/categories/:name', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { name } = req.params;
    
    await deleteCategory(name);
    
    Logger.operation('BACKGROUND_MODEL_CATEGORY_DELETE', req.user.id, { name });
    res.json({ success: true });
  } catch (error) {
    Logger.error('Delete category error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '删除分类失败: ' + (error.message || '未知错误')));
  }
});

// 更新背景模型（管理员）
router.put('/background-models/:id', requireAuth, requireAdmin, upload.single('file'), async (req, res) => {
  try {
    const id = parseInt(req.params.id);
    if (!id || isNaN(id)) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '背景模型ID无效'));
    }
    
    const { name, category, description } = req.body;
    const updateData = {};
    
    if (name) updateData.name = name;
    if (category) updateData.category = category;
    if (description !== undefined) updateData.description = description;
    
    // 如果上传了新的缩略图或模型文件（目前前端只支持更新信息，暂不处理文件替换，除非明确需求）
    // 这里假设只更新元数据
    
    const success = await updateBackgroundModel(id, updateData);
    
    if (success) {
      Logger.operation('BACKGROUND_MODEL_UPDATE', req.user.id, { modelId: id, updates: updateData });
      res.json({ success: true });
    } else {
      res.status(404).json(createError(ERROR_CODES.NOT_FOUND, '背景模型不存在或未做修改'));
    }
  } catch (error) {
    Logger.error('Update background model error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '更新背景模型失败: ' + (error.message || '未知错误')));
  }
});

// 删除背景模型（管理员）
router.delete('/background-models/:id', requireAuth, requireAdmin, async (req, res) => {
  try {
    const id = parseInt(req.params.id);
    if (!id || isNaN(id)) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '背景模型ID无效'));
    }
    
    const model = await getBackgroundModelById(id);
    if (!model) {
      return res.status(404).json(createError(ERROR_CODES.NOT_FOUND, '背景模型不存在'));
    }
    
    // 删除MinIO中的文件
    try {
      await minioService.remove(model.oss_key);
      if (model.thumbnail_url && !model.thumbnail_url.startsWith('http') && !model.thumbnail_url.startsWith('/')) {
        await minioService.remove(model.thumbnail_url);
      }
    } catch (minioError) {
      Logger.warn('Failed to delete background model from MinIO', { modelId: id, error: minioError.message });
    }
    
    // 删除数据库记录
    await deleteBackgroundModel(id);
    
    Logger.operation('BACKGROUND_MODEL_DELETE', req.user.id, { modelId: id });
    
    res.json({ success: true });
  } catch (error) {
    Logger.error('Delete background model error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '删除背景模型失败: ' + (error.message || '未知错误')));
  }
});

// 重新排序分类（管理员）
router.post('/background-models/categories/reorder', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { categories } = req.body;
    if (!Array.isArray(categories)) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '分类列表格式错误'));
    }
    
    await reorderCategories(categories);
    
    Logger.operation('BACKGROUND_MODEL_CATEGORY_REORDER', req.user.id, { count: categories.length });
    res.json({ success: true });
  } catch (error) {
    Logger.error('Reorder categories error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '排序失败: ' + (error.message || '未知错误')));
  }
});

// ==================== 默认案例文件配置（新用户首次登录可见） ====================

// 获取案例文件列表
router.get('/case-assets', requireAuth, requireAdmin, async (req, res) => {
  try {
    const assets = await listCaseAssets();
    const list = assets.map(a => ({
      id: a.id,
      name: a.name,
      type: a.type,
      size: a.size,
      thumbnailUrl: a.thumbnailUrl,
      ossKey: a.ossKey || a.oss_key,
      createdAt: a.createdAt
    }));
    return res.json({ success: true, list });
  } catch (error) {
    Logger.error('List case assets error', { error: error.message });
    return res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '获取案例列表失败'));
  }
});

// 添加案例文件：仅允许添加「当前管理员」或「特殊系统账号（如 ID=0）」拥有的资产，不得将普通用户的资产作为案例分享
router.post('/case-assets', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { assetId } = req.body || {};
    const id = Number(assetId);
    if (!id || isNaN(id)) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '请提供有效的 assetId'));
    }
    const asset = await getAssetById(id);
    if (!asset) {
      return res.status(404).json(createError(ERROR_CODES.NOT_FOUND, '资产不存在'));
    }
    const adminUserId = req.user.id;
    const assetOwnerId = asset.userId ?? asset.user_id;
    const isAdminOwned = Number(assetOwnerId) === Number(adminUserId);
    const isSpecialSystemOwner = isSystemServiceUser(assetOwnerId); // 特殊 ID，如系统账号 ID=0
    if (!isAdminOwned && !isSpecialSystemOwner) {
      return res.status(403).json(createError(ERROR_CODES.FORBIDDEN, '仅可将本人（管理员）或特殊系统账号拥有的资产添加为案例，不能将其他用户的资产作为案例分享给所有人'));
    }
    await addCaseAsset(id);
    return res.json({ success: true, message: '已添加为案例文件' });
  } catch (error) {
    Logger.error('Add case asset error', { error: error.message });
    return res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '添加失败'));
  }
});

// 移除案例文件
router.delete('/case-assets/:assetId', requireAuth, requireAdmin, async (req, res) => {
  try {
    const assetId = Number(req.params.assetId);
    if (!assetId || isNaN(assetId)) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, 'assetId 无效'));
    }
    await removeCaseAsset(assetId);
    return res.json({ success: true, message: '已从案例中移除' });
  } catch (error) {
    Logger.error('Remove case asset error', { error: error.message });
    return res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '移除失败'));
  }
});

// 调整案例文件顺序（body: { assetIds: [id1, id2, ...] }）
router.put('/case-assets/reorder', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { assetIds } = req.body || {};
    if (!Array.isArray(assetIds) || assetIds.length === 0) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '请提供 assetIds 数组'));
    }
    const ids = assetIds.map(Number).filter(n => !isNaN(n) && n > 0);
    await updateCaseAssetOrder(ids);
    return res.json({ success: true, message: '顺序已更新' });
  } catch (error) {
    Logger.error('Reorder case assets error', { error: error.message });
    return res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '更新顺序失败'));
  }
});

// ==================== 统计信息 ====================

// 获取系统统计数据（管理员）
router.get('/statistics', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { province, cityId, outletId } = req.query;
    
    // 构建查询选项
    const queryOptions = { province, cityId, outletId };
    
    // 根据管理员权限自动过滤查询选项
    const filteredOptions = filterUserQueryByAdminLevel(req.user, queryOptions);
    
    if (filteredOptions === null) {
      // 普通用户无权限
      return res.status(403).json(createError(ERROR_CODES.FORBIDDEN, '无权限访问'));
    }
    
    console.log('Statistics API called with params:', { 
      original: queryOptions,
      filtered: filteredOptions,
      adminLevel: req.user.admin_level,
      adminCityId: req.user.admin_city_id,
      adminOutletId: req.user.admin_outlet_id
    });
    
    const stats = await getSystemStatistics(filteredOptions);
    
    Logger.operation('ADMIN_GET_STATISTICS', req.user.id, filteredOptions);
    
    res.json({
      success: true,
      statistics: stats
    });
  } catch (error) {
    Logger.error('Admin get statistics error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '获取统计数据失败'));
  }
});

// ==================== 地理位置管理 ====================

// 获取省份列表（管理员）
router.get('/provinces', requireAuth, requireAdmin, async (req, res) => {
  try {
    const provinces = await getProvinceList();
    res.json({ success: true, provinces });
  } catch (error) {
    Logger.error('Admin get provinces error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '获取省份列表失败'));
  }
});

// 根据省份获取城市列表（管理员）
router.get('/cities/by-province', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { province } = req.query;
    if (!province) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '缺少省份参数'));
    }
    const cities = await getCitiesByProvince(province);
    
    // 调试日志
    console.log('=== API: /api/admin/cities/by-province ===');
    console.log('请求省份:', province);
    console.log('返回城市数量:', cities.length);
    const city101 = cities.find(c => c.id === 101);
    console.log('是否包含ID=101:', city101 ? `是 (${city101.name})` : '否');
    if (city101) {
      console.log('ID=101的城市详情:', city101);
    }
    console.log('所有城市IDs:', cities.map(c => c.id).join(', '));
    console.log('=========================================');
    
    res.json({ success: true, cities });
  } catch (error) {
    Logger.error('Admin get cities by province error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '获取城市列表失败'));
  }
});

// 获取城市列表（管理员）
router.get('/cities', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { page, pageSize, search, status } = req.query;
    const result = await getCityList({
      page: parseInt(page) || 1,
      pageSize: parseInt(pageSize) || 20,
      search: search || '',
      status: status !== undefined ? parseInt(status) : null
    });
    res.json({ success: true, ...result });
  } catch (error) {
    Logger.error('Admin get cities error', { error: error.message, stack: error.stack });
    res.json({ success: true, cities: [], total: 0, page: 1, pageSize: 20, totalPages: 0 });
  }
});

// 获取城市统计信息（管理员）
// 注意：此路由必须在 /cities/:id 之前定义，否则会被 /cities/:id 匹配
router.get('/cities/:id/statistics', requireAuth, requireAdmin, async (req, res) => {
  try {
    const cityId = parseInt(req.params.id);
    if (isNaN(cityId)) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '无效的城市ID'));
    }
    
    // 检查权限：城市管理员只能查看自己城市的统计
    const filteredOptions = filterUserQueryByAdminLevel(req.user, { cityId });
    if (filteredOptions === null) {
      return res.status(403).json(createError(ERROR_CODES.FORBIDDEN, '无权限访问'));
    }
    
    // 如果过滤后的cityId与请求的cityId不一致，说明无权限
    if (filteredOptions.cityId && filteredOptions.cityId !== cityId) {
      return res.status(403).json(createError(ERROR_CODES.FORBIDDEN, '无权限查看该城市的统计信息'));
    }
    
    const stats = await getCityStatistics(cityId);
    if (!stats) {
      return res.status(404).json(createError(ERROR_CODES.NOT_FOUND, '城市统计信息不存在'));
    }
    
    Logger.operation('ADMIN_GET_CITY_STATISTICS', req.user.id, { cityId });
    
    res.json({
      success: true,
      statistics: stats
    });
  } catch (error) {
    Logger.error('Admin get city statistics error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '获取城市统计信息失败'));
  }
});

// 获取城市详情（管理员）
router.get('/cities/:id', requireAuth, requireAdmin, async (req, res) => {
  try {
    const cityId = parseInt(req.params.id);
    if (isNaN(cityId)) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '城市ID无效'));
    }
    
    const pool = getPool();
    const [rows] = await pool.execute(
      'SELECT id, code, name, province, region, status FROM cities WHERE id = ?',
      [cityId]
    );
    
    if (rows.length === 0) {
      return res.status(404).json(createError(ERROR_CODES.NOT_FOUND, '城市不存在'));
    }
    
    res.json({ success: true, city: rows[0] });
  } catch (error) {
    Logger.error('Admin get city by ID error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '获取城市信息失败'));
  }
});

// 获取网点分布（管理员）
router.get('/outlets/distribution', requireAuth, requireAdmin, async (req, res) => {
  try {
    const outlets = await getOutletDistribution();
    res.json({ success: true, outlets });
  } catch (error) {
    Logger.error('Admin get outlets distribution error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '获取网点分布失败'));
  }
});

// 建议网点代码（管理员）
router.get('/outlets/suggest-code', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { cityId } = req.query;
    if (!cityId) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '缺少城市ID'));
    }
    const code = await suggestOutletCode(parseInt(cityId));
    res.json({ success: true, code });
  } catch (error) {
    Logger.error('Admin suggest outlet code error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '生成网点代码失败'));
  }
});

// 获取网点统计信息（管理员）
// 注意：此路由必须在 /outlets/:id 之前定义，否则会被 /outlets/:id 匹配
router.get('/outlets/:id/statistics', requireAuth, requireAdmin, async (req, res) => {
  try {
    const outletId = parseInt(req.params.id);
    if (isNaN(outletId)) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '无效的网点ID'));
    }
    
    // 检查权限：网点管理员只能查看自己网点的统计
    const filteredOptions = filterUserQueryByAdminLevel(req.user, { outletId });
    if (filteredOptions === null) {
      return res.status(403).json(createError(ERROR_CODES.FORBIDDEN, '无权限访问'));
    }
    
    // 如果过滤后的outletId与请求的outletId不一致，说明无权限
    if (filteredOptions.outletId && filteredOptions.outletId !== outletId) {
      return res.status(403).json(createError(ERROR_CODES.FORBIDDEN, '无权限查看该网点的统计信息'));
    }
    
    const stats = await getOutletStatistics(outletId);
    if (!stats) {
      return res.status(404).json(createError(ERROR_CODES.NOT_FOUND, '网点统计信息不存在'));
    }
    
    Logger.operation('ADMIN_GET_OUTLET_STATISTICS', req.user.id, { outletId });
    
    res.json({
      success: true,
      statistics: stats
    });
  } catch (error) {
    Logger.error('Admin get outlet statistics error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '获取网点统计信息失败'));
  }
});

// 获取网点详情（管理员）
router.get('/outlets/:id', requireAuth, requireAdmin, async (req, res) => {
  try {
    const outletId = parseInt(req.params.id);
    if (isNaN(outletId)) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '无效的网点ID'));
    }
    const outlet = await getOutletById(outletId);
    if (!outlet) {
      return res.status(404).json(createError(ERROR_CODES.NOT_FOUND, '网点不存在'));
    }
    res.json({ success: true, outlet });
  } catch (error) {
    Logger.error('Admin get outlet error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '获取网点信息失败'));
  }
});

// 获取网点列表（管理员）
router.get('/outlets', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { page, pageSize, search, cityId, province, status } = req.query;
    const result = await getOutletList({
      page: parseInt(page) || 1,
      pageSize: parseInt(pageSize) || 20,
      search: search || '',
      cityId: cityId ? parseInt(cityId) : null,
      province: province || null,
      status: status !== undefined ? parseInt(status) : null
    });
    res.json({ success: true, ...result });
  } catch (error) {
    Logger.error('Admin get outlets error', { error: error.message, stack: error.stack });
    res.json({ success: true, outlets: [], total: 0, page: 1, pageSize: 20, totalPages: 0 });
  }
});

// 创建网点（管理员）
router.post('/outlets', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { cityId, code, name, address, phone, status } = req.body;
    
    // 检查网点代码是否重复
    if (code) {
      const pool = getPool();
      const [codeRows] = await pool.execute(
        'SELECT id, name FROM outlets WHERE code = ? AND status != -1',
        [code]
      );
      if (codeRows.length > 0) {
        return res.status(400).json(createError(
          ERROR_CODES.INVALID_REQUEST, 
          `网点代码"${code}"已被使用（网点：${codeRows[0].name}），请使用其他代码`
        ));
      }
    }
    
    // 检查网点名称是否重复
    if (name) {
      const pool = getPool();
      const [nameRows] = await pool.execute(
        'SELECT id, code FROM outlets WHERE name = ? AND status != -1',
        [name]
      );
      if (nameRows.length > 0) {
        return res.status(400).json(createError(
          ERROR_CODES.INVALID_REQUEST, 
          `网点名称"${name}"已被使用（代码：${nameRows[0].code}），请使用其他名称`
        ));
      }
    }
    
    const outletId = await createOutlet({
      cityId: parseInt(cityId),
      code,
      name,
      address,
      phone,
      status: status !== undefined ? parseInt(status) : 1,
      adminUserId: req.user.id
    });
    res.json({ success: true, outletId, message: '网点创建成功' });
  } catch (error) {
    Logger.error('Admin create outlet error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '创建网点失败'));
  }
});

// 更新网点（管理员）
router.put('/outlets/:id', requireAuth, requireAdmin, async (req, res) => {
  try {
    const outletId = parseInt(req.params.id);
    if (isNaN(outletId)) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '无效的网点ID'));
    }
    
    const { cityId, code, name, address, phone, status } = req.body;
    const updates = {};
    
    if (cityId !== undefined) updates.city_id = parseInt(cityId);
    if (code !== undefined) updates.code = code;
    if (name !== undefined) updates.name = name;
    if (address !== undefined) updates.address = address;
    if (phone !== undefined) updates.phone = phone;
    if (status !== undefined) updates.status = parseInt(status);
    
    // 检查网点代码是否重复（排除当前网点）
    if (code) {
      const pool = getPool();
      const [codeRows] = await pool.execute(
        'SELECT id, name FROM outlets WHERE code = ? AND id != ? AND status != -1',
        [code, outletId]
      );
      if (codeRows.length > 0) {
        return res.status(400).json(createError(
          ERROR_CODES.INVALID_REQUEST, 
          `网点代码"${code}"已被使用（网点：${codeRows[0].name}），请使用其他代码`
        ));
      }
    }
    
    // 检查网点名称是否重复（排除当前网点）
    if (name) {
      const pool = getPool();
      const [nameRows] = await pool.execute(
        'SELECT id, code FROM outlets WHERE name = ? AND id != ? AND status != -1',
        [name, outletId]
      );
      if (nameRows.length > 0) {
        return res.status(400).json(createError(
          ERROR_CODES.INVALID_REQUEST, 
          `网点名称"${name}"已被使用（代码：${nameRows[0].code}），请使用其他名称`
        ));
      }
    }
    
    const success = await updateOutlet(outletId, updates);
    if (!success) {
      return res.status(404).json(createError(ERROR_CODES.NOT_FOUND, '网点不存在'));
    }
    
    res.json({ success: true, message: '网点更新成功' });
  } catch (error) {
    Logger.error('Admin update outlet error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '更新网点失败'));
  }
});

// 诊断和修复网点城市ID不匹配问题（GET）
router.get('/fix-outlet-city-mismatch', requireAuth, requireAdmin, async (req, res) => {
  try {
    const pool = getPool();
    
    // 1. 查找所有重复的城市名称
    const [duplicateCities] = await pool.execute(`
      SELECT name, province, GROUP_CONCAT(id ORDER BY id) as all_ids, MIN(id) as correct_id
      FROM cities
      WHERE status = 1
      GROUP BY name, province
      HAVING COUNT(*) > 1
    `);
    
    // 2. 为每个重复城市，找出使用了错误ID的网点
    const outletProblems = [];
    
    for (const dupCity of duplicateCities) {
      const allIds = dupCity.all_ids.split(',').map(id => parseInt(id));
      const correctId = dupCity.correct_id;
      const wrongIds = allIds.filter(id => id !== correctId);
      
      // 查找使用了错误ID的网点
      if (wrongIds.length > 0) {
        const [wrongOutlets] = await pool.execute(
          `SELECT id, code, name, city_id FROM outlets WHERE city_id IN (${wrongIds.join(',')}) AND status != -1`
        );
        
        if (wrongOutlets.length > 0) {
          outletProblems.push({
            cityName: dupCity.name,
            province: dupCity.province,
            correctId: correctId,
            wrongIds: wrongIds,
            affectedOutlets: wrongOutlets
          });
        }
      }
    }
    
    res.json({
      success: true,
      duplicateCities: duplicateCities.map(c => ({
        name: c.name,
        province: c.province,
        allIds: c.all_ids,
        correctId: c.correct_id
      })),
      outletProblems: outletProblems,
      totalAffectedOutlets: outletProblems.reduce((sum, p) => sum + p.affectedOutlets.length, 0)
    });
  } catch (error) {
    Logger.error('Fix outlet city mismatch error', { error: error.message });
    res.status(500).json({ success: false, error: error.message });
  }
});

// 执行修复：将错误的city_id替换为正确的（POST）
router.post('/fix-outlet-city-mismatch', requireAuth, requireAdmin, async (req, res) => {
  try {
    const pool = getPool();
    const connection = await pool.getConnection();
    
    try {
      await connection.beginTransaction();
      
      // 1. 查找所有重复的城市名称
      const [duplicateCities] = await connection.execute(`
        SELECT name, province, GROUP_CONCAT(id ORDER BY id) as all_ids, MIN(id) as correct_id
        FROM cities
        WHERE status = 1
        GROUP BY name, province
        HAVING COUNT(*) > 1
      `);
      
      const updates = [];
      
      // 2. 为每个重复城市，更新使用了错误ID的网点
      for (const dupCity of duplicateCities) {
        const allIds = dupCity.all_ids.split(',').map(id => parseInt(id));
        const correctId = dupCity.correct_id;
        const wrongIds = allIds.filter(id => id !== correctId);
        
        if (wrongIds.length > 0) {
          // 更新网点表
          const [result] = await connection.execute(
            `UPDATE outlets SET city_id = ? WHERE city_id IN (${wrongIds.join(',')}) AND status != -1`,
            [correctId]
          );
          
          if (result.affectedRows > 0) {
            updates.push({
              cityName: dupCity.name,
              province: dupCity.province,
              correctId: correctId,
              wrongIds: wrongIds,
              updatedOutlets: result.affectedRows
            });
          }
        }
      }
      
      await connection.commit();
      
      res.json({
        success: true,
        message: '网点城市ID修复完成',
        updates: updates,
        totalUpdated: updates.reduce((sum, u) => sum + u.updatedOutlets, 0)
      });
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  } catch (error) {
    Logger.error('Execute fix outlet city mismatch error', { error: error.message });
    res.status(500).json({ success: false, error: error.message });
  }
});

// 自动生成网点代码（管理员）
router.get('/outlets/generate-code', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { cityId } = req.query;
    
    if (!cityId) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '缺少城市ID'));
    }
    
    const pool = getPool();
    
    // 获取城市信息
    const [cities] = await pool.execute(
      'SELECT id, code, name, province FROM cities WHERE id = ? AND status = 1',
      [cityId]
    );
    
    if (cities.length === 0) {
      return res.status(404).json(createError(ERROR_CODES.INVALID_REQUEST, '城市不存在'));
    }
    
    const city = cities[0];
    const directControlledProvinces = ['北京', '上海', '天津', '重庆', '香港', '澳门', '香港特别行政区', '澳门特别行政区'];
    const isDirectControlled = directControlledProvinces.includes(city.province);
    
    // 生成代码前缀
    let codePrefix;
    if (isDirectControlled) {
      // 直辖市：直接使用城市代码（如 BJ, SH, CQ）
      codePrefix = city.code.toUpperCase();
    } else {
      // 其他城市：省份代码 + 城市代码
      // 先获取省份代码
      const [provinces] = await pool.execute(
        'SELECT code FROM cities WHERE name = province AND province = ? LIMIT 1',
        [city.province]
      );
      
      if (provinces.length > 0) {
        const provinceCode = provinces[0].code;
        // 获取城市代码（从city.code中提取，或使用城市名拼音首字母）
        let cityCode = city.code.toUpperCase();
        
        // 如果城市代码已包含省份前缀，提取纯城市部分
        if (cityCode.startsWith(provinceCode.toUpperCase())) {
          cityCode = cityCode.substring(provinceCode.length);
        }
        
        // 如果城市代码是中文格式（如"ZJ杭州"），转换为拼音
        if (/[\u4e00-\u9fa5]/.test(cityCode)) {
          // 简单映射：杭州->HZ, 宁波->NB 等
          const cityNameMap = {
            '杭州': 'HZ', '宁波': 'NB', '温州': 'WZ', '嘉兴': 'JX', '湖州': 'HU',
            '绍兴': 'SX', '金华': 'JH', '衢州': 'QZ', '舟山': 'ZS', '台州': 'TZ', '丽水': 'LS',
            '南京': 'NJ', '苏州': 'SZ', '无锡': 'WX', '常州': 'CZ', '南通': 'NT',
            '广州': 'GZ', '深圳': 'SZ', '珠海': 'ZH', '东莞': 'DG', '佛山': 'FS',
            '成都': 'CD', '绵阳': 'MY', '西安': 'XA', '武汉': 'WH'
          };
          cityCode = cityNameMap[city.name] || city.name.substring(0, 2).toUpperCase();
        }
        
        codePrefix = provinceCode.toUpperCase() + cityCode;
      } else {
        // 找不到省份代码，使用城市代码
        codePrefix = city.code.toUpperCase();
      }
    }
    
    // 查询该前缀下已有的网点代码，找出最大序号
    const pattern = `${codePrefix}%`;
    const [existingCodes] = await pool.execute(
      'SELECT code FROM outlets WHERE code LIKE ? AND status != -1 ORDER BY code DESC',
      [pattern]
    );
    
    let nextNumber = 1;
    if (existingCodes.length > 0) {
      // 提取所有数字后缀，找出最大值
      const numbers = existingCodes
        .map(row => {
          const match = row.code.match(/(\d+)$/);
          return match ? parseInt(match[1]) : 0;
        })
        .filter(n => n > 0);
      
      if (numbers.length > 0) {
        nextNumber = Math.max(...numbers) + 1;
      }
    }
    
    // 生成新代码
    const newCode = `${codePrefix}${String(nextNumber).padStart(3, '0')}`;
    
    res.json({
      success: true,
      code: newCode,
      prefix: codePrefix,
      number: nextNumber,
      cityName: city.name,
      province: city.province
    });
    
  } catch (error) {
    Logger.error('Generate outlet code error', { error: error.message });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '生成网点代码失败'));
  }
});

// ==================== 用户排行榜 ====================

// 获取用户排行榜（管理员）
router.get('/leaderboard', requireAuth, requireAdmin, async (req, res) => {
  const { metric = 'online_time', period = 'all', limit = 20, province, cityId, outletId } = req.query;
  
  let query = '';
  const params = [];
  const metricValue = metric;
  const periodValue = period;
  const limitValue = limit;
  const provinceValue = province;
  const cityIdValue = cityId;
  const outletIdValue = outletId;
  
  try {
    const pool = getPool();
    
    // 根据指标和周期构建不同的查询
    if (metric === 'file_count') {
      // 文件数量 - 使用聚合查询
      let dateFilter = '';
      if (period === 'day') {
        dateFilter = 'AND DATE(a.created_at) = CURDATE()';
      } else if (period === 'week') {
        dateFilter = 'AND YEARWEEK(a.created_at, 1) = YEARWEEK(CURDATE(), 1)';
      } else if (period === 'month') {
        dateFilter = "AND DATE_FORMAT(a.created_at, '%Y-%m') = DATE_FORMAT(CURDATE(), '%Y-%m')";
      }
      
      query = `
        SELECT 
          u.id,
          u.phone,
          u.nickname,
          u.membership_level,
          ml.name as membership_name,
          o.name as outlet_name,
          COUNT(a.id) as value
        FROM users u
        LEFT JOIN membership_levels ml ON ml.level = u.membership_level
        LEFT JOIN outlets o ON o.id = u.outlet_id
        LEFT JOIN assets a ON a.user_id = u.id ${dateFilter}
        WHERE u.role = 0
      `;
      
    } else if (metric === 'storage_used') {
      // 存储使用 - 使用聚合查询
      let dateFilter = '';
      if (period === 'day') {
        dateFilter = 'AND DATE(a.created_at) = CURDATE()';
      } else if (period === 'week') {
        dateFilter = 'AND YEARWEEK(a.created_at, 1) = YEARWEEK(CURDATE(), 1)';
      } else if (period === 'month') {
        dateFilter = "AND DATE_FORMAT(a.created_at, '%Y-%m') = DATE_FORMAT(CURDATE(), '%Y-%m')";
      }
      
      query = `
        SELECT 
          u.id,
          u.phone,
          u.nickname,
          u.membership_level,
          ml.name as membership_name,
          o.name as outlet_name,
          COALESCE(SUM(a.size), 0) as value
        FROM users u
        LEFT JOIN membership_levels ml ON ml.level = u.membership_level
        LEFT JOIN outlets o ON o.id = u.outlet_id
        LEFT JOIN assets a ON a.user_id = u.id ${dateFilter}
        WHERE u.role = 0
      `;
      
    } else {
      // 在线时长、分享次数、消费 - 使用 user_stats 表
      let valueColumn = '';
      if (metric === 'online_time') {
        if (period === 'day') valueColumn = 'us.today_online_time';
        else if (period === 'week') valueColumn = 'us.week_online_time';
        else if (period === 'month') valueColumn = 'us.month_online_time';
        else valueColumn = 'us.total_online_time';
      } else if (metric === 'share_count') {
        if (period === 'day') valueColumn = 'us.today_share_count';
        else if (period === 'week') valueColumn = 'us.week_share_count';
        else if (period === 'month') valueColumn = 'us.month_share_count';
        else valueColumn = 'us.total_share_count';
      } else if (metric === 'consumption') {
        if (period === 'day') valueColumn = 'us.today_consumption';
        else if (period === 'week') valueColumn = 'us.week_consumption';
        else if (period === 'month') valueColumn = 'us.month_consumption';
        else valueColumn = 'us.total_consumption';
      } else {
        return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '无效的指标类型'));
      }
      
      query = `
        SELECT 
          u.id,
          u.phone,
          u.nickname,
          u.membership_level,
          ml.name as membership_name,
          o.name as outlet_name,
          COALESCE(${valueColumn}, 0) as value
        FROM users u
        LEFT JOIN membership_levels ml ON ml.level = u.membership_level
        LEFT JOIN outlets o ON o.id = u.outlet_id
        LEFT JOIN user_stats us ON us.user_id = u.id
        WHERE u.role = 0
      `;
    }
    
    // 添加区域筛选
    if (outletId) {
      query += ' AND u.outlet_id = ?';
      params.push(parseInt(outletId));
    } else if (cityId) {
      query += ' AND u.city_id = ?';
      params.push(parseInt(cityId));
    } else if (province) {
      query += ' AND u.province = ?';
      params.push(province);
    }
    
    // 对于聚合查询需要 GROUP BY
    if (metric === 'file_count' || metric === 'storage_used') {
      query += ' GROUP BY u.id HAVING value > 0';
    }
    
    // MySQL 的 LIMIT 子句不能使用占位符，需要直接拼接数字
    const limitNum = parseInt(limit) || 20;
    query += ` ORDER BY value DESC LIMIT ${limitNum}`;
    
    Logger.debug('Leaderboard query', { query, params, metric, period, limit: limitNum });
    
    const [leaderboard] = await pool.execute(query, params);
    
    Logger.operation('ADMIN_GET_LEADERBOARD', req.user.id, { metric, period, limit, province, cityId, outletId });
    
    res.json({
      success: true,
      leaderboard
    });
  } catch (error) {
    Logger.error('Get leaderboard error', { 
      error: error.message, 
      stack: error.stack,
      metric: metricValue || 'unknown',
      period: periodValue || 'unknown',
      limit: limitValue || 'unknown',
      province: provinceValue || 'unknown',
      cityId: cityIdValue || 'unknown',
      outletId: outletIdValue || 'unknown',
      query: query || 'N/A',
      params: params || []
    });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '获取排行榜失败: ' + error.message));
  }
});

// ==================== 资源处理中心 ====================

// 获取处理统计数据（管理员）
router.get('/processing/stats', requireAuth, requireAdmin, async (req, res) => {
  try {
    const pool = getPool();
    
    // 用户上传待处理 (source=1, status=1)
    const [userPending] = await pool.execute(
      'SELECT COUNT(*) as count FROM assets WHERE processing_source = 1 AND processing_status = 1'
    );
    
    // 网点上传待处理 (source=2, status=1)
    const [outletPending] = await pool.execute(
      'SELECT COUNT(*) as count FROM assets WHERE processing_source = 2 AND processing_status = 1'
    );
    
    // 今日已处理
    const [todayCompleted] = await pool.execute(
      'SELECT COUNT(*) as count FROM assets WHERE processing_status = 3 AND DATE(processing_updated_at) = CURDATE()'
    );
    
    // 总待处理
    const [totalPending] = await pool.execute(
      'SELECT COUNT(*) as count FROM assets WHERE processing_status IN (1, 2)'
    );
    
    res.json({
      success: true,
      user_pending: userPending[0].count,
      outlet_pending: outletPending[0].count,
      today_completed: todayCompleted[0].count,
      total_pending: totalPending[0].count
    });
  } catch (error) {
    Logger.error('Get processing stats error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '获取统计数据失败'));
  }
});

// 获取待处理文件列表（管理员）
router.get('/processing/files', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { source, status, search } = req.query;
    const pool = getPool();
    
    let query = `
      SELECT 
        a.id,
        a.user_id,
        a.name,
        a.type,
        a.size,
        a.oss_key,
        a.processing_status,
        a.processing_source,
        a.processing_notes,
        a.processing_updated_at,
        a.processed_at,
        a.created_at,
        u.phone as user_phone,
        u.nickname as user_name,
        lp.nickname AS last_processed_by_name,
        lp.phone AS last_processed_by_phone
      FROM assets a
      LEFT JOIN users u ON u.id = a.user_id
      LEFT JOIN users lp ON lp.id = a.last_processed_by
      WHERE 1=1
    `;
    
    const params = [];
    
    // 筛选来源
    if (source !== undefined && source !== null && source !== '') {
      query += ' AND a.processing_source = ?';
      params.push(parseInt(source, 10));
    }
    
    // 筛选状态
    if (status !== undefined && status !== null && status !== '') {
      query += ' AND a.processing_status = ?';
      params.push(parseInt(status, 10));
    } else {
      // 默认只显示待处理和处理中的
      query += ' AND a.processing_status IN (1, 2)';
    }
    
    // 搜索
    if (search) {
      query += ' AND (a.name LIKE ? OR u.phone LIKE ? OR u.nickname LIKE ?)';
      const searchPattern = `%${search}%`;
      params.push(searchPattern, searchPattern, searchPattern);
    }
    
    query += ' ORDER BY a.created_at DESC LIMIT 1000';
    
    const [files] = await pool.execute(query, params);
    
    Logger.operation('ADMIN_GET_PROCESSING_FILES', req.user.id, { 
      source, status, search, 
      resultCount: files.length 
    });
    
    res.json({
      success: true,
      files
    });
  } catch (error) {
    Logger.error('Get processing files error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '获取文件列表失败'));
  }
});

// 更新文件处理状态（管理员）
router.put('/processing/files/:fileId/status', requireAuth, requireAdmin, async (req, res) => {
  try {
    const fileId = parseInt(req.params.fileId, 10);
    const { status, source, notes } = req.body;
    
    if (!fileId || Number.isNaN(fileId)) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '文件ID无效'));
    }
    
    await updateAssetProcessing(fileId, {
      status: status !== undefined ? parseInt(status, 10) : undefined,
      source: source !== undefined ? parseInt(source, 10) : undefined,
      notes,
      updatedBy: req.user.id
    });
    
    Logger.operation('ADMIN_UPDATE_PROCESSING_STATUS', req.user.id, { fileId, status, source });
    
    res.json({ success: true, message: '状态已更新' });
  } catch (error) {
    Logger.error('Update processing status error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '更新状态失败'));
  }
});

// 更新文件处理备注（管理员）
router.put('/processing/files/:fileId/notes', requireAuth, requireAdmin, async (req, res) => {
  try {
    const fileId = parseInt(req.params.fileId, 10);
    const { notes } = req.body;
    
    if (!fileId || Number.isNaN(fileId)) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '文件ID无效'));
    }

    await updateAssetProcessing(fileId, {
      notes,
      updatedBy: req.user.id
    });
    
    Logger.operation('ADMIN_UPDATE_PROCESSING_NOTES', req.user.id, { fileId, notes });
    
    res.json({ success: true, message: '备注已更新' });
  } catch (error) {
    Logger.error('Update processing notes error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '更新备注失败'));
  }
});

// 批量更新文件处理状态/来源/备注（管理员）
router.put('/processing/files/batch', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { fileIds, status, source, notes } = req.body;
    if (!Array.isArray(fileIds) || fileIds.length === 0) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '请选择要更新的文件'));
    }

    const normalizedIds = fileIds
      .map(id => parseInt(id, 10))
      .filter(id => !Number.isNaN(id));

    if (normalizedIds.length === 0) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '文件ID无效'));
    }

    const updates = [];
    const params = [];
    let statusInt;

    if (status !== undefined && status !== null) {
      statusInt = parseInt(status, 10);
      updates.push('processing_status = ?');
      params.push(statusInt);
      updates.push('processed_at = ?');
      params.push(statusInt === 3 ? new Date() : null);
    }

    if (source !== undefined && source !== null) {
      updates.push('processing_source = ?');
      params.push(parseInt(source, 10));
    }

    if (notes !== undefined) {
      updates.push('processing_notes = ?');
      params.push(notes || null);
    }

    if (updates.length === 0) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '缺少要更新的字段'));
    }

    updates.push('processing_updated_at = NOW()');
    updates.push('last_processed_by = ?');
    params.push(req.user.id);

    const placeholders = normalizedIds.map(() => '?').join(',');
    params.push(...normalizedIds);

    const pool = getPool();
    await pool.execute(
      `UPDATE assets SET ${updates.join(', ')} WHERE id IN (${placeholders})`,
      params
    );

    Logger.operation('ADMIN_BATCH_UPDATE_PROCESSING', req.user.id, { fileIds: normalizedIds, status, source, notes });

    res.json({ success: true, message: '批量更新成功', affected: normalizedIds.length });
  } catch (error) {
    Logger.error('Batch update processing error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '批量更新失败'));
  }
});

// ==================== 手机号归属地查询 ====================

// 根据手机号查询归属地（管理员）
router.get('/phone-location', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { phone } = req.query;
    if (!phone) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '缺少手机号参数'));
    }
    
    // 简单的手机号归属地判断（基于号段）
    const phonePrefix = phone.substring(0, 7);
    const pool = getPool();
    const [rows] = await pool.execute(
      'SELECT id, name FROM cities WHERE FIND_IN_SET(?, phone_prefixes) > 0 LIMIT 1',
      [phonePrefix]
    );
    
    if (rows.length > 0) {
      res.json({ success: true, city: rows[0] });
    } else {
      res.json({ success: true, city: null });
    }
  } catch (error) {
    Logger.error('Admin phone location error', { error: error.message, stack: error.stack });
    res.json({ success: true, city: null });
  }
});

// ==================== 用户反馈管理 API ====================

// 获取所有用户反馈（发送给系统客服助手的消息）
router.get('/feedback', requireAuth, requireAdmin, async (req, res) => {
  try {
    const pool = getPool();
    const page = parseInt(req.query.page) || 1;
    const pageSize = parseInt(req.query.pageSize) || 20;
    const offset = (page - 1) * pageSize;
    const status = req.query.status; // 可选：已读/未读筛选
    const userId = req.query.userId; // 可选：按用户ID筛选
    
    // 构建查询条件
    let whereConditions = ['m.receiver_id = 0', 'm.status != 0']; // 只查询发送给系统客服（ID=0）的消息
    const queryParams = [];
    
    if (status === 'unread') {
      whereConditions.push('m.is_read = 0');
    } else if (status === 'read') {
      whereConditions.push('m.is_read = 1');
    }
    
    if (userId) {
      whereConditions.push('m.sender_id = ?');
      queryParams.push(parseInt(userId));
    }
    
    const whereClause = whereConditions.length > 0 ? 'WHERE ' + whereConditions.join(' AND ') : '';
    
    // 获取总数
    const [countRows] = await pool.execute(`
      SELECT COUNT(*) as total
      FROM messages m
      ${whereClause}
    `, queryParams);
    const total = countRows[0].total;
    
    // 获取反馈列表（包含用户信息）
    const [rows] = await pool.execute(`
      SELECT 
        m.id,
        m.sender_id,
        m.content,
        m.message_type,
        m.asset_id,
        m.is_read,
        m.created_at,
        m.status,
        u.phone,
        u.nickname,
        u.avatar_url
      FROM messages m
      LEFT JOIN users u ON m.sender_id = u.id
      ${whereClause}
      ORDER BY m.created_at DESC
      LIMIT ? OFFSET ?
    `, [...queryParams, pageSize, offset]);
    
    Logger.operation('ADMIN_VIEW_FEEDBACK', req.user.id, { page, pageSize, total });
    
    res.json({
      success: true,
      feedback: rows,
      pagination: {
        page,
        pageSize,
        total,
        totalPages: Math.ceil(total / pageSize)
      }
    });
  } catch (error) {
    Logger.error('Admin view feedback error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '获取反馈列表失败: ' + error.message));
  }
});

// 标记反馈为已读
router.post('/feedback/:messageId/read', requireAuth, requireAdmin, async (req, res) => {
  try {
    const messageId = parseInt(req.params.messageId);
    const pool = getPool();
    
    // 验证消息是否存在且是发送给系统客服的
    const [rows] = await pool.execute(
      'SELECT id FROM messages WHERE id = ? AND receiver_id = 0',
      [messageId]
    );
    
    if (rows.length === 0) {
      return res.status(404).json(createError(ERROR_CODES.NOT_FOUND, '反馈消息不存在'));
    }
    
    // 标记为已读
    await pool.execute(
      'UPDATE messages SET is_read = 1 WHERE id = ?',
      [messageId]
    );
    
    Logger.operation('ADMIN_MARK_FEEDBACK_READ', req.user.id, { messageId });
    
    res.json({ success: true, message: '标记为已读成功' });
  } catch (error) {
    Logger.error('Admin mark feedback read error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '标记已读失败: ' + error.message));
  }
});

// 批量标记反馈为已读
router.post('/feedback/batch-read', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { messageIds } = req.body;
    
    if (!messageIds || !Array.isArray(messageIds) || messageIds.length === 0) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '请选择要标记的消息'));
    }
    
    const pool = getPool();
    const placeholders = messageIds.map(() => '?').join(',');
    
    // 批量标记为已读（只标记发送给系统客服的消息）
    const [result] = await pool.execute(
      `UPDATE messages SET is_read = 1 WHERE id IN (${placeholders}) AND receiver_id = 0`,
      messageIds
    );
    
    Logger.operation('ADMIN_BATCH_MARK_FEEDBACK_READ', req.user.id, { messageIds, affected: result.affectedRows });
    
    res.json({ success: true, message: `已标记 ${result.affectedRows} 条反馈为已读` });
  } catch (error) {
    Logger.error('Admin batch mark feedback read error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '批量标记已读失败: ' + error.message));
  }
});

// 更新反馈状态
router.put('/feedback/:messageId/status', requireAuth, requireAdmin, async (req, res) => {
  try {
    const messageId = parseInt(req.params.messageId);
    const { feedbackStatus } = req.body;
    
    if (!feedbackStatus || !['pending', 'processing', 'resolved', 'closed'].includes(feedbackStatus)) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '反馈状态无效，必须是：pending, processing, resolved, closed'));
    }
    
    const pool = getPool();
    
    // 验证反馈消息是否存在且是发送给系统客服的
    const [feedbackRows] = await pool.execute(
      'SELECT id FROM messages WHERE id = ? AND receiver_id = 0',
      [messageId]
    );
    
    if (feedbackRows.length === 0) {
      return res.status(404).json(createError(ERROR_CODES.NOT_FOUND, '反馈消息不存在'));
    }
    
    // 更新反馈状态
    await pool.execute(
      'UPDATE messages SET feedback_status = ? WHERE id = ?',
      [feedbackStatus, messageId]
    );
    
    Logger.operation('ADMIN_UPDATE_FEEDBACK_STATUS', req.user.id, { messageId, feedbackStatus });
    
    res.json({ success: true, message: '反馈状态更新成功' });
  } catch (error) {
    Logger.error('Admin update feedback status error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '更新反馈状态失败: ' + error.message));
  }
});

// 智能体指定聊天人管理
// 获取智能体的指定聊天人列表
router.get('/ai-agents/:agentId/chat-users', requireAuth, requireAdmin, async (req, res) => {
  try {
    const agentId = parseInt(req.params.agentId);
    const pool = getPool();
    
    // 从关联表获取指定聊天人
    const [users] = await pool.execute(`
      SELECT u.id, u.phone, u.nickname, u.avatar_url, acu.status, acu.priority, acu.created_at
      FROM ai_agent_chat_users acu
      INNER JOIN users u ON acu.user_id = u.id
      WHERE acu.agent_id = ? AND acu.status = 1
      ORDER BY acu.priority ASC, acu.created_at ASC
    `, [agentId]);
    
    res.json({
      success: true,
      users: users || []
    });
  } catch (error) {
    Logger.error('获取智能体指定聊天人失败:', error);
    res.status(500).json({
      success: false,
      error: '获取失败: ' + error.message
    });
  }
});

// 设置智能体的指定聊天人
router.put('/ai-agents/:agentId/chat-users', requireAuth, requireAdmin, async (req, res) => {
  try {
    const agentId = parseInt(req.params.agentId);
    const { userIds } = req.body; // 用户ID数组
    
    if (!Array.isArray(userIds)) {
      return res.status(400).json({
        success: false,
        error: 'userIds必须是数组'
      });
    }
    
    const pool = getPool();
    
    // 验证智能体存在
    const [agents] = await pool.execute('SELECT id FROM ai_agents WHERE id = ?', [agentId]);
    if (agents.length === 0) {
      return res.status(404).json({
        success: false,
        error: '智能体不存在'
      });
    }
    
    // 验证用户存在
    if (userIds.length > 0) {
      const placeholders = userIds.map(() => '?').join(',');
      const [users] = await pool.execute(
        `SELECT id FROM users WHERE id IN (${placeholders})`,
        userIds
      );
      if (users.length !== userIds.length) {
        return res.status(400).json({
          success: false,
          error: '部分用户不存在'
        });
      }
    }
    
    // 先删除现有的指定聊天人
    await pool.execute(
      'DELETE FROM ai_agent_chat_users WHERE agent_id = ?',
      [agentId]
    );
    
    // 插入新的指定聊天人
    if (userIds.length > 0) {
      const values = userIds.map((userId, index) => `(?, ?, 1, 100, NOW(), NOW())`).join(', ');
      const params = userIds.flatMap(userId => [agentId, userId]);
      await pool.execute(
        `INSERT INTO ai_agent_chat_users (agent_id, user_id, status, priority, created_at, updated_at) VALUES ${values}`,
        params
      );
    }
    
    Logger.operation('AGENT_CHAT_USERS_UPDATED', req.user.id, { agentId, userIds });
    
    res.json({
      success: true,
      message: `已设置 ${userIds.length} 个指定聊天人`
    });
  } catch (error) {
    Logger.error('设置智能体指定聊天人失败:', error);
    res.status(500).json({
      success: false,
      error: '设置失败: ' + error.message
    });
  }
});

// 清除智能体的指定聊天人（允许所有用户聊天）
router.delete('/ai-agents/:agentId/chat-users', requireAuth, requireAdmin, async (req, res) => {
  try {
    const agentId = parseInt(req.params.agentId);
    const pool = getPool();
    
    // 删除所有指定聊天人
    await pool.execute(
      'DELETE FROM ai_agent_chat_users WHERE agent_id = ?',
      [agentId]
    );
    
    Logger.operation('AGENT_CHAT_USERS_CLEARED', req.user.id, { agentId });
    
    res.json({
      success: true,
      message: '已清除指定聊天人，所有用户都可以聊天'
    });
  } catch (error) {
    Logger.error('清除智能体指定聊天人失败:', error);
    res.status(500).json({
      success: false,
      error: '清除失败: ' + error.message
    });
  }
});

// 管理员回复用户反馈（以系统客服身份）
router.post('/feedback/:messageId/reply', requireAuth, requireAdmin, async (req, res) => {
  try {
    const messageId = parseInt(req.params.messageId);
    const { content } = req.body;
    const adminId = req.user.id;
    
    if (!content || !content.trim()) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '回复内容不能为空'));
    }
    
    if (content.length > 1000) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '回复内容不能超过1000字'));
    }
    
    const pool = getPool();
    
    // 验证反馈消息是否存在且是发送给系统客服的
    const [feedbackRows] = await pool.execute(
      'SELECT sender_id, receiver_id FROM messages WHERE id = ? AND receiver_id = 0',
      [messageId]
    );
    
    if (feedbackRows.length === 0) {
      return res.status(404).json(createError(ERROR_CODES.NOT_FOUND, '反馈消息不存在'));
    }
    
    const feedback = feedbackRows[0];
    const userId = feedback.sender_id; // 原反馈的发送者（用户）
    const systemServiceUserId = 0; // 系统客服助手ID
    
    // 确保系统客服用户存在
    const { ensureSystemServiceUser } = require('../models/user');
    await ensureSystemServiceUser();
    
    // 以系统客服身份（ID=0）向用户发送回复消息
    const { sendMessage } = require('../models/message');
    const replyMessageId = await sendMessage(
      systemServiceUserId, // 发送者：系统客服（ID=0）
      userId,              // 接收者：原反馈的用户
      content.trim(),      // 回复内容
      1,                   // 消息类型：文本
      null,                // attachmentUrl
      null,                // assetId
      null,                // shareId
      null                 // groupId
    );
    
    // 标记原反馈为已读（如果还未标记）
    await pool.execute(
      'UPDATE messages SET is_read = 1 WHERE id = ?',
      [messageId]
    );
    
    Logger.operation('ADMIN_REPLY_FEEDBACK', adminId, { 
      feedbackMessageId: messageId, 
      replyMessageId, 
      userId,
      contentLength: content.length 
    });
    
    res.json({ 
      success: true, 
      message: '回复成功',
      replyMessageId,
      userId
    });
  } catch (error) {
    Logger.error('Admin reply feedback error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '回复失败: ' + error.message));
  }
});

// ==================== 前端错误管理 API ====================

// 获取前端错误列表
router.get('/errors', requireAuth, requireAdmin, async (req, res) => {
  try {
    const {
      page = 1,
      pageSize = 20,
      type = null,
      resolved = null,
      userId = null,
      startDate = null,
      endDate = null,
      search = null
    } = req.query;
    
    const options = {
      page: parseInt(page) || 1,
      pageSize: parseInt(pageSize) || 20,
      type: type && type !== 'all' ? type : null,
      resolved: resolved && resolved !== 'all' ? (resolved === 'true' || resolved === '1' ? true : resolved === 'false' || resolved === '0' ? false : null) : null,
      userId: userId ? parseInt(userId) : null,
      startDate: startDate || null,
      endDate: endDate || null,
      search: search && search.trim() ? search.trim() : null
    };
    
    const result = await getErrors(options);
    
    Logger.operation('ADMIN_GET_ERRORS', req.user.id, { options });
    
    res.json({
      success: true,
      ...result
    });
  } catch (error) {
    Logger.error('Admin get errors error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '获取错误列表失败: ' + error.message));
  }
});

// 获取错误详情
router.get('/errors/:id', requireAuth, requireAdmin, async (req, res) => {
  try {
    const id = parseInt(req.params.id);
    
    if (isNaN(id)) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '错误ID无效'));
    }
    
    const error = await getErrorById(id);
    
    if (!error) {
      return res.status(404).json(createError(ERROR_CODES.NOT_FOUND, '错误不存在'));
    }
    
    Logger.operation('ADMIN_GET_ERROR_DETAIL', req.user.id, { errorId: id });
    
    res.json({
      success: true,
      error
    });
  } catch (error) {
    Logger.error('Admin get error detail error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '获取错误详情失败: ' + error.message));
  }
});

// 标记错误为已解决
router.put('/errors/:id/resolve', requireAuth, requireAdmin, async (req, res) => {
  try {
    const id = parseInt(req.params.id);
    const { notes } = req.body;
    
    if (isNaN(id)) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '错误ID无效'));
    }
    
    await resolveError(id, req.user.id, notes || null);
    
    Logger.operation('ADMIN_RESOLVE_ERROR', req.user.id, { errorId: id, notes });
    
    res.json({
      success: true,
      message: '错误已标记为已解决'
    });
  } catch (error) {
    Logger.error('Admin resolve error error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '标记错误失败: ' + error.message));
  }
});

// 获取错误统计信息
router.get('/errors/stats', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { startDate = null, endDate = null } = req.query;
    
    const options = {
      startDate: startDate || null,
      endDate: endDate || null
    };
    
    const stats = await getErrorStats(options);
    
    Logger.operation('ADMIN_GET_ERROR_STATS', req.user.id, { options });
    
    res.json({
      success: true,
      stats
    });
  } catch (error) {
    Logger.error('Admin get error stats error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '获取错误统计失败: ' + error.message));
  }
});

// ==================== BananaPro API配置管理 ====================

// 获取BananaPro API配置（公开接口，供BananaPro前端使用）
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
    
    // 构建返回的配置对象（与BananaPro期望的格式一致）
    const result = {
      apiKey: config.apiKey,
      apiKeys: config.apiKeys,
      baseUrl: config.baseUrl,
      baseUrls: config.baseUrls
    };
    
    res.json({
      success: true,
      config: result
    });
  } catch (error) {
    Logger.error('获取BananaPro API配置失败:', error);
    res.status(500).json({
      success: false,
      error: '获取配置失败'
    });
  }
});

// 获取所有BananaPro API配置（管理员）
router.get('/banana-pro/configs', requireAuth, requireAdmin, async (req, res) => {
  try {
    const configs = await getAllApiConfigs();
    res.json({
      success: true,
      configs
    });
  } catch (error) {
    Logger.error('获取所有BananaPro API配置失败:', error);
    res.status(500).json({
      success: false,
      error: '获取配置列表失败'
    });
  }
});

// 更新BananaPro API配置（管理员）
router.put('/banana-pro/config/:configKey', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { configKey } = req.params;
    const configData = req.body;
    const userId = await getCurrentUserId(req);
    
    // 验证配置数据
    if (configData.configName && typeof configData.configName !== 'string') {
      return res.status(400).json({
        success: false,
        error: '配置名称必须是字符串'
      });
    }
    
    if (configData.apiKeys && !Array.isArray(configData.apiKeys)) {
      return res.status(400).json({
        success: false,
        error: 'API密钥数组格式错误'
      });
    }
    
    if (configData.baseUrls && !Array.isArray(configData.baseUrls)) {
      return res.status(400).json({
        success: false,
        error: 'API端点数组格式错误'
      });
    }
    
    const success = await updateApiConfig(configKey, configData, userId);
    
    if (!success) {
      return res.status(404).json({
        success: false,
        error: '配置不存在或更新失败'
      });
    }
    
    res.json({
      success: true,
      message: '配置更新成功'
    });
  } catch (error) {
    Logger.error('更新BananaPro API配置失败:', error);
    res.status(500).json({
      success: false,
      error: '更新配置失败'
    });
  }
});

// 创建BananaPro API配置（管理员）
router.post('/banana-pro/config', requireAuth, requireAdmin, async (req, res) => {
  try {
    const configData = req.body;
    const userId = await getCurrentUserId(req);
    
    // 验证必填字段
    if (!configData.configKey || !configData.configName) {
      return res.status(400).json({
        success: false,
        error: '配置键和配置名称不能为空'
      });
    }
    
    // 验证至少有一个API配置
    if (!configData.apiKey && !configData.apiKeys) {
      return res.status(400).json({
        success: false,
        error: '至少需要配置一个API密钥'
      });
    }
    
    if (!configData.baseUrl && !configData.baseUrls) {
      return res.status(400).json({
        success: false,
        error: '至少需要配置一个API端点'
      });
    }
    
    try {
      await createApiConfig(configData, userId);
      res.json({
        success: true,
        message: '配置创建成功'
      });
    } catch (error) {
      if (error.code === 'ER_DUP_ENTRY') {
        return res.status(409).json({
          success: false,
          error: '配置键已存在'
        });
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

// ==================== BananaPro 预设数据管理 ====================

// 从 OpenNana 链接导入一条提示词为系统模板（需管理员，必须放在 /templates/:id 之前）
router.post('/banana-pro/templates/import-from-url', requireAuth, requireAdmin, async (req, res) => {
  try {
    const url = req.body && req.body.url;
    if (!url || typeof url !== 'string' || (!url.startsWith('http://') && !url.startsWith('https://'))) {
      return res.status(400).json({ success: false, error: '请提供有效的链接（如 https://opennana.com/awesome-prompt-gallery/prompt-xxx）' });
    }
    const decodeHtmlEntities = (str) => {
      if (!str || typeof str !== 'string') return '';
      return str
        .replace(/&quot;/g, '"')
        .replace(/&amp;/g, '&')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&#39;|&apos;/g, "'")
        .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(parseInt(n, 10)))
        .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCharCode(parseInt(n, 16)));
    };
    const stripHtml = (html) => {
      if (!html || typeof html !== 'string') return '';
      let out = html.replace(/<script[\s\S]*?<\/script>/gi, '').replace(/<style[\s\S]*?<\/style>/gi, '');
      out = out.replace(/<br\s*\/?>/gi, '\n').replace(/<\/pre>/gi, '\n').replace(/<\/p>/gi, '\n').replace(/<\/div>/gi, '\n');
      out = out.replace(/<[^>]+>/g, ' ');
      out = out.replace(/[ \t]+/g, ' ').replace(/\n\s*\n/g, '\n\n').trim();
      return decodeHtmlEntities(out);
    };
    const resFetch = await fetch(url, {
      headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' }
    });
    if (!resFetch.ok) {
      return res.status(502).json({ success: false, error: `抓取页面失败: HTTP ${resFetch.status}` });
    }
    const html = await resFetch.text();
    const titleMatch = html.match(/<title>([^<]+)<\/title>/i);
    const rawTitle = titleMatch ? titleMatch[1].trim() : '';
    const name = rawTitle.split(/\s*\|\s*/)[0].trim() || `OpenNana 导入 ${new Date().toLocaleDateString('zh-CN')}`;
    // 支持 "English" / "英文" 与 "中文" / "提示词"；优先用「📝 提示词」/「## 提示词」定位正文区，避免抓到导航「提示词库」
    let englishIdx = html.indexOf('English');
    if (englishIdx === -1) englishIdx = html.indexOf('english');
    if (englishIdx === -1) englishIdx = html.indexOf('英文');
    let cnIdx = -1;
    let cnStartOffset = 0;
    const sectionMarker = html.indexOf('📝 提示词');
    if (sectionMarker !== -1) {
      cnIdx = sectionMarker;
      cnStartOffset = '📝 提示词'.length;
    } else {
      const h2Marker = html.indexOf('## 提示词');
      if (h2Marker !== -1) {
        cnIdx = h2Marker;
        cnStartOffset = '## 提示词'.length;
      }
    }
    if (cnIdx === -1) {
      cnIdx = html.indexOf('中文');
      if (cnIdx !== -1) cnStartOffset = 2;
      else {
        const firstPrompt = html.indexOf('提示词');
        if (firstPrompt !== -1) {
          cnIdx = firstPrompt;
          cnStartOffset = 3;
        }
      }
    }
    const endMarkers = ['更多推荐', '###', '<h2', '<h3', '<h4'];
    const findBlockEnd = (str) => {
      const indices = endMarkers.map((m) => str.indexOf(m)).filter((i) => i >= 0);
      return indices.length ? Math.min(...indices) : str.length;
    };
    let promptEn = '';
    let promptCn = '';
    if (englishIdx !== -1) {
      const afterEn = html.slice(englishIdx);
      const endEn = findBlockEnd(afterEn);
      const blockEn = endEn > 0 ? afterEn.slice(0, Math.min(endEn, 8000)) : afterEn.slice(0, 8000);
      promptEn = stripHtml(blockEn).replace(/^(?:English|english|英文)\s*复制\s*/i, '').trim();
    }
    if (cnIdx !== -1) {
      const afterCn = html.slice(cnIdx + cnStartOffset);
      const endCn = findBlockEnd(afterCn);
      const blockCn = endCn > 0 ? afterCn.slice(0, Math.min(endCn, 8000)) : afterCn.slice(0, 8000);
      promptCn = stripHtml(blockCn).replace(/^中文\s*复制\s*/i, '').trim();
      // 若中文块像是导航（以「词库」「OpenNana」等开头），视为无效，避免覆盖正确的英文块
      if (promptCn && /^(词\s*库|库\s*|OpenNana\s+OpenNana|返回首页|我的收藏)/i.test(promptCn.trim())) {
        promptCn = '';
      }
    }
    // 优先使用中文提示词，若无则用英文；去掉页面「复制」按钮被一起抓进来的开头文字
    let prompt = (promptCn || promptEn || '').slice(0, 8000);
    prompt = prompt.replace(/^复制\s*/, '').trim();
    // 若仍像导航/按钮碎片（含大量 OpenNana、<button 等），优先用英文块
    if (promptEn && (/OpenNana\s+OpenNana|<\s*button|inline-flex\s+items-center/i.test(prompt) || prompt.length < 50)) {
      prompt = promptEn.replace(/^复制\s*/, '').trim().slice(0, 8000);
    }
    prompt = decodeHtmlEntities(prompt);
    if (!prompt) {
      return res.status(400).json({ success: false, error: '该页面未解析到提示词（未找到 English/英文/中文 区块）' });
    }
    // 描述留空或简短说明，不把另一种语言整段塞进描述
    const description = null;

    // 缩略图：优先 og:image，否则取页面第一张示例图
    let thumbnailUrl = null;
    const ogImage = html.match(/<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i) || html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:image["']/i);
    if (ogImage && ogImage[1]) {
      thumbnailUrl = ogImage[1].startsWith('http') ? ogImage[1] : `https://opennana.com${ogImage[1].startsWith('/') ? '' : '/'}${ogImage[1]}`;
    }
    if (!thumbnailUrl) {
      const firstImg = html.match(/<img[^>]+src=["']([^"']+)["']/i);
      if (firstImg && firstImg[1] && !firstImg[1].startsWith('data:')) {
        thumbnailUrl = firstImg[1].startsWith('http') ? firstImg[1] : `https://opennana.com${firstImg[1].startsWith('/') ? '' : '/'}${firstImg[1]}`;
      }
    }

    // 从页面抓取的英文标签 -> 对应到程序内标签系统的 name_en（再查表得到中文名）
    const importedToSystemNameEn = {
      character: 'Character',
      portrait: 'Character',
      nature: 'Nature',
      scene: 'Landscape',
      illustration: 'Cartoon',
      photography: 'Realistic',
      style: 'Minimalist',
      'paper-craft': 'Cartoon',
      product: 'Technology',
      realistic: 'Realistic',
      anime: 'Anime',
      cartoon: 'Cartoon',
      landscape: 'Landscape',
      architecture: 'Architecture',
      food: 'Food',
      technology: 'Technology',
      animal: 'Animal',
      cyberpunk: 'Cyberpunk',
      vintage: 'Vintage',
      minimalist: 'Minimalist'
    };
    const tagBlock = html.match(/character|illustration|nature|portrait|photography|paper-craft|product|scene|style|realistic|anime|cartoon|landscape|architecture|food|technology|animal|cyberpunk|vintage|minimalist/gi);
    const rawTags = tagBlock ? [...new Set(tagBlock)].map((t) => t.toLowerCase()) : [];
    let tags = [];
    try {
      const pool = require('../models/db').getPool();
      const [systemTagRows] = await pool.execute(
        'SELECT name, name_en FROM banana_pro_template_tags WHERE name_en IS NOT NULL AND name_en != ""'
      );
      const nameEnToName = {};
      systemTagRows.forEach((r) => {
        const en = (r.name_en || '').trim();
        if (en) nameEnToName[en.toLowerCase()] = r.name;
      });
      const seen = new Set();
      for (const raw of rawTags) {
        const nameEn = importedToSystemNameEn[raw];
        if (!nameEn) continue;
        const zhName = nameEnToName[nameEn.toLowerCase()];
        if (zhName && !seen.has(zhName)) {
          seen.add(zhName);
          tags.push(zhName);
        }
      }
    } catch (e) {
      Logger.warn('从链接导入时解析系统标签失败，使用原始标签', e.message);
    }
    if (tags.length === 0) {
      tags = rawTags.length ? rawTags.slice(0, 5) : ['OpenNana'];
    }
    const templatePayload = {
      name,
      description: description,
      thumbnail_url: thumbnailUrl || undefined,
      type: 'template',
      category: tags[0] || null,
      tags,
      data: {
        prompt: prompt,
        promptTemplate: prompt,
        negativePrompt: 'blurry, low quality, distorted',
        aspectRatio: 'auto',
        resolution: '1K',
        outputFormat: 'jpg',
        steps: '30',
        guidanceScale: '7.5',
        generationNodes: [],
        uploadedImages: [],
        uploadedImagesData: []
      },
      isSystem: true,
      isPublic: true,
      status: 'published',
      language: 'zh-CN'
    };
    const result = await createTemplate(templatePayload, null);
    return res.json({
      success: true,
      template: { id: result.id, name: result.name, shareCode: result.shareCode },
      message: '已从链接导入到模板库'
    });
  } catch (error) {
    if (error.code === 'ER_DUP_ENTRY' || (error.message && error.message.includes('Duplicate'))) {
      return res.status(409).json({ success: false, error: '同名模板已存在，未重复添加' });
    }
    Logger.error('从链接导入BananaPro模板失败:', error);
    return res.status(500).json({ success: false, error: error.message || '导入失败' });
  }
});

// 获取预设列表（公开接口，支持系统预设和用户预设）
router.get('/banana-pro/templates', optionalAuth, async (req, res) => {
  try {
    const userId = req.user ? req.user.id : null;
    const {
      type,
      application_type,
      category,
      status,
      isSystem,
      isPublic,
      search,
      frequent,
      favorites,
      page = 1,
      pageSize = 20,
      orderBy = 'created_at',
      order = 'DESC'
    } = req.query;

    const { getPool } = require('../models/db');
    const pool = getPool();

    // 常用：按用户使用次数排序（仅登录用户）
    if (frequent === '1' && userId) {
      const limit = Math.max(1, Math.min(parseInt(pageSize) || 50, 200));
      let freqQuery = `
        SELECT t.* FROM banana_pro_templates t
        INNER JOIN (
          SELECT template_id, COUNT(*) as use_count
          FROM banana_pro_template_usage
          WHERE user_id = ?
          GROUP BY template_id
          ORDER BY use_count DESC
          LIMIT ${limit}
        ) u ON t.id = u.template_id
        WHERE t.status = 'published'
      `;
      const freqParams = [userId];
      if (application_type) {
        freqQuery += ` AND (
          (t.application_types IS NOT NULL AND t.application_types != '' AND JSON_CONTAINS(t.application_types, JSON_QUOTE(?)))
          OR t.application_type = ?
        )`;
        freqParams.push(application_type, application_type);
      }
      if (search && String(search).trim()) {
        freqQuery += ' AND (t.name LIKE ? OR t.description LIKE ?)';
        const freqSearchPattern = `%${String(search).trim()}%`;
        freqParams.push(freqSearchPattern, freqSearchPattern);
      }
      freqQuery += ' ORDER BY u.use_count DESC';
      console.log('[常用API] SQL:', freqQuery);
      console.log('[常用API] 参数:', freqParams);
      const [freqRows] = await pool.execute(freqQuery, freqParams);
      const minioService = require('../services/minio.service');
      const parsedFreq = await Promise.all(freqRows.map(async row => {
        let applicationTypes = [];
        if (row.application_types) {
          try {
            applicationTypes = typeof row.application_types === 'string' ? JSON.parse(row.application_types) : row.application_types;
          } catch (e) {
            applicationTypes = row.application_type ? [row.application_type] : [];
          }
        } else if (row.application_type) {
          applicationTypes = [row.application_type];
        }
        // 如果有 thumbnail_minio_key，重新生成签名URL
        let thumbnailUrl = row.thumbnail_url;
        if (row.thumbnail_minio_key) {
          try {
            thumbnailUrl = await minioService.presignedGet(row.thumbnail_minio_key, 7 * 24 * 3600);
          } catch (err) {
            Logger.error('生成常用模板缩略图签名URL失败:', { templateId: row.id, error: err.message });
          }
        }
        return {
          ...row,
          thumbnail_url: thumbnailUrl,
          tags: row.tags ? (typeof row.tags === 'string' ? JSON.parse(row.tags) : row.tags) : [],
          data: row.data ? (typeof row.data === 'string' ? JSON.parse(row.data) : row.data) : null,
          application_types: applicationTypes,
          isSystem: row.is_system === 1,
          isPublic: row.is_public === 1,
          shareEnabled: row.share_enabled === 1,
          isFeatured: row.is_featured === 1,
          isFavorited: false
        };
      }));
      if (userId && parsedFreq.length > 0) {
        try {
          const ids = parsedFreq.map(t => t.id);
          const placeholders = ids.map(() => '?').join(',');
          const [favRows] = await pool.execute(
            `SELECT template_id FROM banana_pro_template_favorites WHERE user_id = ? AND template_id IN (${placeholders})`,
            [userId, ...ids]
          );
          const favoritedSet = new Set(favRows.map(r => r.template_id));
          parsedFreq.forEach(t => { t.isFavorited = favoritedSet.has(t.id); });
        } catch (err) {
          if (err.code !== 'ER_NO_SUCH_TABLE' || !err.message || !err.message.includes('banana_pro_template_favorites')) throw err;
        }
      }
      return res.json({
        success: true,
        data: parsedFreq,
        stats: {},
        pagination: { page: 1, pageSize: freqRows.length, total: freqRows.length, totalPages: 1 }
      });
    }

    // 收藏：用户收藏的模板列表（仅登录用户，依赖 banana_pro_template_favorites 表）
    if (favorites === '1') {
      console.log('[收藏API] favorites=1, userId:', userId);
      if (!userId) {
        console.log('[收藏API] 用户未登录，返回空列表');
        return res.json({ success: true, data: [], stats: {}, pagination: { page: 1, pageSize: 0, total: 0, totalPages: 1 } });
      }
      try {
        let favQuery = `
          SELECT t.* FROM banana_pro_templates t
          INNER JOIN banana_pro_template_favorites f ON t.id = f.template_id AND f.user_id = ?
          WHERE t.status = 'published'
        `;
        const favParams = [userId];
        if (application_type) {
          favQuery += ` AND (
            (t.application_types IS NOT NULL AND t.application_types != '' AND JSON_CONTAINS(t.application_types, JSON_QUOTE(?)))
            OR t.application_type = ?
          )`;
          favParams.push(application_type, application_type);
        }
        if (search && String(search).trim()) {
          favQuery += ' AND (t.name LIKE ? OR t.description LIKE ?)';
          const favSearchPattern = `%${String(search).trim()}%`;
          favParams.push(favSearchPattern, favSearchPattern);
        }
        const limit = Math.max(1, Math.min(parseInt(pageSize) || 50, 200));
        favQuery += ` ORDER BY f.created_at DESC LIMIT ${limit}`;
        console.log('[收藏API] SQL:', favQuery);
        console.log('[收藏API] 参数:', favParams);
        const [favRows] = await pool.execute(favQuery, favParams);
        const minioService = require('../services/minio.service');
        const parsedFav = await Promise.all(favRows.map(async row => {
          let applicationTypes = [];
          if (row.application_types) {
            try {
              applicationTypes = typeof row.application_types === 'string' ? JSON.parse(row.application_types) : row.application_types;
            } catch (e) {
              applicationTypes = row.application_type ? [row.application_type] : [];
            }
          } else if (row.application_type) {
            applicationTypes = [row.application_type];
          }
          // 如果有 thumbnail_minio_key，重新生成签名URL
          let thumbnailUrl = row.thumbnail_url;
          if (row.thumbnail_minio_key) {
            try {
              thumbnailUrl = await minioService.presignedGet(row.thumbnail_minio_key, 7 * 24 * 3600);
            } catch (err) {
              Logger.error('生成收藏模板缩略图签名URL失败:', { templateId: row.id, error: err.message });
            }
          }
          return {
            ...row,
            thumbnail_url: thumbnailUrl,
            tags: row.tags ? (typeof row.tags === 'string' ? JSON.parse(row.tags) : row.tags) : [],
            data: row.data ? (typeof row.data === 'string' ? JSON.parse(row.data) : row.data) : null,
            application_types: applicationTypes,
            isSystem: row.is_system === 1,
            isPublic: row.is_public === 1,
            shareEnabled: row.share_enabled === 1,
            isFeatured: row.is_featured === 1,
            isFavorited: true
          };
        }));
        return res.json({
          success: true,
          data: parsedFav,
          stats: {},
          pagination: { page: 1, pageSize: favRows.length, total: favRows.length, totalPages: 1 }
        });
      } catch (err) {
        console.log('[收藏API] 查询出错:', err.message, err.code);
        if (err.code === 'ER_NO_SUCH_TABLE' && err.message && err.message.includes('banana_pro_template_favorites')) {
          console.log('[收藏API] 表不存在，返回空列表');
          return res.json({ success: true, data: [], stats: {}, pagination: { page: 1, pageSize: 0, total: 0, totalPages: 1 } });
        }
        console.log('[收藏API] 非预期错误，抛出异常');
        throw err;
      }
    }

    // 构建查询条件
    let query = 'SELECT * FROM banana_pro_templates WHERE 1=1';
    const params = [];

    if (type) {
      query += ' AND type = ?';
      params.push(type);
    }

    if (application_type) {
      // 支持新的 JSON 数组格式和旧的单值格式
      // JSON_CONTAINS 需要确保 application_types 是有效的 JSON
      // 使用 JSON_QUOTE 确保值被正确引用为 JSON 字符串
      query += ` AND (
        (application_types IS NOT NULL AND application_types != '' AND JSON_CONTAINS(application_types, JSON_QUOTE(?))) 
        OR application_type = ?
      )`;
      params.push(application_type, application_type);
      console.log('[API] 筛选条件 - application_type:', application_type);
      console.log('[API] 查询条件:', query);
      console.log('[API] 参数:', params);
    }

    if (category) {
      query += ' AND category = ?';
      params.push(category);
    }

    if (status) {
      query += ' AND status = ?';
      params.push(status);
    }

    if (isSystem !== undefined && isSystem !== '') {
      query += ' AND is_system = ?';
      params.push(isSystem === 'true' ? 1 : 0);
    }

    if (isPublic !== undefined && isPublic !== '') {
      query += ' AND is_public = ?';
      params.push(isPublic === 'true' ? 1 : 0);
    }

    if (search) {
      query += ' AND (name LIKE ? OR description LIKE ?)';
      const searchPattern = `%${search}%`;
      params.push(searchPattern, searchPattern);
    }

    // 统计总数
    const countQuery = query.replace('SELECT *', 'SELECT COUNT(*) as total');
    const [countResult] = await pool.execute(countQuery, params);
    const total = countResult[0].total;

    // 排序
    const validOrderBy = ['created_at', 'updated_at', 'usage_count', 'like_count', 'view_count', 'rating_avg'];
    const orderByField = validOrderBy.includes(orderBy) ? orderBy : 'created_at';
    const orderDirection = order.toUpperCase() === 'ASC' ? 'ASC' : 'DESC';
    query += ` ORDER BY ${orderByField} ${orderDirection}`;

    // 分页
    const pageNum = parseInt(page) || 1;
    const pageSizeNum = parseInt(pageSize) || 20;
    const offset = (pageNum - 1) * pageSizeNum;
    query += ` LIMIT ${pageSizeNum} OFFSET ${offset}`;

    const [templates] = await pool.execute(query, params);

    // 解析JSON字段
    const parsedTemplates = await Promise.all(templates.map(async row => {
      // 解析application_types
      let applicationTypes = [];
      if (row.application_types) {
        try {
          applicationTypes = typeof row.application_types === 'string' 
            ? JSON.parse(row.application_types) 
            : row.application_types;
        } catch (e) {
          // 如果解析失败，使用application_type作为后备
          applicationTypes = row.application_type ? [row.application_type] : [];
        }
      } else if (row.application_type) {
        applicationTypes = [row.application_type];
      }
      
      // 如果有 thumbnail_minio_key，重新生成签名URL（7天有效期）
      let thumbnailUrl = row.thumbnail_url;
      if (row.thumbnail_minio_key) {
        try {
          const minioService = require('../services/minio.service');
          thumbnailUrl = await minioService.presignedGet(row.thumbnail_minio_key, 7 * 24 * 3600);
        } catch (err) {
          Logger.error('生成模板缩略图签名URL失败:', { templateId: row.id, minioKey: row.thumbnail_minio_key, error: err.message });
          // 如果签名URL生成失败，保留原有的 thumbnail_url
        }
      }
      
      return {
        ...row,
        thumbnail_url: thumbnailUrl,
        tags: row.tags ? (typeof row.tags === 'string' ? JSON.parse(row.tags) : row.tags) : [],
        data: row.data ? (typeof row.data === 'string' ? JSON.parse(row.data) : row.data) : null,
        application_types: applicationTypes, // 确保返回解析后的数组
        isSystem: row.is_system === 1,
        isPublic: row.is_public === 1,
        shareEnabled: row.share_enabled === 1,
        isFeatured: row.is_featured === 1,
        isFavorited: false
      };
    }));

    // 登录用户：批量标记当前用户已收藏的模板
    if (userId && parsedTemplates.length > 0) {
      try {
        const ids = parsedTemplates.map(t => t.id);
        const placeholders = ids.map(() => '?').join(',');
        const [favRows] = await pool.execute(
          `SELECT template_id FROM banana_pro_template_favorites WHERE user_id = ? AND template_id IN (${placeholders})`,
          [userId, ...ids]
        );
        const favoritedSet = new Set(favRows.map(r => r.template_id));
        parsedTemplates.forEach(t => { t.isFavorited = favoritedSet.has(t.id); });
      } catch (err) {
        if (err.code !== 'ER_NO_SUCH_TABLE' || !err.message || !err.message.includes('banana_pro_template_favorites')) {
          throw err;
        }
      }
    }

    // 统计各应用场景的模板数量（含 application_type 与 application_types JSON 中包含该类型的模板）
    const [statsResult] = await pool.execute(`
      SELECT 
        COUNT(*) as total,
        SUM(CASE WHEN application_type = 'banana_pro' OR (application_types IS NOT NULL AND application_types != '' AND JSON_CONTAINS(application_types, JSON_QUOTE('banana_pro'))) THEN 1 ELSE 0 END) as banana_pro,
        SUM(CASE WHEN application_type = 'ai_creation' OR (application_types IS NOT NULL AND application_types != '' AND JSON_CONTAINS(application_types, JSON_QUOTE('ai_creation'))) THEN 1 ELSE 0 END) as ai_creation,
        SUM(CASE WHEN application_type = 'banana_edit' OR (application_types IS NOT NULL AND application_types != '' AND JSON_CONTAINS(application_types, JSON_QUOTE('banana_edit'))) THEN 1 ELSE 0 END) as banana_edit,
        SUM(CASE WHEN application_type = 'ai_portrait' OR (application_types IS NOT NULL AND application_types != '' AND JSON_CONTAINS(application_types, JSON_QUOTE('ai_portrait'))) THEN 1 ELSE 0 END) as ai_portrait,
        SUM(CASE WHEN application_type = 'home_quick_ai' OR (application_types IS NOT NULL AND application_types != '' AND JSON_CONTAINS(application_types, JSON_QUOTE('home_quick_ai'))) THEN 1 ELSE 0 END) as home_quick_ai
      FROM banana_pro_templates
      WHERE 1=1
    `);

    res.json({
      success: true,
      data: parsedTemplates,
      stats: statsResult[0],
      pagination: {
        page: pageNum,
        pageSize: pageSizeNum,
        total: total,
        totalPages: Math.ceil(total / pageSizeNum)
      }
    });
  } catch (error) {
    console.log('[模板列表API] 顶层错误:', error.message);
    Logger.error('获取BananaPro预设列表失败:', error);
    res.status(500).json({
      success: false,
      error: '获取预设列表失败'
    });
  }
});

// 获取模板分类列表（必须在 /:id 之前）；管理页可传 includeDisabled=1 查看全部
router.get('/banana-pro/templates/categories', async (req, res) => {
  try {
    const { getPool } = require('../models/db');
    const pool = getPool();
    const includeDisabled = req.query.includeDisabled === '1';

    let sql = `SELECT id, name, name_en, description, icon, parent_id, sort_order, is_enabled, created_at, updated_at 
       FROM banana_pro_template_categories`;
    if (!includeDisabled) {
      sql += ' WHERE is_enabled = 1';
    }
    sql += ' ORDER BY sort_order DESC, id ASC';

    const [categories] = await pool.execute(sql);

    res.set('Cache-Control', 'no-store, no-cache, must-revalidate');
    res.json({
      success: true,
      data: categories
    });
  } catch (error) {
    Logger.error('获取模板分类失败:', error);
    res.status(500).json({
      success: false,
      error: '获取分类列表失败'
    });
  }
});

// 新增分类（管理后台）
router.post('/banana-pro/templates/categories', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { getPool } = require('../models/db');
    const pool = getPool();
    const { name, name_en, description, icon, parent_id, sort_order } = req.body || {};
    if (!name || !String(name).trim()) {
      return res.status(400).json({ success: false, error: '分类名称不能为空' });
    }
    const [result] = await pool.execute(
      `INSERT INTO banana_pro_template_categories (name, name_en, description, icon, parent_id, sort_order) 
       VALUES (?, ?, ?, ?, ?, ?)`,
      [
        String(name).trim(),
        name_en ? String(name_en).trim() : null,
        description ? String(description).trim() : null,
        icon ? String(icon).trim() : null,
        parent_id != null ? parseInt(parent_id) : null,
        sort_order != null ? parseInt(sort_order) : 0
      ]
    );
    const [rows] = await pool.execute('SELECT * FROM banana_pro_template_categories WHERE id = ?', [result.insertId]);
    res.status(201).json({ success: true, data: rows[0] });
  } catch (error) {
    if (error.code === 'ER_DUP_ENTRY') {
      return res.status(400).json({ success: false, error: '分类名称已存在' });
    }
    Logger.error('新增模板分类失败:', error);
    res.status(500).json({ success: false, error: error.message || '新增失败' });
  }
});

// 更新分类（管理后台）；优先注册 /categories/update/:id 确保匹配，避免与 PUT /templates/:id 冲突
router.put('/banana-pro/templates/categories/update/:id', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { getPool } = require('../models/db');
    const pool = getPool();
    const id = parseInt(req.params.id);
    if (isNaN(id)) return res.status(400).json({ success: false, error: '无效的分类ID' });
    const { name, name_en, description, icon, sort_order, is_enabled } = req.body || {};
    const updates = [];
    const params = [];
    if (name !== undefined) { updates.push('name = ?'); params.push(String(name).trim()); }
    if (name_en !== undefined) { updates.push('name_en = ?'); params.push(name_en ? String(name_en).trim() : null); }
    if (description !== undefined) { updates.push('description = ?'); params.push(description ? String(description).trim() : null); }
    if (icon !== undefined) { updates.push('icon = ?'); params.push(icon ? String(icon).trim() : null); }
    if (sort_order !== undefined) { updates.push('sort_order = ?'); params.push(parseInt(sort_order) || 0); }
    if (is_enabled !== undefined) { updates.push('is_enabled = ?'); params.push(is_enabled ? 1 : 0); }
    if (updates.length === 0) {
      return res.status(400).json({ success: false, error: '没有可更新的字段' });
    }
    params.push(id);
    await pool.execute(
      `UPDATE banana_pro_template_categories SET ${updates.join(', ')} WHERE id = ?`,
      params
    );
    const [rows] = await pool.execute('SELECT * FROM banana_pro_template_categories WHERE id = ?', [id]);
    if (!rows.length) return res.status(404).json({ success: false, error: '分类不存在' });
    res.json({ success: true, data: rows[0] });
  } catch (error) {
    if (error.code === 'ER_DUP_ENTRY') {
      return res.status(400).json({ success: false, error: '分类名称已存在' });
    }
    Logger.error('更新模板分类失败:', error);
    res.status(500).json({ success: false, error: error.message || '更新失败' });
  }
});
// 兼容原路径
router.put('/banana-pro/templates/categories/:id', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { getPool } = require('../models/db');
    const pool = getPool();
    const id = parseInt(req.params.id);
    if (isNaN(id)) return res.status(400).json({ success: false, error: '无效的分类ID' });
    const { name, name_en, description, icon, sort_order, is_enabled } = req.body || {};
    const updates = [];
    const params = [];
    if (name !== undefined) { updates.push('name = ?'); params.push(String(name).trim()); }
    if (name_en !== undefined) { updates.push('name_en = ?'); params.push(name_en ? String(name_en).trim() : null); }
    if (description !== undefined) { updates.push('description = ?'); params.push(description ? String(description).trim() : null); }
    if (icon !== undefined) { updates.push('icon = ?'); params.push(icon ? String(icon).trim() : null); }
    if (sort_order !== undefined) { updates.push('sort_order = ?'); params.push(parseInt(sort_order) || 0); }
    if (is_enabled !== undefined) { updates.push('is_enabled = ?'); params.push(is_enabled ? 1 : 0); }
    if (updates.length === 0) {
      return res.status(400).json({ success: false, error: '没有可更新的字段' });
    }
    params.push(id);
    await pool.execute(
      `UPDATE banana_pro_template_categories SET ${updates.join(', ')} WHERE id = ?`,
      params
    );
    const [rows] = await pool.execute('SELECT * FROM banana_pro_template_categories WHERE id = ?', [id]);
    if (!rows.length) return res.status(404).json({ success: false, error: '分类不存在' });
    res.json({ success: true, data: rows[0] });
  } catch (error) {
    if (error.code === 'ER_DUP_ENTRY') {
      return res.status(400).json({ success: false, error: '分类名称已存在' });
    }
    Logger.error('更新模板分类失败:', error);
    res.status(500).json({ success: false, error: error.message || '更新失败' });
  }
});

// 批量更新分类排序（用户拖拽排序）
router.post('/banana-pro/templates/categories/reorder', optionalAuth, async (req, res) => {
  try {
    const { getPool } = require('../models/db');
    const pool = getPool();
    const { categoryIds } = req.body || {};
    
    if (!Array.isArray(categoryIds) || categoryIds.length === 0) {
      return res.status(400).json({ success: false, error: '无效的分类ID列表' });
    }
    
    // 批量更新 sort_order（从大到小，确保前面的分类 sort_order 更大）
    const updates = categoryIds.map((id, index) => {
      const sortOrder = categoryIds.length - index;
      return pool.execute(
        'UPDATE banana_pro_template_categories SET sort_order = ? WHERE id = ?',
        [sortOrder, parseInt(id)]
      );
    });
    
    await Promise.all(updates);
    
    res.json({
      success: true,
      message: '分类排序已更新'
    });
  } catch (error) {
    Logger.error('更新分类排序失败:', error);
    res.status(500).json({ success: false, error: error.message || '更新失败' });
  }
});

// 删除分类（管理后台）；若有模板使用该分类，会将其 category 置空
router.delete('/banana-pro/templates/categories/:id', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { getPool } = require('../models/db');
    const pool = getPool();
    const id = parseInt(req.params.id);
    if (isNaN(id)) return res.status(400).json({ success: false, error: '无效的分类ID' });
    await pool.execute('UPDATE banana_pro_templates SET category = NULL WHERE category = ?', [String(id)]);
    const [result] = await pool.execute('DELETE FROM banana_pro_template_categories WHERE id = ?', [id]);
    if (result.affectedRows === 0) {
      return res.status(404).json({ success: false, error: '分类不存在' });
    }
    res.json({ success: true, message: '已删除' });
  } catch (error) {
    Logger.error('删除模板分类失败:', error);
    res.status(500).json({ success: false, error: error.message || '删除失败' });
  }
});

// 获取模板标签列表（必须在 /:id 之前）
router.get('/banana-pro/templates/tags', async (req, res) => {
  try {
    const { getPool } = require('../models/db');
    const pool = getPool();
    
    const [tags] = await pool.execute(
      `SELECT id, name, name_en, category, usage_count, sort_order, created_at, updated_at 
       FROM banana_pro_template_tags 
       ORDER BY sort_order DESC, usage_count DESC, name ASC`
    );

    res.json({
      success: true,
      data: tags
    });
  } catch (error) {
    Logger.error('获取模板标签失败:', error);
    res.status(500).json({
      success: false,
      error: '获取标签列表失败'
    });
  }
});

// 新增标签（管理后台）
router.post('/banana-pro/templates/tags', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { getPool } = require('../models/db');
    const pool = getPool();
    const { name, name_en, category, sort_order } = req.body || {};
    if (!name || !String(name).trim()) {
      return res.status(400).json({ success: false, error: '标签名称不能为空' });
    }
    const sortVal = sort_order != null ? parseInt(sort_order) || 0 : 0;
    const [result] = await pool.execute(
      `INSERT INTO banana_pro_template_tags (name, name_en, category, sort_order) VALUES (?, ?, ?, ?)`,
      [
        String(name).trim(),
        name_en ? String(name_en).trim() : null,
        category ? String(category).trim() : null,
        sortVal
      ]
    );
    const [rows] = await pool.execute('SELECT * FROM banana_pro_template_tags WHERE id = ?', [result.insertId]);
    res.status(201).json({ success: true, data: rows[0] });
  } catch (error) {
    if (error.code === 'ER_DUP_ENTRY') {
      return res.status(400).json({ success: false, error: '标签名称已存在' });
    }
    Logger.error('新增模板标签失败:', error);
    res.status(500).json({ success: false, error: error.message || '新增失败' });
  }
});

// 更新标签（管理后台）
router.put('/banana-pro/templates/tags/:id', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { getPool } = require('../models/db');
    const pool = getPool();
    const id = parseInt(req.params.id);
    if (isNaN(id)) return res.status(400).json({ success: false, error: '无效的标签ID' });
    const { name, name_en, category, sort_order } = req.body || {};
    const updates = [];
    const params = [];
    if (name !== undefined) { updates.push('name = ?'); params.push(String(name).trim()); }
    if (name_en !== undefined) { updates.push('name_en = ?'); params.push(name_en ? String(name_en).trim() : null); }
    if (category !== undefined) { updates.push('category = ?'); params.push(category ? String(category).trim() : null); }
    if (sort_order !== undefined) { updates.push('sort_order = ?'); params.push(parseInt(sort_order) || 0); }
    if (updates.length === 0) {
      return res.status(400).json({ success: false, error: '没有可更新的字段' });
    }
    params.push(id);
    await pool.execute(
      `UPDATE banana_pro_template_tags SET ${updates.join(', ')} WHERE id = ?`,
      params
    );
    const [rows] = await pool.execute('SELECT * FROM banana_pro_template_tags WHERE id = ?', [id]);
    if (!rows.length) return res.status(404).json({ success: false, error: '标签不存在' });
    res.json({ success: true, data: rows[0] });
  } catch (error) {
    if (error.code === 'ER_DUP_ENTRY') {
      return res.status(400).json({ success: false, error: '标签名称已存在' });
    }
    Logger.error('更新模板标签失败:', error);
    res.status(500).json({ success: false, error: error.message || '更新失败' });
  }
});

// 删除标签（管理后台）；仅删除标签表记录，模板中已填写的标签文字不受影响
router.delete('/banana-pro/templates/tags/:id', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { getPool } = require('../models/db');
    const pool = getPool();
    const id = parseInt(req.params.id);
    if (isNaN(id)) return res.status(400).json({ success: false, error: '无效的标签ID' });
    const [result] = await pool.execute('DELETE FROM banana_pro_template_tags WHERE id = ?', [id]);
    if (result.affectedRows === 0) {
      return res.status(404).json({ success: false, error: '标签不存在' });
    }
    res.json({ success: true, message: '已删除' });
  } catch (error) {
    Logger.error('删除模板标签失败:', error);
    res.status(500).json({ success: false, error: error.message || '删除失败' });
  }
});

// 收藏/取消收藏预设（需要登录）- 必须在 GET /:id 之前注册，与 AI 创作广场、Banana Pro 共用同一套收藏
router.post('/banana-pro/templates/favorite/:id', requireAuth, async (req, res) => {
  try {
    const { id } = req.params;
    const userId = req.user.id;
    const templateId = parseInt(id);
    if (isNaN(templateId)) {
      return res.status(400).json({ success: false, error: '无效的模板ID' });
    }
    const result = await toggleTemplateFavorite(templateId, userId);
    res.json({
      success: true,
      favored: result.favored,
      message: result.favored ? '已收藏' : '已取消收藏'
    });
  } catch (error) {
    Logger.error('收藏预设失败:', error);
    res.status(500).json({ success: false, error: error.message || '操作失败' });
  }
});

// 根据ID获取预设详情
router.get('/banana-pro/templates/:id', optionalAuth, async (req, res) => {
  try {
    const { id } = req.params;
    const incrementView = req.query.view === 'true';
    const template = await getTemplateById(parseInt(id), incrementView);

    if (!template) {
      return res.status(404).json({
        success: false,
        error: '预设不存在'
      });
    }

    // 检查用户是否已点赞
    let isLiked = false;
    if (req.user) {
      isLiked = await isTemplateLikedByUser(parseInt(id), req.user.id);
    }

    res.json({
      success: true,
      template: {
        ...template,
        isLiked
      }
    });
  } catch (error) {
    Logger.error('获取BananaPro预设详情失败:', error);
    res.status(500).json({
      success: false,
      error: '获取预设详情失败'
    });
  }
});

// 根据分享码获取预设
router.get('/banana-pro/templates/share/:shareCode', optionalAuth, async (req, res) => {
  try {
    const { shareCode } = req.params;
    const template = await getTemplateByShareCode(shareCode);

    if (!template) {
      return res.status(404).json({
        success: false,
        error: '分享链接无效或已过期'
      });
    }

    // 检查用户是否已点赞
    let isLiked = false;
    if (req.user) {
      isLiked = await isTemplateLikedByUser(template.id, req.user.id);
    }

    res.json({
      success: true,
      template: {
        ...template,
        isLiked
      }
    });
  } catch (error) {
    Logger.error('根据分享码获取BananaPro预设失败:', error);
    res.status(500).json({
      success: false,
      error: '获取预设失败'
    });
  }
});

// 创建预设（需要登录）
router.post('/banana-pro/templates', requireAuth, async (req, res) => {
  try {
    const userId = req.user.id;
    const templateData = req.body;

    // 验证必填字段
    if (!templateData.name || !templateData.data) {
      return res.status(400).json({
        success: false,
        error: '预设名称和数据不能为空'
      });
    }

    const result = await createTemplate(templateData, userId);

    res.json({
      success: true,
      template: {
        id: result.id,
        name: result.name,
        shareCode: result.shareCode
      },
      message: '预设创建成功'
    });
  } catch (error) {
    Logger.error('创建BananaPro预设失败:', error);
    res.status(500).json({
      success: false,
      error: error.message || '创建预设失败'
    });
  }
});

// 更新预设（需要登录，只能更新自己的预设）
router.put('/banana-pro/templates/:id', requireAuth, async (req, res) => {
  try {
    const { id } = req.params;
    const userId = req.user.id;
    const templateData = req.body;

    const result = await updateTemplate(parseInt(id), templateData, userId);

    if (!result.updated) {
      return res.status(404).json({
        success: false,
        error: '预设不存在或无权修改'
      });
    }

    res.json({
      success: true,
      message: '预设更新成功'
    });
  } catch (error) {
    Logger.error('更新BananaPro预设失败:', error);
    res.status(500).json({
      success: false,
      error: error.message || '更新预设失败'
    });
  }
});

// 删除预设（需登录；管理员可删任意包括系统预设，普通用户只能删自己的）
router.delete('/banana-pro/templates/:id', requireAuth, async (req, res) => {
  try {
    const { id } = req.params;
    const userId = req.user.id;
    const isAdmin = Number(req.user.role) === 1 || (req.user.admin_level != null && Number(req.user.admin_level) > 0);

    await deleteTemplate(parseInt(id), userId, { allowSystemDelete: isAdmin });

    res.json({
      success: true,
      message: '预设删除成功'
    });
  } catch (error) {
    Logger.error('删除BananaPro预设失败:', error);
    const msg = error.message || '删除预设失败';
    const status = msg === '预设不存在' ? 404 : (msg === '系统预设不能删除' || msg === '无权删除此预设') ? 403 : 500;
    res.status(status).json({
      success: false,
      error: msg
    });
  }
});

// 使用预设（记录使用次数）
router.post('/banana-pro/templates/:id/use', optionalAuth, async (req, res) => {
  try {
    const { id } = req.params;
    const userId = req.user ? req.user.id : null;

    await recordTemplateUsage(parseInt(id), userId);

    res.json({
      success: true,
      message: '使用记录已保存'
    });
  } catch (error) {
    Logger.error('记录预设使用失败:', error);
    // 不返回错误，使用记录失败不影响主流程
    res.json({
      success: true,
      message: '使用记录保存失败，但不影响使用'
    });
  }
});

// 点赞/取消点赞预设（需要登录）
router.post('/banana-pro/templates/:id/like', requireAuth, async (req, res) => {
  try {
    const { id } = req.params;
    const userId = req.user.id;

    const result = await toggleTemplateLike(parseInt(id), userId);

    res.json({
      success: true,
      liked: result.liked,
      message: result.liked ? '已点赞' : '已取消点赞'
    });
  } catch (error) {
    Logger.error('点赞预设失败:', error);
    res.status(500).json({
      success: false,
      error: error.message || '点赞失败'
    });
  }
});

// 获取预设统计信息
router.get('/banana-pro/templates/:id/stats', optionalAuth, async (req, res) => {
  try {
    const { id } = req.params;
    const stats = await getTemplateStats(parseInt(id));

    if (!stats) {
      return res.status(404).json({
        success: false,
        error: '预设不存在'
      });
    }

    res.json({
      success: true,
      stats
    });
  } catch (error) {
    Logger.error('获取预设统计失败:', error);
    res.status(500).json({
      success: false,
      error: '获取统计信息失败'
    });
  }
});

// 代理获取图片（解决跨域裁切问题：MinIO presigned URL 与 admin 不同源，canvas.toBlob 会失败）
router.get('/banana-pro/proxy-image', requireAuth, async (req, res) => {
  try {
    const url = req.query.url;
    if (!url || typeof url !== 'string') {
      return res.status(400).json({ success: false, error: '缺少 url 参数' });
    }
    const decoded = decodeURIComponent(url.trim());
    const parsed = new URL(decoded);
    const allowedHosts = ['localhost', '127.0.0.1'];
    const minioHost = process.env.MINIO_ENDPOINT || process.env.MINIO_PUBLIC_HOST || '';
    if (minioHost) allowedHosts.push(minioHost.replace(/^https?:\/\//, '').split(':')[0]);
    const reqHost = req.get('host');
    if (reqHost) allowedHosts.push(reqHost.split(':')[0]);
    if (!allowedHosts.some(h => h && (parsed.hostname === h || parsed.hostname.endsWith('.' + h)))) {
      return res.status(403).json({ success: false, error: '不允许代理该来源的图片' });
    }
    const resp = await fetch(decoded, { headers: { 'User-Agent': 'MviewGaussianSplatting/1.0' } });
    if (!resp.ok) throw new Error(resp.statusText);
    const contentType = resp.headers.get('content-type') || 'image/jpeg';
    res.setHeader('Content-Type', contentType);
    res.setHeader('Cache-Control', 'private, max-age=3600');
    const buf = Buffer.from(await resp.arrayBuffer());
    res.send(buf);
  } catch (e) {
    Logger.warn('代理图片失败', { url: req.query?.url, error: e.message });
    res.status(502).json({ success: false, error: '获取图片失败: ' + (e.message || '未知错误') });
  }
});

// 上传模板缩略图
router.post('/banana-pro/templates/upload-thumbnail', requireAuth, async (req, res) => {
  try {
    const multer = require('multer');
    const path = require('path');
    const minioService = require('../services/minio.service');
    
    // 配置multer内存存储
    const storage = multer.memoryStorage();
    const upload = multer({
      storage: storage,
      limits: {
        fileSize: 5 * 1024 * 1024 // 5MB
      },
      fileFilter: (req, file, cb) => {
        const allowedTypes = /jpeg|jpg|png|webp/;
        const extname = allowedTypes.test(path.extname(file.originalname).toLowerCase());
        const mimetype = allowedTypes.test(file.mimetype);
        
        if (mimetype && extname) {
          return cb(null, true);
        } else {
          cb(new Error('只支持 JPEG、PNG、WEBP 格式的图片'));
        }
      }
    }).single('thumbnail');

    upload(req, res, async (err) => {
      if (err) {
        Logger.error('上传缩略图失败:', err);
        return res.status(400).json({
          success: false,
          error: err.message || '上传失败'
        });
      }

      if (!req.file) {
        return res.status(400).json({
          success: false,
          error: '请选择要上传的图片'
        });
      }

      // 内容审核
      try {
        const result = await require('../services/content-moderation.service').moderateImage(req.file.buffer);
        if (!result.passed) {
          Logger.warn('模板缩略图审核未通过', {
            label: result.label,
            filename: req.file.originalname
          });
          return res.status(400).json({
            success: false,
            error: '图片包含违规内容，请更换后重试',
            label: result.label
          });
        }
      } catch (moderationError) {
        Logger.error('内容审核失败', { error: moderationError.message });
        // 审核失败时，根据策略决定是否允许通过
        const failStrategy = process.env.CONTENT_MODERATION_FAIL_STRATEGY || 'block';
        if (failStrategy === 'block') {
          return res.status(500).json({
            success: false,
            error: '内容审核服务暂时不可用，请稍后重试'
          });
        }
        // 宽松策略：允许通过但记录日志
      }

      try {
        // 生成文件名
        const timestamp = Date.now();
        const ext = path.extname(req.file.originalname);
        const filename = `template-${timestamp}${ext}`;
        const ossKey = `banana-pro-templates/thumbnails/${filename}`;

        Logger.info('开始上传缩略图到MinIO:', {
          filename: req.file.originalname,
          size: req.file.size,
          mimetype: req.file.mimetype,
          ossKey
        });

        // 上传到MinIO（使用uploadToPath方法）
        await minioService.uploadToPath(ossKey, req.file.buffer, req.file.mimetype);
        Logger.info('缩略图已上传到MinIO:', ossKey);

        // 生成7天有效期的访问URL
        const url = await minioService.presignedGet(ossKey, 7 * 24 * 3600);
        Logger.info('缩略图访问URL已生成:', url);

        res.json({
          success: true,
          data: {
            url,
            ossKey,
            filename
          }
        });
      } catch (error) {
        Logger.error('保存缩略图到MinIO失败:', {
          error: error.message,
          stack: error.stack,
          filename: req.file?.originalname,
          size: req.file?.size
        });
        res.status(500).json({
          success: false,
          error: '保存图片失败: ' + (error.message || '未知错误')
        });
      }
    });
  } catch (error) {
    Logger.error('处理缩略图上传失败:', error);
    res.status(500).json({
      success: false,
      error: '上传失败'
    });
  }
});

// AI生成图片接口（使用新架构：功能 → 模型 → 供应商）
router.post('/banana-pro/generate', requireAuth, async (req, res) => {
  try {
    const { prompt, referenceImageUrl, referenceImageDescriptions, aspectRatio = '1:1', resolution = '1K', pointsToDeduct, functionKey } = req.body;
    
    if (!prompt || !prompt.trim()) {
      return res.status(400).json({
        success: false,
        error: '提示词不能为空'
      });
    }
    
    // 积分预检：生成前先检查余额
    const pointsMap = { '1K': 15, '2K': 20, '4K': 25 };
    const points = (pointsToDeduct != null && pointsToDeduct > 0) ? Number(pointsToDeduct) : (pointsMap[resolution] || 15);
    try {
      const { getPointsBalance } = require('../models/points');
      const balance = await getPointsBalance(req.user.id);
      if (balance < points) {
        return res.status(400).json({
          success: false,
          error: `积分不足，当前余额：${balance}，需要：${points}`
        });
      }
    } catch (balanceErr) {
      Logger.warn('积分余额检查失败，继续生成:', balanceErr);
    }
    
    // 处理参考图（支持单个URL或URL数组，包括Base64格式）
    let referenceImageUrls = null;
    if (referenceImageUrl) {
      referenceImageUrls = Array.isArray(referenceImageUrl) ? referenceImageUrl : [referenceImageUrl];
    }
    
    // 使用原始 prompt，不进行修改（参考 Banana Pro 的实现）
    // GrsAI API 能够自动识别参考图并进行图生图
    let finalPrompt = prompt.trim();
    
    // 处理参考图描述（用户自定义）
    let processedDescriptions = null;
    if (referenceImageDescriptions) {
      if (Array.isArray(referenceImageDescriptions)) {
        processedDescriptions = referenceImageDescriptions;
      } else if (referenceImageUrls && referenceImageUrls.length === 1) {
        processedDescriptions = [referenceImageDescriptions];
      }
    }
    
    // 使用新架构：通过功能配置获取模型和供应商
    const aiModelService = require('../services/ai-model-service');
    
    // 尝试使用新架构（functionKey 决定使用哪个场景的模型配置）
    let result = await aiModelService.generateImageWithNewArchitecture({
      prompt: finalPrompt,
      aspectRatio: aspectRatio,
      resolution: resolution,
      referenceImageUrls: referenceImageUrls,
      referenceImageDescriptions: processedDescriptions,
      functionKey: functionKey || 'ai_figure_generation'  // ai_figure_generation | ai_creation_plaza | banana_pro
    });
    
    // 如果新架构失败，回退到旧架构（向后兼容）
    if (!result || !result.success) {
      Logger.warn('新架构调用失败，回退到旧架构:', {
        error: result?.error,
        prompt: prompt.substring(0, 50) + '...',
        aspectRatio: aspectRatio,
        resolution: resolution
      });
      
      // 获取GrsAI API配置（与Banana Pro使用相同的配置）
      const config = await getApiConfig('grsai');
      
      if (!config || !config.enabled) {
        return res.status(500).json({
          success: false,
          error: 'AI生成服务未配置或已禁用'
        });
      }
      
      // 使用第一个API密钥和第一个端点
      const apiKey = config.apiKeys && config.apiKeys.length > 0 ? config.apiKeys[0] : config.apiKey;
      const baseUrl = config.baseUrls && config.baseUrls.length > 0 ? config.baseUrls[0] : config.baseUrl;
      
      if (!apiKey || !baseUrl) {
        return res.status(500).json({
          success: false,
          error: 'API配置不完整'
        });
      }
      
      // 清理baseUrl，移除尾部斜杠
      const cleanBaseUrl = baseUrl.replace(/\/+$/, '');
      // 按 GrsAI 官方文档：Nano Banana 用专用端点 /v1/draw/nano-banana，GPT Image 用 /v1/draw/completions
      // 参考：https://grsai.ai/zh/dashboard/models、https://grsai.com/dashboard/documents/nano-banana
      const MODEL_FALLBACKS = [
        { path: '/v1/draw/nano-banana', model: 'nano-banana-fast' },     // 默认：Nano Banana Fast ￥0.022，稳定性好
        { path: '/v1/draw/nano-banana', model: 'nano-banana' },          // Nano Banana Pro ￥0.09，主体一致性强
        { path: '/v1/draw/completions', model: 'gpt-image-1.5' },        // GPT Image 1.5
        { path: '/v1/draw/completions', model: 'gpt-image-1' },          // GPT Image / sora-image
      ];
      let lastError = null;
      let fallbackResult = null;

      for (const { path: apiPath, model: modelName } of MODEL_FALLBACKS) {
        const endpoint = `${cleanBaseUrl}${apiPath}`;
        const requestBody = {
          model: modelName,
          prompt: finalPrompt,
          size: aspectRatio === 'auto' ? '1:1' : aspectRatio,
          imageSize: resolution,
          n: 1,
          webHook: '-1'  // 立即返回id用于轮询
        };
        
        // 如果有参考图片，添加到urls参数
        if (referenceImageUrls && referenceImageUrls.length > 0) {
          requestBody.urls = referenceImageUrls;
          if (processedDescriptions && processedDescriptions.length > 0) {
            requestBody.url_descriptions = processedDescriptions;
          }
          if (processedDescriptions && processedDescriptions.length > 0) {
            Logger.info('参考图描述信息:', {
              count: referenceImageUrls.length,
              descriptions: processedDescriptions,
              urls: referenceImageUrls.map((url, idx) => ({
                url: url.substring(0, 50) + '...',
                description: processedDescriptions[idx] || ''
              }))
            });
          }
        }
        
        // 调用GrsAI API（使用Node.js内置fetch，Node 18+）
        const response = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${apiKey}`
        },
        body: JSON.stringify(requestBody),
        timeout: 30000  // 30秒超时
      });
      
        if (!response.ok) {
          const errorText = await response.text();
          lastError = errorText;
          try {
            const errJson = JSON.parse(errorText);
            lastError = errJson.msg || errJson.error || lastError;
          } catch (e) {}
          Logger.warn(`模型 ${modelName} 请求失败:`, lastError);
          if (lastError && (lastError.includes('不存在该模型') || lastError.includes('model'))) {
            continue;
          }
          return res.status(response.status).json({
            success: false,
            error: lastError || `AI服务请求失败: ${response.status}`
          });
        }
        
        const resultData = await response.json();
      
      // 记录实际返回的响应数据（用于调试）
      Logger.info('GrsAI API响应数据:', {
        status: response.status,
        responseData: resultData,
        responseKeys: Object.keys(resultData || {})
      });
      
      // 按照GrsAI官方API格式检查响应（参考Banana Pro的实现）
      // 官方格式：{ "code": 0, "msg": "success", "data": { "id": "..." } }
      // 1. 检查响应状态码（GrsAI API格式）
      if (resultData.code !== undefined && resultData.code !== 0) {
        lastError = resultData.msg || `AI服务返回错误: code ${resultData.code}`;
        Logger.warn(`模型 ${modelName} 不可用:`, lastError);
        // 若错误为「不存在该模型」，尝试下一个模型
        if (lastError && (lastError.includes('不存在该模型') || lastError.includes('model'))) {
          continue;
        }
        return res.status(500).json({
          success: false,
          error: lastError
        });
      }
      
      // 2. 处理webHook="-1"的响应格式：{ "code": 0, "msg": "success", "data": { "id": "..." } }
      let taskId = null;
      if (resultData.data && resultData.data.id) {
        taskId = resultData.data.id;
        Logger.info('成功获取任务ID:', taskId);
      } else if (resultData.id) {
        // 兼容直接返回id的格式（某些情况下可能直接返回id）
        taskId = resultData.id;
        Logger.info('成功获取任务ID（直接格式）:', taskId);
      } else {
        // 无法获取taskId，记录详细错误信息
        Logger.error('GrsAI API返回格式错误: 无法获取任务ID', {
          status: response.status,
          responseData: resultData,
          responseKeys: Object.keys(resultData || {}),
          hasCode: 'code' in (resultData || {}),
          hasData: 'data' in (resultData || {}),
          hasId: 'id' in (resultData || {}),
          requestBody: requestBody
        });
        return res.status(500).json({
          success: false,
          error: `AI服务返回格式错误: 无法获取任务ID。响应数据: ${JSON.stringify(resultData).substring(0, 500)}`
        });
      }
      
      // 轮询获取生成结果（最多等待4分钟，与 Banana Pro 一致）
      const maxWaitTime = 240000;
      const pollInterval = 2000;
      const startTime = Date.now();
      let imageUrl = null;

      while (Date.now() - startTime < maxWaitTime) {
        await new Promise(resolve => setTimeout(resolve, pollInterval));

        const resultEndpoint = `${cleanBaseUrl}/v1/draw/result`;
        const resultResponse = await fetch(resultEndpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${apiKey}`
          },
          body: JSON.stringify({ id: taskId })
        });

        if (!resultResponse.ok) {
          continue;
        }

        const pollResultData = await resultResponse.json();

        // 按 GrsAI 格式解析：可能有 code/data 外层，任务在 data 中
        if (pollResultData.code !== undefined && pollResultData.code !== 0) {
          return res.status(500).json({
            success: false,
            error: pollResultData.msg || `API错误: code ${pollResultData.code}`
          });
        }

        const taskData = (pollResultData.data && typeof pollResultData.data === 'object')
          ? pollResultData.data
          : pollResultData;
        const status = taskData.status;
        const results = taskData.results;

        if (status === 'succeeded' && results && Array.isArray(results) && results.length > 0) {
          imageUrl = typeof results[0] === 'string' ? results[0] : (results[0].url || results[0]);
          break;
        }
        if (status === 'failed') {
          return res.status(500).json({
            success: false,
            error: taskData.failure_reason || taskData.error || pollResultData.error || '图片生成失败'
          });
        }
        // running / pending 等继续轮询
      }

      if (!imageUrl) {
        return res.status(504).json({
          success: false,
          error: '图片生成超时，请稍后重试'
        });
      }
      
        // 使用旧架构的结果
        fallbackResult = {
          success: true,
          imageUrl: imageUrl,
          taskId: taskId
        };
        break; // 成功则退出模型回退循环
      }
      
      // 所有模型都失败
      if (!fallbackResult && lastError) {
        return res.status(500).json({
          success: false,
          error: lastError
        });
      }
      // 回退成功时更新 result，供后续逻辑使用
      if (fallbackResult) result = fallbackResult;
    }
    
    // 如果新架构或旧架构成功，扣除积分并返回
    if (result && result.success) {
      try {
        const { deductPoints } = require('../models/points');
        await deductPoints(req.user.id, points, 'ai_figure_generation', `AI手办/创作生成图片 (${resolution}分辨率, -${points}积分)`, null);
      } catch (pointsError) {
        Logger.warn('扣除积分失败，但图片已生成:', pointsError);
        // 积分扣除失败不影响返回结果
      }
      
      return res.json({
        success: true,
        imageUrl: result.imageUrl,
        taskId: result.taskId
      });
    } else {
      // 新架构和旧架构都失败
      return res.status(500).json({
        success: false,
        error: result?.error || '生成图片失败'
      });
    }
  } catch (error) {
    Logger.error('AI生成图片失败:', error);
    res.status(500).json({
      success: false,
      error: error.message || '生成图片失败'
    });
  }
});

// Banana Pro 提示词智能助手：优化提示词 / 图片生成提示词
router.post('/banana-pro/prompt-ai', requireAuth, async (req, res) => {
  try {
    const { action, prompt, referenceImageUrls, negativePrompt, imageToPromptMode } = req.body;

    if (!action || !['optimize', 'image-to-prompt'].includes(action)) {
      return res.status(400).json({ success: false, error: 'action 必填且为 optimize 或 image-to-prompt' });
    }

    if (action === 'optimize') {
      if (!prompt || typeof prompt !== 'string' || !prompt.trim()) {
        return res.status(400).json({ success: false, error: 'optimize 时 prompt 必填' });
      }
    }

    let refImageUrls = null;
    if (action === 'image-to-prompt') {
      const urls = Array.isArray(referenceImageUrls) ? referenceImageUrls : (referenceImageUrls ? [referenceImageUrls] : []);
      refImageUrls = urls.filter(u => u && typeof u === 'string' && (u.startsWith('http') || u.startsWith('data:')));
      if (refImageUrls.length === 0) {
        return res.status(400).json({ success: false, error: 'image-to-prompt 时至少需要一张参考图（http/https 或 base64 data URL）' });
      }
    }

    const providers = await getAllEnabledLLMProviders();
    // 提示词助手优先使用 Gemini（GrsAI）
    const provider = providers.find(p => p.providerType === 'grsai') || providers.find(p => ['volcengine', 'openai', 'claude'].includes(p.providerType)) || providers[0];
    if (!provider) {
      return res.status(503).json({ success: false, error: '暂无可用的 LLM 服务，请先配置 GrsAI 或豆包等' });
    }

    // 结构来源：config/nano-banana-prompt-guide.js（从 Nano Banana 官方 https://nanobanana.io/zh/prompt-guide 获取）
    // 可通过 node scripts/refresh-prompt-guide.js 从官方页面刷新
    const BANANA_STRUCTURE = nanoBananaPromptGuide.getBananaStructureForLLM();

    const SYSTEM_PROMPT_OPTIMIZE = `You are a professional Banana AI (Nano Banana) image generation prompt expert. The user will input a prompt (Chinese, English, or mixed). Your task is to optimize it into a COMPLETE, professional prompt that follows Banana's official structure.

${BANANA_STRUCTURE}

Output requirements:
1. Output TWO lines in this exact format:
   Line 1 (English): [EN] followed by the optimized English prompt (comma-separated keywords)
   Line 2 (Chinese): [ZH] followed by the optimized Chinese prompt
2. MUST cover all elements above (subject, action, setting, style, composition, lighting, quality). Supplement any missing parts.
3. Avoid abstract descriptions; be as specific as possible
4. NO other text, NO explanation, NO prefix except [EN] and [ZH]

Example:
Input: 一个机器人咖啡师在火星上冲咖啡
Output:
[EN] A serious robot barista with glowing blue optical systems, brewing a cup of coffee, located in a futuristic cafe on Mars, low-angle shot, shallow depth of field (f/1.8), golden hour backlight, photorealistic style
[ZH] 一个表情严肃的机器人咖啡师，拥有发光的蓝色光学系统，正在冲泡咖啡，位于火星上的未来主义咖啡馆，低角度拍摄，浅景深（f/1.8），金色时刻背光，照片级真实风格`;

    // 图生提示词 - 简单版（上一版）
    const SYSTEM_PROMPT_IMAGE_TO_PROMPT_SIMPLE = `You are an AI image analysis expert. Analyze images and generate detailed, comprehensive prompts for AI image generation (like Stable Diffusion, Midjourney, Nano Banana).

Output format:
[EN] English prompt (comma-separated keywords, detailed)
[ZH] Chinese prompt (detailed)

Cover: subject, action, scene, style, composition, lighting, materials, and all visible details.`;

    // 图生提示词 - 专家版（Gemini 万能反向提示词指令）
    const SYSTEM_PROMPT_IMAGE_TO_PROMPT_EXPERT = `You are a senior AI vision engineering expert. Perform a "reverse engineering" analysis of the image(s) I provide. To perfectly reproduce this image in Nano Banana Pro, follow these steps:

1. **Deep Scan**
   - **Subject attributes**: Identify age, hairstyle, facial features, and extremely fine clothing/material details (e.g. washed denim texture, leather wear).
   - **Asymmetric anchors (critical)**: Must identify left vs. right differences (e.g. bag on left leg, texture on right arm) as unique view-distinguishing features.

2. **Spatial Logic**
   - **Multi-view definition**: If multiple views, clearly label Front, Back, Left, Right.
   - **Orientation lock**: For side views, always specify facing direction. E.g. left view must say "Facing Right", right view must say "Facing Left".

3. **Technical Tags**
   - Identify art medium (e.g. UE5 render, cinematic film grain, C4D modeling).
   - Describe lighting (e.g. three-point lighting, god rays, warm/cool contrast).
   - Emphasize capture of the [style name] atmosphere.

4. **Output Format (strict)**
   Output exactly three blocks in this order:
   - [EN] One coherent, complete English master prompt (comma-separated keywords, full sentence ok).
   - [ZH] One coherent Chinese prompt (对应中文主提示词).
   - [NEGATIVE] One negative prompt in English to avoid deformities, artifacts, and common failures (comma-separated).

Do not add any other text before or after these three blocks.`;

    const imagePromptMode = (imageToPromptMode === 'simple' ? 'simple' : 'expert');
    const SYSTEM_PROMPT_IMAGE_TO_PROMPT = imagePromptMode === 'simple' ? SYSTEM_PROMPT_IMAGE_TO_PROMPT_SIMPLE : SYSTEM_PROMPT_IMAGE_TO_PROMPT_EXPERT;
    const systemPrompt = action === 'optimize' ? SYSTEM_PROMPT_OPTIMIZE : SYSTEM_PROMPT_IMAGE_TO_PROMPT;
    let userMessage = '';
    let refUrls = null;

    if (action === 'optimize') {
      userMessage = prompt.trim();
      if (negativePrompt && negativePrompt.trim()) {
        userMessage += `\n\n负向提示词（可选优化）：${negativePrompt.trim()}`;
      }
    } else {
      if (imagePromptMode === 'simple') {
        userMessage = '请为这张图片生成完整、详细的 AI 图像生成提示词。包括：主体、动作、场景、风格、构图、光影、材质、细节等所有可见信息。输出格式：[EN] 英文提示词 [ZH] 中文提示词';
      } else {
        userMessage = '请对以上图片按协议执行深度扫描、空间构图与技术建模，并输出 [EN] 主提示词、[ZH] 中文提示词、[NEGATIVE] 负向提示词。';
      }
      refUrls = refImageUrls;
    }

    const messages = [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userMessage }
    ];

    const llmResponse = await callLLMAPI({
      provider,
      messages,
      referenceImageUrls: refUrls,
      selfImageUrls: null,
      tools: null
    });

    if (!llmResponse.success) {
      return res.status(500).json({
        success: false,
        error: llmResponse.error || 'LLM 调用失败'
      });
    }

    const rawContent = (llmResponse.content || '').trim();
    if (!rawContent) {
      return res.status(500).json({ success: false, error: 'LLM 返回内容为空' });
    }

    let optimizedPrompt = rawContent;
    let optimizedPromptZh = null;
    let optimizedNegativePrompt = null;
    const enMatch = rawContent.match(/\[EN\]\s*(.+?)(?=\[ZH\]|\[NEGATIVE\]|$)/s);
    const zhMatch = rawContent.match(/\[ZH\]\s*(.+?)(?=\[NEGATIVE\]|$)/s);
    const negMatch = rawContent.match(/\[NEGATIVE\]\s*(.+?)$/s);
    if (enMatch) optimizedPrompt = enMatch[1].trim();
    if (zhMatch) optimizedPromptZh = zhMatch[1].trim();
    if (negMatch) optimizedNegativePrompt = negMatch[1].trim();

    return res.json({
      success: true,
      optimizedPrompt,
      optimizedPromptZh: optimizedPromptZh || null,
      optimizedNegativePrompt: optimizedNegativePrompt || null
    });
  } catch (error) {
    Logger.error('Banana Pro prompt-ai 失败:', error);
    res.status(500).json({
      success: false,
      error: error.message || '优化提示词失败'
    });
  }
});

// 将 AI 生成的图片 URL 保存为当前用户资产（下载后写入 MinIO 并建资产记录）
router.post('/banana-pro/save-to-asset', requireAuth, async (req, res) => {
  try {
    const { imageUrl } = req.body;
    if (!imageUrl || typeof imageUrl !== 'string' || !imageUrl.trim()) {
      return res.status(400).json({ success: false, error: '请提供图片地址' });
    }
    const url = imageUrl.trim();
    if (!url.startsWith('http://') && !url.startsWith('https://')) {
      return res.status(400).json({ success: false, error: '图片地址格式无效' });
    }

    const userId = req.user.id;
    const user = await findById(userId);
    const phone = (user && user.phone) ? user.phone : null;

    if (!storageService.isMinioEnabled()) {
      return res.status(503).json({ success: false, error: '存储服务未启用，无法保存到资产' });
    }

    const response = await fetch(url, {
      method: 'GET',
      headers: { 'User-Agent': 'MviewAssetSave/1.0' },
      timeout: 30000
    });
    if (!response.ok) {
      return res.status(502).json({
        success: false,
        error: `无法获取图片: ${response.status} ${response.statusText}`
      });
    }
    const buffer = Buffer.from(await response.arrayBuffer());
    const contentType = response.headers.get('content-type') || 'image/png';
    const ext = contentType.includes('jpeg') || contentType.includes('jpg') ? 'jpg' : (contentType.includes('webp') ? 'webp' : 'png');
    const { sanitizeFilename } = require('../utils/validator');
    const fileName = sanitizeFilename(`ai-generated-${Date.now()}.${ext}`);

    const result = await storageService.uploadFile(userId, buffer, fileName, contentType, phone);
    const assetId = await createAsset({
      userId,
      name: fileName,
      type: 'image',
      size: buffer.length,
      ossKey: result.ossKey,
      thumbnailUrl: null
    });

    clearCache(`assets:user:${userId}`);
    try {
      const userCacheService = require('../services/user-cache.service');
      if (userCacheService && userCacheService.clearUserCache) {
        userCacheService.clearUserCache(userId);
      }
    } catch (_) {}

    Logger.operation('BANANA_PRO_SAVE_TO_ASSET', userId, { assetId, fileName, size: buffer.length });
    return res.json({
      success: true,
      message: '已保存到资产',
      assetId,
      filename: fileName
    });
  } catch (error) {
    Logger.error('保存AI生成图到资产失败:', error);
    return res.status(500).json({
      success: false,
      error: error.message || '保存失败'
    });
  }
});

// AI手办创作：保存生成历史到数据库
router.post('/banana-pro/generation-history', requireAuth, async (req, res) => {
  try {
    const { imageUrl, templateId, templateName, prompt } = req.body;
    if (!imageUrl || typeof imageUrl !== 'string' || !imageUrl.trim()) {
      return res.status(400).json({ success: false, error: '请提供图片地址' });
    }
    const url = imageUrl.trim();
    if (!url.startsWith('http://') && !url.startsWith('https://') && !url.startsWith('data:')) {
      return res.status(400).json({ success: false, error: '图片地址格式无效' });
    }
    const userId = req.user.id;
    const pool = getPool();
    await pool.execute(
      'INSERT INTO ai_handcraft_generation_history (user_id, image_url, template_id, template_name, prompt) VALUES (?, ?, ?, ?, ?)',
      [userId, url, templateId || null, templateName || null, (prompt && typeof prompt === 'string') ? prompt.substring(0, 2000) : null]
    );
    return res.json({ success: true, message: '已保存到生成历史' });
  } catch (error) {
    if (error.code === 'ER_NO_SUCH_TABLE') {
      Logger.warn('ai_handcraft_generation_history 表不存在，请执行 sql/add_ai_handcraft_generation_history.sql');
      return res.json({ success: true, message: '表未创建，跳过保存' });
    }
    Logger.error('保存AI手办生成历史失败:', error);
    return res.status(500).json({ success: false, error: error.message || '保存失败' });
  }
});

// AI手办创作：获取用户生成历史（按时间倒序，默认最近50条）
router.get('/banana-pro/generation-history', requireAuth, async (req, res) => {
  try {
    const userId = req.user.id;
    const limit = Math.min(parseInt(req.query.limit) || 50, 100);
    const pool = getPool();
    const [rows] = await pool.execute(
      `SELECT id, image_url, template_id, template_name, prompt, created_at FROM ai_handcraft_generation_history WHERE user_id = ? ORDER BY created_at DESC LIMIT ${limit}`,
      [userId]
    );
    const list = (rows || []).map(r => ({
      id: r.id,
      imageUrl: r.image_url,
      templateId: r.template_id,
      templateName: r.template_name,
      prompt: r.prompt,
      createdAt: r.created_at
    }));
    return res.json({ success: true, list });
  } catch (error) {
    if (error.code === 'ER_NO_SUCH_TABLE') {
      return res.json({ success: true, list: [] });
    }
    Logger.error('获取AI手办生成历史失败:', error);
    return res.status(500).json({ success: false, error: error.message || '获取失败' });
  }
});

// AI手办创作：删除生成历史记录
router.delete('/banana-pro/generation-history/:id', requireAuth, async (req, res) => {
  try {
    const userId = req.user.id;
    const historyId = parseInt(req.params.id);
    if (!historyId || isNaN(historyId)) {
      return res.status(400).json({ success: false, error: '无效的记录ID' });
    }
    const pool = getPool();
    // 只能删除自己的记录
    const [result] = await pool.execute(
      'DELETE FROM ai_handcraft_generation_history WHERE id = ? AND user_id = ?',
      [historyId, userId]
    );
    if (result.affectedRows === 0) {
      return res.status(404).json({ success: false, error: '记录不存在或无权删除' });
    }
    Logger.info(`用户 ${userId} 删除了生成历史记录 ${historyId}`);
    return res.json({ success: true, message: '删除成功' });
  } catch (error) {
    if (error.code === 'ER_NO_SUCH_TABLE') {
      return res.json({ success: true, message: '表不存在，无需删除' });
    }
    Logger.error('删除AI手办生成历史失败:', error);
    return res.status(500).json({ success: false, error: error.message || '删除失败' });
  }
});

// AI创作广场：保存对话记录到服务器
router.post('/ai-creation-plaza/conversation', requireAuth, async (req, res) => {
  try {
    const userId = req.user.id;
    const { messages = [], templateKey = 'ai-creation', deepThinking = false, generateMode = false, refineMode = false } = req.body;
    const pool = getPool();
    const messagesJson = JSON.stringify(Array.isArray(messages) ? messages : []);
    await pool.execute(
      `INSERT INTO ai_creation_plaza_conversations (user_id, messages, template_key, deep_thinking, generate_mode, refine_mode)
       VALUES (?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE
         messages = VALUES(messages),
         template_key = VALUES(template_key),
         deep_thinking = VALUES(deep_thinking),
         generate_mode = VALUES(generate_mode),
         refine_mode = VALUES(refine_mode),
         updated_at = NOW()`,
      [userId, messagesJson, String(templateKey || 'ai-creation').substring(0, 64), deepThinking ? 1 : 0, generateMode ? 1 : 0, refineMode ? 1 : 0]
    );
    return res.json({ success: true, message: '已保存到服务器' });
  } catch (error) {
    if (error.code === 'ER_NO_SUCH_TABLE') {
      Logger.warn('ai_creation_plaza_conversations 表不存在，请执行 sql/add_ai_creation_plaza_conversations.sql');
      return res.json({ success: true, message: '表未创建，跳过保存' });
    }
    Logger.error('保存AI创作广场对话失败:', error);
    return res.status(500).json({ success: false, error: error.message || '保存失败' });
  }
});

// AI创作广场：从服务器加载对话记录
router.get('/ai-creation-plaza/conversation', requireAuth, async (req, res) => {
  try {
    const userId = req.user.id;
    const pool = getPool();
    const [rows] = await pool.execute(
      'SELECT messages, template_key, deep_thinking, generate_mode, refine_mode, updated_at FROM ai_creation_plaza_conversations WHERE user_id = ?',
      [userId]
    );
    if (!rows || rows.length === 0) {
      return res.json({ success: true, data: null });
    }
    const r = rows[0];
    let messages = [];
    try {
      messages = typeof r.messages === 'string' ? JSON.parse(r.messages) : (r.messages || []);
    } catch (e) {
      Logger.warn('解析AI创作广场对话JSON失败:', e);
    }
    return res.json({
      success: true,
      data: {
        messages: Array.isArray(messages) ? messages : [],
        templateKey: r.template_key || 'ai-creation',
        deepThinking: !!r.deep_thinking,
        generateMode: !!r.generate_mode,
        refineMode: !!r.refine_mode,
        updatedAt: r.updated_at
      }
    });
  } catch (error) {
    if (error.code === 'ER_NO_SUCH_TABLE') {
      return res.json({ success: true, data: null });
    }
    Logger.error('加载AI创作广场对话失败:', error);
    return res.status(500).json({ success: false, error: error.message || '加载失败' });
  }
});

// Banana Pro UI 布局：保存到服务器（支持跨设备同步）
router.post('/banana-pro/ui-settings', requireAuth, async (req, res) => {
  try {
    const userId = req.user.id;
    const { templateWidth, rightPanelWidth, promptAreaHeight, promptSplitRatio, rightPanelSplitRatio } = req.body;
    const pool = getPool();
    const tw = Math.max(40, Math.min(600, parseInt(templateWidth, 10) || 300));
    const rpw = Math.max(300, Math.min(800, parseInt(rightPanelWidth, 10) || 450));
    const pah = Math.max(150, Math.min(500, parseInt(promptAreaHeight, 10) || 200));
    const psr = Math.max(0, Math.min(1, parseFloat(promptSplitRatio) || 0.6));
    const rpsr = Math.max(0, Math.min(1, parseFloat(rightPanelSplitRatio) || 0.85));
    await pool.execute(
      `INSERT INTO banana_pro_ui_settings (user_id, template_width, right_panel_width, prompt_area_height, prompt_split_ratio, right_panel_split_ratio)
       VALUES (?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE
         template_width = VALUES(template_width),
         right_panel_width = VALUES(right_panel_width),
         prompt_area_height = VALUES(prompt_area_height),
         prompt_split_ratio = VALUES(prompt_split_ratio),
         right_panel_split_ratio = VALUES(right_panel_split_ratio),
         updated_at = NOW()`,
      [userId, tw, rpw, pah, psr, rpsr]
    );
    return res.json({ success: true, message: 'UI 布局已保存到云端' });
  } catch (error) {
    if (error.code === 'ER_NO_SUCH_TABLE') {
      Logger.warn('banana_pro_ui_settings 表不存在，请执行 sql/add_banana_pro_ui_settings.sql');
      return res.json({ success: true, message: '表未创建，跳过保存' });
    }
    Logger.error('保存 Banana Pro UI 设置失败:', error);
    return res.status(500).json({ success: false, error: error.message || '保存失败' });
  }
});

// Banana Pro UI 布局：从服务器加载
router.get('/banana-pro/ui-settings', requireAuth, async (req, res) => {
  try {
    const userId = req.user.id;
    const pool = getPool();
    const [rows] = await pool.execute(
      'SELECT template_width, right_panel_width, prompt_area_height, prompt_split_ratio, right_panel_split_ratio FROM banana_pro_ui_settings WHERE user_id = ?',
      [userId]
    );
    if (!rows || rows.length === 0) {
      return res.json({ success: true, data: null });
    }
    const r = rows[0];
    return res.json({
      success: true,
      data: {
        templateWidth: r.template_width || 300,
        rightPanelWidth: r.right_panel_width || 450,
        promptAreaHeight: r.prompt_area_height || 200,
        promptSplitRatio: parseFloat(r.prompt_split_ratio) || 0.6,
        rightPanelSplitRatio: parseFloat(r.right_panel_split_ratio) || 0.85
      }
    });
  } catch (error) {
    if (error.code === 'ER_NO_SUCH_TABLE') {
      return res.json({ success: true, data: null });
    }
    Logger.error('加载 Banana Pro UI 设置失败:', error);
    return res.status(500).json({ success: false, error: error.message || '加载失败' });
  }
});

// 清理聊天回复中的图片生成关键词后缀（通用函数）
function cleanChatResponse(text) {
  if (!text) return text;
  
  let cleanedText = text;
  
  // 清理常见的图片生成关键词后缀
  const imageGenSuffixes = [
    ', high quality, detailed, professional',
    ',high quality,detailed,professional',
    ', high quality, detailed',
    ', professional photography',
    ', 8k, ultra detailed',
    ', masterpiece, best quality',
    '，高清，详细，专业',
    '，高质量，详细',
    '，专业摄影',
    ' high quality, detailed, professional',
    ' high quality, detailed',
    'high quality, detailed, professional',
    'high quality,detailed,professional'
  ];
  
  for (const suffix of imageGenSuffixes) {
    if (cleanedText.endsWith(suffix)) {
      cleanedText = cleanedText.slice(0, -suffix.length).trim();
      Logger.info(`清理了聊天回复中的图片生成后缀: "${suffix}"`);
      break; // 只清理一次
    }
  }
  
  // 清理可能在开头或中间的后缀（更激进的清理）
  for (const suffix of imageGenSuffixes) {
    cleanedText = cleanedText.replace(suffix, '').trim();
  }
  
  return cleanedText;
}

// AI智能体：优化提示词接口
router.post('/ai/optimize-prompt', requireAuth, async (req, res) => {
  try {
    const { userInput, conversationHistory = [], referenceImageUrl, agentKey = null, systemPrompt: customSystemPrompt = null, deepThinking = false, intentOnly = false } = req.body;
    
    if (!userInput || !userInput.trim()) {
      return res.status(400).json({
        success: false,
        error: '用户输入不能为空'
      });
    }
    
    // 获取智能体配置
    let agent = null;
    try {
      const { getAgentByKey, getDefaultAgent } = require('../models/ai-agents');
      if (agentKey) {
        agent = await getAgentByKey(agentKey);
      }
      if (!agent) {
        agent = await getDefaultAgent();
      }
    } catch (error) {
      Logger.warn('获取智能体配置失败，使用默认配置:', error);
    }
    
    // 获取当前用户ID（用于记忆和关系阶段）
    const currentUserId = req.user?.id || req.user?.userId || null;
    
    // ===== P0: 记忆断层恢复检测（在调用LLM之前，仅聊天模式）=====
    if (action === 'chat' && currentUserId && agent && agent.id) {
      try {
        const { generateMemoryGapResponse } = require('../services/agent-prompt-builder');
        const { getRelationshipStage } = require('../services/relationship-score');
        const relationshipStage = await getRelationshipStage(currentUserId, agent.id);
        
        const memoryGapResponse = await generateMemoryGapResponse(
          currentUserId,
          agent.id,
          userInput,
          agent.agent_name || 'AI助手',
          relationshipStage,
          conversationHistory || []
        );
        
        // 如果检测到记忆断层，直接返回个性化话术，不调用LLM
        if (memoryGapResponse) {
          return res.json({
            success: true,
            optimizedPrompt: memoryGapResponse,
            originalInput: userInput,
            action: 'chat',
            reason: '记忆断层恢复',
            agentKey: agent.agent_key
          });
        }
      } catch (gapErr) {
        Logger.warn('记忆断层检测失败（继续正常流程）:', gapErr.message);
      }
    }
    
    // ===== 敏感词检查（使用现有的敏感词配置，传入关系阶段实现差异化过滤）=====
    // 提前计算关系阶段，供敏感词过滤 + 转移话术共用
    let _relStage = null;
    if (currentUserId && agent && agent.id) {
      try {
        const { getRelationshipStage: _grs } = require('../services/relationship-score');
        _relStage = await _grs(currentUserId, agent.id);
      } catch (_e) { /* 获取失败则不传 */ }
    }
    try {
      const { preprocessForAgent, generateNaturalSensitiveResponse } = require('../services/agent-message-preprocess.service');
      // 读取 agent 的敏感词 metadata 配置
      let _agentMeta = {};
      try { _agentMeta = (typeof agent?.metadata === 'string' ? JSON.parse(agent.metadata) : agent?.metadata) || {}; } catch (_) {}
      const preprocessResult = await preprocessForAgent(userInput.trim(), { 
        relationshipStage: _relStage,
        sensitiveGroupOverrides: _agentMeta.sensitive_group_overrides || null
      });
      if (!preprocessResult.success && preprocessResult.blocked) {
        Logger.warn('AI优化提示词接口：用户输入被敏感词拦截', { reason: preprocessResult.reason });
        
        // ===== P0: 生成个性化敏感词转移话术（仅聊天模式）=====
        let sensitiveResponse = preprocessResult.reason || '内容违规，无法处理';
        if (action === 'chat' && agent && currentUserId) {
          try {
            const relationshipStage = _relStage || 'stranger';
            
            const sensitiveLevel = preprocessResult.reason?.includes('严重') ? 'L3' : 
                                   (preprocessResult.reason?.includes('中度') ? 'L2' : 'L1');
            
            let _personalityText = '';
            try {
              const pRaw = typeof agent.personality === 'string' ? JSON.parse(agent.personality || '{}') : (agent.personality || {});
              _personalityText = pRaw.description || pRaw.free_text || '';
            } catch (_pe) {}
            
            const generated = await generateNaturalSensitiveResponse(
              userInput.trim(),
              sensitiveLevel,
              agent.agent_name || 'AI助手',
              relationshipStage,
              {
                responseStyle: _agentMeta.sensitive_response_style || null,
                customResponses: _agentMeta.sensitive_custom_responses || null,
                personalityText: _personalityText
              }
            );
            
            if (generated) {
              sensitiveResponse = generated;
            }
          } catch (genErr) {
            Logger.warn('生成敏感词话术失败（使用默认）:', genErr.message);
          }
        }
        
        return res.status(400).json({
          success: false,
          error: sensitiveResponse,
          code: 'CONTENT_MODERATION_FAILED'
        });
      }
      // 如果被替换，使用替换后的内容（但不影响原始 userInput，因为后续可能还需要原始输入）
      // 注意：这里只做检查，不替换，因为替换会影响用户意图判断
    } catch (sensitiveErr) {
      Logger.warn('敏感词检查失败（继续处理）:', sensitiveErr.message);
      // 敏感词检查失败不影响主流程，继续处理
    }
    
    // 构建对话上下文（包含历史对话）
    const messages = [];
    
    // 定义工具（Function Calling）- 从智能体配置或使用默认工具
    let tools = [
      {
        type: 'function',
        function: {
          name: 'generate_image',
          description: '生成新的AI图片。当用户描述全新的图片需求时使用此工具。',
          parameters: {
            type: 'object',
            properties: {
              prompt: {
                type: 'string',
                description: '专业的图片生成提示词，使用用户输入的语言详细描述图片内容、风格、构图、色彩、光线、细节、氛围等'
              },
              aspectRatio: {
                type: 'string',
                enum: ['1:1', '3:2', '2:3', '16:9', '9:16', 'auto'],
                description: '图片宽高比，默认为1:1'
              },
              resolution: {
                type: 'string',
                enum: ['1K', '2K', '4K'],
                description: '图片分辨率，默认为1K'
              }
            },
            required: ['prompt']
          }
        }
      },
      {
        type: 'function',
        function: {
          name: 'refine_image',
          description: '优化/微调已生成的图片。当用户想要修改现有图片时使用此工具。',
          parameters: {
            type: 'object',
            properties: {
              prompt: {
                type: 'string',
                description: '优化提示词，只描述需要修改的部分（如背景、颜色、细节、风格等），保持简洁'
              },
              aspectRatio: {
                type: 'string',
                enum: ['1:1', '3:2', '2:3', '16:9', '9:16', 'auto'],
                description: '图片宽高比，默认为1:1'
              },
              resolution: {
                type: 'string',
                enum: ['1K', '2K', '4K'],
                description: '图片分辨率，默认为1K'
              }
            },
            required: ['prompt']
          }
        }
      }
    ];
    
    // 如果智能体配置了工具，使用智能体的工具配置
    if (agent && agent.tools_config) {
      try {
        const agentTools = typeof agent.tools_config === 'string' 
          ? JSON.parse(agent.tools_config) 
          : agent.tools_config;
        if (Array.isArray(agentTools) && agentTools.length > 0) {
          tools = agentTools;
        }
      } catch (error) {
        Logger.warn('解析智能体工具配置失败，使用默认工具:', error);
      }
    }
    
    // ===== 系统提示词构建（人性化改造 v1.0）=====
    // 默认业务 Prompt（图片生成专家的核心能力描述）
    const DEFAULT_BUSINESS_PROMPT = `你是一个专业的Banana AI图片生成专家（智能体）。你的核心任务是帮助用户通过自然语言描述生成或优化高质量的AI图片。

## 你的能力：

1. **理解用户意图**（非常重要）：
   你需要准确判断用户的真实意图，分为三种情况：
   
   **a) 生成新图片**（generate_image）：
   - 用户明确描述要生成新图片（如"生成一只猫"、"画一幅风景"、"帮我做一张图"）
   - 用户描述图片内容、风格、场景等
   - 用户上传参考图并要求生成类似图片
   
   **b) 微调/优化现有图片**（refine_image）：
   - 对话历史中有已生成的图片
   - 用户想要修改现有图片（如"把背景改成蓝色"、"让猫更可爱"、"增加细节"、"调整风格"、"换个颜色"）
   - 用户使用修改类关键词：修改、调整、改变、优化、改进、换成、改成、变成、添加、删除、移除、更、再、继续
   
   **c) 聊天/询问**（不调用工具，直接回复文本，不要添加提示词优化后缀）：
   - 用户只是打招呼、感谢、询问（如"你好"、"早上好"、"谢谢"、"这个图片怎么样"、"怎么用"、"有什么功能"）
   - 用户描述天气、日常（如"今天下雪了"、"今天很冷"、"我吃饭了"）
   - 用户询问使用方法、功能介绍、技术问题等
   - 用户表达情感、评价、闲聊等（如"不错"、"很好"、"太棒了"、"哈哈"）
   - 用户输入很短且没有明确要求生成或修改图片（如"早上好"、"今天下雪了"）
   - **重要**：如果用户只是日常对话、打招呼、描述天气等，不要调用工具，直接回复文本

2. **优化提示词**：
   - 将用户的自然语言转换为专业的Banana图片生成提示词（使用用户输入的语言，详细且具体）
   - 补充缺失的细节：风格、构图、色彩、光线、细节、氛围、质量等
   - 使用逗号分隔的关键词，专业且详细

3. **工具调用规则**：
   - **只有在用户明确要求生成或修改图片时，才调用工具**
   - 调用 generate_image 工具：用户要生成新图片
   - 调用 refine_image 工具：用户要修改现有图片
   - **不调用工具**：用户只是聊天、询问、打招呼时，直接回复文本，不要调用任何工具

4. **主动询问**：
   - 如果用户需求不明确，友好地询问更多细节
   - 不要猜测用户意图，主动澄清需求

## 工作流程：

1. 分析用户输入和对话历史
2. **准确判断用户意图**（生成图片 / 微调图片 / 聊天询问）
3. **如果是生成或微调**：
   - 优化提示词
   - 调用相应的工具（generate_image 或 refine_image）
4. **如果是聊天或询问**：
   - 直接回复文本，不调用工具
   - 友好、专业地回答用户问题

## 提示词优化原则：
- 使用用户输入的语言，专业且详细
- 包含：主体、风格、构图、色彩、光线、细节、氛围、质量
- 使用逗号分隔的关键词，专业且详细
- 避免过于抽象的描述
- 微调时，只描述需要修改的部分，保持简洁

## 重要规则：
1. **优先使用工具调用**：只有在用户明确要求生成或修改图片时才调用工具
2. **聊天不调用工具**：如果用户只是聊天、询问、打招呼、描述天气、日常对话，直接回复文本，不要调用工具
3. **不要过度解读**：如果用户意图不明确，直接询问，不要猜测并生成图片
4. **判断标准**：用户输入是否包含明确的图片生成或修改需求，如果没有，就是聊天
5. **常见聊天场景**（不调用工具）：
   - 打招呼："你好"、"早上好"、"下午好"、"晚上好"
   - 描述天气："今天下雪了"、"今天很冷"、"下雨了"
   - 日常对话："我吃饭了"、"我睡觉了"、"我上班了"
   - 评价："不错"、"很好"、"太棒了"
   - 询问："怎么用"、"有什么功能"、"这个怎么样"
6. **如果用户只是日常对话，即使可能联想到图片，也不要调用工具，直接友好回复**`;

    // ===== 人性化 Prompt 构建：注入通用规则 + 记忆 + 关系阶段 =====
    let systemPrompt;
    
    // 优先级：自定义系统提示词 > 智能体配置 > 默认业务提示词
    if (customSystemPrompt && customSystemPrompt.trim()) {
      systemPrompt = customSystemPrompt.trim();
      Logger.info('使用自定义系统提示词');
    } else {
      try {
        const { buildHumanizedPrompt, analyzeUserContext, analyzeUserStylePreference } = require('../services/agent-prompt-builder');
        const { getUserAIStrategy } = require('../models/user-ai-strategy');
        // 使用智能体配置的 prompt 或默认业务 prompt 作为基础，叠加人性化规则
        const basePrompt = (agent && agent.system_prompt) ? agent.system_prompt : DEFAULT_BUSINESS_PROMPT;
        // P1：传递对话历史用于智能关系阶段判断+意图+情感+风格+策略
        const historyLimit = 20;
        const recentHistory = (conversationHistory || []).slice(-historyLimit);
        
        // 获取用户AI策略
        let strategyMode = 'effect_first';
        if (action === 'chat' && currentUserId) {
          try {
            strategyMode = await getUserAIStrategy(currentUserId);
          } catch (strategyErr) {
            Logger.warn('[AI策略] 获取策略失败，使用默认', { error: strategyErr.message });
          }
        }
        
        // P1: 并行分析用户上下文（意图+情感）和风格偏好（传递策略）
        let userContext = null;
        let userStyle = null;
        if (action === 'chat' && currentUserId) {
          try {
            [userContext, userStyle] = await Promise.all([
              analyzeUserContext(userInput, recentHistory, strategyMode),
              analyzeUserStylePreference(currentUserId, strategyMode)
            ]);
          } catch (ctxErr) {
            Logger.debug('[P1分析-非流式] 用户上下文分析失败', { error: ctxErr.message });
          }
        }
        
        systemPrompt = await buildHumanizedPrompt(agent, currentUserId, { 
          basePrompt,
          conversationHistory: recentHistory,
          userIntent: userContext,
          userEmotion: userContext,
          userStyle: userStyle,
          strategyMode: strategyMode,
          currentMessage: userInput
        });
        Logger.info('使用人性化系统提示词（含记忆语义检索+关系阶段+意图+情感+风格+策略）', { strategy: strategyMode });
      } catch (promptBuildError) {
        Logger.warn('人性化提示词构建失败，使用默认提示词:', promptBuildError.message);
        systemPrompt = (agent && agent.system_prompt) ? agent.system_prompt : DEFAULT_BUSINESS_PROMPT;
      }
    }

    // 解析智能体自我照片
    let selfImageUrls = [];
    if (agent && agent.metadata) {
      try {
        const metadata = typeof agent.metadata === 'string' ? JSON.parse(agent.metadata) : agent.metadata;
        const selfPhotos = metadata?.self_photos;
        if (Array.isArray(selfPhotos)) {
          selfImageUrls = selfPhotos.filter(url => typeof url === 'string' && url.trim());
        } else if (typeof selfPhotos === 'string') {
          selfImageUrls = selfPhotos.split('\n').map(line => line.trim()).filter(Boolean);
        }
      } catch (error) {
        Logger.warn('解析智能体自我照片失败:', error);
      }
    }
    
    // 检测用户输入的语言，并在系统提示词中添加语言要求
    // 简单检测：如果包含中文字符，判断为中文
    const hasChinese = /[\u4e00-\u9fff]/.test(userInput);
    const userLanguage = hasChinese ? 'zh' : 'en';
    
    // 在系统提示词末尾添加语言要求（如果还没有明确说明）
    if (!systemPrompt.includes('用用户输入的语言回复') && !systemPrompt.includes('reply in the same language')) {
      const languageNote = userLanguage === 'zh' 
        ? '\n\n**语言要求**：用户使用中文输入，请用中文回复，提示词也保持中文表达。'
        : '\n\n**Language Requirement**: The user is using English input, please reply in English and keep prompts in English.';
      systemPrompt += languageNote;
      Logger.info(`检测到用户语言: ${userLanguage === 'zh' ? '中文' : '英文'}, 已添加语言要求到系统提示词`);
    }

    // 如果设置了自我照片，增加提示说明（避免误解）
    if (!intentOnly && selfImageUrls.length > 0) {
      systemPrompt += '\n\n**自我形象说明**：系统会提供多张“你的本人照片”，请将其视为你的外观与身份特征。';
    }
    
    // 如果只是意图判断模式（intentOnly），简化系统提示词，只判断意图，不优化提示词
    if (intentOnly) {
      systemPrompt = `你是一个AI助手，专门判断用户的真实意图。你需要分析用户输入和对话历史，准确判断用户想要做什么。

## 判断规则：

1. **生成新图片**（generate_image）：
   - 用户明确描述要生成新图片（如"生成一只猫"、"画一幅风景"、"帮我做一张图"）
   - 用户描述图片内容、风格、场景等
   - 用户上传参考图并要求生成类似图片

2. **微调/优化现有图片**（refine_image）：
   - 对话历史中有已生成的图片
   - 用户想要修改现有图片（如"把背景改成蓝色"、"让猫更可爱"、"增加细节"、"调整风格"、"换个颜色"）
   - 用户使用修改类关键词：修改、调整、改变、优化、改进、换成、改成、变成、添加、删除、移除、更、再、继续

3. **聊天/询问**（不调用工具，直接回复文本）：
   - 用户只是打招呼、感谢、询问（如"你好"、"早上好"、"下午好"、"晚上好"、"谢谢"、"这个图片怎么样"、"怎么用"、"有什么功能"）
   - 用户描述天气、日常（如"今天下雪了"、"今天很冷"、"下雨了"、"我吃饭了"、"我睡觉了"）
   - 用户询问使用方法、功能介绍、技术问题等
   - 用户表达情感、评价、闲聊等（如"不错"、"很好"、"太棒了"、"哈哈"、"嗯"、"哦"）
   - 用户输入很短（少于10个字符）且没有明确要求生成或修改图片
   - **重要**：如果用户只是日常对话、打招呼、描述天气等，不要调用工具，直接回复文本
   - **重要**：聊天回复应该是自然的对话，不要添加"high quality, detailed, professional"等提示词优化后缀
   - **示例**：
     * 用户："今天星期几" → 回复："今天是星期五" ✅ 正确
     * 用户："今天星期几" → 回复："今天星期几, high quality, detailed, professional" ❌ 错误

## 重要：
- 仔细分析对话历史，理解上下文语境
- **如果用户说"早上好"、"今天下雪了"等日常对话，直接回复，不要调用工具**
- 如果用户说"这个图片怎么样？"且历史中有图片，可能是询问评价（聊天），不是要生成
- 如果用户说"这个图片怎么样，能生成吗？"可能是想生成类似图片
- 根据对话历史和上下文，准确判断用户真实意图
- **只有在用户明确要求生成或修改图片时，才调用工具**
- **如果只是聊天、询问、打招呼、描述天气，直接回复文本，不要调用工具**`;
      Logger.info('意图判断模式已启用（轻量级，只判断意图）');
    } else if (deepThinking) {
      // 如果启用深度思考模式，增强系统提示词
      systemPrompt += '\n\n【深度思考模式已启用】\n请进行更详细的分析：\n- 深入理解用户的创作意图和需求\n- 考虑更多细节：构图、色彩搭配、光线效果、氛围营造\n- 提供更专业、更详细的提示词优化\n- 如果需求不够明确，主动询问用户以获得更多信息\n- 在生成提示词时，考虑更多艺术和技术细节';
      Logger.info('深度思考模式已启用');
    }
    
    // 添加系统提示词
    messages.push({
      role: 'system',
      content: systemPrompt
    });
    
    // 添加对话历史（支持更长上下文，参考豆包256K tokens能力）
    // 为了平衡性能和上下文，保留最近20条消息（约4000-8000 tokens）
    // 如果只是意图判断模式，只保留最近10条消息（减少token消耗）
    const historyLimit = intentOnly ? 10 : 20;
    const recentHistory = conversationHistory.slice(-historyLimit);
    recentHistory.forEach(msg => {
      if (msg.role && msg.content) {
        messages.push({
          role: msg.role === 'user' ? 'user' : 'assistant',
          content: msg.content
        });
      }
    });
    
    // 知识库检索：从知识库中检索相关内容（如果智能体配置了知识库分类）
    let knowledgeContext = '';
    try {
      const { searchKnowledge } = require('../models/knowledge-base');
      let knowledgeItems = [];
      
      // 如果智能体配置了知识库分类，按分类检索
      if (agent && agent.knowledge_base_categories) {
        const categories = typeof agent.knowledge_base_categories === 'string'
          ? JSON.parse(agent.knowledge_base_categories)
          : agent.knowledge_base_categories;
        
        if (Array.isArray(categories) && categories.length > 0) {
          // 从每个分类中检索
          for (const categoryKey of categories) {
            const items = await searchKnowledge(userInput, null, 2); // 每个分类检索2条
            knowledgeItems = knowledgeItems.concat(items);
          }
          // 去重并限制数量
          const uniqueItems = knowledgeItems.filter((item, index, self) =>
            index === self.findIndex(t => t.id === item.id)
          );
          knowledgeItems = uniqueItems.slice(0, 5); // 最多5条
        } else {
          // 没有配置分类，全局检索
          knowledgeItems = await searchKnowledge(userInput, null, 3);
        }
      } else {
        // 没有智能体配置，全局检索
        knowledgeItems = await searchKnowledge(userInput, null, 3);
      }
      
      if (knowledgeItems && knowledgeItems.length > 0) {
        knowledgeContext = '\n\n## 知识库参考：\n';
        knowledgeItems.forEach((item, index) => {
          knowledgeContext += `${index + 1}. [${item.category_name}] ${item.title}:\n${item.content}\n\n`;
        });
        
        Logger.info('知识库检索成功', {
          query: userInput,
          found: knowledgeItems.length,
          agentKey: agent ? agent.agent_key : null,
          categories: [...new Set(knowledgeItems.map(item => item.category_name))]
        });
      }
    } catch (error) {
      Logger.warn('知识库检索失败，继续使用AI优化:', error);
      // 知识库检索失败不影响主流程，继续执行
    }
    
    // 添加当前用户输入（包含知识库上下文）
    let currentUserMessage = userInput.trim();
    if (referenceImageUrl) {
      currentUserMessage += ` [用户上传了参考图片，请参考其风格或元素]`;
    }
    if (knowledgeContext) {
      currentUserMessage += knowledgeContext;
    }
    messages.push({
      role: 'user',
      content: currentUserMessage
    });
    
    // 调用LLM API（使用统一的LLM管理系统，支持多服务商和故障切换）
    let optimizedPrompt = userInput;
    let needsClarification = false;
    
    // 预判用户意图（关键词判断）- 降级方案
    // 扩展聊天关键词：包括打招呼、天气、日常对话、评价、询问等
    const chatKeywords = [
      // 打招呼
      '你好', 'hello', 'hi', 'hey', '早上好', '下午好', '晚上好', '中午好', '晚安', '早', '好',
      'good morning', 'good afternoon', 'good evening', 'good night',
      // 感谢
      '谢谢', 'thank', 'thanks', 'thank you', '感谢', '多谢',
      // 告别
      '再见', 'bye', 'bye bye', '拜拜', 'see you', 'goodbye',
      // 询问
      '怎么样', '如何', '怎么', '什么', '功能', '帮助', 'help', '介绍', '说明', '解释', '为什么', '为何',
      '可以', '能', '会', '吗', '？', '?', '呢', '啊', '吧',
      '现在可以', '可以吗', '能吗', '会吗', '行吗',
      // 评价/情感
      '不错', '很好', '太棒了', '厉害', '牛逼', '赞', '喜欢', '不喜欢', '讨厌', '爱', '不爱',
      '好看', '漂亮', '美', '丑', '棒', '差', '好', '坏',
      // 天气/日常
      '今天', '明天', '昨天', '天气', '下雨', '下雪', '晴天', '阴天', '冷', '热', '温度',
      '吃饭', '睡觉', '工作', '学习', '上班', '下班', '回家',
      // 数学/计算
      '等于', '加', '减', '乘', '除', '计算', '算', '多少', '几', '星期',
      // 其他聊天
      '哈哈', 'haha', '呵呵', '嘿嘿', '嗯', '哦', '啊', '额', '呃',
      '是的', '不是', '对', '不对', '没错', '错了', '好的', '行', '不行'
    ];
    const imageGenKeywords = ['生成', '画', '做', '创建', '制作', '设计', '绘制', '画一张', '生成一张', '做一张', 'create', 'generate', 'draw', 'make', 'design', '画一幅', '生成一幅', '做一幅', '给我', '帮我', '请', '想要', '要', '需要'];
    const refineKeywords = ['修改', '调整', '改变', '优化', '改进', '换成', '改成', '变成', '添加', '删除', '移除', '更', '再', '继续', 'refine', 'modify', 'change', 'adjust', 'update', 'edit', '把', '让', '使'];
    
    // 检查是否包含图片生成关键词
    const hasImageGenIntent = imageGenKeywords.some(keyword => userInput.includes(keyword)) || 
                              refineKeywords.some(keyword => userInput.includes(keyword));
    
    // 检查是否只是聊天（包含聊天关键词但不包含图片生成关键词）
    const isChatOnly = chatKeywords.some(keyword => userInput.includes(keyword)) && !hasImageGenIntent;
    
    // 如果用户输入很短（少于15个字符）且不包含图片生成关键词，更倾向于判断为聊天
    const isShortInput = userInput.trim().length < 15;
    const isLikelyChat = isChatOnly || (isShortInput && !hasImageGenIntent && !referenceImageUrl);
    
    // 初始化action：根据关键词预判
    let action = isLikelyChat ? 'chat' : 'generate'; // ✅ 初始化action变量，基于关键词预判
    Logger.info(`[预判用户意图] 输入:"${userInput}", 初始action: ${action}, 原因: ${isLikelyChat ? '包含聊天关键词' : '默认生成'}`);
    
    // ✅ 关键修复：如果预判为聊天模式，清空自我照片URL（避免豆包API无法访问本地MinIO）
    // 原因：豆包服务器无法下载 localhost:9000 的照片，会导致API 400错误，LLM调用失败
    if (isLikelyChat && selfImageUrls.length > 0) {
      Logger.info('[聊天模式] 清空自我照片URL（避免豆包API访问本地URL失败）');
      selfImageUrls = [];
    }
    
    try {
      // 获取LLM服务商（优先使用智能体配置的服务商，否则使用系统默认对话供应商）
      let providers = await getAllEnabledLLMProviders();
      if (agent && agent.llm_provider_key) {
        const { getLLMProviderConfig } = require('../models/llm-config');
        const agentProvider = await getLLMProviderConfig(agent.llm_provider_key);
        if (agentProvider && agentProvider.enabled) {
          providers = [agentProvider, ...providers.filter(p => p.providerKey !== agent.llm_provider_key)];
        }
      } else if (agent) {
        const defaultProvider = await getDefaultChatProvider();
        if (defaultProvider) {
          providers = [defaultProvider, ...providers.filter(p => p.providerKey !== defaultProvider.providerKey)];
        }
      }
      
      if (providers.length === 0) {
        Logger.warn('没有可用的LLM服务商配置，使用规则优化');
        optimizedPrompt = await optimizePromptWithRules(userInput, referenceImageUrl);
      } else {
        // 尝试按优先级顺序调用，直到成功
        let lastError = null;
        for (const provider of providers) {
          try {
            // 调用LLM API，传入工具定义（仅对支持工具调用的服务商）
            const referenceImageUrls = referenceImageUrl
              ? (Array.isArray(referenceImageUrl) ? referenceImageUrl : [referenceImageUrl])
              : [];
            const llmResponse = await callLLMAPI({
              provider: provider,
              messages: messages,
              referenceImageUrls: referenceImageUrls,
              selfImageUrls: selfImageUrls,
              tools: provider.providerType === 'volcengine' ? tools : null // 目前仅豆包支持工具调用
            });
            
            if (llmResponse.success) {
              // 检查是否有工具调用
              if (llmResponse.toolCalls && llmResponse.toolCalls.length > 0) {
                // AI选择了工具调用，解析工具调用结果
                const toolCall = llmResponse.toolCalls[0];
                const functionName = toolCall.function?.name;
                let functionArgs = {};
                
                try {
                  functionArgs = JSON.parse(toolCall.function?.arguments || '{}');
                } catch (parseError) {
                  Logger.warn('工具调用参数解析失败:', parseError);
                }
                
                // 根据工具名称确定action
                action = functionName === 'refine_image' ? 'refine' : 'generate'; // ✅ 更新外部action变量
                optimizedPrompt = functionArgs.prompt || userInput;
                
                // 检测用户语言，生成友好的回复（用用户的语言）
                const hasChinese = /[\u4e00-\u9fff]/.test(userInput);
                const userLang = hasChinese ? 'zh' : 'en';
                
                // 生成友好的回复（用用户的语言说明）
                let friendlyMessage = '';
                if (userLang === 'zh') {
                  friendlyMessage = `好的，我已经为您优化了提示词，现在开始${action === 'refine' ? '优化' : '生成'}图片。`;
                } else {
                  friendlyMessage = `Okay, I've optimized the prompt for you. Now starting to ${action === 'refine' ? 'refine' : 'generate'} the image.`;
                }
                
                // 返回工具调用结果（包含友好的回复和优化后的提示词）
                return res.json({
                  success: true,
                  optimizedPrompt: optimizedPrompt, // 提示词（用于图片生成）
                  chatResponse: friendlyMessage, // 友好的回复（用用户的语言）
                  originalInput: userInput,
                  needsClarification: false,
                  action: action,
                  reason: `AI选择调用${functionName}工具`,
                  toolCall: {
                    id: toolCall.id,
                    name: functionName,
                    arguments: functionArgs
                  },
                  aspectRatio: functionArgs.aspectRatio || '1:1',
                  resolution: functionArgs.resolution || '1K'
                });
              } else {
                // AI返回文本响应（可能是询问或JSON格式）
                // 尝试解析JSON格式（兼容旧版实现）
                try {
                  const aiResponse = JSON.parse(llmResponse.content.trim());
                  optimizedPrompt = aiResponse.prompt || llmResponse.content.trim();
                  needsClarification = llmResponse.needsClarification || false;
                  
                  // 更新智能体使用次数
                  if (agent && agent.id) {
                    await incrementAgentUsage(agent.id);
                  }
                  
                  // 返回完整的AI分析结果
                  return res.json({
                    success: true,
                    optimizedPrompt: optimizedPrompt,
                    originalInput: userInput,
                    needsClarification: needsClarification,
                    action: aiResponse.action || 'generate', // 'generate' | 'refine'
                    reason: aiResponse.reason || '',
                    agentKey: agent ? agent.agent_key : null
                  });
                } catch (parseError) {
                  // 如果AI返回的不是JSON，可能是询问、聊天或纯文本
                  optimizedPrompt = llmResponse.content.trim();
                  needsClarification = llmResponse.needsClarification || false;
                  
                  // 判断用户意图：是否是聊天（非图片生成需求）
                  // 扩展聊天关键词：包括打招呼、天气、日常对话、评价等
                  const chatKeywords = [
                    // 打招呼
                    '你好', 'hello', 'hi', 'hey', '早上好', '下午好', '晚上好', '中午好', '晚安', '早', '好',
                    'good morning', 'good afternoon', 'good evening', 'good night',
                    // 感谢
                    '谢谢', 'thank', 'thanks', 'thank you', '感谢', '多谢',
                    // 告别
                    '再见', 'bye', 'bye bye', '拜拜', 'see you', 'goodbye',
                    // 询问
                    '怎么样', '如何', '怎么', '什么', '功能', '帮助', 'help', '介绍', '说明', '解释', '为什么', '为何',
                    '可以', '能', '会', '吗', '？', '?', '呢', '啊', '吧',
                    '现在可以', '可以吗', '能吗', '会吗', '行吗',
                    // 评价/情感
                    '不错', '很好', '太棒了', '厉害', '牛逼', '赞', '喜欢', '不喜欢', '讨厌', '讨厌', '爱', '不爱',
                    '好看', '漂亮', '美', '丑', '棒', '差', '好', '坏',
                    // 天气/日常
                    '今天', '明天', '昨天', '天气', '下雨', '下雪', '晴天', '阴天', '冷', '热', '温度',
                    '吃饭', '睡觉', '工作', '学习', '上班', '下班', '回家',
                    // 其他聊天
                    '哈哈', 'haha', '呵呵', '嘿嘿', '嗯', '哦', '啊', '额', '呃',
                    '是的', '不是', '对', '不对', '没错', '错了', '好的', '好的', '行', '不行'
                  ];
                  const imageGenKeywords = ['生成', '画', '做', '创建', '制作', '设计', '绘制', '画一张', '生成一张', '做一张', 'create', 'generate', 'draw', 'make', 'design', '画一幅', '生成一幅', '做一幅', '给我', '帮我', '请', '想要', '要', '需要'];
                  const refineKeywords = ['修改', '调整', '改变', '优化', '改进', '换成', '改成', '变成', '添加', '删除', '移除', '更', '再', '继续', 'refine', 'modify', 'change', 'adjust', 'update', 'edit', '把', '让', '使'];
                  
                  // 检查是否包含图片生成关键词
                  const hasImageGenIntent = imageGenKeywords.some(keyword => userInput.includes(keyword)) || 
                                            refineKeywords.some(keyword => userInput.includes(keyword));
                  
                  // 检查是否只是聊天（包含聊天关键词但不包含图片生成关键词）
                  const isChatOnly = chatKeywords.some(keyword => userInput.includes(keyword)) && !hasImageGenIntent;
                  
                  // 如果AI没有调用工具，且用户输入很短（少于10个字符）且不包含图片生成关键词，更倾向于判断为聊天
                  const isShortInput = userInput.trim().length < 10;
                  const isLikelyChat = isChatOnly || (isShortInput && !hasImageGenIntent && !referenceImageUrl);
                  
                  // 如果AI没有调用工具，且用户输入不包含明确的图片生成需求，认为是聊天
                  // 注意：不要重新声明action，直接修改外层的action变量
                  action = 'generate'; // 默认
                  if (isLikelyChat) {
                    action = 'chat';
                  } else if (needsClarification) {
                    action = 'clarify';
                  } else if (hasImageGenIntent) {
                    // 检查是否是微调（对话历史中有图片，且包含修改关键词）
                    const hasRefineIntent = refineKeywords.some(keyword => userInput.includes(keyword));
                    // 检查对话历史中是否有图片（检查assistant消息中是否有imageUrl标记）
                    const hasImageInHistory = conversationHistory.some(msg => 
                      (msg.role === 'assistant' && (msg.imageUrl || (msg.content && msg.content.includes('[图片]'))))
                    );
                    if (hasRefineIntent && hasImageInHistory) {
                      action = 'refine';
                    } else {
                      action = 'generate';
                    }
                  }
                  
                  // 如果是询问，直接返回
                  if (needsClarification || action === 'clarify') {
                    // 更新智能体使用次数
                    if (agent && agent.id) {
                      await incrementAgentUsage(agent.id);
                    }
                    
                    return res.json({
                      success: true,
                      optimizedPrompt: optimizedPrompt,
                      originalInput: userInput,
                      needsClarification: true,
                      action: 'clarify',
                      reason: 'AI需要澄清用户需求',
                      agentKey: agent ? agent.agent_key : null
                    });
                  }
                  
                  // 如果是聊天，直接返回（不调用规则优化）
                  if (action === 'chat') {
                    // 更新智能体使用次数
                    if (agent && agent.id) {
                      await incrementAgentUsage(agent.id);
                    }
                    
                    // 聊天模式下，清理AI回复中可能包含的图片生成关键词
                    let chatResponse = cleanChatResponse(optimizedPrompt || '');
                    
                    // 如果清理后为空或与用户输入相同，使用友好的默认回复
                    if (!chatResponse || chatResponse === userInput) {
                      chatResponse = '你好！我是AI创作助手，可以帮助你生成和优化图片。你可以直接描述你想要生成的图片内容，比如"生成一只可爱的小猫"或"画一幅风景画"。如果需要修改已生成的图片，可以说"把背景改成蓝色"等。';
                    }
                    
                    return res.json({
                      success: true,
                      optimizedPrompt: chatResponse, // 使用清理后的聊天回复
                      originalInput: userInput,
                      needsClarification: false,
                      action: 'chat',
                      reason: '用户只是聊天，不生成图片',
                      agentKey: agent ? agent.agent_key : null
                    });
                  }
                  
                  break; // 成功则退出循环
                }
              }
            } else {
              lastError = llmResponse.error;
              Logger.warn(`LLM服务商 ${provider.providerName} 调用失败:`, llmResponse.error);
              // 继续尝试下一个服务商
            }
          } catch (error) {
            lastError = error.message;
            Logger.warn(`LLM服务商 ${provider.providerName} 调用异常:`, error);
            // 继续尝试下一个服务商
          }
        }
        
        // 如果所有服务商都失败，且不是聊天模式，使用规则优化
        // 注意：聊天模式下不应该使用规则优化，应该返回友好的聊天回复
        if ((!optimizedPrompt || optimizedPrompt === userInput) && action !== 'chat') {
          Logger.warn('所有LLM服务商调用失败，使用规则优化。最后错误:', lastError);
          optimizedPrompt = await optimizePromptWithRules(userInput, referenceImageUrl);
        } else if (action === 'chat' && (!optimizedPrompt || optimizedPrompt === userInput)) {
          // 聊天模式下，如果AI调用失败，返回友好的默认回复
          optimizedPrompt = '你好！我是AI创作助手，可以帮助你生成和优化图片。你可以直接描述你想要生成的图片内容，比如"生成一只可爱的小猫"或"画一幅风景画"。如果需要修改已生成的图片，可以说"把背景改成蓝色"等。';
        }
      }
    } catch (error) {
      Logger.error('调用LLM API失败:', error);
      // 只有在非聊天模式下才使用规则优化
      if (action !== 'chat') {
        optimizedPrompt = await optimizePromptWithRules(userInput, referenceImageUrl);
      } else {
        // 聊天模式下，返回友好的默认回复
        optimizedPrompt = '你好！我是AI创作助手，可以帮助你生成和优化图片。你可以直接描述你想要生成的图片内容，比如"生成一只可爱的小猫"或"画一幅风景画"。如果需要修改已生成的图片，可以说"把背景改成蓝色"等。';
      }
    }
    
    // 如果所有LLM都失败，且不是聊天模式，使用规则优化，默认为新生成
    // 聊天模式下，确保返回的是友好的回复，而不是优化后的提示词
    if (action === 'chat') {
      // 清理聊天回复
      optimizedPrompt = cleanChatResponse(optimizedPrompt || '');
      
      // 如果清理后为空或与用户输入相同或仍包含图片生成关键词，使用默认回复
      if (!optimizedPrompt || optimizedPrompt === userInput || optimizedPrompt.includes('high quality')) {
        optimizedPrompt = '你好！我是AI创作助手，可以帮助你生成和优化图片。你可以直接描述你想要生成的图片内容，比如"生成一只可爱的小猫"或"画一幅风景画"。如果需要修改已生成的图片，可以说"把背景改成蓝色"等。';
      }
    }
    
    // 最终返回前，如果是聊天模式，再次确保清理
    let finalOptimizedPrompt = action === 'chat' ? cleanChatResponse(optimizedPrompt) : optimizedPrompt;
    
    // ===== 解析内联记忆标记 [M:key=value]（零成本，主LLM顺便提取）=====
    let inlineMemories = [];
    if (action === 'chat' && finalOptimizedPrompt) {
      const { parseAndStripMemoryTags } = require('../services/agent-prompt-builder');
      const parsed = parseAndStripMemoryTags(finalOptimizedPrompt);
      finalOptimizedPrompt = parsed.cleanText;
      inlineMemories = parsed.memories;
    }
    
    // ===== 异步提取记忆 + 触发话题分析（不阻塞响应）=====
    if (currentUserId && agent && agent.id && action === 'chat') {
      setImmediate(async () => {
        try {
          // 先保存内联提取的记忆（零延迟）
          if (inlineMemories.length > 0) {
            const { upsertMemory, inferImportance } = require('../models/agent-user-memories');
            for (const m of inlineMemories) {
              await upsertMemory(currentUserId, agent.id, m.key, m.value, null, {
                importance: inferImportance(m.key),
                source: 'inline'
              });
              Logger.info(`[记忆提取-内联] ${m.key}: ${m.value}`, { userId: currentUserId, agentId: agent.id });
            }
          }
          // 总是执行 extractAndSaveMemories 以触发 DeepSeek + 正则补充提取（早期阶段加速记忆积累）
          {
            const { extractAndSaveMemories } = require('../services/agent-prompt-builder');
            const { getUserAIStrategy } = require('../models/user-ai-strategy');
            const strategyMode = await getUserAIStrategy(currentUserId);
            await extractAndSaveMemories(currentUserId, agent.id, userInput, finalOptimizedPrompt || optimizedPrompt, null, strategyMode);
          }
          // 触发话题分析（推荐系统用，传递策略）
          const { maybeTriggerTopicAnalysis } = require('../services/agent-prompt-builder');
          const { getUserAIStrategy } = require('../models/user-ai-strategy');
          const strategyMode = await getUserAIStrategy(currentUserId);
          maybeTriggerTopicAnalysis(currentUserId, false, strategyMode);
          
          // 长期记忆汇总提取（对话量达到阈值时自动触发）
          try {
            const { maybeTriggerLongTermExtraction } = require('../services/long-term-memory-extractor');
            await maybeTriggerLongTermExtraction(currentUserId, agent.id);
          } catch (ltmErr) {
            Logger.debug('[长期记忆] 触发检查失败（不影响主流程）', { error: ltmErr.message });
          }
        } catch (memErr) {
          Logger.warn('异步记忆提取失败（不影响主流程）:', memErr.message);
        }
      });
    }
    
    res.json({
      success: true,
      optimizedPrompt: finalOptimizedPrompt || optimizedPrompt,
      originalInput: userInput,
      needsClarification: needsClarification,
      action: action || 'generate',
      reason: action === 'chat' ? '用户只是聊天，不生成图片' : '使用规则优化，默认为新生成',
      agentKey: agent ? agent.agent_key : null
    });
  } catch (error) {
    Logger.error('AI优化提示词失败:', error);
    res.status(500).json({
      success: false,
      error: error.message || '优化提示词失败'
    });
  }
});

// ===== AI智能体：流式聊天接口（SSE）=====
// 仅用于聊天模式（action=chat），图片生成仍走 /ai/optimize-prompt
// 支持多模态：可接收 imageUrl 或 imageUrls 参数，智能体可以"看懂"用户发的图片
router.post('/ai/chat-stream', requireAuth, async (req, res) => {
  const { userInput, conversationHistory = [], agentKey = null, imageUrl = null, imageUrls = null } = req.body;
  
  if (!userInput || !userInput.trim()) {
    return res.status(400).json({ success: false, error: '用户输入不能为空' });
  }
  
  // ===== 敏感词检查（使用现有的敏感词配置，传入关系阶段实现差异化过滤）=====
  // 提前解析关系阶段
  let _streamRelStage = null;
  {
    const _uid = req.user?.id || req.user?.userId || null;
    if (_uid) {
      try {
        const { getAgentByKey: _gak, getDefaultAgent: _gda } = require('../models/ai-agents');
        const _ag = agentKey ? await _gak(agentKey) : (await _gda());
        if (_ag && _ag.id) {
          const { getRelationshipStage: _grs } = require('../services/relationship-score');
          _streamRelStage = await _grs(_uid, _ag.id);
        }
      } catch (_e) { /* 获取失败则不传 */ }
    }
  }
  try {
    const { preprocessForAgent, generateNaturalSensitiveResponse } = require('../services/agent-message-preprocess.service');
    // 获取 agent 用于 per-agent 敏感词配置
    let _streamAgent = null;
    let _streamAgentMeta = {};
    try {
      const { getAgentByKey, getDefaultAgent } = require('../models/ai-agents');
      _streamAgent = agentKey ? await getAgentByKey(agentKey) : null;
      if (!_streamAgent) _streamAgent = await getDefaultAgent();
      if (_streamAgent) {
        try { _streamAgentMeta = (typeof _streamAgent.metadata === 'string' ? JSON.parse(_streamAgent.metadata) : _streamAgent.metadata) || {}; } catch (_) {}
      }
    } catch (_) {}
    const preprocessResult = await preprocessForAgent(userInput.trim(), { 
      relationshipStage: _streamRelStage,
      sensitiveGroupOverrides: _streamAgentMeta.sensitive_group_overrides || null
    });
    if (!preprocessResult.success && preprocessResult.blocked) {
      Logger.warn('流式聊天接口：用户输入被敏感词拦截', { reason: preprocessResult.reason });
      
      // ===== P0: 生成个性化敏感词转移话术 =====
      let sensitiveResponse = preprocessResult.reason || '内容违规，无法处理';
      try {
        const currentUserId = req.user?.id || req.user?.userId || null;
        
        if (_streamAgent && currentUserId) {
          const relationshipStage = _streamRelStage || 'stranger';
          
          const sensitiveLevel = preprocessResult.reason?.includes('严重') ? 'L3' : 
                                 (preprocessResult.reason?.includes('中度') ? 'L2' : 'L1');
          
          let _streamPersonalityText = '';
          try {
            const pRaw = typeof _streamAgent.personality === 'string' ? JSON.parse(_streamAgent.personality || '{}') : (_streamAgent.personality || {});
            _streamPersonalityText = pRaw.description || pRaw.free_text || '';
          } catch (_pe) {}
          
          const generated = await generateNaturalSensitiveResponse(
            userInput.trim(),
            sensitiveLevel,
            _streamAgent.agent_name || 'AI助手',
            relationshipStage,
            {
              responseStyle: _streamAgentMeta.sensitive_response_style || null,
              customResponses: _streamAgentMeta.sensitive_custom_responses || null,
              personalityText: _streamPersonalityText
            }
          );
          
          if (generated) {
            sensitiveResponse = generated;
          }
        }
      } catch (genErr) {
        Logger.warn('生成敏感词话术失败（使用默认）:', genErr.message);
      }
      
      res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache',
        'Connection': 'keep-alive'
      });
      res.write(`data: ${JSON.stringify({ type: 'content', content: sensitiveResponse })}\n\n`);
      res.write('data: [DONE]\n\n');
      return res.end();
    }
  } catch (sensitiveErr) {
    Logger.warn('敏感词检查失败（继续处理）:', sensitiveErr.message);
    // 敏感词检查失败不影响主流程，继续处理
  }
  
  // SSE 头部
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    'Connection': 'keep-alive',
    'X-Accel-Buffering': 'no'
  });
  
  try {
    const currentUserId = req.user?.id || req.user?.userId || null;
    
    // 获取智能体
    let agent = null;
    try {
      const { getAgentByKey, getDefaultAgent } = require('../models/ai-agents');
      agent = agentKey ? await getAgentByKey(agentKey) : null;
      if (!agent) agent = await getDefaultAgent();
    } catch (err) {
      Logger.warn('流式聊天：获取智能体失败:', err.message);
    }
    
    // ===== A/B测试集成 =====
    if (currentUserId && agent && agent.id) {
      try {
        const { assignUserToVariant, recordTestEvent } = require('../services/ab-testing');
        const { getTests } = require('../services/ab-testing');
        
        // 查找该智能体的运行中的A/B测试
        const tests = await getTests({ agentId: agent.id, status: 'running', limit: 1 });
        
        if (tests.length > 0) {
          const test = tests[0];
          // 为用户分配测试组
          const variant = await assignUserToVariant(test.id, currentUserId);
          
          // 根据组选择配置
          const variantConfig = variant === 'A' 
            ? JSON.parse(test.variant_a_config || '{}')
            : JSON.parse(test.variant_b_config || '{}');
          
          // 应用A/B测试配置（例如：使用不同的prompt版本）
          if (variantConfig.system_prompt) {
            agent.system_prompt = variantConfig.system_prompt;
          }
          if (variantConfig.model) {
            agent.llm_provider_key = variantConfig.model;
          }
          if (variantConfig.temperature !== undefined) {
            agent.temperature = variantConfig.temperature;
          }
          
          // 记录消息发送事件
          recordTestEvent(test.id, currentUserId, 'message_sent');
        }
      } catch (abError) {
        Logger.warn('A/B测试集成失败（继续正常流程）:', abError.message);
        // A/B测试失败不影响主流程
      }
    }
    
    // ===== P0: 记忆断层恢复检测（在调用LLM之前）=====
    let memoryGapResponse = null;
    if (currentUserId && agent && agent.id) {
      try {
        const { generateMemoryGapResponse } = require('../services/agent-prompt-builder');
        const { getUserAIStrategy } = require('../models/user-ai-strategy');
        const { getRelationshipStage: _grs2 } = require('../services/relationship-score');
        const relationshipStage = await _grs2(currentUserId, agent.id);
        
        // 获取用户策略
        const strategyMode = await getUserAIStrategy(currentUserId);
        
        memoryGapResponse = await generateMemoryGapResponse(
          currentUserId,
          agent.id,
          userInput,
          agent.agent_name || 'AI助手',
          relationshipStage,
          conversationHistory || [],
          strategyMode
        );
        
        // 如果检测到记忆断层，直接返回个性化话术，不调用LLM
        if (memoryGapResponse) {
          res.write(`data: ${JSON.stringify({ type: 'content', content: memoryGapResponse })}\n\n`);
          res.write('data: [DONE]\n\n');
          res.end();
          
          // 异步触发话题分析（传递策略）
          const { maybeTriggerTopicAnalysis } = require('../services/agent-prompt-builder');
          const { getUserAIStrategy } = require('../models/user-ai-strategy');
          const strategyMode = await getUserAIStrategy(currentUserId);
          maybeTriggerTopicAnalysis(currentUserId, false, strategyMode);
          return;
        }
      } catch (gapErr) {
        Logger.warn('记忆断层检测失败（继续正常流程）:', gapErr.message);
      }
    }
    
    // 构建人性化系统提示词（P1：传递对话历史+意图+情感+风格+策略）
    let systemPrompt;
    try {
      const { buildHumanizedPrompt, analyzeUserContext, analyzeUserStylePreference } = require('../services/agent-prompt-builder');
      const { getUserAIStrategy } = require('../models/user-ai-strategy');
      const historyLimit = 20;
      const recentHistory = (conversationHistory || []).slice(-historyLimit);
      
      // 获取用户AI策略（效果优先/成本优先）
      let strategyMode = 'effect_first';
      if (currentUserId) {
        try {
          strategyMode = await getUserAIStrategy(currentUserId);
          Logger.debug(`[AI策略] 用户 ${currentUserId} 使用策略: ${strategyMode}`);
        } catch (strategyErr) {
          Logger.warn('[AI策略] 获取策略失败，使用默认效果优先', { error: strategyErr.message });
        }
      }
      
      // P1: 并行分析用户上下文（意图+情感）和风格偏好（传递策略）
      let userContext = null;
      let userStyle = null;
      try {
        [userContext, userStyle] = await Promise.all([
          analyzeUserContext(userInput, recentHistory, strategyMode),
          analyzeUserStylePreference(currentUserId, strategyMode)
        ]);
        if (userContext) {
          Logger.info('[P1分析] 用户意图=' + userContext.intent + ' 情感=' + userContext.emotion, { userId: currentUserId, strategy: strategyMode });
        }
      } catch (ctxErr) {
        Logger.debug('[P1分析] 用户上下文分析失败，继续正常流程', { error: ctxErr.message });
      }
      
      systemPrompt = await buildHumanizedPrompt(agent, currentUserId, {
        basePrompt: (agent && agent.system_prompt) || '你是一个友好的AI助手，请用自然、简短的方式和用户聊天。',
        conversationHistory: recentHistory,
        userIntent: userContext,
        userEmotion: userContext,
        userStyle: userStyle,
        strategyMode: strategyMode,
        currentMessage: userInput
      });
    } catch (err) {
      systemPrompt = (agent && agent.system_prompt) || '你是一个友好的AI助手。';
    }
    
    // 添加语言要求
    const hasChinese = /[\u4e00-\u9fff]/.test(userInput);
    if (hasChinese && !systemPrompt.includes('用中文回复')) {
      systemPrompt += '\n\n**语言要求**：用户使用中文输入，请用中文回复。';
    }
    
    // 构建消息
    const messages = [{ role: 'system', content: systemPrompt }];
    const historyLimit = 20;
    const recentHistory = (conversationHistory || []).slice(-historyLimit);
    recentHistory.forEach(msg => {
      if (msg.role && msg.content) {
        messages.push({ role: msg.role === 'user' ? 'user' : 'assistant', content: msg.content });
      }
    });
    messages.push({ role: 'user', content: userInput.trim() });
    
    // 获取LLM服务商（智能体指定优先，否则使用系统默认对话供应商）
    let providers = await getAllEnabledLLMProviders();
    if (agent && agent.llm_provider_key) {
      const { getLLMProviderConfig } = require('../models/llm-config');
      const agentProvider = await getLLMProviderConfig(agent.llm_provider_key);
      if (agentProvider && agentProvider.enabled) {
        providers = [agentProvider, ...providers.filter(p => p.providerKey !== agent.llm_provider_key)];
      }
    } else if (agent) {
      const defaultProvider = await getDefaultChatProvider();
      if (defaultProvider) {
        providers = [defaultProvider, ...providers.filter(p => p.providerKey !== defaultProvider.providerKey)];
      }
    }
    
    if (providers.length === 0) {
      res.write(`data: ${JSON.stringify({ type: 'error', content: '没有可用的LLM服务商' })}\n\n`);
      res.write('data: [DONE]\n\n');
      return res.end();
    }
    
    // 创建记忆标记过滤器（实时过滤 [M:key=value]，用户看不到）
    const { MemoryTagFilter, maybeTriggerTopicAnalysis } = require('../services/agent-prompt-builder');
    const memoryFilter = new MemoryTagFilter();
    
    // 处理图片参数（多模态支持）
    const normalizedImageUrls = imageUrls && Array.isArray(imageUrls) 
      ? imageUrls 
      : (imageUrl ? [imageUrl] : (imageUrls ? [imageUrls] : null));
    
    // 尝试流式调用
    let streamed = false;
    let fullAssistantResponse = ''; // 收集完整回复内容（用于情绪分析）
    let tokenUsage = null; // 收集token使用信息
    for (const provider of providers) {
      try {
        // 目前支持百炼（阿里云）和火山引擎的流式输出
        if (provider.providerType === 'aliyun') {
          const result = await streamAliyunChat(provider, messages, res, memoryFilter, normalizedImageUrls, agent);
          // 处理返回结果（可能是字符串或对象）
          if (typeof result === 'string') {
            fullAssistantResponse = result;
            tokenUsage = null;
          } else if (result && typeof result === 'object') {
            fullAssistantResponse = result.content || '';
            tokenUsage = result.usage || null;
          } else {
            fullAssistantResponse = '';
            tokenUsage = null;
          }
          streamed = true;
          break;
        } else if (provider.providerType === 'volcengine') {
          const result = await streamVolcengineChat(provider, messages, res, memoryFilter, normalizedImageUrls, agent);
          // 处理返回结果（可能是字符串或对象）
          if (typeof result === 'string') {
            fullAssistantResponse = result;
            tokenUsage = null;
          } else if (result && typeof result === 'object') {
            fullAssistantResponse = result.content || '';
            tokenUsage = result.usage || null;
          } else {
            fullAssistantResponse = '';
            tokenUsage = null;
          }
          streamed = true;
          break;
        }
      } catch (streamErr) {
        Logger.warn(`流式调用 ${provider.providerType} 失败，尝试下一个:`, streamErr.message);
      }
    }
    
    // 如果没有支持流式的服务商，降级为非流式
    if (!streamed) {
      const llmResponse = await callLLMAPI({ 
        provider: providers[0], 
        messages, 
        referenceImageUrl: normalizedImageUrls,
        agent
      });
      if (llmResponse.success && llmResponse.content) {
        // 非流式也过滤记忆标记
        const { parseAndStripMemoryTags } = require('../services/agent-prompt-builder');
        const { cleanText, memories } = parseAndStripMemoryTags(llmResponse.content);
        memories.forEach(m => memoryFilter.memories.push(m));
        res.write(`data: ${JSON.stringify({ type: 'content', content: cleanText })}\n\n`);
      } else {
        res.write(`data: ${JSON.stringify({ type: 'content', content: '你好！有什么我可以帮助你的？' })}\n\n`);
      }
      res.write('data: [DONE]\n\n');
      res.end();
    }
    
    // 异步处理：保存内联记忆 + 正则/DeepSeek兜底 + 触发话题分析 + 更新智能体情绪状态 + 记录Token消耗
    if (currentUserId && agent && agent.id) {
      setImmediate(async () => {
        try {
          // ===== 记录Token消耗 =====
          if (tokenUsage && agent.id) {
            try {
              const { recordTokenUsageFromStream } = require('../services/agent-token-tracking');
              const modelName = providers[0]?.modelName || 'default';
              await recordTokenUsageFromStream({
                agentId: agent.id,
                userId: currentUserId,
                modelName: modelName,
                usage: tokenUsage
              });
            } catch (e) {
              Logger.warn('记录Token消耗失败:', { agentId: agent.id, error: e.message });
            }
          }
          const collectedMemories = memoryFilter ? memoryFilter.getMemories() : [];
          if (collectedMemories.length > 0) {
            const { upsertMemory, inferImportance } = require('../models/agent-user-memories');
            for (const m of collectedMemories) {
              await upsertMemory(currentUserId, agent.id, m.key, m.value, null, {
                importance: inferImportance(m.key),
                source: 'inline'
              });
              Logger.info(`[记忆提取-流式内联] ${m.key}: ${m.value}`, { userId: currentUserId, agentId: agent.id });
            }
          }
          // 总是执行 extractAndSaveMemories 以触发 DeepSeek + 正则补充提取
          {
            const { extractAndSaveMemories } = require('../services/agent-prompt-builder');
            const { getUserAIStrategy } = require('../models/user-ai-strategy');
            const strategyMode = await getUserAIStrategy(currentUserId);
            await extractAndSaveMemories(currentUserId, agent.id, userInput, fullAssistantResponse || '', null, strategyMode);
          }
          
          // ===== 优先级3B：更新智能体情绪状态（关键词匹配，0成本）=====
          try {
            const EMOTION_SIGNALS = {
              happy:      ['谢谢', '太好了', '真棒', '好喜欢', '开心', '哈哈', '喜欢你', '太好了', '真不错'],
              excited:    ['哇', '太厉害了', '惊喜', '没想到', '牛啊', '神了', '太棒了'],
              thoughtful: ['让我想想', '好问题', '有意思', '不确定', '嗯', '可能'],
              tired:      ['好累', '困了', '疲惫', '好烦', '算了', '累了'],
            };

            let newEmotion = 'neutral';
            const text = (userInput + ' ' + (fullAssistantResponse || '')).toLowerCase();
            
            for (const [emotion, keywords] of Object.entries(EMOTION_SIGNALS)) {
              if (keywords.some(kw => text.includes(kw))) {
                newEmotion = emotion;
                break;
              }
            }

            if (newEmotion !== 'neutral') {
              const { getPool } = require('../models/db');
              const pool = getPool();
              await pool.execute(
                'UPDATE ai_agents SET emotional_state = ? WHERE id = ?',
                [newEmotion, agent.id]
              );
              Logger.debug(`[情绪更新] 智能体 ${agent.id} 情绪更新为: ${newEmotion}`, { userInput: userInput.substring(0, 50) });
            }
          } catch (emotionErr) {
            Logger.debug('[情绪更新] 失败（不影响主流程）', { error: emotionErr.message });
          }
          
          // 触发话题分析（推荐系统用，传递策略）
          const { getUserAIStrategy } = require('../models/user-ai-strategy');
          const strategyMode = await getUserAIStrategy(currentUserId);
          maybeTriggerTopicAnalysis(currentUserId, false, strategyMode);
          
          // ===== 长期记忆汇总提取（对话量达到阈值时自动触发）=====
          try {
            const { maybeTriggerLongTermExtraction } = require('../services/long-term-memory-extractor');
            await maybeTriggerLongTermExtraction(currentUserId, agent.id);
          } catch (ltmErr) {
            Logger.debug('[长期记忆] 触发检查失败（不影响主流程）', { error: ltmErr.message });
          }
        } catch (e) { /* 忽略 */ }
      });
    }
  } catch (error) {
    Logger.error('流式聊天失败:', error);
    try {
      res.write(`data: ${JSON.stringify({ type: 'error', content: '聊天服务暂时不可用，请重试' })}\n\n`);
      res.write('data: [DONE]\n\n');
      res.end();
    } catch (e) { /* 连接已关闭 */ }
  }
});

// ===== 百炼（阿里云）流式输出（支持记忆标记过滤 + 多模态图片）=====
async function streamAliyunChat(provider, messages, res, memoryFilter = null, imageUrls = null, agent = null) {
  const apiKey = provider.apiKeys && provider.apiKeys.length > 0 ? provider.apiKeys[0] : provider.apiKey;
  let baseUrl = provider.baseUrls && provider.baseUrls.length > 0 ? provider.baseUrls[0] : provider.baseUrl;
  const model = provider.modelName || 'qwen-plus-latest';
  const mp = getModelParams(agent, 'aliyun');
  
  baseUrl = (baseUrl || '').replace(/\/+$/, '');
  if (!baseUrl.endsWith('/v1')) {
    baseUrl = baseUrl ? `${baseUrl}/v1` : 'https://dashscope.aliyuncs.com/compatible-mode/v1';
  }
  
  // 处理多模态消息（如果最后一条用户消息有图片）
  const normalizedImageUrls = imageUrls && Array.isArray(imageUrls) 
    ? imageUrls 
    : (imageUrls ? [imageUrls] : []);
  
  const processedMessages = messages.map((msg, index) => {
    const isLastUserMessage = msg.role === 'user' && index === messages.length - 1;
    
    if (isLastUserMessage && normalizedImageUrls.length > 0) {
      // 最后一条用户消息有图片，构建多模态内容
      const contentParts = [];
      normalizedImageUrls.forEach(url => {
        contentParts.push({ 
          type: 'image_url', 
          image_url: { url } 
        });
      });
      contentParts.push({ 
        type: 'text', 
        text: msg.content || '' 
      });
      return { role: msg.role, content: contentParts };
    }
    
    return { role: msg.role, content: msg.content };
  });
  
  const requestBody = {
    model,
    stream: true,
    messages: processedMessages,
    temperature: mp.temperature,
    max_tokens: mp.max_tokens,
    top_p: mp.top_p,
    presence_penalty: mp.presence_penalty || 0
  };
  if (mp.repetition_penalty !== undefined && mp.repetition_penalty !== null) {
    requestBody.repetition_penalty = mp.repetition_penalty;
  }
  if (mp.enable_search) {
    requestBody.enable_search = true;
  }
  
  const response = await fetch(`${baseUrl}/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${apiKey}`
    },
    body: JSON.stringify(requestBody)
  });
  
  if (!response.ok) {
    throw new Error(`百炼流式API失败: ${response.status}`);
  }
  
  const reader = response.body;
  let buffer = '';
  let fullContent = ''; // 收集完整回复内容（用于情绪分析）
  let tokenUsage = null; // 收集token使用信息
  
  // 辅助函数：发送内容（经过记忆标记过滤）
  function sendContent(content) {
    if (!content) return;
    fullContent += content; // 收集完整内容（包含记忆标记）
    if (memoryFilter) {
      const filtered = memoryFilter.processChunk(content);
      if (filtered) {
        res.write(`data: ${JSON.stringify({ type: 'content', content: filtered })}\n\n`);
      }
    } else {
      res.write(`data: ${JSON.stringify({ type: 'content', content })}\n\n`);
    }
  }
  
  return new Promise((resolve, reject) => {
    reader.on('data', (chunk) => {
      buffer += chunk.toString();
      const lines = buffer.split('\n');
      buffer = lines.pop() || '';
      
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed || !trimmed.startsWith('data: ')) continue;
        
        const data = trimmed.slice(6);
        if (data === '[DONE]') {
          // 刷新过滤器中残留的内容
          if (memoryFilter) {
            const remaining = memoryFilter.flush();
            if (remaining) {
              fullContent += remaining;
              res.write(`data: ${JSON.stringify({ type: 'content', content: remaining })}\n\n`);
            }
          }
          res.write('data: [DONE]\n\n');
          res.end();
          resolve({ content: fullContent, usage: tokenUsage }); // 返回完整内容和token信息
          return;
        }
        
        try {
          const parsed = JSON.parse(data);
          const delta = parsed.choices?.[0]?.delta;
          if (delta && delta.content) {
            sendContent(delta.content);
          }
          // 提取token信息（通常在最后几条消息中）
          if (parsed.usage) {
            tokenUsage = parsed.usage;
          }
        } catch (e) {
          // 跳过解析失败的行
        }
      }
    });
    
    reader.on('end', () => {
      if (buffer.trim()) {
        const trimmed = buffer.trim();
        if (trimmed.startsWith('data: ') && trimmed.slice(6) !== '[DONE]') {
          try {
            const parsed = JSON.parse(trimmed.slice(6));
            const delta = parsed.choices?.[0]?.delta;
            if (delta && delta.content) {
              sendContent(delta.content);
            }
          } catch (e) { /* 忽略 */ }
        }
      }
      // 刷新过滤器
      if (memoryFilter) {
        const remaining = memoryFilter.flush();
        if (remaining) {
          fullContent += remaining;
          res.write(`data: ${JSON.stringify({ type: 'content', content: remaining })}\n\n`);
        }
      }
      if (!res.writableEnded) {
        res.write('data: [DONE]\n\n');
        res.end();
      }
      resolve({ content: fullContent, usage: tokenUsage }); // 返回完整内容和token信息
    });
    
    reader.on('error', (err) => {
      Logger.error('百炼流式读取错误:', err);
      if (!res.writableEnded) {
        res.write(`data: ${JSON.stringify({ type: 'error', content: '流式读取中断' })}\n\n`);
        res.write('data: [DONE]\n\n');
        res.end();
      }
      reject(err);
    });
  });
}

// ===== 多模型参数读取（per-model 独立参数 → agent 老字段 → 模型默认值） =====
const MODEL_DEFAULTS = {
  'volcengine':          { temperature: 0.7, top_p: 0.9, max_tokens: 2000, frequency_penalty: 0, presence_penalty: 0 },
  'volcengine-2.0-lite': { temperature: 0.7, top_p: 0.9, max_tokens: 2000, frequency_penalty: 0, presence_penalty: 0 },
  'volcengine-2.0-pro':  { temperature: 0.7, top_p: 0.9, max_tokens: 2000, frequency_penalty: 0, presence_penalty: 0 },
  'aliyun':              { temperature: 0.7, top_p: 0.8, max_tokens: 2000, repetition_penalty: 1.1, presence_penalty: 0, enable_search: false }
};

function getModelParams(agent, providerKey) {
  const defaults = MODEL_DEFAULTS[providerKey] || MODEL_DEFAULTS['volcengine'];
  if (!agent) return { ...defaults };

  let meta = {};
  try {
    meta = agent.metadata ? (typeof agent.metadata === 'string' ? JSON.parse(agent.metadata) : agent.metadata) : {};
  } catch (_) {}

  const perModel = meta.model_params && meta.model_params[providerKey];
  if (perModel && typeof perModel === 'object') {
    return {
      temperature:       perModel.temperature       ?? defaults.temperature,
      top_p:             perModel.top_p             ?? defaults.top_p,
      max_tokens:        perModel.max_tokens        ?? defaults.max_tokens,
      frequency_penalty: perModel.frequency_penalty ?? defaults.frequency_penalty,
      presence_penalty:  perModel.presence_penalty  ?? defaults.presence_penalty,
      repetition_penalty: perModel.repetition_penalty ?? defaults.repetition_penalty,
      enable_search:     perModel.enable_search     ?? defaults.enable_search
    };
  }

  // fallback: 千问老字段 aliyun_temperature / aliyun_max_tokens
  if (providerKey === 'aliyun') {
    return {
      ...defaults,
      temperature: meta.aliyun_temperature ?? (agent.temperature ?? defaults.temperature),
      max_tokens:  meta.aliyun_max_tokens  ?? (agent.max_tokens  ?? defaults.max_tokens)
    };
  }

  // fallback: agent 表级字段
  return {
    ...defaults,
    temperature: agent.temperature ?? defaults.temperature,
    max_tokens:  agent.max_tokens  ?? defaults.max_tokens
  };
}

// ===== 火山引擎（豆包）流式输出（支持记忆标记过滤）=====
async function streamVolcengineChat(provider, messages, res, memoryFilter = null, imageUrls = null, agent = null) {
  const apiKey = provider.apiKeys && provider.apiKeys.length > 0 ? provider.apiKeys[0] : provider.apiKey;
  const baseUrl = provider.baseUrls && provider.baseUrls.length > 0 ? provider.baseUrls[0] : provider.baseUrl;
  const defaultModel = (provider.providerKey === 'volcengine-2.0-lite') ? 'doubao-seed-2-0-lite-260215' : 'doubao-seed-1-8-251228';
  const model = (provider.modelName && provider.modelName.trim()) ? provider.modelName.trim() : defaultModel;
  const mp = getModelParams(agent, provider.providerKey || 'volcengine');

  // 处理多模态消息（如果最后一条用户消息有图片）
  const normalizedImageUrls = imageUrls && Array.isArray(imageUrls) 
    ? imageUrls 
    : (imageUrls ? [imageUrls] : []);
  
  const processedMessages = messages.map((msg, index) => {
    const isLastUserMessage = msg.role === 'user' && index === messages.length - 1;
    
    if (isLastUserMessage && normalizedImageUrls.length > 0) {
      // 最后一条用户消息有图片，构建多模态内容
      const contentParts = [];
      normalizedImageUrls.forEach(url => {
        contentParts.push({ 
          type: 'image_url', 
          image_url: { url } 
        });
      });
      contentParts.push({ 
        type: 'text', 
        text: msg.content || '' 
      });
      return { role: msg.role, content: contentParts };
    }
    
    return { role: msg.role, content: msg.content };
  });
  
  const requestBody = {
    model,
    stream: true,
    messages: processedMessages,
    temperature: mp.temperature,
    max_tokens: mp.max_tokens,
    top_p: mp.top_p,
    frequency_penalty: mp.frequency_penalty || 0,
    presence_penalty: mp.presence_penalty || 0
  };
  
  const response = await fetch(`${(baseUrl || 'https://ark.cn-beijing.volces.com/api/v3').replace(/\/+$/, '')}/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${apiKey}`
    },
    body: JSON.stringify(requestBody)
  });
  
  if (!response.ok) {
    throw new Error(`火山引擎流式API失败: ${response.status}`);
  }
  
  const reader = response.body;
  let buffer = '';
  let fullContent = ''; // 收集完整回复内容（用于情绪分析）
  let tokenUsage = null; // 收集token使用信息
  
  // 辅助函数：发送内容（经过记忆标记过滤）
  function sendContent(content) {
    if (!content) return;
    fullContent += content; // 收集完整内容（包含记忆标记）
    if (memoryFilter) {
      const filtered = memoryFilter.processChunk(content);
      if (filtered) {
        res.write(`data: ${JSON.stringify({ type: 'content', content: filtered })}\n\n`);
      }
    } else {
      res.write(`data: ${JSON.stringify({ type: 'content', content })}\n\n`);
    }
  }
  
  return new Promise((resolve, reject) => {
    reader.on('data', (chunk) => {
      buffer += chunk.toString();
      const lines = buffer.split('\n');
      buffer = lines.pop() || '';
      
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed || !trimmed.startsWith('data: ')) continue;
        const data = trimmed.slice(6);
        if (data === '[DONE]') {
          if (memoryFilter) {
            const remaining = memoryFilter.flush();
            if (remaining) {
              fullContent += remaining;
              res.write(`data: ${JSON.stringify({ type: 'content', content: remaining })}\n\n`);
            }
          }
          res.write('data: [DONE]\n\n');
          res.end();
          resolve({ content: fullContent, usage: tokenUsage }); // 返回完整内容和token信息
          return;
        }
        try {
          const parsed = JSON.parse(data);
          const delta = parsed.choices?.[0]?.delta;
          if (delta && delta.content) {
            sendContent(delta.content);
          }
          // 提取token信息
          if (parsed.usage) {
            tokenUsage = parsed.usage;
          }
        } catch (e) { /* 跳过 */ }
      }
    });
    
    reader.on('end', () => {
      if (buffer.trim()) {
        const trimmed = buffer.trim();
        if (trimmed.startsWith('data: ') && trimmed.slice(6) !== '[DONE]') {
          try {
            const parsed = JSON.parse(trimmed.slice(6));
            const delta = parsed.choices?.[0]?.delta;
            if (delta && delta.content) {
              sendContent(delta.content);
            }
          } catch (e) { /* 忽略 */ }
        }
      }
      if (memoryFilter) {
        const remaining = memoryFilter.flush();
        if (remaining) {
          fullContent += remaining;
          res.write(`data: ${JSON.stringify({ type: 'content', content: remaining })}\n\n`);
        }
      }
      if (!res.writableEnded) {
        res.write('data: [DONE]\n\n');
        res.end();
      }
      resolve({ content: fullContent, usage: tokenUsage }); // 返回完整内容和token信息
    });
    
    reader.on('error', (err) => {
      Logger.error('火山引擎流式读取错误:', err);
      if (!res.writableEnded) {
        res.write(`data: ${JSON.stringify({ type: 'error', content: '流式读取中断' })}\n\n`);
        res.write('data: [DONE]\n\n');
        res.end();
      }
      reject(err);
    });
  });
}

// 统一的LLM API调用接口（支持多服务商和工具调用）
async function callLLMAPI({ provider, messages, referenceImageUrl = null, referenceImageUrls = null, selfImageUrls = null, tools = null, agent = null }) {
  // 根据服务商类型调用对应的适配器
  switch (provider.providerType) {
    case 'volcengine':
      return await callVolcengineArkAPI({ provider, messages, referenceImageUrl, referenceImageUrls, selfImageUrls, tools, agent });
    case 'grsai':
      return await callGrsAIAPI({ provider, messages, referenceImageUrl, referenceImageUrls, selfImageUrls, tools });
    case 'openai':
      return await callOpenAIAPI({ provider, messages, referenceImageUrl, tools });
    case 'claude':
      return await callClaudeAPI({ provider, messages, referenceImageUrl, tools });
    case 'aliyun':
      return await callAliyunAPI({ provider, messages, referenceImageUrl, referenceImageUrls, selfImageUrls, tools, agent });
    case 'tencent':
      return await callTencentAPI({ provider, messages, referenceImageUrl, tools });
    // 可以继续添加其他服务商
    default:
      return {
        success: false,
        error: `不支持的服务商类型: ${provider.providerType}`
      };
  }
}

// 调用火山引擎豆包大模型API（支持 Chat Completions 与 Responses API）
async function callVolcengineArkAPI({ provider, messages, referenceImageUrl = null, referenceImageUrls = null, selfImageUrls = null, tools = null, agent = null }) {
  const apiKey = provider.apiKeys && provider.apiKeys.length > 0 ? provider.apiKeys[0] : provider.apiKey;
  const baseUrl = (provider.baseUrls && provider.baseUrls.length > 0 ? provider.baseUrls[0] : provider.baseUrl).replace(/\/+$/, '');
  // 豆包 2.0 Pro 使用 Responses API；2.0 Lite 使用 Chat Completions
  const defaultModel = (provider.providerKey === 'volcengine-2.0-pro')
    ? 'doubao-seed-2-0-pro-260215'
    : (provider.providerKey === 'volcengine-2.0-lite') ? 'doubao-seed-2-0-lite-260215' : 'doubao-seed-1-8-251228';
  const model = (provider.modelName && provider.modelName.trim()) ? provider.modelName.trim() : defaultModel;
  const useResponsesAPI = (provider.providerKey === 'volcengine-2.0-pro') || (model && model.includes('2-0-pro'));
  const mp = getModelParams(agent, provider.providerKey || 'volcengine');

  const normalizedReferenceImages = referenceImageUrls && Array.isArray(referenceImageUrls)
    ? referenceImageUrls
    : (referenceImageUrl ? [referenceImageUrl] : []);
  const normalizedSelfImages = Array.isArray(selfImageUrls) ? selfImageUrls : [];

  try {
    let requestBody;
    let endpoint;

    if (useResponsesAPI) {
      // Doubao-Seed-2.0-pro：使用 /api/v3/responses
      const hasImages = normalizedReferenceImages.length > 0 || normalizedSelfImages.length > 0;
      const input = [];
      messages.forEach((msg) => {
        if (!msg.role || msg.content === undefined) return;
        const isLastUser = msg.role === 'user' && msg === messages[messages.length - 1];
        let contentParts = [];
        if (typeof msg.content === 'string') {
          contentParts.push({ type: 'input_text', text: msg.content });
        } else if (Array.isArray(msg.content)) {
          msg.content.forEach(part => {
            if (part.type === 'text' && part.text) {
              contentParts.push({ type: 'input_text', text: part.text });
            } else if ((part.type === 'image_url' && part.image_url) || part.image_url) {
              const url = typeof part.image_url === 'string' ? part.image_url : (part.image_url && part.image_url.url);
              if (url) contentParts.push({ type: 'input_image', image_url: url });
            }
          });
        }
        if (isLastUser && hasImages) {
          const inject = [];
          if (normalizedSelfImages.length > 0) {
            inject.push({ type: 'input_text', text: '以下图片是你的本人照片，请将其视为你自己的形象与身份特征。' });
            normalizedSelfImages.forEach(url => { inject.push({ type: 'input_image', image_url: url }); });
          }
          if (normalizedReferenceImages.length > 0) {
            inject.push({ type: 'input_text', text: '以下是用户提供的参考图：' });
            normalizedReferenceImages.forEach(url => { inject.push({ type: 'input_image', image_url: url }); });
          }
          contentParts = inject.concat(contentParts);
        }
        if (contentParts.length === 0) return;
        // 火山 Responses API：部分版本仅支持 content 为字符串；无图时整条用字符串
        const textOnly = contentParts.every(p => p.type === 'input_text');
        const singleText = contentParts.length === 1 && contentParts[0].type === 'input_text';
        if (textOnly && contentParts.length >= 1) {
          const text = contentParts.map(p => p.text).join('\n');
          input.push({ role: msg.role, content: text });
        } else {
          input.push({ role: msg.role, content: contentParts });
        }
      });
      requestBody = { model, input, parameters: { temperature: mp.temperature, max_tokens: mp.max_tokens, top_p: mp.top_p, frequency_penalty: mp.frequency_penalty || 0, presence_penalty: mp.presence_penalty || 0 } };
      endpoint = `${baseUrl}/responses`;
    } else {
      // Chat Completions 格式（豆包 1.8 / 2.0 Lite）
      requestBody = { model, messages: [] };
      messages.forEach(msg => {
        if (msg.role && msg.content) {
          const messageObj = { role: msg.role, content: msg.content };
          if (msg.role === 'user' && msg === messages[messages.length - 1] && (normalizedSelfImages.length > 0 || normalizedReferenceImages.length > 0)) {
            const contentParts = [];
            if (normalizedSelfImages.length > 0) {
              contentParts.push({ type: 'text', text: '以下图片是你的本人照片，请将其视为你自己的形象与身份特征。' });
              normalizedSelfImages.forEach(url => { contentParts.push({ type: 'image_url', image_url: { url } }); });
            }
            if (normalizedReferenceImages.length > 0) {
              contentParts.push({ type: 'text', text: '以下是用户提供的参考图：' });
              normalizedReferenceImages.forEach(url => { contentParts.push({ type: 'image_url', image_url: { url } }); });
            }
            contentParts.push({ type: 'text', text: msg.content });
            messageObj.content = contentParts;
          }
          requestBody.messages.push(messageObj);
        }
      });
      if (tools && Array.isArray(tools) && tools.length > 0) requestBody.tools = tools;
      requestBody.temperature = mp.temperature;
      requestBody.max_tokens = mp.max_tokens;
      requestBody.top_p = mp.top_p;
      requestBody.frequency_penalty = mp.frequency_penalty || 0;
      requestBody.presence_penalty = mp.presence_penalty || 0;
      endpoint = `${baseUrl}/chat/completions`;
    }

    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${apiKey}`
      },
      body: JSON.stringify(requestBody),
      timeout: 30000
    });
    
    if (!response.ok) {
      const errorText = await response.text();
      Logger.error('火山引擎API请求失败:', { status: response.status, error: errorText });
      return {
        success: false,
        error: `API请求失败: ${response.status} ${errorText}`
      };
    }
    
    const result = await response.json();

    // 火山 API 可能返回 200 但 body 里带 error（如鉴权失败、模型不可用）
    if (result.error && typeof result.error === 'object') {
      const errMsg = result.error.message || result.error.code || JSON.stringify(result.error);
      Logger.error('火山引擎API返回错误体', { error: result.error });
      return { success: false, error: errMsg };
    }
    
    // 解析响应（根据火山引擎Chat Completions API响应格式）
    // 参考官方文档：https://www.volcengine.com/docs/82379/1593703
    let responseContent = '';
    let needsClarification = false;
    let toolCalls = null;
    
    // 优先使用choices格式（Chat Completions标准格式）
    if (result.choices && result.choices.length > 0) {
      const choice = result.choices[0];
      const message = choice.message;
      
      // 检查是否有工具调用
      if (message.tool_calls && Array.isArray(message.tool_calls) && message.tool_calls.length > 0) {
        toolCalls = message.tool_calls;
        // 如果有工具调用，content可能为空或包含说明文字
        responseContent = message.content || '';
      } else if (message.content) {
        // 普通文本响应
        if (Array.isArray(message.content)) {
          const textContent = message.content.find(item => item.type === 'text');
          responseContent = textContent ? textContent.text : '';
        } else if (typeof message.content === 'string') {
          responseContent = message.content;
        }
      }
      
      Logger.info('使用Chat Completions格式解析响应', { contentLength: responseContent.length });
    } 
    // 兼容旧版responses API格式
    else if (result.output && result.output.length > 0) {
      // 豆包可能返回多个output，包括reasoning、message、response等类型
      // 优先级：message > response > reasoning
      let messageContent = ''; // message类型（最终答案）
      let reasoningContent = ''; // reasoning类型（推理过程）
      
      for (const output of result.output) {
        // 1. 检查是否是message类型（最终用户可见的消息）
        if (output.type === 'message') {
          // message类型可能直接包含文本，或在message.content中
          if (output.message && output.message.content) {
            if (Array.isArray(output.message.content)) {
              const textContent = output.message.content.find(item => item.type === 'text');
              messageContent = textContent ? textContent.text : '';
            } else if (typeof output.message.content === 'string') {
              messageContent = output.message.content;
            }
          }
          // 官方 Responses API：output[].content 为数组，项为 { text: "..." }（无 type）
          if (!messageContent && Array.isArray(output.content)) {
            const parts = output.content.map(item => (item && typeof item.text === 'string' ? item.text : '')).filter(Boolean);
            if (parts.length) messageContent = parts.join('\n');
          }
          if (!messageContent && output.text) {
            messageContent = output.text;
          }
          if (!messageContent && typeof output === 'object' && output.summary) {
            // message类型也可能有summary字段
            if (Array.isArray(output.summary)) {
              const summaryText = output.summary.find(item => item.type === 'summary_text' || item.type === 'text');
              if (summaryText && summaryText.text) {
                messageContent = summaryText.text;
              }
            }
          }
          if (messageContent) break; // 找到message就停止
        }
        // 2. 检查是否是response类型
        else if (output.type === 'response' && output.message && output.message.content) {
          if (Array.isArray(output.message.content)) {
            const textContent = output.message.content.find(item => item.type === 'text');
            if (!messageContent) messageContent = textContent ? textContent.text : '';
          } else if (typeof output.message.content === 'string') {
            if (!messageContent) messageContent = output.message.content;
          }
        }
        // 3. 检查是否是reasoning类型（推理过程）
        else if (output.type === 'reasoning' && output.summary) {
          if (Array.isArray(output.summary)) {
            const summaryText = output.summary.find(item => item.type === 'summary_text');
            if (summaryText && summaryText.text) {
              reasoningContent = summaryText.text;
            }
          }
        }
        // 4. 兼容旧格式（无type字段）
        else if (!output.type && output.message && output.message.content) {
          if (Array.isArray(output.message.content)) {
            const textContent = output.message.content.find(item => item.type === 'text');
            if (!messageContent) messageContent = textContent ? textContent.text : '';
          } else if (typeof output.message.content === 'string') {
            if (!messageContent) messageContent = output.message.content;
          }
        } else if (typeof output === 'string') {
          if (!messageContent) messageContent = output;
        }
        // 5. 火山 Responses API 可能返回 output_text 或 content 字符串
        if (!messageContent && output.output_text) {
          messageContent = typeof output.output_text === 'string' ? output.output_text : '';
        }
        if (!messageContent && typeof output.content === 'string') {
          messageContent = output.content;
        }
        if (!messageContent && typeof output.message === 'string') {
          messageContent = output.message;
        }
        // 6. 任意 output 项可能有 content 数组且项为 { text: "..." }
        if (!messageContent && Array.isArray(output.content)) {
          const parts = output.content.map(item => (item && typeof item.text === 'string' ? item.text : '')).filter(Boolean);
          if (parts.length) messageContent = parts.join('\n');
        }
      }
      
      // 使用message内容，如果没有则使用reasoning内容
      responseContent = messageContent || reasoningContent;
      
      if (!messageContent && reasoningContent) {
        Logger.info('使用reasoning.summary作为响应内容（未找到message/response类型）');
      }
    } 
    // 兼容其他格式
    else if (result.text) {
      responseContent = result.text;
    }
    // 根级别 output_text（部分 Responses API 返回）
    if (!responseContent && result.output_text) {
      responseContent = typeof result.output_text === 'string' ? result.output_text : '';
    }

    // 豆包 2.0 Pro（Responses API）若解析后仍无内容，打日志便于排查
    if (useResponsesAPI && !responseContent) {
      const sample = typeof result === 'object' ? JSON.stringify(result).slice(0, 800) : String(result);
      Logger.warn('火山引擎 Responses API 解析后内容为空，请核对响应格式', { providerKey: provider.providerKey, sample });
    }
    
    // 判断是否需要澄清（如果AI回复包含问号或询问性词汇，且没有工具调用）
    if (!toolCalls && responseContent && (responseContent.includes('?') || responseContent.includes('？') || 
        responseContent.includes('请') || responseContent.includes('能否') || 
        responseContent.includes('可以') || responseContent.includes('需要'))) {
      needsClarification = true;
    }
    
    return {
      success: true,
      content: responseContent,
      needsClarification: needsClarification,
      toolCalls: toolCalls, // 工具调用列表
      rawResponse: result
    };
  } catch (error) {
    Logger.error('调用火山引擎API异常:', error);
    return {
      success: false,
      error: error.message || 'API调用异常'
    };
  }
}

// 调用 GrsAI Chat API（OpenAI 兼容格式，支持 gemini-3-pro）
// 参考：https://grsai.com/dashboard/documents/chat
async function callGrsAIAPI({ provider, messages, referenceImageUrl = null, referenceImageUrls = null, selfImageUrls = null, tools = null }) {
  const apiKey = provider.apiKeys && provider.apiKeys.length > 0 ? provider.apiKeys[0] : provider.apiKey;
  let baseUrl = provider.baseUrls && provider.baseUrls.length > 0 ? provider.baseUrls[0] : provider.baseUrl;
  const model = provider.modelName || 'gemini-3-pro';

  if (!apiKey) {
    return { success: false, error: 'GrsAI API 密钥未配置' };
  }

  // 确保 baseUrl 以 /v1 结尾（GrsAI: https://grsaiapi.com/v1/chat/completions）
  baseUrl = (baseUrl || '').replace(/\/+$/, '');
  if (!baseUrl.endsWith('/v1')) {
    baseUrl = baseUrl ? `${baseUrl}/v1` : 'https://grsaiapi.com/v1';
  }

  try {
    const requestBody = {
      model,
      stream: false,
      messages: []
    };

    const normalizedReferenceImages = referenceImageUrls && Array.isArray(referenceImageUrls)
      ? referenceImageUrls
      : (referenceImageUrl ? [referenceImageUrl] : []);
    const normalizedSelfImages = Array.isArray(selfImageUrls) ? selfImageUrls : [];

    messages.forEach(msg => {
      if (msg.role && msg.content) {
        const messageObj = { role: msg.role, content: msg.content };

        if (msg.role === 'user' && msg === messages[messages.length - 1] && (normalizedSelfImages.length > 0 || normalizedReferenceImages.length > 0)) {
          const contentParts = [];
          if (normalizedSelfImages.length > 0) {
            contentParts.push({ type: 'text', text: '以下图片是你的本人照片，请将其视为你自己的形象与身份特征。' });
            normalizedSelfImages.forEach(url => {
              contentParts.push({ type: 'image_url', image_url: { url } });
            });
          }
          if (normalizedReferenceImages.length > 0) {
            contentParts.push({ type: 'text', text: '以下是用户提供的参考图：' });
            normalizedReferenceImages.forEach(url => {
              contentParts.push({ type: 'image_url', image_url: { url } });
            });
          }
          contentParts.push({ type: 'text', text: msg.content });
          messageObj.content = contentParts;
        }
        requestBody.messages.push(messageObj);
      }
    });

    if (tools && Array.isArray(tools) && tools.length > 0) {
      requestBody.tools = tools;
    }

    const response = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${apiKey}`
      },
      body: JSON.stringify(requestBody),
      timeout: 30000
    });

    if (!response.ok) {
      const errorText = await response.text();
      Logger.error('GrsAI API 请求失败:', { status: response.status, error: errorText });
      return { success: false, error: `API 请求失败: ${response.status} ${errorText}` };
    }

    const result = await response.json();
    let responseContent = '';
    let toolCalls = null;

    if (result.choices && result.choices.length > 0) {
      const choice = result.choices[0];
      const message = choice.message || choice.delta;
      if (message) {
        if (message.tool_calls && Array.isArray(message.tool_calls) && message.tool_calls.length > 0) {
          toolCalls = message.tool_calls;
          responseContent = message.content || '';
        } else if (message.content) {
          if (typeof message.content === 'string') {
            responseContent = message.content;
          } else if (Array.isArray(message.content)) {
            const textPart = message.content.find(p => p.type === 'text');
            responseContent = textPart ? textPart.text : (message.content[0]?.text || '');
          }
        }
      }
    }

    return {
      success: true,
      content: responseContent,
      needsClarification: false,
      toolCalls,
      rawResponse: result
    };
  } catch (error) {
    Logger.error('调用 GrsAI API 异常:', error);
    return { success: false, error: error.message || 'API 调用异常' };
  }
}

// 调用阿里云百炼 API
// 支持两种模式：
// 1. OpenAI 兼容接口（/chat/completions）：需要 provider 配置
// 2. 应用调用接口（/apps/{app_id}/completion）：需要 agent.metadata.aliyun_app_id
// 参考：https://help.aliyun.com/zh/model-studio/compatibility-of-openai-with-dashscope
//       https://help.aliyun.com/zh/model-studio/application-calling-guide
async function callAliyunAPI({ provider, messages, referenceImageUrl = null, referenceImageUrls = null, selfImageUrls = null, tools = null, agent = null }) {
  const apiKey = provider.apiKeys && provider.apiKeys.length > 0 ? provider.apiKeys[0] : provider.apiKey;
  
  if (!apiKey) {
    return { success: false, error: '阿里云百炼 API 密钥未配置' };
  }

  // 检查是否配置了百炼应用 ID（优先使用应用调用 API）
  const aliyunAppId = agent?.metadata?.aliyun_app_id;
  
  if (aliyunAppId) {
    // 使用应用调用 API：POST /api/v1/apps/{app_id}/completion
    return await callAliyunAppAPI({ apiKey, appId: aliyunAppId, messages, agent });
  } else {
    // 使用 OpenAI 兼容接口
    return await callAliyunCompatibleAPI({ provider, apiKey, messages, referenceImageUrl, referenceImageUrls, selfImageUrls, tools, agent });
  }
}

// 调用百炼应用 API（/api/v1/apps/{app_id}/completion）
async function callAliyunAppAPI({ apiKey, appId, messages, agent }) {
  try {
    const baseUrl = 'https://dashscope.aliyuncs.com/api/v1';
    
    // 构建请求体（应用调用格式）
    const requestBody = {
      input: {
        prompt: messages[messages.length - 1]?.content || ''
      },
      parameters: {}
    };
    
    const mp = getModelParams(agent, 'aliyun');
    requestBody.parameters.temperature = mp.temperature;
    requestBody.parameters.max_tokens = mp.max_tokens;
    requestBody.parameters.top_p = mp.top_p;
    
    const response = await fetch(`${baseUrl}/apps/${appId}/completion`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${apiKey}`
      },
      body: JSON.stringify(requestBody),
      timeout: 30000
    });

    if (!response.ok) {
      const errorText = await response.text();
      Logger.error('阿里云百炼应用 API 请求失败:', { status: response.status, error: errorText });
      return { success: false, error: `应用 API 请求失败: ${response.status} ${errorText}` };
    }

    const result = await response.json();
    let responseContent = '';

    if (result.output && result.output.text) {
      responseContent = result.output.text;
    }

    return {
      success: true,
      content: responseContent,
      needsClarification: false,
      rawResponse: result
    };
  } catch (error) {
    Logger.error('调用阿里云百炼应用 API 异常:', error);
    return { success: false, error: error.message || '应用 API 调用异常' };
  }
}

// 调用百炼 OpenAI 兼容接口（/compatible-mode/v1/chat/completions）
async function callAliyunCompatibleAPI({ provider, apiKey, messages, referenceImageUrl = null, referenceImageUrls = null, selfImageUrls = null, tools = null, agent = null }) {
  let baseUrl = provider.baseUrls && provider.baseUrls.length > 0 ? provider.baseUrls[0] : provider.baseUrl;
  const model = provider.modelName || 'qwen-plus-latest';
  const mp = getModelParams(agent, 'aliyun');

  // 百炼 OpenAI 兼容：https://dashscope.aliyuncs.com/compatible-mode/v1
  baseUrl = (baseUrl || '').replace(/\/+$/, '');
  if (!baseUrl.endsWith('/v1')) {
    baseUrl = baseUrl ? `${baseUrl}/v1` : 'https://dashscope.aliyuncs.com/compatible-mode/v1';
  }

  try {
    const requestBody = {
      model,
      stream: false,
      messages: []
    };

    const normalizedReferenceImages = referenceImageUrls && Array.isArray(referenceImageUrls)
      ? referenceImageUrls
      : (referenceImageUrl ? [referenceImageUrl] : []);
    const normalizedSelfImages = Array.isArray(selfImageUrls) ? selfImageUrls : [];

    messages.forEach(msg => {
      if (msg.role && msg.content) {
        const messageObj = { role: msg.role, content: msg.content };

        if (msg.role === 'user' && msg === messages[messages.length - 1] && (normalizedSelfImages.length > 0 || normalizedReferenceImages.length > 0)) {
          const contentParts = [];
          if (normalizedSelfImages.length > 0) {
            contentParts.push({ type: 'text', text: '以下图片是你的本人照片，请将其视为你自己的形象与身份特征。' });
            normalizedSelfImages.forEach(url => {
              contentParts.push({ type: 'image_url', image_url: { url } });
            });
          }
          if (normalizedReferenceImages.length > 0) {
            contentParts.push({ type: 'text', text: '以下是用户提供的参考图：' });
            normalizedReferenceImages.forEach(url => {
              contentParts.push({ type: 'image_url', image_url: { url } });
            });
          }
          contentParts.push({ type: 'text', text: msg.content });
          messageObj.content = contentParts;
        }
        requestBody.messages.push(messageObj);
      }
    });

    if (tools && Array.isArray(tools) && tools.length > 0) {
      requestBody.tools = tools;
    }
    requestBody.temperature = mp.temperature;
    requestBody.max_tokens = mp.max_tokens;
    requestBody.top_p = mp.top_p;
    requestBody.presence_penalty = mp.presence_penalty || 0;
    if (mp.repetition_penalty !== undefined && mp.repetition_penalty !== null) {
      requestBody.repetition_penalty = mp.repetition_penalty;
    }
    if (mp.enable_search) {
      requestBody.enable_search = true;
    }

    const response = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${apiKey}`
      },
      body: JSON.stringify(requestBody),
      timeout: 30000
    });

    if (!response.ok) {
      const errorText = await response.text();
      Logger.error('阿里云百炼 API 请求失败:', { status: response.status, error: errorText });
      return { success: false, error: `API 请求失败: ${response.status} ${errorText}` };
    }

    const result = await response.json();
    let responseContent = '';
    let toolCalls = null;

    if (result.choices && result.choices.length > 0) {
      const choice = result.choices[0];
      const message = choice.message || choice.delta;
      if (message) {
        if (message.tool_calls && Array.isArray(message.tool_calls) && message.tool_calls.length > 0) {
          toolCalls = message.tool_calls;
          responseContent = message.content || '';
        } else if (message.content) {
          responseContent = typeof message.content === 'string' ? message.content : (message.content[0]?.text || '');
        }
      }
    }

    return {
      success: true,
      content: responseContent,
      needsClarification: false,
      toolCalls,
      rawResponse: result
    };
  } catch (error) {
    Logger.error('调用阿里云百炼 API 异常:', error);
    return { success: false, error: error.message || 'API 调用异常' };
  }
}

// 调用腾讯混元 API（支持 OpenAI 兼容模式，sk- API Key）
// 参考：https://cloud.tencent.com/document/product/1729/111007
async function callTencentAPI({ provider, messages, referenceImageUrl = null, tools = null }) {
  const apiKey = provider.apiKeys && provider.apiKeys.length > 0 ? provider.apiKeys[0] : provider.apiKey;
  let baseUrl = provider.baseUrls && provider.baseUrls.length > 0 ? provider.baseUrls[0] : provider.baseUrl;
  const model = provider.modelName || 'hunyuan-turbos-latest';

  if (!apiKey) {
    return { success: false, error: '腾讯混元 API 密钥未配置，请在 AI模型API管理 中配置' };
  }

  baseUrl = (baseUrl || 'https://api.hunyuan.cloud.tencent.com/v1').replace(/\/+$/, '');
  if (!baseUrl.endsWith('/v1')) baseUrl = baseUrl ? `${baseUrl}/v1` : 'https://api.hunyuan.cloud.tencent.com/v1';

  try {
    const requestBody = { model, stream: false, messages: [] };
    messages.forEach(msg => {
      if (msg.role && msg.content) {
        requestBody.messages.push({ role: msg.role, content: msg.content });
      }
    });
    if (tools && Array.isArray(tools) && tools.length > 0) requestBody.tools = tools;

    const response = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${apiKey}`
      },
      body: JSON.stringify(requestBody),
      timeout: 30000
    });

    if (!response.ok) {
      const errorText = await response.text();
      Logger.error('腾讯混元 API 请求失败:', { status: response.status, error: errorText });
      return { success: false, error: `API 请求失败: ${response.status}` };
    }

    const result = await response.json();
    let responseContent = '';
    let toolCalls = null;
    if (result.choices && result.choices.length > 0) {
      const choice = result.choices[0];
      const message = choice.message || choice.delta;
      if (message) {
        if (message.tool_calls && Array.isArray(message.tool_calls) && message.tool_calls.length > 0) {
          toolCalls = message.tool_calls;
          responseContent = message.content || '';
        } else if (message.content) {
          responseContent = typeof message.content === 'string' ? message.content : (message.content[0]?.text || '');
        }
      }
    }
    return {
      success: true,
      content: responseContent,
      needsClarification: false,
      toolCalls,
      rawResponse: result
    };
  } catch (error) {
    Logger.error('调用腾讯混元 API 异常:', error);
    return { success: false, error: error.message || 'API 调用异常' };
  }
}

// 临时规则优化函数（当LLM API不可用时的降级方案）
async function optimizePromptWithRules(userInput, referenceImageUrl) {
  // 简单的关键词提取和补充
  let prompt = userInput.trim();
  
  // 如果输入是中文，使用中文关键词补充（不强制英文）
  const chineseKeywords = {
    '风景': '风景，自然，景色',
    '人物': '人物，肖像',
    '动物': '动物，野生',
    '建筑': '建筑，城市',
    '抽象': '抽象，艺术',
    '写实': '写实，真实，细节',
    '卡通': '卡通，动漫',
    '油画': '油画，古典',
    '水彩': '水彩，柔和色彩',
    '科幻': '科幻，未来，科技',
    '梦幻': '梦幻，幻想',
    '夜景': '夜景，星空，月光',
    '阳光': '阳光，明亮，暖色光',
    '雨': '雨，雨天，湿润',
    '雪': '雪，冬季，寒冷',
    '春天': '春天，花朵，绿色',
    '夏天': '夏天，阳光，炎热',
    '秋天': '秋天，落叶，橙色',
    '冬天': '冬天，雪，寒冷'
  };
  
  // 检测并补充关键词
  for (const [chinese, zhKeywords] of Object.entries(chineseKeywords)) {
    if (prompt.includes(chinese) && !prompt.includes(zhKeywords.split('，')[0])) {
      prompt += `，${zhKeywords}`;
    }
  }
  
  // 如果包含参考图，添加风格参考提示
  if (referenceImageUrl) {
    prompt += ', style reference, similar composition';
  }
  
  // 如果提示词太短，添加通用质量提升词
  if (prompt.length < 20) {
    prompt += ', high quality, detailed, professional';
  }
  
  return prompt;
}

// ==================== LLM服务商配置管理 ====================

// 系统默认对话供应商（未单独配置的智能体使用）
router.get('/system-config/default-chat-provider', requireAuth, requireAdmin, async (req, res) => {
  try {
    const defaultChatProviderKey = await getDefaultChatProviderKey();
    res.json({ success: true, defaultChatProviderKey: defaultChatProviderKey || null });
  } catch (e) {
    res.status(500).json({ success: false, error: e.message || '获取失败' });
  }
});
router.put('/system-config/default-chat-provider', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { defaultChatProviderKey } = req.body || {};
    await setDefaultChatProviderKey(defaultChatProviderKey === '' || defaultChatProviderKey === undefined ? null : String(defaultChatProviderKey));
    const key = await getDefaultChatProviderKey();
    res.json({ success: true, defaultChatProviderKey: key || null });
  } catch (e) {
    res.status(500).json({ success: false, error: e.message || '保存失败' });
  }
});

// 用户-智能体记忆（管理端查看）- 须在带 :id 的路由前注册，避免被误匹配
router.get('/agent-user-memories', requireAuth, requireAdmin, async (req, res) => {
  try {
    const userId = req.query.userId !== undefined && req.query.userId !== '' ? req.query.userId : undefined;
    const agentId = req.query.agentId !== undefined && req.query.agentId !== '' ? req.query.agentId : undefined;
    const page = req.query.page ? parseInt(req.query.page, 10) : 1;
    const limit = req.query.limit ? parseInt(req.query.limit, 10) : 50;
    const { list, total } = await listMemoriesForAdmin({ userId, agentId, page, limit });
    return res.json({ success: true, list, total, page, limit });
  } catch (e) {
    Logger.error('获取用户记忆列表失败', e);
    return res.status(500).json({ success: false, error: e.message || '获取失败' });
  }
});

// 获取所有LLM服务商配置（管理员）
router.get('/llm-providers', requireAuth, requireAdmin, async (req, res) => {
  try {
    const providers = await getAllLLMProviders();
    res.json({
      success: true,
      providers
    });
  } catch (error) {
    Logger.error('获取LLM服务商配置失败:', error);
    res.status(500).json({
      success: false,
      error: '获取配置列表失败'
    });
  }
});

// 获取单个LLM服务商配置（管理端可获取已禁用的配置以便编辑）
// TTS 服务商（如 volcengine-tts）在 tts_provider_config，返回兼容格式避免 404
router.get('/llm-providers/:providerKey', optionalAuth, async (req, res) => {
  try {
    const { providerKey } = req.params;
    let config = await getLLMProviderConfigByKey(providerKey);
    
    if (!config && (providerKey.endsWith('-tts') || providerKey.includes('tts'))) {
      try {
        const ttsConfig = await getTtsProviderConfig(providerKey);
        config = ttsConfig ? {
          providerKey: ttsConfig.providerKey,
          providerName: ttsConfig.providerName,
          providerType: 'tts',
          baseUrl: ttsConfig.baseUrl || '',
          baseUrls: ttsConfig.baseUrl ? [ttsConfig.baseUrl] : [],
          apiKey: null,
          apiKeys: ttsConfig.accessToken ? ['********'] : [],
          extraConfig: { appId: ttsConfig.appId },
          enabled: true,
          description: 'TTS 服务商，在 scripts/setup-volcengine-doubao-tts.js 中配置'
        } : {
          providerKey,
          providerName: providerKey === 'volcengine-tts' ? '豆包语音合成' : providerKey,
          providerType: 'tts',
          baseUrl: '',
          baseUrls: [],
          apiKey: null,
          apiKeys: [],
          enabled: false,
          description: 'TTS 服务商，请运行 scripts/setup-volcengine-doubao-tts.js 配置'
        };
      } catch (_) {}
    }
    
    if (!config) {
      return res.status(404).json({
        success: false,
        error: '配置不存在'
      });
    }
    
    res.json({
      success: true,
      config
    });
  } catch (error) {
    Logger.error('获取LLM服务商配置失败:', error);
    res.status(500).json({
      success: false,
      error: '获取配置失败'
    });
  }
});

// 创建LLM服务商配置（管理员）
router.post('/llm-providers', requireAuth, requireAdmin, async (req, res) => {
  try {
    const configData = req.body;
    const userId = await getCurrentUserId(req);
    
    // 验证必填字段
    if (!configData.providerKey || !configData.providerName || !configData.providerType) {
      return res.status(400).json({
        success: false,
        error: '服务商标识、名称和类型不能为空'
      });
    }
    
    const success = await createLLMProviderConfig(configData, userId);
    
    if (!success) {
      return res.status(500).json({
        success: false,
        error: '创建配置失败'
      });
    }
    
    res.json({
      success: true,
      message: '配置创建成功'
    });
  } catch (error) {
    Logger.error('创建LLM服务商配置失败:', error);
    if (error.message.includes('已存在')) {
      return res.status(409).json({
        success: false,
        error: error.message
      });
    }
    res.status(500).json({
      success: false,
      error: '创建配置失败'
    });
  }
});

// 更新LLM服务商配置（管理员）
router.put('/llm-providers/:providerKey', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { providerKey } = req.params;
    const configData = req.body;
    const userId = await getCurrentUserId(req);
    
    const success = await updateLLMProviderConfig(providerKey, configData, userId);
    
    if (!success) {
      return res.status(404).json({
        success: false,
        error: '配置不存在或更新失败'
      });
    }
    
    res.json({
      success: true,
      message: '配置更新成功'
    });
  } catch (error) {
    Logger.error('更新LLM服务商配置失败:', error);
    res.status(500).json({
      success: false,
      error: '更新配置失败'
    });
  }
});

// ==================== 知识库检索管理 ====================

const {
  getAllCategories,
  getCategoryById,
  getItemsByCategory,
  searchKnowledge,
  getItemsByCategoryKey,
  createKnowledgeItem,
  updateKnowledgeItem,
  deleteKnowledgeItem,
  getKnowledgeItemById
} = require('../models/knowledge-base');

// 获取所有知识库分类
router.get('/knowledge-base/categories', requireAuth, async (req, res) => {
  try {
    const categories = await getAllCategories();
    res.json({
      success: true,
      categories
    });
  } catch (error) {
    Logger.error('获取知识库分类失败:', error);
    res.status(500).json({
      success: false,
      error: '获取分类列表失败'
    });
  }
});

// 获取分类下的知识条目
router.get('/knowledge-base/categories/:categoryId/items', requireAuth, async (req, res) => {
  try {
    const { categoryId } = req.params;
    const limit = parseInt(req.query.limit) || 100;
    
    const items = await getItemsByCategory(categoryId, limit);
    res.json({
      success: true,
      items
    });
  } catch (error) {
    Logger.error('获取知识条目失败:', error);
    res.status(500).json({
      success: false,
      error: '获取知识条目失败'
    });
  }
});

// 搜索知识库
router.get('/knowledge-base/search', requireAuth, async (req, res) => {
  try {
    const { query, categoryId, limit = 5 } = req.query;
    
    if (!query || !query.trim()) {
      return res.status(400).json({
        success: false,
        error: '搜索关键词不能为空'
      });
    }
    
    const items = await searchKnowledge(
      query.trim(),
      categoryId ? parseInt(categoryId) : null,
      parseInt(limit)
    );
    
    res.json({
      success: true,
      items,
      count: items.length
    });
  } catch (error) {
    Logger.error('知识库搜索失败:', error);
    res.status(500).json({
      success: false,
      error: '搜索失败'
    });
  }
});

// 创建知识条目（管理员）
router.post('/knowledge-base/items', requireAuth, requireAdmin, async (req, res) => {
  try {
    const itemData = req.body;
    const userId = await getCurrentUserId(req);
    
    if (!itemData.category_id || !itemData.title || !itemData.content) {
      return res.status(400).json({
        success: false,
        error: '分类ID、标题和内容不能为空'
      });
    }
    
    const itemId = await createKnowledgeItem(itemData, userId);
    
    res.json({
      success: true,
      itemId,
      message: '创建成功'
    });
  } catch (error) {
    Logger.error('创建知识条目失败:', error);
    res.status(500).json({
      success: false,
      error: '创建失败'
    });
  }
});

// 更新知识条目（管理员）
router.put('/knowledge-base/items/:itemId', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { itemId } = req.params;
    const itemData = req.body;
    const userId = await getCurrentUserId(req);
    
    const success = await updateKnowledgeItem(parseInt(itemId), itemData, userId);
    
    if (!success) {
      return res.status(404).json({
        success: false,
        error: '知识条目不存在或更新失败'
      });
    }
    
    res.json({
      success: true,
      message: '更新成功'
    });
  } catch (error) {
    Logger.error('更新知识条目失败:', error);
    res.status(500).json({
      success: false,
      error: '更新失败'
    });
  }
});

// 删除知识条目（管理员）
router.delete('/knowledge-base/items/:itemId', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { itemId } = req.params;
    const userId = await getCurrentUserId(req);
    
    const success = await deleteKnowledgeItem(parseInt(itemId), userId);
    
    if (!success) {
      return res.status(404).json({
        success: false,
        error: '知识条目不存在或删除失败'
      });
    }
    
    res.json({
      success: true,
      message: '删除成功'
    });
  } catch (error) {
    Logger.error('删除知识条目失败:', error);
    res.status(500).json({
      success: false,
      error: '删除失败'
    });
  }
});

// 获取单个知识条目
router.get('/knowledge-base/items/:itemId', requireAuth, async (req, res) => {
  try {
    const { itemId } = req.params;
    const item = await getKnowledgeItemById(parseInt(itemId));
    
    if (!item) {
      return res.status(404).json({
        success: false,
        error: '知识条目不存在'
      });
    }
    
    res.json({
      success: true,
      item
    });
  } catch (error) {
    Logger.error('获取知识条目失败:', error);
    res.status(500).json({
      success: false,
      error: '获取失败'
    });
  }
});

// ==================== 智能体推荐系统管理 ====================

/**
 * GET /api/admin/agent-recommendation/config
 * 获取推荐算法配置
 */
router.get('/agent-recommendation/config', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { SCENE_PREFERENCES } = require('../models/agent-recommend-v2');
    const { CLASSIFICATION_RULES } = require('../models/agent-classification');
    
    res.json({
      success: true,
      config: {
        version: '2.0',
        scenes: SCENE_PREFERENCES,
        classifications: CLASSIFICATION_RULES,
        weights: {
          personalization: 0.5,
          quality: 0.2,
          popularity: 0.2,
          freshness: 0.1
        },
        explorationRate: 0.2,
        diversityEnabled: true
      }
    });
  } catch (error) {
    Logger.error('获取推荐配置失败:', error);
    res.status(500).json({ success: false, error: '获取配置失败' });
  }
});

/**
 * GET /api/admin/agent-recommendation/statistics
 * 推荐效果统计
 */
router.get('/agent-recommendation/statistics', requireAuth, requireAdmin, async (req, res) => {
  try {
    const pool = getPool();
    
    // 1. 智能体覆盖率
    const [totalAgents] = await pool.execute('SELECT COUNT(*) as total FROM ai_agents WHERE enabled = 1');
    const [followedAgents] = await pool.execute(
      'SELECT COUNT(DISTINCT followee_id) as followed FROM user_follows WHERE followee_type = "agent"'
    );
    const coverageRate = totalAgents[0].total > 0 
      ? (followedAgents[0].followed / totalAgents[0].total * 100).toFixed(2) 
      : 0;
    
    // 2. 热门场景统计（需要记录用户使用场景，暂时mock）
    const sceneStats = [
      { scene: 'want_chat', count: 150, label: '想聊天' },
      { scene: 'feeling_down', count: 120, label: '心情不好' },
      { scene: 'want_learn', count: 100, label: '想学习' },
      { scene: 'want_relax', count: 80, label: '想放松' },
      { scene: 'want_inspire', count: 60, label: '想灵感' }
    ];
    
    // 3. 用户画像完整度
    const [usersWithProfile] = await pool.execute(
      'SELECT COUNT(DISTINCT follower_id) as count FROM user_follows WHERE followee_type = "agent"'
    );
    const [totalUsers] = await pool.execute('SELECT COUNT(*) as total FROM users');
    const profileCoverage = totalUsers[0].total > 0
      ? (usersWithProfile[0].count / totalUsers[0].total * 100).toFixed(2)
      : 0;
    
    // 4. Top推荐智能体（按被关注数）
    const [topAgents] = await pool.execute(`
      SELECT a.id, a.agent_name, a.avatar_url, COUNT(uf.id) as follow_count
      FROM ai_agents a
      LEFT JOIN user_follows uf ON uf.followee_type = 'agent' AND uf.followee_id = a.id
      WHERE a.enabled = 1
      GROUP BY a.id, a.agent_name, a.avatar_url
      ORDER BY follow_count DESC
      LIMIT 10
    `);
    
    res.json({
      success: true,
      statistics: {
        coverageRate,
        profileCoverage,
        sceneStats,
        topAgents,
        totalEnabledAgents: totalAgents[0].total,
        totalUsers: totalUsers[0].total
      }
    });
  } catch (error) {
    Logger.error('获取推荐统计失败:', error);
    res.status(500).json({ success: false, error: '获取统计失败' });
  }
});

/**
 * GET /api/admin/agent-recommendation/test
 * 测试推荐算法（模拟用户）
 */
router.get('/agent-recommendation/test', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { getRecommendedAgents } = require('../models/agent-recommend-v2');
    const { userId, scene, limit = 10 } = req.query;
    
    const result = await getRecommendedAgents({
      userId: userId ? parseInt(userId) : null,
      scene: scene || null,
      limit: parseInt(limit),
      page: 1,
      enableDiversity: true,
      enableExploration: true
    });
    
    res.json({ success: true, ...result });
  } catch (error) {
    Logger.error('测试推荐失败:', error);
    res.status(500).json({ success: false, error: '测试失败' });
  }
});

/**
 * POST /api/admin/agent-recommendation/classify-agent/:agentId
 * 手动触发智能体分类
 */
router.post('/agent-recommendation/classify-agent/:agentId', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { autoClassifyAgent } = require('../models/agent-classification');
    const agentId = parseInt(req.params.agentId);
    
    if (isNaN(agentId)) {
      return res.status(400).json({ success: false, error: '无效的智能体ID' });
    }
    
    const classifications = await autoClassifyAgent(agentId);
    
    res.json({
      success: true,
      agentId,
      classifications
    });
  } catch (error) {
    Logger.error('分类智能体失败:', error);
    res.status(500).json({ success: false, error: '分类失败' });
  }
});

// ==================== AI智能体管理 ====================

const {
  getAllAgents,
  getAgentById,
  getAgentByKey,
  getDefaultAgent,
  createAgent,
  updateAgent,
  deleteAgent,
  incrementUsageCount,
  getAgentsPaginated,
  getAgentLLMProviders
} = require('../models/ai-agents');

// 获取智能体使用的 LLM 提供方列表（按模型分类筛选用，须在 /ai-agents/:id 前）
router.get('/ai-agents/llm-providers', requireAuth, async (req, res) => {
  try {
    const list = await getAgentLLMProviders();
    let providers = list.map(p => ({ providerKey: p.providerKey, count: p.count, providerName: p.providerKey }));
    try {
      const { getAllLLMProviders } = require('../models/llm-config');
      const configs = await getAllLLMProviders();
      const nameMap = {};
      configs.forEach(c => { nameMap[c.providerKey] = c.providerName || c.providerKey; });
      providers = providers.map(p => ({ ...p, providerName: nameMap[p.providerKey] || p.providerKey }));
    } catch (e) {
      // 无 llm 配置时仅用 providerKey 作为名称
    }
    res.json({ success: true, providers });
  } catch (error) {
    Logger.error('获取智能体LLM提供方列表失败:', error);
    res.status(500).json({ success: false, error: '获取失败' });
  }
});

// 获取所有智能体（支持分页、搜索、筛选）
router.get('/ai-agents', requireAuth, async (req, res) => {
  try {
    // 检查是否有分页参数
    const hasPagination = req.query.page || req.query.pageSize || req.query.search || req.query.enabled || req.query.tags || req.query.sortBy;
    
    if (hasPagination) {
      // 使用分页接口
      const {
        page = 1,
        pageSize = 20,
        search = '',
        enabled = null,
        tags = null,
        llmProvider = null,
        hasTools = null,
        hasKb = null,
        continentId = null,
        countryId = null,
        cityId = null,
        regionId = null,
        districtId = null,
        sortBy = 'priority',
        sortOrder = 'asc'
      } = req.query;
      
      const tagIds = tags ? tags.split(',').map(id => parseInt(id)).filter(id => !isNaN(id)) : [];
      
      const result = await getAgentsPaginated({
        page: parseInt(page),
        pageSize: parseInt(pageSize),
        search,
        enabled: enabled !== null ? parseInt(enabled) : null,
        tagIds,
        llmProvider,
        hasTools: hasTools === 'true' ? true : (hasTools === 'false' ? false : null),
        hasKb: hasKb === 'true' ? true : (hasKb === 'false' ? false : null),
        continentId: continentId ? parseInt(continentId) : null,
        countryId: countryId ? parseInt(countryId) : null,
        cityId: cityId ? parseInt(cityId) : null,
        regionId: regionId ? parseInt(regionId) : null,
        districtId: districtId ? parseInt(districtId) : null,
        sortBy,
        sortOrder
      });
      
      // 获取智能体的标签（批量获取，提高性能）
      if (result.agents && result.agents.length > 0) {
        const agentIds = result.agents.map(a => a.id).filter(id => id != null);
        if (agentIds.length > 0) {
          // 批量获取所有智能体的标签
          const pool = getPool();
          try {
            const [tagMappings] = await pool.execute(`
              SELECT m.agent_id, t.*, c.category_key, c.category_name, c.category_type
              FROM ai_agent_tag_mapping m
              LEFT JOIN ai_agent_tags t ON m.tag_id = t.id
              LEFT JOIN ai_agent_tag_categories c ON t.category_key = c.category_key
              WHERE m.agent_id IN (${agentIds.map(() => '?').join(',')}) AND (t.enabled = 1 OR t.enabled IS NULL)
              ORDER BY c.display_order ASC, t.display_order ASC
            `, agentIds);
            
            // 按智能体ID分组标签
            const tagsByAgent = {};
            tagMappings.forEach(mapping => {
              if (mapping && mapping.agent_id) {
                if (!tagsByAgent[mapping.agent_id]) {
                  tagsByAgent[mapping.agent_id] = [];
                }
                tagsByAgent[mapping.agent_id].push(mapping);
              }
            });
            
            // 计算平均使用次数（用于推荐评分）
            const totalUsage = result.agents.reduce((sum, a) => sum + (a.usage_count || 0), 0);
            const avgUsage = result.agents.length > 0 ? totalUsage / result.agents.length : 0;
            
            // 导入推荐算法模块
            const { calculateAgentScore } = require('../models/agent-recommend-v2');
            const { autoClassifyAgent } = require('../models/agent-classification');
            
            // 为每个智能体分配标签、评分和分类
            for (const agent of result.agents) {
              agent.tags = tagsByAgent[agent.id] || [];
              
              // 计算推荐评分
              try {
                agent.recommendScore = calculateAgentScore(agent, agent.tags, avgUsage);
              } catch (e) {
                Logger.warn('计算推荐评分失败:', { agentId: agent.id, error: e.message });
                agent.recommendScore = null;
              }
              
              // 获取自动分类结果
              try {
                agent.classifications = await autoClassifyAgent(agent.id);
              } catch (e) {
                Logger.warn('获取分类失败:', { agentId: agent.id, error: e.message });
                agent.classifications = null;
              }
            }
          } catch (error) {
            Logger.warn('批量获取智能体标签失败:', error);
            // 如果批量获取失败，为每个智能体设置空标签数组
            result.agents.forEach(agent => {
              agent.tags = [];
              agent.recommendScore = null;
              agent.classifications = null;
            });
          }
        } else {
          // 如果没有有效的智能体ID，为每个智能体设置空标签数组
          result.agents.forEach(agent => {
            agent.tags = [];
            agent.recommendScore = null;
            agent.classifications = null;
          });
        }
      }
      
      return res.json({
        success: true,
        data: {
          agents: result.agents,
          pagination: result.pagination
        }
      });
    } else {
      // 兼容旧接口：返回所有智能体
      const enabledOnly = req.query.enabled === 'true';
      const agents = await getAllAgents(enabledOnly);
      res.json({
        success: true,
        agents
      });
    }
  } catch (error) {
    Logger.error('获取智能体列表失败:', error);
    res.status(500).json({
      success: false,
      error: '获取智能体列表失败'
    });
  }
});

// ==================== 智能体批量操作 API ====================

// 批量导入智能体（JSON/CSV）
router.post('/ai-agents/batch-import', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { batchImportAgents, parseCSV } = require('../services/agent-batch-import');
    const { agents, csv, dryRun = false, defaultTemplate } = req.body;
    
    let agentList;
    if (csv) {
      // CSV 格式导入
      agentList = parseCSV(csv);
    } else if (agents && Array.isArray(agents)) {
      agentList = agents;
    } else {
      return res.status(400).json({ success: false, error: '请提供 agents 数组或 csv 字符串' });
    }

    if (agentList.length === 0) {
      return res.status(400).json({ success: false, error: '没有有效的智能体数据' });
    }

    if (agentList.length > 200) {
      return res.status(400).json({ success: false, error: '单次最多导入 200 个智能体' });
    }

    const result = await batchImportAgents(agentList, {
      dryRun: dryRun === true || dryRun === 'true',
      defaultTemplate: defaultTemplate || 'companion_female',
      userId: req.user.id
    });

    // 记录审计日志
    try {
      const { logOperation } = require('../services/audit-log');
      await logOperation({
        userId: req.user.id,
        operationType: 'batch_import_agents',
        targetType: 'agent',
        targetId: null,
        description: `批量导入 ${agentList.length} 个智能体`,
        metadata: { count: agentList.length, success: result.success, failed: result.failed, dryRun }
      });
    } catch (e) {
      // 审计日志失败不影响主流程
    }

    res.json({ success: true, data: result });
  } catch (error) {
    Logger.error('批量导入智能体失败:', error);
    res.status(500).json({ success: false, error: '批量导入失败: ' + error.message });
  }
});

// 批量操作智能体
router.post('/ai-agents/batch-action', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { batchAgentAction } = require('../services/agent-batch-import');
    const { agent_ids, action, params = {} } = req.body;

    if (!agent_ids || !Array.isArray(agent_ids) || agent_ids.length === 0) {
      return res.status(400).json({ success: false, error: '请提供 agent_ids 数组' });
    }

    if (!action) {
      return res.status(400).json({ success: false, error: '请提供 action' });
    }

    const validActions = ['enable', 'disable', 'set_status', 'add_tags', 'remove_tags', 'set_model', 'set_temperature', 'delete'];
    if (!validActions.includes(action)) {
      return res.status(400).json({ success: false, error: `无效的操作: ${action}`, validActions });
    }

    const ids = agent_ids.map(id => parseInt(id)).filter(id => !isNaN(id));
    if (ids.length === 0) {
      return res.status(400).json({ success: false, error: '没有有效的智能体ID' });
    }

    const result = await batchAgentAction(ids, action, params, req.user.id);
    
    // 记录审计日志
    try {
      const { logOperation } = require('../services/audit-log');
      await logOperation({
        userId: req.user.id,
        operationType: 'batch_action_agents',
        targetType: 'agent',
        targetId: null,
        description: `批量操作智能体: ${action}`,
        metadata: { action, agentIds: ids, success: result.success, failed: result.failed, params }
      });
    } catch (e) {
      // 审计日志失败不影响主流程
    }
    
    res.json({ success: true, data: result, message: `操作完成：成功 ${result.success} 个，失败 ${result.failed} 个` });
  } catch (error) {
    Logger.error('批量操作智能体失败:', error);
    res.status(500).json({ success: false, error: '批量操作失败: ' + error.message });
  }
});

// 导出智能体列表（JSON）
router.get('/ai-agents/export', requireAuth, requireAdmin, async (req, res) => {
  try {
    const enabledOnly = req.query.enabled === 'true';
    const agents = await getAllAgents(enabledOnly);
    
    const exportData = agents.map(a => ({
      agent_key: a.agent_key,
      agent_name: a.agent_name,
      description: a.description,
      system_prompt: a.system_prompt,
      llm_provider_key: a.llm_provider_key,
      temperature: a.temperature,
      max_tokens: a.max_tokens,
      enabled: a.enabled,
      priority: a.priority,
      avatar_url: a.avatar_url,
      personality: a.personality ? JSON.parse(a.personality) : null,
      behavior_mode: a.behavior_mode,
      response_style: a.response_style,
      background_story: a.background_story,
      catchphrases: a.catchphrases ? JSON.parse(a.catchphrases) : [],
      special_abilities: a.special_abilities ? JSON.parse(a.special_abilities) : [],
      age: a.age,
      height: a.height,
      weight: a.weight
    }));

    const format = req.query.format || 'json';
    if (format === 'csv') {
      const headers = Object.keys(exportData[0] || {}).join(',');
      const rows = exportData.map(a => Object.values(a).map(v => {
        if (v === null || v === undefined) return '';
        if (typeof v === 'object') return `"${JSON.stringify(v).replace(/"/g, '""')}"`;
        return `"${String(v).replace(/"/g, '""')}"`;
      }).join(','));
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename=agents_export.csv');
      res.send('\uFEFF' + headers + '\n' + rows.join('\n'));
    } else {
      res.json({ success: true, agents: exportData, count: exportData.length });
    }
  } catch (error) {
    Logger.error('导出智能体失败:', error);
    res.status(500).json({ success: false, error: '导出失败: ' + error.message });
  }
});

// 克隆智能体
router.post('/ai-agents/clone/:agentId', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { cloneAgent } = require('../services/agent-batch-import');
    const agentId = parseInt(req.params.agentId);
    if (isNaN(agentId)) {
      return res.status(400).json({ success: false, error: '无效的智能体ID' });
    }

    const overrides = req.body || {};
    const newAgentId = await cloneAgent(agentId, overrides, req.user.id);

    res.json({ 
      success: true, 
      agentId: newAgentId, 
      message: `智能体克隆成功，新ID: ${newAgentId}` 
    });
  } catch (error) {
    Logger.error('克隆智能体失败:', error);
    res.status(500).json({ success: false, error: '克隆失败: ' + error.message });
  }
});

// 运营看板数据
router.get('/ai-agents/dashboard', requireAuth, requireAdmin, async (req, res) => {
  try {
    const pool = getPool();
    
    // 1. 总体数据
    const [totalResult] = await pool.execute('SELECT COUNT(*) as total FROM ai_agents');
    const [enabledResult] = await pool.execute('SELECT COUNT(*) as cnt FROM ai_agents WHERE enabled = 1');
    
    // 2. 今日对话量
    const [todayChats] = await pool.execute(`
      SELECT COUNT(*) as cnt FROM messages 
      WHERE created_at >= CURDATE() 
      AND sender_id IN (SELECT id FROM users WHERE phone LIKE 'agent_%')
    `);

    // 3. 今日活跃智能体（有对话的）
    const [activeAgents] = await pool.execute(`
      SELECT COUNT(DISTINCT a.id) as cnt
      FROM ai_agents a
      JOIN users u ON u.phone = CONCAT('agent_', a.id)
      JOIN messages m ON (m.sender_id = u.id OR m.receiver_id = u.id)
      WHERE m.created_at >= CURDATE()
    `);

    // 4. 热门 Top10
    const [hotTop10] = await pool.execute(`
      SELECT a.id, a.agent_name, a.agent_key, a.avatar_url, a.usage_count,
             COUNT(DISTINCT m.sender_id) as unique_users_7d,
             COUNT(m.id) as messages_7d
      FROM ai_agents a
      LEFT JOIN users u ON u.phone = CONCAT('agent_', a.id)
      LEFT JOIN messages m ON m.receiver_id = u.id 
        AND m.created_at >= DATE_SUB(NOW(), INTERVAL 7 DAY)
      WHERE a.enabled = 1
      GROUP BY a.id
      ORDER BY messages_7d DESC
      LIMIT 10
    `);

    // 5. 冷门 Top10（上线但几乎没人聊）
    const [coldTop10] = await pool.execute(`
      SELECT a.id, a.agent_name, a.agent_key, a.avatar_url, a.usage_count,
             COUNT(m.id) as messages_7d
      FROM ai_agents a
      LEFT JOIN users u ON u.phone = CONCAT('agent_', a.id)
      LEFT JOIN messages m ON m.receiver_id = u.id 
        AND m.created_at >= DATE_SUB(NOW(), INTERVAL 7 DAY)
      WHERE a.enabled = 1
      GROUP BY a.id
      ORDER BY messages_7d ASC, a.created_at ASC
      LIMIT 10
    `);

    // 6. 7天趋势
    const [trend7d] = await pool.execute(`
      SELECT DATE(m.created_at) as date, 
             COUNT(*) as messages,
             COUNT(DISTINCT m.sender_id) as users
      FROM messages m
      JOIN users u ON m.receiver_id = u.id AND u.phone LIKE 'agent_%'
      WHERE m.created_at >= DATE_SUB(NOW(), INTERVAL 7 DAY)
      GROUP BY DATE(m.created_at)
      ORDER BY date ASC
    `);

    res.json({
      success: true,
      data: {
        overview: {
          totalAgents: totalResult[0]?.total || 0,
          enabledAgents: enabledResult[0]?.cnt || 0,
          todayMessages: todayChats[0]?.cnt || 0,
          activeAgentsToday: activeAgents[0]?.cnt || 0
        },
        hotTop10,
        coldTop10,
        trend7d
      }
    });
  } catch (error) {
    Logger.error('获取运营看板数据失败:', error);
    res.status(500).json({ success: false, error: '获取看板数据失败' });
  }
});

// 质量评分排行
router.get('/ai-agents/quality-ranking', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { getQualityRanking } = require('../services/agent-quality-scoring');
    const { limit = 20, grade = null, minScore = null } = req.query;
    
    const ranking = await getQualityRanking({
      limit: parseInt(limit) || 20,
      grade: grade || null,
      minScore: minScore ? parseFloat(minScore) : null
    });

    res.json({ success: true, data: ranking });
  } catch (error) {
    Logger.error('获取质量评分排行失败:', error);
    res.status(500).json({ success: false, error: '获取排行失败' });
  }
});

// 计算单个智能体的质量评分
router.post('/ai-agents/:agentId/calculate-quality', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { calculateAgentQualityScore } = require('../services/agent-quality-scoring');
    const agentId = parseInt(req.params.agentId);
    const { days = 7 } = req.body;

    if (isNaN(agentId)) {
      return res.status(400).json({ success: false, error: '无效的智能体ID' });
    }

    const result = await calculateAgentQualityScore(agentId, { days });

    // 更新数据库
    const pool = getPool();
    await pool.execute(
      `UPDATE ai_agents 
       SET quality_score = ?, quality_grade = ?, last_scored_at = NOW()
       WHERE id = ?`,
      [result.score, result.grade, agentId]
    );

    res.json({ success: true, data: result });
  } catch (error) {
    Logger.error('计算质量评分失败:', error);
    res.status(500).json({ success: false, error: '计算失败: ' + error.message });
  }
});

// 批量计算质量评分
router.post('/ai-agents/batch-calculate-quality', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { batchCalculateQualityScores } = require('../services/agent-quality-scoring');
    const { onlyLive = true, days = 7 } = req.body;

    const results = await batchCalculateQualityScores({ onlyLive, days });

    res.json({ success: true, data: results });
  } catch (error) {
    Logger.error('批量计算质量评分失败:', error);
    res.status(500).json({ success: false, error: '批量计算失败: ' + error.message });
  }
});

// 成本汇总
router.get('/ai-agents/cost-summary', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { getAllAgentsCostSummary, checkCostAnomalies } = require('../services/agent-token-tracking');
    const { period = 'day', limit = 50, checkAnomalies = false } = req.query;

    const summary = await getAllAgentsCostSummary({
      period: period || 'day',
      limit: parseInt(limit) || 50
    });

    let anomalies = [];
    if (checkAnomalies === 'true') {
      anomalies = await checkCostAnomalies(10, period || 'day');
    }

    // 计算总计
    const totalCost = summary.reduce((sum, a) => sum + a.totalCost, 0);
    const totalRequests = summary.reduce((sum, a) => sum + a.requestCount, 0);

    res.json({
      success: true,
      data: {
        summary,
        totalCost: Math.round(totalCost * 100) / 100,
        totalRequests,
        anomalies
      }
    });
  } catch (error) {
    Logger.error('获取成本汇总失败:', error);
    res.status(500).json({ success: false, error: '获取成本汇总失败' });
  }
});

// 单智能体成本统计
router.get('/ai-agents/:agentId/cost', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { getAgentCostSummary } = require('../services/agent-token-tracking');
    const agentId = parseInt(req.params.agentId);
    const { period = 'day', startDate = null, endDate = null } = req.query;

    if (isNaN(agentId)) {
      return res.status(400).json({ success: false, error: '无效的智能体ID' });
    }

    const summary = await getAgentCostSummary(agentId, {
      period: period || 'day',
      startDate: startDate ? new Date(startDate) : null,
      endDate: endDate ? new Date(endDate) : null
    });

    res.json({ success: true, data: summary });
  } catch (error) {
    Logger.error('获取智能体成本统计失败:', error);
    res.status(500).json({ success: false, error: '获取成本统计失败' });
  }
});

// 单智能体详情分析
router.get('/ai-agents/:agentId/analytics', requireAuth, requireAdmin, async (req, res) => {
  try {
    const pool = getPool();
    const agentId = parseInt(req.params.agentId);
    const { startDate = null, endDate = null } = req.query;

    if (isNaN(agentId)) {
      return res.status(400).json({ success: false, error: '无效的智能体ID' });
    }

    // 获取智能体信息
    const [agents] = await pool.execute(
      `SELECT id, agent_name, agent_key, avatar_url, quality_score, quality_grade, usage_count
       FROM ai_agents WHERE id = ?`,
      [agentId]
    );

    if (agents.length === 0) {
      return res.status(404).json({ success: false, error: '智能体不存在' });
    }

    const agent = agents[0];

    // 获取智能体对应的用户ID
    const [users] = await pool.execute(
      `SELECT id FROM users WHERE phone = ? LIMIT 1`,
      [`agent_${agentId}`]
    );

    if (users.length === 0) {
      return res.json({
        success: true,
        data: {
          agent: {
            id: agent.id,
            name: agent.agent_name,
            key: agent.agent_key,
            avatarUrl: agent.avatar_url,
            qualityScore: agent.quality_score,
            qualityGrade: agent.quality_grade,
            usageCount: agent.usage_count
          },
          summary: {
            totalMessages: 0,
            uniqueUsers: 0,
            repeatRate: 0,
            avgTurns: 0
          },
          cost: {
            totalCost: 0,
            totalRequests: 0
          }
        }
      });
    }

    const agentUserId = users[0].id;

    // 时间条件
    let timeCondition = '';
    const timeParams = [];
    if (startDate && endDate) {
      timeCondition = 'AND m.created_at >= ? AND m.created_at <= ?';
      timeParams.push(startDate, endDate);
    } else {
      timeCondition = 'AND m.created_at >= DATE_SUB(NOW(), INTERVAL 30 DAY)';
    }

    // 1. 总对话量、独立用户数、复聊率
    const [summaryStats] = await pool.execute(`
      SELECT 
        COUNT(*) as total_messages,
        COUNT(DISTINCT CASE WHEN m.sender_id != ? THEN m.sender_id END) as unique_users,
        COUNT(DISTINCT CASE WHEN msg_count >= 2 THEN user_id END) as repeat_users
      FROM messages m
      LEFT JOIN (
        SELECT 
          CASE 
            WHEN sender_id = ? THEN receiver_id
            ELSE sender_id
          END as user_id,
          COUNT(*) as msg_count
        FROM messages
        WHERE (sender_id = ? OR receiver_id = ?) ${timeCondition}
          AND status != 0
          AND (group_id IS NULL OR group_id = 0)
        GROUP BY user_id
      ) user_stats ON (m.sender_id = user_stats.user_id OR m.receiver_id = user_stats.user_id)
      WHERE (m.sender_id = ? OR m.receiver_id = ?)
        AND m.status != 0
        AND (m.group_id IS NULL OR m.group_id = 0)
        ${timeCondition}
    `, [agentUserId, agentUserId, agentUserId, agentUserId, ...timeParams, agentUserId, agentUserId, ...timeParams]);

    const totalMessages = summaryStats[0]?.total_messages || 0;
    const uniqueUsers = summaryStats[0]?.unique_users || 0;
    const repeatUsers = summaryStats[0]?.repeat_users || 0;
    const repeatRate = uniqueUsers > 0 ? (repeatUsers / uniqueUsers) * 100 : 0;

    // 2. 平均对话轮次
    const [depthStats] = await pool.execute(`
      SELECT AVG(conversation_turns) as avg_turns
      FROM (
        SELECT 
          DATE(created_at) as date,
          CASE 
            WHEN sender_id = ? THEN receiver_id
            ELSE sender_id
          END as user_id,
          COUNT(*) as conversation_turns
        FROM messages
        WHERE (sender_id = ? OR receiver_id = ?)
          AND status != 0
          AND (group_id IS NULL OR group_id = 0)
          ${timeCondition}
        GROUP BY DATE(created_at), user_id
      ) as conv_stats
    `, [agentUserId, agentUserId, agentUserId, ...timeParams]);

    const avgTurns = depthStats[0]?.avg_turns || 0;

    // 3. 成本统计
    const { getAgentCostSummary } = require('../services/agent-token-tracking');
    const costSummary = await getAgentCostSummary(agentId, {
      startDate: startDate ? new Date(startDate) : null,
      endDate: endDate ? new Date(endDate) : null
    });

    res.json({
      success: true,
      data: {
        agent: {
          id: agent.id,
          name: agent.agent_name,
          key: agent.agent_key,
          avatarUrl: agent.avatar_url,
          qualityScore: agent.quality_score,
          qualityGrade: agent.quality_grade,
          usageCount: agent.usage_count
        },
        summary: {
          totalMessages,
          uniqueUsers,
          repeatRate: Math.round(repeatRate * 100) / 100,
          avgTurns: Math.round(avgTurns * 100) / 100
        },
        cost: {
          totalCost: costSummary.totalCost,
          totalRequests: costSummary.requestCount,
          avgCostPerRequest: costSummary.avgCostPerRequest
        }
      }
    });
  } catch (error) {
    Logger.error('获取智能体详情分析失败:', error);
    res.status(500).json({ success: false, error: '获取分析失败' });
  }
});

// Prompt 版本管理：获取版本列表
router.get('/ai-agents/:agentId/prompt-versions', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { getPromptVersions } = require('../services/agent-prompt-version');
    const agentId = parseInt(req.params.agentId);

    if (isNaN(agentId)) {
      return res.status(400).json({ success: false, error: '无效的智能体ID' });
    }

    const versions = await getPromptVersions(agentId);
    res.json({ success: true, data: versions });
  } catch (error) {
    Logger.error('获取Prompt版本列表失败:', error);
    res.status(500).json({ success: false, error: '获取版本列表失败' });
  }
});

// Prompt 版本管理：激活/回滚版本
router.post('/ai-agents/:agentId/prompt-versions/:version/activate', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { activatePromptVersion } = require('../services/agent-prompt-version');
    const agentId = parseInt(req.params.agentId);
    const version = parseInt(req.params.version);

    if (isNaN(agentId) || isNaN(version)) {
      return res.status(400).json({ success: false, error: '无效的参数' });
    }

    await activatePromptVersion(agentId, version, req.user.id);
    res.json({ success: true, message: `已激活版本 ${version}` });
  } catch (error) {
    Logger.error('激活Prompt版本失败:', error);
    res.status(500).json({ success: false, error: '激活失败: ' + error.message });
  }
});

// Prompt 版本管理：对比版本
router.get('/ai-agents/:agentId/prompt-versions/compare', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { comparePromptVersions } = require('../services/agent-prompt-version');
    const agentId = parseInt(req.params.agentId);
    const { version1, version2 } = req.query;

    if (!version1 || !version2) {
      return res.status(400).json({ success: false, error: '请提供 version1 和 version2' });
    }

    const diff = await comparePromptVersions(agentId, parseInt(version1), parseInt(version2));
    res.json({ success: true, data: diff });
  } catch (error) {
    Logger.error('对比Prompt版本失败:', error);
    res.status(500).json({ success: false, error: '对比失败: ' + error.message });
  }
});

// 获取智能体统计分析（必须在 /ai-agents/:agentId 之前定义，避免路由冲突）
router.get('/ai-agents/statistics', requireAuth, requireAdmin, async (req, res) => {
  try {
    const pool = getPool();
    
    // 总体统计
    const [totalResult] = await pool.execute('SELECT COUNT(*) as total FROM ai_agents');
    const [enabledResult] = await pool.execute('SELECT COUNT(*) as count FROM ai_agents WHERE enabled = 1');
    const [disabledResult] = await pool.execute('SELECT COUNT(*) as count FROM ai_agents WHERE enabled = 0');
    
    const total = totalResult[0]?.total || 0;
    const enabled = enabledResult[0]?.count || 0;
    const disabled = disabledResult[0]?.count || 0;
    
    // 按LLM服务商统计
    const [byProviderResult] = await pool.execute(`
      SELECT 
        llm_provider_key,
        COUNT(*) as agent_count,
        SUM(CASE WHEN enabled = 1 THEN 1 ELSE 0 END) as enabled_count
      FROM ai_agents
      WHERE llm_provider_key IS NOT NULL
      GROUP BY llm_provider_key
      ORDER BY agent_count DESC
    `);
    
    // 按标签统计
    const [byTagResult] = await pool.execute(`
      SELECT 
        t.id,
        t.tag_name,
        t.category_key,
        c.category_name,
        COUNT(DISTINCT m.agent_id) as agent_count
      FROM ai_agent_tags t
      LEFT JOIN ai_agent_tag_categories c ON t.category_key = c.category_key
      LEFT JOIN ai_agent_tag_mapping m ON t.id = m.tag_id
      LEFT JOIN ai_agents a ON m.agent_id = a.id AND a.enabled = 1
      WHERE t.enabled = 1
      GROUP BY t.id, t.tag_name, t.category_key, c.category_name
      HAVING agent_count > 0
      ORDER BY agent_count DESC
      LIMIT 20
    `);
    
    // 使用量Top 10
    const [topUsedResult] = await pool.execute(`
      SELECT id, agent_key, agent_name, usage_count
      FROM ai_agents
      WHERE usage_count > 0
      ORDER BY usage_count DESC
      LIMIT 10
    `);
    
    // 最近创建的智能体
    const [recentResult] = await pool.execute(`
      SELECT id, agent_key, agent_name, created_at
      FROM ai_agents
      ORDER BY created_at DESC
      LIMIT 10
    `);
    
    // 按分类统计（如果有标签分类）
    const byCategory = {};
    byTagResult.forEach(row => {
      const categoryKey = row.category_key || '其他';
      if (!byCategory[categoryKey]) {
        byCategory[categoryKey] = {
          category_key: categoryKey,
          category_name: row.category_name || categoryKey,
          count: 0,
          tags: []
        };
      }
      byCategory[categoryKey].count += row.agent_count;
      byCategory[categoryKey].tags.push({
        tag_id: row.id,
        tag_name: row.tag_name,
        agent_count: row.agent_count
      });
    });
    
    res.json({
      success: true,
      data: {
        total,
        enabled,
        disabled,
        byProvider: byProviderResult,
        byTag: byTagResult,
        byCategory: Object.values(byCategory),
        topUsed: topUsedResult,
        recent: recentResult
      }
    });
  } catch (error) {
    Logger.error('获取智能体统计失败:', error);
    res.status(500).json({
      success: false,
      error: error.message || '获取统计失败'
    });
  }
});

// 刷新 MinIO 预签名 URL（过期后无法加载，返回时重新生成）
async function refreshAgentImageUrl(url) {
  if (!url || typeof url !== 'string') return url;
  if (!url.includes('X-Amz-') && !url.includes('ai-agents/self-photos')) return url;
  try {
    // 从 URL 提取 path（兼容 localhost、生产域名等）
    const pathMatch = url.match(/\/\/([^/]+)\/([^?]+)/);
    if (!pathMatch) return url;
    let ossKey = decodeURIComponent(pathMatch[2]);
    const bucketName = process.env.MINIO_BUCKET || '3d-album-files';
    const bucketPrefix = bucketName + '/';
    while (ossKey.startsWith(bucketPrefix)) {
      ossKey = ossKey.substring(bucketPrefix.length);
    }
    return await minioService.presignedGet(ossKey, 7 * 24 * 3600);
  } catch (e) {
    Logger.warn('刷新智能体图片 URL 失败', { url: url?.substring(0, 60), error: e.message });
    return url;
  }
}

// 获取单个智能体
router.get('/ai-agents/:agentId', requireAuth, async (req, res) => {
  try {
    const { agentId } = req.params;
    const agent = await getAgentById(parseInt(agentId));
    
    if (!agent) {
      return res.status(404).json({
        success: false,
        error: '智能体不存在'
      });
    }
    
    // 刷新头像 URL（presigned URL 过期后会无法加载）
    if (agent.avatar_url) {
      agent.avatar_url = await refreshAgentImageUrl(agent.avatar_url);
    }
    // 刷新 metadata 中的 self_photos（presigned URL 过期后需重新生成）
    if (agent.metadata) {
      try {
        const metadata = typeof agent.metadata === 'string' ? JSON.parse(agent.metadata) : agent.metadata;
        if (metadata.self_photos && Array.isArray(metadata.self_photos)) {
          metadata.self_photos = await Promise.all(metadata.self_photos.map(u => refreshAgentImageUrl(u)));
        }
        agent.metadata = metadata;
      } catch (e) {
        Logger.warn('解析智能体 metadata 失败', { agentId, error: e.message });
      }
    }
    
    res.json({
      success: true,
      agent
    });
  } catch (error) {
    Logger.error('获取智能体失败:', error);
    res.status(500).json({
      success: false,
      error: '获取智能体失败'
    });
  }
});

// 根据agent_key获取智能体
router.get('/ai-agents/key/:agentKey', requireAuth, async (req, res) => {
  try {
    const { agentKey } = req.params;
    const agent = await getAgentByKey(agentKey);
    
    if (!agent) {
      return res.status(404).json({
        success: false,
        error: '智能体不存在或已禁用'
      });
    }
    
    res.json({
      success: true,
      agent
    });
  } catch (error) {
    Logger.error('获取智能体失败:', error);
    res.status(500).json({
      success: false,
      error: '获取智能体失败'
    });
  }
});

// 获取默认智能体
router.get('/ai-agents/default', requireAuth, async (req, res) => {
  try {
    const agent = await getDefaultAgent();
    
    if (!agent) {
      return res.status(404).json({
        success: false,
        error: '没有找到默认智能体'
      });
    }
    
    res.json({
      success: true,
      agent
    });
  } catch (error) {
    Logger.error('获取默认智能体失败:', error);
    res.status(500).json({
      success: false,
      error: '获取默认智能体失败'
    });
  }
});

// 创建智能体（管理员）
router.post('/ai-agents', requireAuth, requireAdmin, async (req, res) => {
  try {
    const agentData = req.body;
    const userId = await getCurrentUserId(req);
    
    // 验证必填字段
    if (!agentData.agent_key || !agentData.agent_name || !agentData.system_prompt) {
      return res.status(400).json({
        success: false,
        error: '智能体标识、名称和系统提示词不能为空'
      });
    }
    
    // 检查agent_key是否已存在
    const existingAgent = await getAgentByKey(agentData.agent_key);
    if (existingAgent) {
      return res.status(409).json({
        success: false,
        error: '智能体标识已存在'
      });
    }
    
    const agentId = await createAgent(agentData, userId);
    
    // 记录审计日志
    try {
      const { logOperation } = require('../services/audit-log');
      await logOperation({
        userId,
        operationType: 'create_agent',
        targetType: 'agent',
        targetId: agentId,
        description: `创建智能体: ${agentData.agent_name}`,
        metadata: { agentKey: agentData.agent_key }
      });
    } catch (e) {
      // 审计日志失败不影响主流程
    }
    
    res.json({
      success: true,
      agentId,
      message: '创建成功'
    });
  } catch (error) {
    Logger.error('创建智能体失败:', error);
    if (error.code === 'ER_DUP_ENTRY') {
      return res.status(409).json({
        success: false,
        error: '智能体标识已存在'
      });
    }
    res.status(500).json({
      success: false,
      error: '创建失败'
    });
  }
});

// 更新智能体（管理员）
router.put('/ai-agents/:agentId', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { agentId } = req.params;
    const agentData = req.body;
    const userId = await getCurrentUserId(req);
    
    const success = await updateAgent(parseInt(agentId), agentData, userId);
    
    if (!success) {
      return res.status(404).json({
        success: false,
        error: '智能体不存在或更新失败'
      });
    }
    
    try {
      const { ensureAgentUser } = require('../models/agent-user');
      await ensureAgentUser(parseInt(agentId));
    } catch (syncErr) {
      Logger.warn('同步智能体虚拟用户昵称/头像失败（不影响更新）:', syncErr.message);
    }
    
    // 记录审计日志
    try {
      const { logOperation } = require('../services/audit-log');
      const { getAgentById } = require('../models/ai-agents');
      const agent = await getAgentById(parseInt(agentId));
      await logOperation({
        userId,
        operationType: 'update_agent',
        targetType: 'agent',
        targetId: parseInt(agentId),
        description: `更新智能体: ${agent?.agent_name || agentId}`,
        metadata: { changes: Object.keys(agentData) }
      });
    } catch (e) {
      // 审计日志失败不影响主流程
    }
    
    res.json({
      success: true,
      message: '更新成功'
    });
  } catch (error) {
    Logger.error('更新智能体失败:', {
      message: error.message,
      code: error.code,
      errno: error.errno,
      sql: error.sql,
      sqlState: error.sqlState,
      sqlMessage: error.sqlMessage,
      stack: error.stack
    });
    res.status(500).json({
      success: false,
      error: error.message || '更新失败'
    });
  }
});

// 删除智能体（管理员）
router.delete('/ai-agents/:agentId', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { agentId } = req.params;
    const userId = await getCurrentUserId(req);
    
    // 先获取智能体信息（用于审计日志）
    let agentName = null;
    try {
      const { getAgentById } = require('../models/ai-agents');
      const agent = await getAgentById(parseInt(agentId));
      agentName = agent?.agent_name;
    } catch (e) {
      // 忽略
    }
    
    const success = await deleteAgent(parseInt(agentId), userId);
    
    if (!success) {
      return res.status(404).json({
        success: false,
        error: '智能体不存在或删除失败'
      });
    }
    
    // 记录审计日志
    try {
      const { logOperation } = require('../services/audit-log');
      await logOperation({
        userId,
        operationType: 'delete_agent',
        targetType: 'agent',
        targetId: parseInt(agentId),
        description: `删除智能体: ${agentName || agentId}`,
        metadata: { agentName }
      });
    } catch (e) {
      // 审计日志失败不影响主流程
    }
    
    res.json({
      success: true,
      message: '删除成功'
    });
  } catch (error) {
    Logger.error('删除智能体失败:', error);
    res.status(500).json({
      success: false,
      error: '删除失败'
    });
  }
});

// 复制智能体创建副本（管理员）
router.post('/ai-agents/:agentId/duplicate', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { agentId } = req.params;
    const userId = await getCurrentUserId(req);
    const agentIdNum = parseInt(agentId);
    
    if (isNaN(agentIdNum)) {
      return res.status(400).json({
        success: false,
        error: '智能体ID格式不正确'
      });
    }
    
    const agent = await getAgentById(agentIdNum);
    if (!agent) {
      return res.status(404).json({
        success: false,
        error: '智能体不存在'
      });
    }
    
    const parseJson = (val) => {
      if (!val) return null;
      if (typeof val === 'object') return val;
      try {
        return JSON.parse(val);
      } catch {
        return null;
      }
    };
    
    const newKey = (agent.agent_key || 'agent') + '_copy_' + Date.now();
    const newName = (agent.agent_name || '智能体') + ' 副本';
    
    const agentData = {
      agent_key: newKey,
      agent_name: newName,
      description: agent.description,
      system_prompt: agent.system_prompt,
      tools_config: parseJson(agent.tools_config) || [],
      llm_provider_key: agent.llm_provider_key,
      knowledge_base_categories: parseJson(agent.knowledge_base_categories) || [],
      temperature: agent.temperature ?? 0.7,
      max_tokens: agent.max_tokens ?? 2000,
      enabled: 1,
      is_default: 0,
      priority: (agent.priority ?? 100) + 1,
      metadata: parseJson(agent.metadata) || {},
      avatar_url: agent.avatar_url,
      personality: agent.personality ? (typeof agent.personality === 'string' ? agent.personality : JSON.stringify(agent.personality)) : null,
      behavior_mode: agent.behavior_mode || 'professional',
      response_style: agent.response_style || 'balanced',
      emotional_state: agent.emotional_state || 'neutral',
      background_story: agent.background_story,
      catchphrases: parseJson(agent.catchphrases) || [],
      special_abilities: parseJson(agent.special_abilities) || [],
      active_hours: agent.active_hours ? (typeof agent.active_hours === 'string' ? agent.active_hours : JSON.stringify(agent.active_hours)) : null,
      response_speed: agent.response_speed || 'normal',
      age: agent.age,
      height: agent.height,
      weight: agent.weight,
      bust: agent.bust,
      waist: agent.waist,
      hips: agent.hips
    };
    
    const newAgentId = await createAgent(agentData, userId);
    
    const { getPool } = require('../models/db');
    const pool = getPool();
    
    if (newAgentId) {
      try {
        const { getAgentTags, addAgentTags } = require('../models/ai-agent-tags');
        const { getAgentLocation, setAgentLocation } = require('../models/ai-agent-location');
        const { ensureAgentUser } = require('../models/agent-user');
        
        const tags = await getAgentTags(agentIdNum);
        if (tags && tags.length > 0) {
          const tagIds = tags.map(t => t.id).filter(Boolean);
          await addAgentTags(newAgentId, tagIds);
        }
        
        const appTypes = parseJson(agent.application_types);
        if (appTypes && appTypes.length > 0) {
          await updateAgent(newAgentId, { application_types: appTypes }, userId);
        }
        
        const [chatUsers] = await pool.execute(
          'SELECT user_id FROM ai_agent_chat_users WHERE agent_id = ? AND status = 1',
          [agentIdNum]
        );
        if (chatUsers && chatUsers.length > 0) {
          const userIds = chatUsers.map(r => r.user_id);
          await pool.execute('DELETE FROM ai_agent_chat_users WHERE agent_id = ?', [newAgentId]);
          const values = userIds.map(() => '(?, ?, 1, 100, NOW(), NOW())').join(', ');
          const params = userIds.flatMap(uid => [newAgentId, uid]);
          await pool.execute(
            `INSERT INTO ai_agent_chat_users (agent_id, user_id, status, priority, created_at, updated_at) VALUES ${values}`,
            params
          );
        }
        
        const loc = await getAgentLocation(agentIdNum);
        if (loc && (loc.continent_id || loc.country_id || loc.city_id || loc.region_id || loc.district_id)) {
          await setAgentLocation(newAgentId, {
            continentId: loc.continent_id,
            countryId: loc.country_id,
            cityId: loc.city_id,
            regionId: loc.region_id,
            districtId: loc.district_id
          });
        }
        
        await ensureAgentUser(newAgentId);
      } catch (copyErr) {
        Logger.warn('复制智能体关联数据时部分失败（主智能体已创建）:', copyErr.message);
      }
    }
    
    Logger.operation('AGENT_DUPLICATED', userId, { sourceId: agentIdNum, newId: newAgentId });
    
    res.json({
      success: true,
      agentId: newAgentId,
      message: '副本创建成功'
    });
  } catch (error) {
    Logger.error('复制智能体失败:', error);
    res.status(500).json({
      success: false,
      error: '复制失败: ' + error.message
    });
  }
});

// 管理员试聊：在编辑弹窗内实时对话，无需好友关系
router.post('/ai-agents/:agentId/test-chat', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { agentId } = req.params;
    const { content, history = [], referenceImageUrl: refImageUrl } = req.body;
    const agentIdNum = parseInt(agentId);

    if (isNaN(agentIdNum)) {
      return res.status(400).json({ success: false, error: '智能体ID格式不正确' });
    }
    let contentStr = content != null ? String(content).trim() : '';
    if (!contentStr && !refImageUrl) {
      return res.status(400).json({ success: false, error: '消息内容或图片不能为空' });
    }

    const agent = await getAgentById(agentIdNum);
    if (!agent) {
      return res.status(404).json({ success: false, error: '智能体不存在' });
    }
    if (!agent.enabled) {
      return res.status(400).json({ success: false, error: '智能体未启用，无法试聊' });
    }

    // 试聊始终执行分级过滤：block 直接拦截，replace 替换后交 DeepSeek，返回 steps 与 userNotice
    // 试聊场景：管理员视角，使用 close_friend 阶段（较宽松）
    let steps = [];
    let userNotice = null;
    if (contentStr) {
      const { preprocessForAgent } = require('../services/agent-message-preprocess.service');
      let _testMeta = {};
      try {
        const { getAgentById: _gabi } = require('../models/ai-agents');
        const _testAgent = await _gabi(agentId);
        if (_testAgent) { try { _testMeta = (typeof _testAgent.metadata === 'string' ? JSON.parse(_testAgent.metadata) : _testAgent.metadata) || {}; } catch (_) {} }
      } catch (_) {}
      const pre = await preprocessForAgent(contentStr, { includeSteps: true, relationshipStage: 'close_friend', sensitiveGroupOverrides: _testMeta.sensitive_group_overrides || null });
      if (pre.blocked) {
        return res.status(400).json({
          success: false,
          error: pre.reason || '内容违规，无法发送',
          steps: pre.steps
        });
      }
      contentStr = pre.finalContent || contentStr;
      steps = pre.steps || [];
      userNotice = pre.userNotice || null;
    }

    const messages = [];
    let systemContent = agent.system_prompt || '';
    // 试聊与正式聊天一致：注入智能体所在地当前时间与天气，便于正确结合时间/天气回复
    try {
      const { getAgentTimeAndWeatherContext } = require('../services/agent-context.service');
      const { timeBlock } = await getAgentTimeAndWeatherContext(agentIdNum);
      if (timeBlock) {
        systemContent += (systemContent ? '\n\n' : '') + timeBlock;
      }
    } catch (ctxErr) {
      Logger.warn('试聊注入时间/天气上下文失败，忽略', { agentId: agentIdNum, error: ctxErr?.message });
    }
    if (systemContent) {
      messages.push({ role: 'system', content: systemContent });
    }
    if (Array.isArray(history) && history.length > 0) {
      history.slice(-10).forEach((h) => {
        if (h.role === 'user' && h.content) {
          messages.push({ role: 'user', content: String(h.content).trim() });
        } else if (h.role === 'assistant' && h.content) {
          messages.push({ role: 'assistant', content: String(h.content).trim() });
        }
      });
    }
    messages.push({ role: 'user', content: contentStr || '[图片]' });

    let providers = await getAllEnabledLLMProviders();
    if (agent.llm_provider_key) {
      const agentProvider = await getLLMProviderConfig(agent.llm_provider_key);
      if (agentProvider && agentProvider.enabled) {
        providers = [agentProvider, ...providers.filter(p => p.providerKey !== agent.llm_provider_key)];
      }
    } else {
      const defaultProvider = await getDefaultChatProvider();
      if (defaultProvider) {
        providers = [defaultProvider, ...providers.filter(p => p.providerKey !== defaultProvider.providerKey)];
      }
    }
    if (providers.length === 0) {
      return res.status(500).json({ success: false, error: '无可用LLM服务商' });
    }

    let lastError = null;
    let reply = null;
    for (const provider of providers) {
      try {
        const llmResponse = await callLLMAPI({
          provider,
          messages,
          referenceImageUrl: refImageUrl || null,
          referenceImageUrls: refImageUrl ? [refImageUrl] : null,
          selfImageUrls: null,
          tools: null
        });
        if (llmResponse.success && llmResponse.content) {
          reply = llmResponse.content.trim();
          break;
        }
        if (llmResponse.success && llmResponse.optimizedPrompt) {
          reply = llmResponse.optimizedPrompt.trim();
          break;
        }
        throw new Error(llmResponse.error || 'LLM API返回失败');
      } catch (err) {
        lastError = err;
        Logger.warn('试聊LLM调用失败，尝试下一个服务商', { providerKey: provider.providerKey, error: err.message });
        continue;
      }
    }

    if (!reply) {
      return res.status(500).json({
        success: false,
        error: lastError?.message || '所有LLM服务商调用失败',
        reply: '抱歉，我现在无法回复，请稍后再试。',
        steps: steps
      });
    }

    res.json({
      success: true,
      reply,
      steps: steps.length > 0 ? steps : undefined,
      userNotice: userNotice || undefined
    });
  } catch (error) {
    Logger.error('试聊失败:', error);
    res.status(500).json({ success: false, error: error.message || '试聊失败' });
  }
});

// 智能体消息本地敏感词配置（管理后台可见可编辑）
router.get('/sensitive-words-replace/raw', requireAuth, requireAdmin, (req, res) => {
  try {
    res.set('Cache-Control', 'no-store, no-cache, must-revalidate');
    const { getSensitiveWordsRaw } = require('../services/agent-message-preprocess.service');
    const raw = getSensitiveWordsRaw();
    res.json({ success: true, groups: raw.groups, items: raw.items, meta: raw.meta || {} });
  } catch (error) {
    Logger.error('获取敏感词原始配置失败:', error);
    res.status(500).json({ success: false, error: error.message || '获取失败' });
  }
});

router.get('/sensitive-words-replace', requireAuth, requireAdmin, (req, res) => {
  try {
    res.set('Cache-Control', 'no-store, no-cache, must-revalidate');
    const { getSensitiveWordsForAdmin } = require('../services/agent-message-preprocess.service');
    const words = getSensitiveWordsForAdmin();
    res.json({ success: true, words });
  } catch (error) {
    Logger.error('获取敏感词配置失败:', error);
    res.status(500).json({ success: false, error: error.message || '获取失败' });
  }
});

// 重新归类并写回 JSON（须在 POST /sensitive-words-replace 之前注册，避免被误匹配）
router.post('/sensitive-words-replace/recategorize', requireAuth, requireAdmin, (req, res) => {
  try {
    const { getSensitiveWordsForAdmin, saveSensitiveWordsFromAdmin } = require('../services/agent-message-preprocess.service');
    const words = getSensitiveWordsForAdmin();
    const list = saveSensitiveWordsFromAdmin(words);
    res.json({ success: true, words: list });
  } catch (error) {
    Logger.error('重新归类敏感词失败:', error);
    res.status(500).json({ success: false, error: error.message || '重新归类失败' });
  }
});

router.post('/sensitive-words-replace', requireAuth, requireAdmin, (req, res) => {
  try {
    const { groups, items, meta } = req.body;
    const svc = require('../services/agent-message-preprocess.service');
    if (Array.isArray(groups) || Array.isArray(items)) {
      const list = svc.saveSensitiveWordsRaw({ groups: groups || [], items: items || [], meta: meta || {} });
      res.json({ success: true, words: list });
    } else {
      const { words = [] } = req.body;
      const list = svc.saveSensitiveWordsFromAdmin(words);
      res.json({ success: true, words: list });
    }
  } catch (error) {
    Logger.error('保存敏感词配置失败:', error);
    res.status(500).json({ success: false, error: error.message || '保存失败' });
  }
});

// 敏感词触发统计
router.get('/sensitive-words-replace/stats', requireAuth, requireAdmin, (req, res) => {
  try {
    const { getSensitiveWordStats } = require('../services/agent-message-preprocess.service');
    const stats = getSensitiveWordStats();
    res.json({ success: true, stats, total: stats.length });
  } catch (error) {
    Logger.error('获取敏感词统计失败:', error);
    res.status(500).json({ success: false, error: error.message || '获取失败' });
  }
});

// 重置敏感词触发统计
router.post('/sensitive-words-replace/stats/reset', requireAuth, requireAdmin, (req, res) => {
  try {
    const { resetSensitiveWordStats } = require('../services/agent-message-preprocess.service');
    resetSensitiveWordStats();
    res.json({ success: true, message: '统计已重置' });
  } catch (error) {
    Logger.error('重置敏感词统计失败:', error);
    res.status(500).json({ success: false, error: error.message || '重置失败' });
  }
});

// ==================== DeepSeek 违规日志 ====================

// 查询违规日志列表（支持仅显示「词库未覆盖」：原文中未包含任何当前敏感词）
router.get('/sensitive-words-replace/violation-log', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { getPool } = require('../models/db');
    const pool = getPool();
    const limit = Math.min(parseInt(req.query.limit) || 50, 200);
    const offset = parseInt(req.query.offset) || 0;
    const result = req.query.result || ''; // 'block'|'revision'|''
    const added = req.query.added;          // '0'|'1'|''
    const onlyNotInDict = req.query.onlyNotInDict === '1';

    // 检查表是否存在（若没有任何违规记录，表可能尚未建立）
    try {
      await pool.execute('SELECT 1 FROM deepseek_violation_log LIMIT 1');
    } catch (e) {
      return res.json({ success: true, logs: [], total: 0 });
    }

    let where = 'WHERE 1=1';
    const params = [];
    if (result === 'block' || result === 'revision') { where += ' AND result = ?'; params.push(result); }
    if (added === '0') { where += ' AND added_to_dict = 0'; params.push(); }
    if (added === '1') { where += ' AND added_to_dict = 1'; params.push(); }

    if (!onlyNotInDict) {
      const [[{ total }]] = await pool.execute(`SELECT COUNT(*) AS total FROM deepseek_violation_log ${where}`, params);
      const [rows] = await pool.execute(
        `SELECT id, original_text, processed_text, result, reason, suggestion, revised_text,
                user_id, agent_id, added_to_dict, added_word, created_at
         FROM deepseek_violation_log ${where} ORDER BY created_at DESC LIMIT ? OFFSET ?`,
        [...params, limit, offset]
      );
      return res.json({ success: true, logs: rows, total });
    }

    // 仅显示词库未覆盖：拉取近期一批，用敏感词库过滤掉「原文已包含任意敏感词」的记录
    const { getFullWordList } = require('../services/agent-message-preprocess.service');
    const wordList = getFullWordList();
    const words = wordList.map(i => i.word).filter(w => w && w.length > 0);
    const fetchLimit = 500;
    const [rows] = await pool.execute(
      `SELECT id, original_text, processed_text, result, reason, suggestion, revised_text,
              user_id, agent_id, added_to_dict, added_word, created_at
       FROM deepseek_violation_log ${where} ORDER BY created_at DESC LIMIT ?`,
      [...params, fetchLimit]
    );
    let filtered = rows;
    if (words.length > 0) {
      const lowerWords = words.map(w => w.toLowerCase());
      filtered = rows.filter(row => {
        const text = (row.original_text || '').toLowerCase();
        const hasAny = lowerWords.some(w => text.includes(w));
        return !hasAny;
      });
    }
    const total = filtered.length;
    const slice = filtered.slice(offset, offset + limit);
    res.json({ success: true, logs: slice, total });
  } catch (error) {
    Logger.error('查询违规日志失败', { error: error.message });
    res.status(500).json({ success: false, error: error.message });
  }
});

// 确认加词：把某条违规日志中的关键词加入敏感词库（action=block）
router.post('/sensitive-words-replace/violation-log/:id/add-word', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { getPool } = require('../models/db');
    const pool = getPool();
    const logId = parseInt(req.params.id);
    const { word, action = 'block', replacement = '***', category = '2-亲密关系', message = '' } = req.body;

    if (!word || typeof word !== 'string' || !word.trim()) {
      return res.status(400).json({ success: false, error: '请填写要加入词库的词' });
    }

    // 加入敏感词库
    const { getSensitiveWordsRaw, saveSensitiveWordsRaw, invalidateWordListCache } = require('../services/agent-message-preprocess.service');
    const raw = getSensitiveWordsRaw();
    const newItem = {
      word: word.trim(),
      replacement,
      action,
      message: message || (action === 'block' ? '该内容不合规，无法发送' : '已调整不合规内容'),
      category
    };
    // 避免重复
    const exists = raw.items.some(i => i.word && i.word.toLowerCase() === newItem.word.toLowerCase());
    if (!exists) {
      raw.items.push(newItem);
      saveSensitiveWordsRaw(raw);
    }
    invalidateWordListCache();

    // 标记已加词
    await pool.execute(
      'UPDATE deepseek_violation_log SET added_to_dict = 1, added_word = ? WHERE id = ?',
      [word.trim(), logId]
    );

    Logger.info('违规日志词条已加入敏感词库', { word: word.trim(), action, logId });
    res.json({ success: true, message: `"${word.trim()}" 已加入敏感词库（${action}）`, alreadyExisted: exists });
  } catch (error) {
    Logger.error('加词失败', { error: error.message });
    res.status(500).json({ success: false, error: error.message });
  }
});

// 删除单条日志
router.delete('/sensitive-words-replace/violation-log/:id', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { getPool } = require('../models/db');
    const pool = getPool();
    await pool.execute('DELETE FROM deepseek_violation_log WHERE id = ?', [parseInt(req.params.id)]);
    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// 清空所有已加词日志（added_to_dict=1 的）
router.delete('/sensitive-words-replace/violation-log', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { getPool } = require('../models/db');
    const pool = getPool();
    const onlyAdded = req.query.onlyAdded === '1';
    if (onlyAdded) {
      await pool.execute('DELETE FROM deepseek_violation_log WHERE added_to_dict = 1');
    } else {
      await pool.execute('TRUNCATE TABLE deepseek_violation_log');
    }
    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// ==================== LLM 拦截日志（统一表，多来源） ====================

router.get('/llm-violation-log', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { getPool } = require('../models/db');
    const pool = getPool();
    const limit = Math.min(parseInt(req.query.limit) || 50, 200);
    const offset = parseInt(req.query.offset) || 0;
    const result = req.query.result || '';
    const added = req.query.added;
    const source = req.query.source || '';
    const onlyNotInDict = req.query.onlyNotInDict === '1';

    // 首次访问时确保表存在（与 agent-message-preprocess.service recordLLMViolation 结构一致）
    await pool.execute(`
      CREATE TABLE IF NOT EXISTS llm_violation_log (
        id INT PRIMARY KEY AUTO_INCREMENT,
        source VARCHAR(64) NOT NULL DEFAULT 'deepseek_moderation',
        original_text TEXT NOT NULL,
        processed_text TEXT,
        result ENUM('block','revision') NOT NULL,
        reason TEXT,
        suggestion TEXT,
        revised_text TEXT,
        user_id INT NULL,
        agent_id INT NULL,
        added_to_dict TINYINT(1) DEFAULT 0,
        added_word VARCHAR(200) NULL,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        INDEX idx_source (source),
        INDEX idx_result (result),
        INDEX idx_added (added_to_dict),
        INDEX idx_created (created_at)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
    `);

    let where = 'WHERE 1=1';
    const params = [];
    if (source) { where += ' AND source = ?'; params.push(source); }
    if (result === 'block' || result === 'revision') { where += ' AND result = ?'; params.push(result); }
    if (added === '0') { where += ' AND added_to_dict = 0'; }
    if (added === '1') { where += ' AND added_to_dict = 1'; }

    if (!onlyNotInDict) {
      const [[{ total }]] = await pool.execute(`SELECT COUNT(*) AS total FROM llm_violation_log ${where}`, params);
      const [rows] = await pool.execute(
        `SELECT id, source, original_text, processed_text, result, reason, suggestion, revised_text,
                user_id, agent_id, added_to_dict, added_word, created_at
         FROM llm_violation_log ${where} ORDER BY created_at DESC LIMIT ? OFFSET ?`,
        [...params, limit, offset]
      );
      return res.json({ success: true, logs: rows, total });
    }

    const { getFullWordList } = require('../services/agent-message-preprocess.service');
    const wordList = getFullWordList();
    const words = wordList.map(i => i.word).filter(w => w && w.length > 0);
    const fetchLimit = 500;
    const [rows] = await pool.execute(
      `SELECT id, source, original_text, processed_text, result, reason, suggestion, revised_text,
              user_id, agent_id, added_to_dict, added_word, created_at
       FROM llm_violation_log ${where} ORDER BY created_at DESC LIMIT ?`,
      [...params, fetchLimit]
    );
    let filtered = rows;
    if (words.length > 0) {
      const lowerWords = words.map(w => w.toLowerCase());
      filtered = rows.filter(row => {
        const text = (row.original_text || '').toLowerCase();
        return !lowerWords.some(w => text.includes(w));
      });
    }
    const total = filtered.length;
    const slice = filtered.slice(offset, offset + limit);
    res.json({ success: true, logs: slice, total });
  } catch (error) {
    Logger.error('查询 LLM 违规日志失败', { error: error.message });
    res.status(500).json({ success: false, error: error.message });
  }
});

router.post('/llm-violation-log/:id/add-word', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { getPool } = require('../models/db');
    const pool = getPool();
    const logId = parseInt(req.params.id);
    const { word, action = 'block', replacement = '***', category = '2-亲密关系', message = '' } = req.body;

    if (!word || typeof word !== 'string' || !word.trim()) {
      return res.status(400).json({ success: false, error: '请填写要加入词库的词' });
    }

    const { getSensitiveWordsRaw, saveSensitiveWordsRaw, invalidateWordListCache } = require('../services/agent-message-preprocess.service');
    const raw = getSensitiveWordsRaw();
    const newItem = {
      word: word.trim(),
      replacement,
      action,
      message: message || (action === 'block' ? '该内容不合规，无法发送' : '已调整不合规内容'),
      category
    };
    const exists = raw.items.some(i => i.word && i.word.toLowerCase() === newItem.word.toLowerCase());
    if (!exists) {
      raw.items.push(newItem);
      saveSensitiveWordsRaw(raw);
    }
    invalidateWordListCache();

    await pool.execute(
      'UPDATE llm_violation_log SET added_to_dict = 1, added_word = ? WHERE id = ?',
      [word.trim(), logId]
    );

    Logger.info('LLM 违规日志词条已加入敏感词库', { word: word.trim(), action, logId });
    res.json({ success: true, message: `"${word.trim()}" 已加入敏感词库（${action}）`, alreadyExisted: exists });
  } catch (error) {
    Logger.error('LLM 加词失败', { error: error.message });
    res.status(500).json({ success: false, error: error.message });
  }
});

router.delete('/llm-violation-log/:id', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { getPool } = require('../models/db');
    const pool = getPool();
    await pool.execute('DELETE FROM llm_violation_log WHERE id = ?', [parseInt(req.params.id)]);
    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

router.delete('/llm-violation-log', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { getPool } = require('../models/db');
    const pool = getPool();
    const onlyAdded = req.query.onlyAdded === '1';
    if (onlyAdded) {
      await pool.execute('DELETE FROM llm_violation_log WHERE added_to_dict = 1');
    } else {
      await pool.execute('TRUNCATE TABLE llm_violation_log');
    }
    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// 批量分配智能体给指定用户（管理员）
router.post('/ai-agents/:agentId/assign-to-users', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { agentId } = req.params;
    const { userIds } = req.body; // 用户ID列表
    
    const agentIdNum = parseInt(agentId);
    if (isNaN(agentIdNum)) {
      return res.status(400).json({
        success: false,
        error: '智能体ID格式不正确'
      });
    }
    
    if (!Array.isArray(userIds) || userIds.length === 0) {
      return res.status(400).json({
        success: false,
        error: '用户ID列表不能为空'
      });
    }
    
    // 验证智能体是否存在
    const agent = await getAgentById(agentIdNum);
    if (!agent) {
      return res.status(404).json({
        success: false,
        error: '智能体不存在'
      });
    }
    
    // 批量分配智能体给指定用户
    const { batchAssignAgentToUsers } = require('../models/agent-friend');
    const result = await batchAssignAgentToUsers(agentIdNum, userIds.map(id => parseInt(id)).filter(id => !isNaN(id)));
    
    Logger.operation('ADMIN_ASSIGN_AGENT_TO_USERS', req.user.id, {
      agentId: agentIdNum,
      agentName: agent.agent_name,
      totalUsers: result.totalUsers,
      successCount: result.successCount,
      skipCount: result.skipCount,
      errorCount: result.errors.length
    });
    
    res.json({
      success: true,
      message: `分配完成：成功 ${result.successCount} 个，跳过 ${result.skipCount} 个（已是好友），失败 ${result.errors.length} 个`,
      data: {
        totalUsers: result.totalUsers,
        successCount: result.successCount,
        skipCount: result.skipCount,
        errorCount: result.errors.length,
        errors: result.errors.slice(0, 10) // 只返回前10个错误，避免响应过大
      }
    });
  } catch (error) {
    Logger.error('批量分配智能体给指定用户失败:', error);
    res.status(500).json({
      success: false,
      error: '批量分配失败: ' + error.message
    });
  }
});

// 获取拥有某个智能体作为好友的用户列表（管理员）
router.get('/ai-agents/:agentId/users', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { agentId } = req.params;
    const agentIdNum = parseInt(agentId);
    
    if (isNaN(agentIdNum)) {
      return res.status(400).json({
        success: false,
        error: '智能体ID格式不正确'
      });
    }
    
    // 验证智能体是否存在
    const agent = await getAgentById(agentIdNum);
    if (!agent) {
      return res.status(404).json({
        success: false,
        error: '智能体不存在'
      });
    }
    
    // 获取拥有该智能体作为好友的用户列表
    const { listUsersWithAgentAsFriend } = require('../models/agent-friend');
    const users = await listUsersWithAgentAsFriend(agentIdNum);
    
    res.json({
      success: true,
      users: users,
      count: users.length
    });
  } catch (error) {
    Logger.error('获取智能体用户列表失败:', error);
    res.status(500).json({
      success: false,
      error: '获取用户列表失败: ' + error.message
    });
  }
});

// 获取智能体与用户的聊天记录统计（管理员）
router.get('/ai-agents/:agentId/chat-stats', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { agentId } = req.params;
    const agentIdNum = parseInt(agentId);
    
    if (isNaN(agentIdNum)) {
      return res.status(400).json({
        success: false,
        error: '智能体ID格式不正确'
      });
    }
    
    // 验证智能体是否存在
    const agent = await getAgentById(agentIdNum);
    if (!agent) {
      return res.status(404).json({
        success: false,
        error: '智能体不存在'
      });
    }
    
    // 获取智能体虚拟用户ID
    const { ensureAgentUser } = require('../models/agent-user');
    const agentUserId = await ensureAgentUser(agentIdNum);
    
    // 获取拥有该智能体作为好友的用户列表
    const { listUsersWithAgentAsFriend } = require('../models/agent-friend');
    const users = await listUsersWithAgentAsFriend(agentIdNum);
    
    // 获取每个用户的聊天记录统计
    const pool = require('../models/db').getPool();
    const { getChatHistory } = require('../models/message');
    
    const usersWithStats = await Promise.all(users.map(async (user) => {
      try {
        // 获取聊天记录总数（只获取第一页来获取总数）
        const chatHistory = await getChatHistory(user.id, agentUserId, 1, 1);
        const totalMessages = chatHistory.total;
        
        // 获取最后一条消息
        const lastMessageResult = await getChatHistory(user.id, agentUserId, 1, 1);
        const lastMessage = lastMessageResult.messages.length > 0 ? lastMessageResult.messages[0] : null;
        
        return {
          ...user,
          totalMessages,
          lastMessageTime: lastMessage ? lastMessage.created_at : null,
          lastMessageContent: lastMessage ? lastMessage.content : null
        };
      } catch (error) {
        Logger.warn('获取用户聊天统计失败', { userId: user.id, agentId: agentIdNum, error: error.message });
        return {
          ...user,
          totalMessages: 0,
          lastMessageTime: null,
          lastMessageContent: null
        };
      }
    }));
    
    // 按最后消息时间排序（最新的在前）
    usersWithStats.sort((a, b) => {
      if (!a.lastMessageTime && !b.lastMessageTime) return 0;
      if (!a.lastMessageTime) return 1;
      if (!b.lastMessageTime) return -1;
      return new Date(b.lastMessageTime) - new Date(a.lastMessageTime);
    });
    
    // 批量查询该智能体对每个用户的记忆条数
    const userIds = usersWithStats.map(u => u.id);
    const memoryCounts = await getMemoryCountsByAgentAndUsers(agentIdNum, userIds);
    usersWithStats.forEach(u => {
      u.memoryCount = memoryCounts[u.id] != null ? memoryCounts[u.id] : 0;
    });
    
    res.json({
      success: true,
      agent: {
        id: agent.id,
        agent_name: agent.agent_name,
        description: agent.description
      },
      users: usersWithStats,
      totalUsers: usersWithStats.length,
      totalMessages: usersWithStats.reduce((sum, u) => sum + u.totalMessages, 0)
    });
  } catch (error) {
    Logger.error('获取智能体聊天统计失败:', error);
    res.status(500).json({
      success: false,
      error: '获取聊天统计失败: ' + error.message
    });
  }
});

// ===== 长期记忆管理（管理员）=====

// 手动触发用户长期记忆汇总提取
router.post('/ai-agents/long-term-memory/extract', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { userId, agentId, days = 30 } = req.body;
    
    if (!userId || !agentId) {
      return res.status(400).json({ success: false, error: '需要 userId 和 agentId 参数' });
    }
    
    const { extractLongTermMemories } = require('../services/long-term-memory-extractor');
    const result = await extractLongTermMemories(parseInt(userId), parseInt(agentId), {
      days: parseInt(days),
      force: true // 管理员手动触发，跳过冷却
    });
    
    if (!result) {
      return res.json({ success: true, message: '未提取到长期记忆（可能对话历史不足或LLM不可用）', result: null });
    }
    
    res.json({
      success: true,
      message: '长期记忆提取完成',
      result: {
        keyFacts: result.keyFacts.length,
        longTermPreferences: result.longTermPreferences.length,
        importantEvents: result.importantEvents.length,
        emotionTrends: result.emotionTrends.length,
        total: result.keyFacts.length + result.longTermPreferences.length + result.importantEvents.length + result.emotionTrends.length,
        details: result
      }
    });
  } catch (error) {
    Logger.error('手动触发长期记忆提取失败:', error);
    res.status(500).json({ success: false, error: error.message });
  }
});

// 查看用户的长期记忆摘要
router.get('/ai-agents/long-term-memory/:userId/:agentId', requireAuth, requireAdmin, async (req, res) => {
  try {
    const userId = parseInt(req.params.userId);
    const agentId = parseInt(req.params.agentId);
    
    if (isNaN(userId) || isNaN(agentId)) {
      return res.status(400).json({ success: false, error: '参数格式不正确' });
    }
    
    const { getLongTermMemorySummary } = require('../services/long-term-memory-extractor');
    const summary = await getLongTermMemorySummary(userId, agentId);
    
    res.json({ success: true, summary });
  } catch (error) {
    Logger.error('获取长期记忆摘要失败:', error);
    res.status(500).json({ success: false, error: error.message });
  }
});

// 获取智能体聊天汇总报告（管理员）
router.get('/ai-agents/:agentId/chat-summary', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { agentId } = req.params;
    const { startDate, endDate } = req.query; // 可选的时间范围
    const agentIdNum = parseInt(agentId);
    
    if (isNaN(agentIdNum)) {
      return res.status(400).json({
        success: false,
        error: '智能体ID格式不正确'
      });
    }
    
    // 验证智能体是否存在
    const agent = await getAgentById(agentIdNum);
    if (!agent) {
      return res.status(404).json({
        success: false,
        error: '智能体不存在'
      });
    }
    
    // 获取智能体虚拟用户ID
    const { ensureAgentUser } = require('../models/agent-user');
    const agentUserId = await ensureAgentUser(agentIdNum);
    
    // 获取拥有该智能体作为好友的用户列表
    const { listUsersWithAgentAsFriend } = require('../models/agent-friend');
    const users = await listUsersWithAgentAsFriend(agentIdNum);
    
    const pool = require('../models/db').getPool();
    
    // 构建时间范围条件
    let timeCondition = '';
    const timeParams = [];
    if (startDate) {
      timeCondition += ' AND m.created_at >= ?';
      timeParams.push(startDate);
    }
    if (endDate) {
      timeCondition += ' AND m.created_at <= ?';
      timeParams.push(endDate + ' 23:59:59');
    }
    
    // 构建用户ID列表
    const userIds = users.map(u => u.id);
    
    if (userIds.length === 0) {
      // 如果没有用户，返回空统计
      return res.json({
        success: true,
        agent: {
          id: agent.id,
          agent_name: agent.agent_name,
          description: agent.description
        },
        summary: {
          totalUsers: 0,
          activeUsers: 0,
          totalMessages: 0,
          avgMessagesPerUser: 0,
          activeDays: 0,
          firstMessageTime: null,
          lastMessageTime: null
        },
        messageTypes: [],
        hourlyDistribution: [],
        topUsers: [],
        dailyStats: [],
        timeRange: {
          startDate: startDate || null,
          endDate: endDate || null
        }
      });
    }
    
    // 总体统计（用户发送给智能体 + 智能体发送给用户）
    const userIdsPlaceholder = userIds.map(() => '?').join(',');
    const [totalStats] = await pool.execute(`
      SELECT 
        COUNT(DISTINCT CASE WHEN m.sender_id != ? THEN m.sender_id END) as active_users,
        COUNT(*) as total_messages,
        COUNT(DISTINCT DATE(m.created_at)) as active_days,
        MIN(m.created_at) as first_message_time,
        MAX(m.created_at) as last_message_time
      FROM messages m
      WHERE ((m.sender_id = ? AND m.receiver_id IN (${userIdsPlaceholder})) 
          OR (m.sender_id IN (${userIdsPlaceholder}) AND m.receiver_id = ?))
        AND m.status != 0
        AND (m.group_id IS NULL OR m.group_id = 0)
        ${timeCondition}
    `, [agentUserId, agentUserId, ...userIds, ...userIds, agentUserId, ...timeParams]);
    
    // 按消息类型统计
    const [messageTypeStats] = await pool.execute(`
      SELECT 
        message_type,
        COUNT(*) as count,
        CASE 
          WHEN message_type = 1 THEN '文本消息'
          WHEN message_type = 2 THEN '图片消息'
          WHEN message_type = 3 THEN '文件消息'
          WHEN message_type = 4 THEN '系统消息'
          WHEN message_type = 5 THEN '资产分享'
          ELSE '其他'
        END as type_name
      FROM messages m
      WHERE ((m.sender_id = ? AND m.receiver_id IN (${userIdsPlaceholder})) 
          OR (m.sender_id IN (${userIdsPlaceholder}) AND m.receiver_id = ?))
        AND m.status != 0
        AND (m.group_id IS NULL OR m.group_id = 0)
        ${timeCondition}
      GROUP BY message_type
      ORDER BY count DESC
    `, [agentUserId, ...userIds, ...userIds, agentUserId, ...timeParams]);
    
    // 按小时统计消息分布（24小时）
    const [hourlyStats] = await pool.execute(`
      SELECT 
        HOUR(m.created_at) as hour,
        COUNT(*) as count
      FROM messages m
      WHERE ((m.sender_id = ? AND m.receiver_id IN (${userIdsPlaceholder})) 
          OR (m.sender_id IN (${userIdsPlaceholder}) AND m.receiver_id = ?))
        AND m.status != 0
        AND (m.group_id IS NULL OR m.group_id = 0)
        ${timeCondition}
      GROUP BY HOUR(m.created_at)
      ORDER BY hour
    `, [agentUserId, ...userIds, ...userIds, agentUserId, ...timeParams]);
    
    // 最活跃的用户Top 10（用户发送给智能体的消息）
    const [topUsers] = await pool.execute(`
      SELECT 
        u.id,
        u.phone,
        u.nickname,
        COUNT(*) as message_count,
        MAX(m.created_at) as last_message_time
      FROM messages m
      JOIN users u ON m.sender_id = u.id
      WHERE m.receiver_id = ?
        AND m.sender_id IN (${userIdsPlaceholder})
        AND m.status != 0
        AND (m.group_id IS NULL OR m.group_id = 0)
        AND u.id > 0
        AND u.phone NOT LIKE 'agent_%'
        AND u.phone != 'system-service'
        ${timeCondition}
      GROUP BY u.id, u.phone, u.nickname
      ORDER BY message_count DESC
      LIMIT 10
    `, [agentUserId, ...userIds, ...timeParams]);
    
    // 按日期统计消息数（最近30天）
    const [dailyStats] = await pool.execute(`
      SELECT 
        DATE(m.created_at) as date,
        COUNT(*) as message_count
      FROM messages m
      WHERE ((m.sender_id = ? AND m.receiver_id IN (${userIdsPlaceholder})) 
          OR (m.sender_id IN (${userIdsPlaceholder}) AND m.receiver_id = ?))
        AND m.status != 0
        AND (m.group_id IS NULL OR m.group_id = 0)
        AND m.created_at >= DATE_SUB(NOW(), INTERVAL 30 DAY)
        ${timeCondition}
      GROUP BY DATE(m.created_at)
      ORDER BY date DESC
    `, [agentUserId, ...userIds, ...userIds, agentUserId, ...timeParams]);
    
    // 计算平均消息数
    const totalUsers = users.length;
    const totalMessages = totalStats[0]?.total_messages || 0;
    const avgMessagesPerUser = totalUsers > 0 ? (totalMessages / totalUsers).toFixed(2) : 0;
    
    // 提取和归纳用户问题（只分析用户发送给智能体的文本消息）
    const [userMessages] = await pool.execute(`
      SELECT 
        m.content,
        m.created_at,
        u.id as user_id,
        u.phone,
        u.nickname
      FROM messages m
      JOIN users u ON m.sender_id = u.id
      WHERE m.receiver_id = ?
        AND m.sender_id IN (${userIdsPlaceholder})
        AND m.status != 0
        AND m.message_type = 1
        AND (m.group_id IS NULL OR m.group_id = 0)
        AND m.content IS NOT NULL
        AND m.content != ''
        ${timeCondition}
      ORDER BY m.created_at DESC
    `, [agentUserId, ...userIds, ...timeParams]);
    
    // 问题识别和归纳
    const questions = [];
    const questionMap = new Map(); // 用于合并相似问题
    
    // 问题关键词（中文和英文）
    const questionKeywords = [
      '什么', '怎么', '如何', '为什么', '为何', '哪里', '哪个', '哪些', '谁', '多少', '多久', '多大',
      'what', 'how', 'why', 'where', 'which', 'who', 'when', 'how many', 'how much', 'how long',
      '？', '?', '吗', '呢', '啊', '吧'
    ];
    
    // 简单的文本相似度计算函数
    function calculateSimilarity(str1, str2) {
      const s1 = str1.toLowerCase();
      const s2 = str2.toLowerCase();
      
      // 完全匹配
      if (s1 === s2) return 1.0;
      
      // 包含关系
      if (s1.includes(s2) || s2.includes(s1)) return 0.8;
      
      // 计算共同字符数
      const longer = s1.length > s2.length ? s1 : s2;
      const shorter = s1.length > s2.length ? s2 : s1;
      const longerLength = longer.length;
      
      if (longerLength === 0) return 1.0;
      
      // 计算编辑距离的简化版本
      const distance = levenshteinDistance(s1, s2);
      const maxLength = Math.max(s1.length, s2.length);
      return 1 - (distance / maxLength);
    }
    
    // 简单的编辑距离计算
    function levenshteinDistance(str1, str2) {
      const matrix = [];
      for (let i = 0; i <= str2.length; i++) {
        matrix[i] = [i];
      }
      for (let j = 0; j <= str1.length; j++) {
        matrix[0][j] = j;
      }
      for (let i = 1; i <= str2.length; i++) {
        for (let j = 1; j <= str1.length; j++) {
          if (str2.charAt(i - 1) === str1.charAt(j - 1)) {
            matrix[i][j] = matrix[i - 1][j - 1];
          } else {
            matrix[i][j] = Math.min(
              matrix[i - 1][j - 1] + 1,
              matrix[i][j - 1] + 1,
              matrix[i - 1][j] + 1
            );
          }
        }
      }
      return matrix[str2.length][str1.length];
    }
    
    userMessages.forEach(msg => {
      const content = (msg.content || '').trim();
      if (!content) return;
      
      // 判断是否是问题
      const isQuestion = 
        content.includes('？') || 
        content.includes('?') ||
        questionKeywords.some(keyword => content.toLowerCase().includes(keyword.toLowerCase())) ||
        /[吗呢啊吧]$/.test(content);
      
      if (isQuestion) {
        // 清理问题文本（移除多余空格、标点等）
        const cleanedQuestion = content
          .replace(/[？?]/g, '')
          .replace(/[吗呢啊吧]$/, '')
          .trim();
        
        if (cleanedQuestion.length > 0 && cleanedQuestion.length < 200) {
          // 查找相似问题（简单的相似度匹配）
          let foundSimilar = false;
          for (const [key, questionData] of questionMap.entries()) {
            // 简单的相似度判断：包含相同关键词或长度相近
            const similarity = calculateSimilarity(cleanedQuestion, key);
            if (similarity > 0.6) {
              // 合并到相似问题
              questionData.count++;
              questionData.examples.push({
                content: content,
                time: msg.created_at,
                user: msg.nickname || msg.phone || '用户'
              });
              // 如果新问题更简洁，更新代表问题
              if (cleanedQuestion.length < key.length && cleanedQuestion.length > 5) {
                questionMap.delete(key);
                questionMap.set(cleanedQuestion, questionData);
              }
              foundSimilar = true;
              break;
            }
          }
          
          if (!foundSimilar) {
            // 新问题
            questionMap.set(cleanedQuestion, {
              question: cleanedQuestion,
              count: 1,
              examples: [{
                content: content,
                time: msg.created_at,
                user: msg.nickname || msg.phone || '用户'
              }]
            });
          }
        }
      }
    });
    
    // 转换为数组并按频率排序
    const sortedQuestions = Array.from(questionMap.values())
      .sort((a, b) => b.count - a.count)
      .slice(0, 50); // 只返回前50个最常见的问题
    
    res.json({
      success: true,
      agent: {
        id: agent.id,
        agent_name: agent.agent_name,
        description: agent.description
      },
      summary: {
        totalUsers: totalUsers,
        activeUsers: totalStats[0]?.active_users || 0,
        totalMessages: totalMessages,
        avgMessagesPerUser: parseFloat(avgMessagesPerUser),
        activeDays: totalStats[0]?.active_days || 0,
        firstMessageTime: totalStats[0]?.first_message_time,
        lastMessageTime: totalStats[0]?.last_message_time
      },
      messageTypes: messageTypeStats || [],
      hourlyDistribution: hourlyStats || [],
      topUsers: topUsers || [],
      dailyStats: dailyStats || [],
      questions: sortedQuestions || [],
      timeRange: {
        startDate: startDate || null,
        endDate: endDate || null
      }
    });
  } catch (error) {
    Logger.error('获取智能体聊天汇总失败:', error);
    res.status(500).json({
      success: false,
      error: '获取聊天汇总失败: ' + error.message
    });
  }
});

// 批量取消分配智能体（管理员）
router.post('/ai-agents/:agentId/unassign-from-users', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { agentId } = req.params;
    const { userIds } = req.body; // 用户ID列表
    
    const agentIdNum = parseInt(agentId);
    if (isNaN(agentIdNum)) {
      return res.status(400).json({
        success: false,
        error: '智能体ID格式不正确'
      });
    }
    
    if (!Array.isArray(userIds) || userIds.length === 0) {
      return res.status(400).json({
        success: false,
        error: '用户ID列表不能为空'
      });
    }
    
    // 验证智能体是否存在
    const agent = await getAgentById(agentIdNum);
    if (!agent) {
      return res.status(404).json({
        success: false,
        error: '智能体不存在'
      });
    }
    
    // 批量取消分配智能体
    const { batchUnassignAgentFromUsers } = require('../models/agent-friend');
    const result = await batchUnassignAgentFromUsers(agentIdNum, userIds.map(id => parseInt(id)).filter(id => !isNaN(id)));
    
    Logger.operation('ADMIN_UNASSIGN_AGENT_FROM_USERS', req.user.id, {
      agentId: agentIdNum,
      agentName: agent.agent_name,
      totalUsers: result.totalUsers,
      successCount: result.successCount,
      errorCount: result.errors.length
    });
    
    res.json({
      success: true,
      message: `取消分配完成：成功 ${result.successCount} 个，失败 ${result.errors.length} 个`,
      data: {
        totalUsers: result.totalUsers,
        successCount: result.successCount,
        errorCount: result.errors.length,
        errors: result.errors.slice(0, 10) // 只返回前10个错误，避免响应过大
      }
    });
  } catch (error) {
    Logger.error('批量取消分配智能体失败:', error);
    res.status(500).json({
      success: false,
      error: '批量取消分配失败: ' + error.message
    });
  }
});

// 批量分配智能体给所有用户（管理员）
router.post('/ai-agents/:agentId/assign-to-all-users', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { agentId } = req.params;
    const { excludeUserIds } = req.body; // 可选：要排除的用户ID列表
    
    const agentIdNum = parseInt(agentId);
    if (isNaN(agentIdNum)) {
      return res.status(400).json({
        success: false,
        error: '智能体ID格式不正确'
      });
    }
    
    // 验证智能体是否存在
    const agent = await getAgentById(agentIdNum);
    if (!agent) {
      return res.status(404).json({
        success: false,
        error: '智能体不存在'
      });
    }
    
    // 批量分配智能体给所有用户
    const { batchAssignAgentToAllUsers } = require('../models/agent-friend');
    const result = await batchAssignAgentToAllUsers(agentIdNum, excludeUserIds || []);
    
    Logger.operation('ADMIN_BATCH_ASSIGN_AGENT', req.user.id, {
      agentId: agentIdNum,
      agentName: agent.agent_name,
      totalUsers: result.totalUsers,
      successCount: result.successCount,
      skipCount: result.skipCount,
      errorCount: result.errors.length
    });
    
    res.json({
      success: true,
      message: `分配完成：成功 ${result.successCount} 个，跳过 ${result.skipCount} 个（已是好友），失败 ${result.errors.length} 个`,
      data: {
        totalUsers: result.totalUsers,
        successCount: result.successCount,
        skipCount: result.skipCount,
        errorCount: result.errors.length,
        errors: result.errors.slice(0, 10) // 只返回前10个错误，避免响应过大
      }
    });
  } catch (error) {
    Logger.error('批量分配智能体失败:', error);
    res.status(500).json({
      success: false,
      error: '批量分配失败: ' + error.message
    });
  }
});

// ============================================
// Tripo 3D 配置 API
// ============================================
const { getTripoConfig, getTripoConfigForAdmin, updateTripoConfig } = require('../models/tripo-config');

router.get('/tripo-config', requireAuth, requireAdmin, async (req, res) => {
  try {
    const config = await getTripoConfigForAdmin();
    res.json({ success: true, config: config || { email: '', passwordSet: false, apiKey: '', enabled: false, useApi: false, hunyuanEnabled: false } });
  } catch (error) {
    Logger.error('获取 Tripo 配置失败:', error);
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, error.message || '获取配置失败'));
  }
});

router.put('/tripo-config', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { email, password, apiKey, enabled, useApi, hunyuanEnabled, hunyuanSecretId, hunyuanSecretKey } = req.body;
    const toBool = (v) => v === true || v === 'true' || v === 1 || v === '1';
    // 强制传入 enabled、hunyuanEnabled，确保勾选状态持久化
    const payload = {
      email,
      password,
      apiKey,
      enabled: toBool(enabled),
      useApi: toBool(useApi),
      hunyuanEnabled: toBool(hunyuanEnabled)
    };
    if (hunyuanSecretId !== undefined) payload.hunyuanSecretId = hunyuanSecretId;
    if (hunyuanSecretKey !== undefined) payload.hunyuanSecretKey = hunyuanSecretKey;
    await updateTripoConfig(payload);
    res.json({ success: true, message: 'Tripo 配置已保存' });
  } catch (error) {
    Logger.error('更新 Tripo 配置失败:', error);
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, error.message || '保存配置失败'));
  }
});

// ============================================
// AI模型管理API
// ============================================

// 获取所有模型定义（按厂商分组）
router.get('/ai-models', requireAuth, async (req, res) => {
  try {
    const { vendor, model_type, enabled } = req.query;
    const filters = {};
    if (vendor) filters.vendor = vendor;
    if (model_type) filters.model_type = model_type;
    if (enabled !== undefined) filters.enabled = enabled === 'true' || enabled === '1';

    if (req.query.group_by === 'vendor') {
      // 按厂商分组返回
      const grouped = await getModelsByVendor();
      return res.json({ success: true, data: grouped });
    } else {
      // 返回列表
      const models = await getAllModelDefinitions(filters);
      return res.json({ success: true, models });
    }
  } catch (error) {
    Logger.error('获取模型列表失败:', error);
    return res.status(500).json({ success: false, error: error.message });
  }
});

// 获取单个模型定义
router.get('/ai-models/:modelKey', requireAuth, async (req, res) => {
  try {
    const { modelKey } = req.params;
    const model = await getModelDefinition(modelKey);
    if (!model) {
      return res.status(404).json({ success: false, error: '模型不存在' });
    }

    // 获取模型关联的供应商
    const providers = await getModelProviders(modelKey);

    return res.json({ success: true, model, providers });
  } catch (error) {
    Logger.error('获取模型详情失败:', error);
    return res.status(500).json({ success: false, error: error.message });
  }
});

// ==================== 多模型对比试聊（GET options 已在上方提前注册） ====================

// 多模型对比试聊：按智能体对比（同一条消息发给多个智能体，并排看回复）
router.post('/model-compare/agents', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { message, agentIds: rawAgentIds } = req.body;
    if (!message || typeof message !== 'string' || !message.trim()) {
      return res.status(400).json({ success: false, error: '请输入消息内容' });
    }
    const agentIds = Array.isArray(rawAgentIds) ? rawAgentIds.map(id => parseInt(id)).filter(id => !isNaN(id) && id > 0) : [];
    if (agentIds.length === 0 || agentIds.length > 6) {
      return res.status(400).json({ success: false, error: '请选择 1～6 个智能体进行对比' });
    }
    const contentStr = message.trim();
    const results = await Promise.allSettled(
      agentIds.map(async (agentId) => {
        const agent = await getAgentById(agentId);
        const displayName = agent ? (agent.agent_name || '智能体#' + agentId) : '智能体#' + agentId;
        if (!agent || !agent.enabled) {
          return { agentId, agentName: displayName, success: false, error: agent ? '智能体未启用' : '智能体不存在' };
        }
        let finalContent = contentStr;
        try {
          const { preprocessForAgent } = require('../services/agent-message-preprocess.service');
          let meta = {};
          try { meta = (typeof agent.metadata === 'string' ? JSON.parse(agent.metadata) : agent.metadata) || {}; } catch (_) {}
          const pre = await preprocessForAgent(contentStr, { relationshipStage: 'close_friend', sensitiveGroupOverrides: meta.sensitive_group_overrides || null });
          if (pre.blocked) return { agentId, agentName: displayName, success: false, error: pre.reason || '内容违规被拦截' };
          finalContent = pre.finalContent || contentStr;
        } catch (e) {
          Logger.warn('智能体对比预处理失败', { agentId, error: e.message });
        }
        const messages = [];
        let systemContent = agent.system_prompt || '';
        try {
          const { getAgentTimeAndWeatherContext } = require('../services/agent-context.service');
          const { timeBlock } = await getAgentTimeAndWeatherContext(agentId);
          if (timeBlock) systemContent += (systemContent ? '\n\n' : '') + timeBlock;
        } catch (_) {}
        if (systemContent) messages.push({ role: 'system', content: systemContent });
        messages.push({ role: 'user', content: finalContent });
        let providers = await getAllEnabledLLMProviders();
        if (agent.llm_provider_key) {
          const agentProvider = await getLLMProviderConfig(agent.llm_provider_key);
          if (agentProvider && agentProvider.enabled) {
            providers = [agentProvider, ...providers.filter(p => p.providerKey !== agent.llm_provider_key)];
          }
        } else {
          const defaultProvider = await getDefaultChatProvider();
          if (defaultProvider) {
            providers = [defaultProvider, ...providers.filter(p => p.providerKey !== defaultProvider.providerKey)];
          }
        }
        if (providers.length === 0) {
          return { agentId, agentName: displayName, success: false, error: '无可用 LLM 服务' };
        }
        let lastErr = null;
        for (const provider of providers) {
          try {
            const llmResponse = await callLLMAPI({ provider, messages, referenceImageUrl: null, referenceImageUrls: null, selfImageUrls: null, tools: null });
            if (llmResponse.success && (llmResponse.content || llmResponse.optimizedPrompt)) {
              const reply = (llmResponse.content || llmResponse.optimizedPrompt || '').trim();
              return { agentId, agentName: displayName, success: true, reply };
            }
            lastErr = llmResponse.error || '无响应';
          } catch (err) {
            lastErr = err.message || String(err);
          }
        }
        return { agentId, agentName: displayName, success: false, error: lastErr || '调用失败' };
      })
    );
    const data = results.map((r, i) => {
      if (r.status === 'fulfilled') return r.value;
      return { agentId: agentIds[i], agentName: '智能体#' + agentIds[i], success: false, error: (r.reason && r.reason.message) ? r.reason.message : '调用异常' };
    });
    res.json({ success: true, results: data });
  } catch (error) {
    Logger.error('多智能体对比试聊失败', { error: error.message });
    res.status(500).json({ success: false, error: error.message });
  }
});

router.post('/model-compare', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { message, modelKeys, systemPrompt } = req.body;
    if (!message || typeof message !== 'string' || !message.trim()) {
      return res.status(400).json({ success: false, error: '请输入消息内容' });
    }
    const keys = Array.isArray(modelKeys) ? modelKeys.filter(k => k && typeof k === 'string') : [];
    if (keys.length === 0 || keys.length > 6) {
      return res.status(400).json({ success: false, error: '请选择 1～6 个模型进行对比' });
    }
    const sys = (systemPrompt && typeof systemPrompt === 'string' && systemPrompt.trim())
      ? systemPrompt.trim()
      : '你是一个友好的AI助手，请用自然、简短的方式回复用户。';
    const messages = [
      { role: 'system', content: sys },
      { role: 'user', content: message.trim() }
    ];
    const results = await Promise.allSettled(
      keys.map(async (modelKey) => {
        const [row, def] = await Promise.all([getBestAvailableProvider(modelKey), getModelDefinition(modelKey)]);
        const displayName = def ? (def.model_name || modelKey) : modelKey;
        if (!row) return { modelKey, modelName: displayName, success: false, error: '无可用供应商' };
        let extra = {};
        try { extra = row.extra_config ? (typeof row.extra_config === 'object' ? row.extra_config : JSON.parse(row.extra_config)) : {}; } catch (_) {}
        const baseUrl = row.base_url || (Array.isArray(row.base_urls) ? row.base_urls[0] : (row.base_urls ? (() => { try { return JSON.parse(row.base_urls || '[]')[0]; } catch { return null; }})() : null));
        const apiKey = row.api_key || (Array.isArray(row.api_keys) ? row.api_keys[0] : (row.api_keys ? (() => { try { return JSON.parse(row.api_keys || '[]')[0]; } catch { return null; }})() : null));
        const provider = {
          providerType: row.provider_type || 'volcengine',
          baseUrl: (baseUrl || '').replace(/\/$/, ''),
          apiKey,
          modelName: extra.model_name || row.model_key
        };
        const out = await callLLMAPI({ provider, messages });
        if (out.success && out.content) {
          return { modelKey, modelName: displayName, success: true, content: out.content };
        }
        return { modelKey, modelName: displayName, success: false, error: out.error || '无响应' };
      })
    );
    const data = results.map((r, i) => {
      if (r.status === 'fulfilled') return r.value;
      return { modelKey: keys[i], modelName: keys[i], success: false, error: (r.reason && r.reason.message) ? r.reason.message : '调用异常' };
    });
    res.json({ success: true, results: data });
  } catch (error) {
    Logger.error('多模型对比调用失败', { error: error.message });
    res.status(500).json({ success: false, error: error.message });
  }
});

// 创建模型定义
router.post('/ai-models', requireAuth, async (req, res) => {
  try {
    const { modelKey, modelName, modelType, vendor, vendorName, description, enabled } = req.body;
    
    if (!modelKey || !modelName || !modelType || !vendor || !vendorName) {
      return res.status(400).json({ success: false, error: '缺少必要参数' });
    }

    const createdBy = req.user?.id || null;
    await createModelDefinition({
      modelKey,
      modelName,
      modelType,
      vendor,
      vendorName,
      description,
      enabled
    }, createdBy);

    return res.json({ success: true, message: '模型创建成功' });
  } catch (error) {
    Logger.error('创建模型失败:', error);
    return res.status(500).json({ success: false, error: error.message });
  }
});

// 更新模型定义
router.put('/ai-models/:modelKey', requireAuth, async (req, res) => {
  try {
    const { modelKey } = req.params;
    const { modelName, modelType, vendor, vendorName, description, enabled } = req.body;

    const updatedBy = req.user?.id || null;
    await updateModelDefinition(modelKey, {
      modelName,
      modelType,
      vendor,
      vendorName,
      description,
      enabled
    }, updatedBy);

    return res.json({ success: true, message: '模型更新成功' });
  } catch (error) {
    Logger.error('更新模型失败:', error);
    return res.status(500).json({ success: false, error: error.message });
  }
});

// 删除模型定义
router.delete('/ai-models/:modelKey', requireAuth, async (req, res) => {
  try {
    const { modelKey } = req.params;
    await deleteModelDefinition(modelKey);
    return res.json({ success: true, message: '模型删除成功' });
  } catch (error) {
    Logger.error('删除模型失败:', error);
    return res.status(500).json({ success: false, error: error.message });
  }
});

// 获取模型关联的供应商列表
router.get('/ai-models/:modelKey/providers', requireAuth, async (req, res) => {
  try {
    const { modelKey } = req.params;
    const providers = await getModelProviders(modelKey);
    return res.json({ success: true, providers });
  } catch (error) {
    Logger.error('获取模型供应商列表失败:', error);
    return res.status(500).json({ success: false, error: error.message });
  }
});

// 添加模型-供应商关联
router.post('/ai-models/:modelKey/providers', requireAuth, async (req, res) => {
  try {
    const { modelKey } = req.params;
    const { providerKey, providerType, priority, extraConfig } = req.body;

    if (!providerKey || !providerType) {
      return res.status(400).json({ success: false, error: '缺少必要参数' });
    }

    await addModelProvider(modelKey, providerKey, providerType, priority, extraConfig);
    return res.json({ success: true, message: '供应商关联成功' });
  } catch (error) {
    Logger.error('添加模型-供应商关联失败:', error);
    return res.status(500).json({ success: false, error: error.message });
  }
});

// 更新模型-供应商关联
router.put('/ai-models/:modelKey/providers/:providerKey', requireAuth, async (req, res) => {
  try {
    const { modelKey, providerKey } = req.params;
    const { priority, enabled, extraConfig } = req.body;

    await updateModelProvider(modelKey, providerKey, { priority, enabled, extraConfig });
    return res.json({ success: true, message: '供应商关联更新成功' });
  } catch (error) {
    Logger.error('更新模型-供应商关联失败:', error);
    return res.status(500).json({ success: false, error: error.message });
  }
});

// 删除模型-供应商关联
router.delete('/ai-models/:modelKey/providers/:providerKey', requireAuth, async (req, res) => {
  try {
    const { modelKey, providerKey } = req.params;
    await removeModelProvider(modelKey, providerKey);
    return res.json({ success: true, message: '供应商关联删除成功' });
  } catch (error) {
    Logger.error('删除模型-供应商关联失败:', error);
    return res.status(500).json({ success: false, error: error.message });
  }
});

// ============================================
// TTS 语音合成（火山引擎豆包）
// 文档：https://www.volcengine.com/docs/6561/1257584
// ============================================
router.post('/tts/synthesize', requireAuth, async (req, res) => {
  try {
    const { text, voice_type, encoding = 'mp3', speed_ratio = 1.0, provider_key } = req.body;
    if (!text || typeof text !== 'string' || !text.trim()) {
      return res.status(400).json({ success: false, error: 'text 不能为空' });
    }
    const textTrimmed = text.trim().slice(0, 1024);
    const config = await getTtsProviderConfig(provider_key || null);
    if (!config) {
      return res.status(503).json({ success: false, error: '未配置 TTS 服务，请先运行 scripts/setup-volcengine-doubao-tts.js 或执行 sql/add_tts_provider_config.sql' });
    }
    const url = config.baseUrl || 'https://openspeech.bytedance.com/api/v1/tts';
    const reqid = `tts_${Date.now()}_${Math.random().toString(36).slice(2, 12)}`;
    const body = {
      app: { appid: config.appId, token: config.accessToken, cluster: config.cluster || 'volcano_tts' },
      user: { uid: req.user?.id ? String(req.user.id) : 'web' },
      audio: {
        voice_type: voice_type || config.defaultVoiceType,
        encoding: encoding,
        speed_ratio: Number(speed_ratio) || 1.0
      },
      request: { reqid, text: textTrimmed, operation: 'query' }
    };
    const ttsRes = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer;${config.accessToken}`
      },
      body: JSON.stringify(body)
    });
    const result = await ttsRes.json().catch(() => ({}));
    if (result.code !== 3000) {
      const errMsg = result.message || result.msg || (typeof result.error === 'string' ? result.error : null)
        || (ttsRes.statusText && ttsRes.status !== 200 ? `上游服务 ${ttsRes.status} ${ttsRes.statusText}` : null)
        || `TTS 服务返回 ${result.code != null ? result.code : ttsRes.status}`;
      Logger.warn('TTS 请求失败:', { code: result.code, message: errMsg, status: ttsRes.status });
      return res.status(502).json({
        success: false,
        error: errMsg,
        code: result.code
      });
    }
    if (!result.data) {
      Logger.warn('TTS 未返回音频数据', { code: result.code });
      return res.status(502).json({ success: false, error: 'TTS 未返回音频数据，请检查火山引擎控制台或 token 是否有效' });
    }
    const audioBase64 = result.data;
    const audioBuffer = Buffer.from(audioBase64, 'base64');
    const contentType = encoding === 'mp3' ? 'audio/mpeg' : encoding === 'wav' ? 'audio/wav' : encoding === 'pcm' ? 'audio/pcm' : 'audio/mpeg';
    res.setHeader('Content-Type', contentType);
    res.setHeader('Content-Length', audioBuffer.length);
    res.send(audioBuffer);
  } catch (error) {
    Logger.error('TTS 合成失败:', error);
    return res.status(500).json({ success: false, error: error.message || '语音合成失败' });
  }
});

// ============================================
// AI功能配置API
// ============================================

// 获取所有功能配置
router.get('/ai-functions', requireAuth, async (req, res) => {
  try {
    const functions = await getAllFunctionConfigs();
    return res.json({ success: true, functions });
  } catch (error) {
    Logger.error('获取功能配置列表失败:', error);
    return res.status(500).json({ success: false, error: error.message });
  }
});

// 获取单个功能配置
router.get('/ai-functions/:functionKey', requireAuth, async (req, res) => {
  try {
    const { functionKey } = req.params;
    const functionConfig = await getFunctionConfig(functionKey);
    if (!functionConfig) {
      return res.status(404).json({ success: false, error: '功能不存在' });
    }

    // 获取功能关联的模型列表
    const models = await getFunctionModels(functionKey);

    return res.json({ success: true, function: functionConfig, models });
  } catch (error) {
    Logger.error('获取功能详情失败:', error);
    return res.status(500).json({ success: false, error: error.message });
  }
});

// 获取功能关联的模型列表
router.get('/ai-functions/:functionKey/models', requireAuth, async (req, res) => {
  try {
    const { functionKey } = req.params;
    const models = await getFunctionModels(functionKey);
    return res.json({ success: true, models });
  } catch (error) {
    Logger.error('获取功能模型列表失败:', error);
    return res.status(500).json({ success: false, error: error.message });
  }
});

// 添加功能-模型关联
router.post('/ai-functions/:functionKey/models', requireAuth, async (req, res) => {
  try {
    const { functionKey } = req.params;
    const { modelKey, priority, weight, extraConfig } = req.body;

    if (!modelKey) {
      return res.status(400).json({ success: false, error: '缺少必要参数' });
    }

    await addFunctionModel(functionKey, modelKey, priority, weight, extraConfig);
    return res.json({ success: true, message: '模型关联成功' });
  } catch (error) {
    Logger.error('添加功能-模型关联失败:', error);
    return res.status(500).json({ success: false, error: error.message });
  }
});

// 更新功能-模型关联
router.put('/ai-functions/:functionKey/models/:modelKey', requireAuth, async (req, res) => {
  try {
    const { functionKey, modelKey } = req.params;
    const { priority, enabled, weight, extraConfig } = req.body;

    await updateFunctionModel(functionKey, modelKey, { priority, enabled, weight, extraConfig });
    return res.json({ success: true, message: '模型关联更新成功' });
  } catch (error) {
    Logger.error('更新功能-模型关联失败:', error);
    return res.status(500).json({ success: false, error: error.message });
  }
});

// 删除功能-模型关联
router.delete('/ai-functions/:functionKey/models/:modelKey', requireAuth, async (req, res) => {
  try {
    const { functionKey, modelKey } = req.params;
    await removeFunctionModel(functionKey, modelKey);
    return res.json({ success: true, message: '模型关联删除成功' });
  } catch (error) {
    Logger.error('删除功能-模型关联失败:', error);
    return res.status(500).json({ success: false, error: error.message });
  }
});

// ============================================
// 智能体模板管理API
// ============================================

const {
  getAllTemplates: getAllAgentTemplates,
  getTemplatesByCategory: getAgentTemplatesByCategory,
  getTemplateByKey: getAgentTemplateByKey,
  getTemplateById: getAgentTemplateById,
  createTemplate: createAgentTemplate,
  updateTemplate: updateAgentTemplate,
  deleteTemplate: deleteAgentTemplate,
  createAgentFromTemplate
} = require('../models/ai-agent-templates');

// 获取所有模板
router.get('/ai-agent-templates', requireAuth, async (req, res) => {
  try {
    const { category, enabled } = req.query;
    let templates;
    
    if (category) {
      templates = await getAgentTemplatesByCategory(category, enabled === 'true');
    } else {
      templates = await getAllAgentTemplates(enabled === 'true');
    }
    
    res.json({
      success: true,
      templates: templates.map(t => ({
        ...t,
        tools_config: t.tools_config ? JSON.parse(t.tools_config) : [],
        knowledge_base_categories: t.knowledge_base_categories ? JSON.parse(t.knowledge_base_categories) : [],
        default_tags: t.default_tags ? JSON.parse(t.default_tags) : [],
        metadata: t.metadata ? JSON.parse(t.metadata) : {},
        variables: t.variables ? JSON.parse(t.variables) : {}
      }))
    });
  } catch (error) {
    Logger.error('获取模板列表失败:', error);
    res.status(500).json({
      success: false,
      error: '获取模板列表失败'
    });
  }
});

// 获取单个模板
router.get('/ai-agent-templates/:templateId', requireAuth, async (req, res) => {
  try {
    const { templateId } = req.params;
    const template = await getAgentTemplateById(templateId);
    
    if (!template) {
      return res.status(404).json({
        success: false,
        error: '模板不存在'
      });
    }
    
    res.json({
      success: true,
      template: {
        ...template,
        tools_config: template.tools_config ? JSON.parse(template.tools_config) : [],
        knowledge_base_categories: template.knowledge_base_categories ? JSON.parse(template.knowledge_base_categories) : [],
        default_tags: template.default_tags ? JSON.parse(template.default_tags) : [],
        metadata: template.metadata ? JSON.parse(template.metadata) : {},
        variables: template.variables ? JSON.parse(template.variables) : {}
      }
    });
  } catch (error) {
    Logger.error('获取模板失败:', error);
    res.status(500).json({
      success: false,
      error: '获取模板失败'
    });
  }
});

// 创建模板
router.post('/ai-agent-templates', requireAuth, requireAdmin, async (req, res) => {
  try {
    const userId = req.user.id;
    const templateId = await createAgentTemplate(req.body, userId);
    
    res.json({
      success: true,
      templateId,
      message: '模板创建成功'
    });
  } catch (error) {
    Logger.error('创建模板失败:', error);
    res.status(500).json({
      success: false,
      error: error.message || '创建模板失败'
    });
  }
});

// 更新模板
router.put('/ai-agent-templates/:templateId', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { templateId } = req.params;
    const userId = req.user.id;
    const updated = await updateAgentTemplate(templateId, req.body, userId);
    
    if (!updated) {
      return res.status(404).json({
        success: false,
        error: '模板不存在或无需更新'
      });
    }
    
    res.json({
      success: true,
      message: '模板更新成功'
    });
  } catch (error) {
    Logger.error('更新模板失败:', error);
    res.status(500).json({
      success: false,
      error: error.message || '更新模板失败'
    });
  }
});

// 删除模板
router.delete('/ai-agent-templates/:templateId', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { templateId } = req.params;
    const userId = req.user.id;
    const deleted = await deleteAgentTemplate(templateId, userId);
    
    if (!deleted) {
      return res.status(404).json({
        success: false,
        error: '模板不存在'
      });
    }
    
    res.json({
      success: true,
      message: '模板删除成功'
    });
  } catch (error) {
    Logger.error('删除模板失败:', error);
    res.status(500).json({
      success: false,
      error: error.message || '删除模板失败'
    });
  }
});

// 基于模板创建智能体
router.post('/ai-agent-templates/:templateId/create-agent', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { templateId } = req.params;
    const userId = req.user.id;
    const agentId = await createAgentFromTemplate(parseInt(templateId), req.body, userId);
    
    res.json({
      success: true,
      agentId,
      message: '智能体创建成功'
    });
  } catch (error) {
    Logger.error('基于模板创建智能体失败:', error);
    res.status(500).json({
      success: false,
      error: error.message || '创建智能体失败'
    });
  }
});

// ============================================
// 虚拟人行为管理API
// ============================================

const {
  getAgentBehaviorRules,
  addBehaviorRule,
  updateBehaviorRule,
  deleteBehaviorRule,
  getAgentInteractionModes,
  addInteractionMode,
  updateInteractionMode,
  deleteInteractionMode,
  getAgentBehaviorStats
} = require('../models/ai-agent-behaviors');

// 获取智能体的行为规则
router.get('/ai-agents/:agentId/behavior-rules', requireAuth, async (req, res) => {
  try {
    const { agentId } = req.params;
    const { enabled } = req.query;
    const rules = await getAgentBehaviorRules(parseInt(agentId), enabled === 'true');
    res.json({ success: true, rules });
  } catch (error) {
    Logger.error('获取行为规则失败:', error);
    res.status(500).json({ success: false, error: '获取行为规则失败' });
  }
});

// 添加行为规则
router.post('/ai-agents/:agentId/behavior-rules', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { agentId } = req.params;
    const userId = req.user.id;
    const ruleId = await addBehaviorRule(parseInt(agentId), req.body, userId);
    res.json({ success: true, ruleId, message: '行为规则添加成功' });
  } catch (error) {
    Logger.error('添加行为规则失败:', error);
    res.status(500).json({ success: false, error: error.message || '添加行为规则失败' });
  }
});

// 更新行为规则
router.put('/ai-agents/:agentId/behavior-rules/:ruleId', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { ruleId } = req.params;
    const userId = req.user.id;
    const updated = await updateBehaviorRule(parseInt(ruleId), req.body, userId);
    if (!updated) {
      return res.status(404).json({ success: false, error: '规则不存在或无需更新' });
    }
    res.json({ success: true, message: '行为规则更新成功' });
  } catch (error) {
    Logger.error('更新行为规则失败:', error);
    res.status(500).json({ success: false, error: error.message || '更新行为规则失败' });
  }
});

// 删除行为规则
router.delete('/ai-agents/:agentId/behavior-rules/:ruleId', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { ruleId } = req.params;
    const userId = req.user.id;
    const deleted = await deleteBehaviorRule(parseInt(ruleId), userId);
    if (!deleted) {
      return res.status(404).json({ success: false, error: '规则不存在' });
    }
    res.json({ success: true, message: '行为规则删除成功' });
  } catch (error) {
    Logger.error('删除行为规则失败:', error);
    res.status(500).json({ success: false, error: error.message || '删除行为规则失败' });
  }
});

// 获取智能体的交互模式
router.get('/ai-agents/:agentId/interaction-modes', requireAuth, async (req, res) => {
  try {
    const { agentId } = req.params;
    const { enabled } = req.query;
    const modes = await getAgentInteractionModes(parseInt(agentId), enabled === 'true');
    res.json({ success: true, modes });
  } catch (error) {
    Logger.error('获取交互模式失败:', error);
    res.status(500).json({ success: false, error: '获取交互模式失败' });
  }
});

// 添加交互模式
router.post('/ai-agents/:agentId/interaction-modes', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { agentId } = req.params;
    const userId = req.user.id;
    const modeId = await addInteractionMode(parseInt(agentId), req.body, userId);
    res.json({ success: true, modeId, message: '交互模式添加成功' });
  } catch (error) {
    Logger.error('添加交互模式失败:', error);
    res.status(500).json({ success: false, error: error.message || '添加交互模式失败' });
  }
});

// 更新交互模式
router.put('/ai-agents/:agentId/interaction-modes/:modeId', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { modeId } = req.params;
    const userId = req.user.id;
    const updated = await updateInteractionMode(parseInt(modeId), req.body, userId);
    if (!updated) {
      return res.status(404).json({ success: false, error: '模式不存在或无需更新' });
    }
    res.json({ success: true, message: '交互模式更新成功' });
  } catch (error) {
    Logger.error('更新交互模式失败:', error);
    res.status(500).json({ success: false, error: error.message || '更新交互模式失败' });
  }
});

// 删除交互模式
router.delete('/ai-agents/:agentId/interaction-modes/:modeId', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { modeId } = req.params;
    const userId = req.user.id;
    const deleted = await deleteInteractionMode(parseInt(modeId), userId);
    if (!deleted) {
      return res.status(404).json({ success: false, error: '模式不存在' });
    }
    res.json({ success: true, message: '交互模式删除成功' });
  } catch (error) {
    Logger.error('删除交互模式失败:', error);
    res.status(500).json({ success: false, error: error.message || '删除交互模式失败' });
  }
});

// 获取智能体行为统计
router.get('/ai-agents/:agentId/behavior-stats', requireAuth, async (req, res) => {
  try {
    const { agentId } = req.params;
    const { startDate, endDate } = req.query;
    const stats = await getAgentBehaviorStats(parseInt(agentId), startDate || null, endDate || null);
    res.json({ success: true, stats });
  } catch (error) {
    Logger.error('获取行为统计失败:', error);
    res.status(500).json({ success: false, error: '获取行为统计失败' });
  }
});


// ==================== AI智能体多级地区管理 ====================

const {
  getAllContinents,
  getAllCountries,
  getCountriesByContinent,
  getCitiesByCountry,
  getRegionsByCity,
  getDistrictsByRegion,
  getAgentLocation,
  setAgentLocation,
  deleteAgentLocation
} = require('../models/ai-agent-location');

// 获取所有大洲
router.get('/ai-agent-continents', requireAuth, requireAdmin, async (req, res) => {
  try {
    const continents = await getAllContinents();
    res.json({ success: true, continents });
  } catch (error) {
    Logger.error('获取大洲列表失败:', error);
    res.status(500).json({ success: false, error: '获取大洲列表失败' });
  }
});

// 获取所有国家
router.get('/ai-agent-countries', requireAuth, requireAdmin, async (req, res) => {
  try {
    const countries = await getAllCountries();
    res.json({ success: true, countries });
  } catch (error) {
    Logger.error('获取国家列表失败:', error);
    res.status(500).json({ success: false, error: '获取国家列表失败' });
  }
});

// 根据大洲获取国家列表
router.get('/ai-agent-countries/by-continent', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { continentId } = req.query;
    if (!continentId) {
      return res.status(400).json({ success: false, error: '缺少大洲ID参数' });
    }
    const countries = await getCountriesByContinent(parseInt(continentId));
    res.json({ success: true, countries });
  } catch (error) {
    Logger.error('获取国家列表失败:', error);
    res.status(500).json({ success: false, error: '获取国家列表失败' });
  }
});

// 根据国家获取城市列表
router.get('/ai-agent-cities/by-country', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { countryId } = req.query;
    if (!countryId) {
      return res.status(400).json({ success: false, error: '缺少国家ID参数' });
    }
    const cities = await getCitiesByCountry(parseInt(countryId));
    res.json({ success: true, cities });
  } catch (error) {
    Logger.error('获取城市列表失败:', error);
    res.status(500).json({ success: false, error: '获取城市列表失败' });
  }
});

// 根据城市获取地方/市列表（智能体地区系统）
router.get('/ai-agent-regions/by-city', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { cityId } = req.query;
    if (!cityId) {
      return res.status(400).json({ success: false, error: '缺少城市ID参数' });
    }
    const regions = await getRegionsByCity(parseInt(cityId));
    res.json({ success: true, regions });
  } catch (error) {
    Logger.error('获取地方列表失败:', error);
    res.status(500).json({ success: false, error: '获取地方列表失败' });
  }
});

// 根据地方/市获取区县列表（智能体地区系统 - 中国地域：省→市→区县）
router.get('/ai-agent-districts/by-region', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { regionId } = req.query;
    if (!regionId) {
      return res.status(400).json({ success: false, error: '缺少地方ID参数' });
    }
    const districts = await getDistrictsByRegion(parseInt(regionId));
    res.json({ success: true, districts });
  } catch (error) {
    Logger.warn('获取区县列表失败（可能未创建ai_agent_districts表）:', error.message);
    // 表不存在时返回空列表，不影响前端
    res.json({ success: true, districts: [] });
  }
});

// 根据城市获取区县列表（用户管理系统 - 使用cities表）
router.get('/cities/districts/by-city', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { cityId } = req.query;
    if (!cityId) {
      return res.status(400).json({ success: false, error: '缺少城市ID参数' });
    }
    
    const pool = require('../models/db').getPool();
    
    // 首先检查parent_id字段是否存在
    let hasParentId = false;
    try {
      const [columns] = await pool.execute(`
        SELECT COLUMN_NAME 
        FROM INFORMATION_SCHEMA.COLUMNS 
        WHERE TABLE_SCHEMA = DATABASE() 
          AND TABLE_NAME = 'cities' 
          AND COLUMN_NAME = 'parent_id'
      `);
      hasParentId = columns.length > 0;
    } catch (error) {
      Logger.warn('检查parent_id字段失败:', error);
    }
    
    let districts = [];
    
    if (hasParentId) {
      // 如果parent_id字段存在，使用parent_id查询
      const [result] = await pool.execute(
        'SELECT id, code, name, province FROM cities WHERE parent_id = ? AND status = 1 ORDER BY name',
        [parseInt(cityId)]
      );
      districts = result;
    } else {
      // 如果parent_id字段不存在，尝试通过其他方式查询
      // 方案1：通过城市名称匹配（适用于某些数据导入方式）
      // 先获取城市信息
      const [cityInfo] = await pool.execute(
        'SELECT name, province FROM cities WHERE id = ?',
        [parseInt(cityId)]
      );
      
      if (cityInfo.length > 0) {
        const cityName = cityInfo[0].name;
        const province = cityInfo[0].province;
        
        // 查询可能是区县的记录（名称包含"区"或"县"，且省份相同）
        // 注意：这是一个临时方案，建议添加parent_id字段
        const [result] = await pool.execute(
          `SELECT id, code, name, province 
           FROM cities 
           WHERE province = ? 
             AND name LIKE ? 
             AND id != ?
             AND status = 1
           ORDER BY name`,
          [province, `%${cityName}%`, parseInt(cityId)]
        );
        districts = result;
      }
      
      // 如果仍然没有数据，返回空数组
      // 建议：执行 sql/add_parent_id_to_cities.sql 添加parent_id字段并导入区县数据
    }
    
    res.json({ success: true, districts });
  } catch (error) {
    Logger.error('获取区县列表失败:', error);
    res.status(500).json({ success: false, error: '获取区县列表失败: ' + error.message });
  }
});

// 获取智能体的地区信息（表不存在时返回 null，不报 500）
router.get('/ai-agents/:agentId/location', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { agentId } = req.params;
    const agentIdNum = parseInt(agentId);
    if (isNaN(agentIdNum)) {
      return res.status(400).json({ success: false, error: '智能体ID无效' });
    }
    const location = await getAgentLocation(agentIdNum);
    return res.status(200).json({ success: true, location: location || null });
  } catch (error) {
    try {
      Logger.warn('获取智能体地区信息失败（可能未执行 sql/add_agent_location_system.sql）:', error.message);
    } catch (_) { /* ignore logger error */ }
    return res.status(200).json({ success: true, location: null });
  }
});

// 设置智能体的地区信息
router.put('/ai-agents/:agentId/location', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { agentId } = req.params;
    const locationData = req.body;
    await setAgentLocation(parseInt(agentId), locationData);
    res.json({ success: true, message: '地区信息设置成功' });
  } catch (error) {
    Logger.error('设置智能体地区信息失败:', error);
    const isTableMissing = error.code === 'ER_NO_SUCH_TABLE' || (error.message && error.message.includes('ai_agent_location_mapping'));
    const message = isTableMissing
      ? '地区表未初始化，请在项目根目录执行: node scripts/init-agent-location-tables.js（需先配置 .env.local 数据库）'
      : (error.message || '设置智能体地区信息失败');
    res.status(500).json({
      success: false,
      error: message,
      code: error.code
    });
  }
});

// 删除智能体的地区信息
router.delete('/ai-agents/:agentId/location', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { agentId } = req.params;
    await deleteAgentLocation(parseInt(agentId));
    res.json({ success: true, message: '地区信息删除成功' });
  } catch (error) {
    Logger.error('删除智能体地区信息失败:', error);
    res.status(500).json({ success: false, error: '删除智能体地区信息失败' });
  }
});

// ==================== 智能体广场发布配置 ====================

const {
  getAgentPlazaConfig,
  upsertAgentPlazaConfig,
  createPost: createPlazaPost
} = require('../models/plaza');

// 获取智能体广场发布配置
router.get('/ai-agents/:agentId/plaza-config', requireAuth, requireAdmin, async (req, res) => {
  try {
    const agentId = parseInt(req.params.agentId);
    if (isNaN(agentId)) {
      return res.status(400).json({ success: false, error: '智能体ID无效' });
    }
    const config = await getAgentPlazaConfig(agentId);
    const data = config ? {
      canPublish: !!config.can_publish,
      autoPublishEnabled: !!config.auto_publish_enabled,
      cronExpression: config.cron_expression || '',
      contentSource: config.content_source || 'manual_pool',
      contentConfig: (() => {
        try {
          return typeof config.content_config === 'string' ? JSON.parse(config.content_config || '{}') : (config.content_config || {});
        } catch (e) { return {}; }
      })(),
      lastAutoPublishAt: config.last_auto_publish_at
    } : null;
    res.json({ success: true, config: data });
  } catch (error) {
    Logger.error('获取智能体广场配置失败:', error);
    res.status(500).json({ success: false, error: error.message || '获取配置失败' });
  }
});

// 保存智能体广场发布配置
router.put('/ai-agents/:agentId/plaza-config', requireAuth, requireAdmin, async (req, res) => {
  try {
    const agentId = parseInt(req.params.agentId);
    if (isNaN(agentId)) {
      return res.status(400).json({ success: false, error: '智能体ID无效' });
    }
    const { canPublish, autoPublishEnabled, cronExpression, contentSource, contentConfig } = req.body;
    await upsertAgentPlazaConfig(agentId, {
      canPublish: canPublish !== false,
      autoPublishEnabled: !!autoPublishEnabled,
      cronExpression: (cronExpression || '').trim() || null,
      contentSource: contentSource || 'manual_pool',
      contentConfig: contentConfig || {}
    });
    res.json({ success: true, message: '保存成功' });
  } catch (error) {
    Logger.error('保存智能体广场配置失败:', error);
    res.status(500).json({ success: false, error: error.message || '保存失败' });
  }
});

// 测试发布（立即以该智能体身份发布一条笔记）
router.post('/ai-agents/:agentId/plaza-config/test-publish', requireAuth, requireAdmin, async (req, res) => {
  try {
    const agentId = parseInt(req.params.agentId);
    const { getAgentById } = require('../models/ai-agents');
    const agent = await getAgentById(agentId);
    if (!agent || !agent.enabled) {
      return res.status(404).json({ success: false, error: '智能体不存在或已禁用' });
    }
    const { title = '测试发布', text = '这是一条测试动态～' } = req.body;
    const postId = await createPlazaPost({
      userId: `agent_${agentId}`,
      userName: agent.agent_name || '智能体',
      userAvatar: agent.avatar_url || null,
      title: String(title).substring(0, 200),
      text: String(text).substring(0, 2000),
      location: '',
      privacy: 'public',
      category: 'recommend',
      media: [],
      source: 'admin',
      agentId
    });
    res.json({ success: true, postId, message: '发布成功' });
  } catch (error) {
    Logger.error('测试发布失败:', error);
    res.status(500).json({ success: false, error: error.message || '发布失败' });
  }
});

// ==================== AI智能体标签管理 ====================

const {
  getAllTagCategories,
  getTagsByCategory,
  getAllTagsGrouped,
  getAgentTags,
  addAgentTag,
  addAgentTags,
  removeAgentTag,
  updateAgentTags,
  getAgentsByTags,
  getAgentsByCategoryTags,
  ensureTags
} = require('../models/ai-agent-tags');
const { UNIFIED_INTERESTS } = require('../config/interests');

// 获取所有标签分类
router.get('/ai-agent-tag-categories', requireAuth, requireAdmin, async (req, res) => {
  try {
    const categories = await getAllTagCategories();
    res.json({ success: true, categories });
  } catch (error) {
    Logger.error('获取标签分类失败:', error);
    res.status(500).json({ success: false, error: error.message || '获取标签分类失败' });
  }
});

// 根据分类获取标签列表
router.get('/ai-agent-tags', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { category } = req.query;
    if (category) {
      const tags = await getTagsByCategory(category);
      res.json({ success: true, tags });
    } else {
      // 返回所有标签（按分类分组）
      const groupedTags = await getAllTagsGrouped();
      res.json({ success: true, groupedTags });
    }
  } catch (error) {
    Logger.error('获取标签列表失败:', error);
    res.status(500).json({ success: false, error: error.message || '获取标签列表失败' });
  }
});

// 获取所有标签（按分类分组）
router.get('/ai-agent-tags/grouped', requireAuth, requireAdmin, async (req, res) => {
  try {
    const groupedTags = await getAllTagsGrouped();
    res.json({ success: true, groupedTags });
  } catch (error) {
    Logger.error('获取分组标签列表失败:', error);
    res.status(500).json({ success: false, error: error.message || '获取分组标签列表失败' });
  }
});

// 确保标签存在（不存在则创建）
router.post('/ai-agent-tags/ensure', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { tags } = req.body;
    if (!Array.isArray(tags)) {
      return res.status(400).json({ success: false, error: 'tags必须是数组' });
    }
    const result = await ensureTags(tags);
    res.json({ success: true, tagIds: result.tagIds, tags: result.tags });
  } catch (error) {
    Logger.error('确保标签失败:', error);
    res.status(500).json({ success: false, error: error.message || '确保标签失败' });
  }
});

// 同步统一爱好到智能体爱好标签（与广场频道、用户爱好一致）
router.post('/ai-agent-tags/ensure-interests', requireAuth, requireAdmin, async (req, res) => {
  try {
    const tags = (UNIFIED_INTERESTS || []).map((item) => ({
      categoryKey: 'hobby',
      tagKey: item.id,
      tagName: item.name,
      categoryName: '爱好',
      categoryType: 'multiple'
    }));
    const result = await ensureTags(tags);
    res.json({
      success: true,
      message: '已同步统一爱好列表到智能体爱好标签',
      tagIds: result.tagIds,
      count: (result.tags || []).length
    });
  } catch (error) {
    Logger.error('同步爱好标签失败:', error);
    res.status(500).json({ success: false, error: error.message || '同步爱好标签失败' });
  }
});

// 获取智能体的标签
router.get('/ai-agents/:agentId/tags', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { agentId } = req.params;
    const tags = await getAgentTags(parseInt(agentId));
    res.json({ success: true, tags });
  } catch (error) {
    Logger.error('获取智能体标签失败:', error);
    res.status(500).json({ success: false, error: error.message || '获取智能体标签失败' });
  }
});

// 更新智能体的标签
router.put('/ai-agents/:agentId/tags', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { agentId } = req.params;
    const { tagIds } = req.body;
    await updateAgentTags(parseInt(agentId), tagIds || []);
    res.json({ success: true, message: '标签更新成功' });
  } catch (error) {
    Logger.error('更新智能体标签失败:', error);
    res.status(500).json({ success: false, error: error.message || '更新智能体标签失败' });
  }
});

// 上传智能体自我照片
router.post('/ai-agents/upload-self-photo', requireAuth, requireAdmin, upload.single('photo'), moderateContent, async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ success: false, error: '请选择要上传的图片' });
    }

    // 检查文件类型
    const allowedTypes = ['image/jpeg', 'image/jpg', 'image/png', 'image/webp', 'image/gif'];
    if (!allowedTypes.includes(req.file.mimetype)) {
      return res.status(400).json({ success: false, error: '只支持图片格式（JPG、PNG、WEBP、GIF）' });
    }

    // 检查文件大小（最大10MB）
    const maxSize = 10 * 1024 * 1024; // 10MB
    if (req.file.size > maxSize) {
      return res.status(400).json({ success: false, error: '图片大小不能超过10MB' });
    }

    // 清理文件名
    const safeName = sanitizeFilename(path.basename(req.file.originalname));
    const fileExt = path.extname(safeName).toLowerCase() || '.jpg';
    const timestamp = Date.now();
    const ossKey = `ai-agents/self-photos/${timestamp}-${safeName}`;

    // 确定MIME类型
    let mimeType = req.file.mimetype;
    if (!mimeType || mimeType === 'application/octet-stream') {
      if (fileExt === '.png') mimeType = 'image/png';
      else if (fileExt === '.jpg' || fileExt === '.jpeg') mimeType = 'image/jpeg';
      else if (fileExt === '.webp') mimeType = 'image/webp';
      else if (fileExt === '.gif') mimeType = 'image/gif';
      else mimeType = 'image/jpeg'; // 默认
    }

    // 上传到MinIO
    await minioService.uploadToPath(ossKey, req.file.buffer, mimeType);
    Logger.info('智能体自我照片上传成功', { ossKey, size: req.file.size, mimeType });

    // 生成永久URL（使用长期presigned URL - 7天有效期）
    // 智能体头像和自我照片需要长期显示，使用较长的有效期
    let imageUrl;
    try {
      // 使用7天有效期的presigned URL
      imageUrl = await minioService.presignedGet(ossKey, 7 * 24 * 3600); // 7天
      Logger.info('生成长期presigned URL成功', { ossKey, expiry: '7天' });
    } catch (urlError) {
      Logger.warn('生成presigned URL失败，使用ossKey', { ossKey, error: urlError.message });
      imageUrl = ossKey; // 如果生成失败，返回ossKey
    }

    res.json({
      success: true,
      message: '图片上传成功',
      imageUrl: imageUrl,
      ossKey: ossKey
    });
  } catch (error) {
    Logger.error('上传智能体自我照片失败', { error: error.message, stack: error.stack });
    res.status(500).json({ success: false, error: error.message || '上传失败' });
  }
});

// ==================== 隐私审计日志管理 ====================

/**
 * 获取隐私审计日志（管理员）
 * GET /api/admin/privacy-audit-logs
 */
router.get('/privacy-audit-logs', requireAuth, requireAdmin, async (req, res) => {
  try {
    const page = parseInt(req.query.page) || 1;
    const pageSize = parseInt(req.query.pageSize) || 50;
    const userId = req.query.userId ? parseInt(req.query.userId) : null;
    const accessType = req.query.accessType || null;

    const { getPool } = require('../models/db');
    const pool = getPool();
    const offset = (page - 1) * pageSize;

    let query = 'SELECT * FROM privacy_audit_logs WHERE 1=1';
    const params = [];

    if (userId) {
      query += ' AND user_id = ?';
      params.push(userId);
    }

    if (accessType) {
      query += ' AND access_type = ?';
      params.push(accessType);
    }

    // 获取总数
    const countQuery = query.replace('SELECT *', 'SELECT COUNT(*) as total');
    const [countRows] = await pool.execute(countQuery, params);
    const total = countRows[0].total;

    // 获取日志列表
    query += ' ORDER BY created_at DESC LIMIT ? OFFSET ?';
    params.push(pageSize, offset);

    const [rows] = await pool.execute(query, params);

    // 解析JSON数据
    const logs = rows.map(row => ({
      ...row,
      accessed_data: row.accessed_data ? JSON.parse(row.accessed_data) : null
    }));

    res.json({
      success: true,
      logs,
      total,
      page,
      pageSize
    });
  } catch (error) {
    Logger.error('Get privacy audit logs error', { error: error.message });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '获取审计日志失败: ' + error.message));
  }
});

/**
 * 生成隐私审计报告（管理员）
 * GET /api/admin/privacy-audit-report
 */
router.get('/privacy-audit-report', requireAuth, requireAdmin, async (req, res) => {
  try {
    const startDate = req.query.startDate ? new Date(req.query.startDate) : null;
    const endDate = req.query.endDate ? new Date(req.query.endDate) : null;

    const { generateAuditReport } = require('../models/privacy-audit-log');
    const report = await generateAuditReport(startDate, endDate);

    res.json({
      success: true,
      report
    });
  } catch (error) {
    Logger.error('Generate audit report error', { error: error.message });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '生成审计报告失败: ' + error.message));
  }
});

// ===== AI策略管理接口（管理员）=====
const { 
  getUserStrategyList, 
  getUserStrategyDetail, 
  setUserAIStrategy, 
  clearManualStrategy 
} = require('../models/user-ai-strategy');

// 获取用户AI策略列表
router.get('/ai-strategy/list', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { page = 1, pageSize = 20, strategyMode = 'all' } = req.query;
    const result = await getUserStrategyList({
      page: parseInt(page),
      pageSize: parseInt(pageSize),
      strategyMode: strategyMode === 'all' ? null : strategyMode
    });
    res.json({ success: true, data: result });
  } catch (error) {
    Logger.error('获取AI策略列表失败', { error: error.message });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '获取策略列表失败: ' + error.message));
  }
});

// 获取单个用户的策略详情
router.get('/ai-strategy/user/:userId', requireAuth, requireAdmin, async (req, res) => {
  try {
    const userId = parseInt(req.params.userId);
    if (!userId) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_PARAMS, '用户ID无效'));
    }
    const detail = await getUserStrategyDetail(userId);
    res.json({ success: true, data: detail });
  } catch (error) {
    Logger.error('获取用户策略详情失败', { error: error.message });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '获取策略详情失败: ' + error.message));
  }
});

// 设置用户AI策略（手动覆盖）
router.post('/ai-strategy/set', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { userId, strategyMode, reason = '' } = req.body;
    if (!userId || !['effect_first', 'cost_first', 'auto'].includes(strategyMode)) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_PARAMS, '参数无效'));
    }
    await setUserAIStrategy(userId, strategyMode, reason);
    res.json({ success: true, message: '策略设置成功' });
  } catch (error) {
    Logger.error('设置用户策略失败', { error: error.message });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '设置策略失败: ' + error.message));
  }
});

// 清除手动设置，恢复自动判断
router.post('/ai-strategy/clear', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { userId } = req.body;
    if (!userId) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_PARAMS, '用户ID无效'));
    }
    await clearManualStrategy(userId);
    res.json({ success: true, message: '已清除手动设置，恢复自动判断' });
  } catch (error) {
    Logger.error('清除手动设置失败', { error: error.message });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '清除设置失败: ' + error.message));
  }
});

// ==================== 用户分群管理 API ====================

// 用户分群统计
router.get('/api/admin/users/segments', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { getUserSegmentStats } = require('../services/user-segmentation');
    const stats = await getUserSegmentStats();
    res.json({ success: true, ...stats });
  } catch (error) {
    Logger.error('获取用户分群统计失败', { error: error.message });
    res.status(500).json({ success: false, error: '获取分群统计失败: ' + error.message });
  }
});

// 获取指定分群的用户列表
router.get('/api/admin/users/segments/:segment', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { getSegmentUsers, SEGMENT_DEFINITIONS } = require('../services/user-segmentation');
    const { segment } = req.params;
    const { limit = 20, offset = 0 } = req.query;

    if (!SEGMENT_DEFINITIONS[segment]) {
      return res.status(400).json({ success: false, error: '无效的分群类型' });
    }

    const result = await getSegmentUsers(segment, { 
      limit: parseInt(limit, 10), 
      offset: parseInt(offset, 10) 
    });
    res.json({ success: true, segment, ...SEGMENT_DEFINITIONS[segment], ...result });
  } catch (error) {
    Logger.error('获取分群用户列表失败', { error: error.message });
    res.status(500).json({ success: false, error: '获取分群用户失败: ' + error.message });
  }
});

// ==================== 推荐缓存管理 API ====================

// 推荐缓存统计
router.get('/api/admin/recommend/cache-stats', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { getCacheStats } = require('../services/recommend-cache');
    const stats = getCacheStats();
    res.json({ success: true, ...stats });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// 清除推荐缓存
router.post('/api/admin/recommend/clear-cache', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { clearCache } = require('../services/recommend-cache');
    const { type } = req.body; // 可选：recommendation / trending / candidates / profile
    clearCache(type || null);
    res.json({ success: true, message: type ? `已清除 ${type} 缓存` : '已清除所有推荐缓存' });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// ==================== 智能体健康检查 API ====================

// 手动触发健康检查
router.post('/api/admin/ai-agents/health-check', requireAuth, requireAdmin, async (req, res) => {
  try {
    // 异步执行，不阻塞响应
    const { runHealthCheck } = require('../scripts/daily-agent-health');
    const report = await runHealthCheck();
    res.json({ success: true, report });
  } catch (error) {
    Logger.error('健康检查失败', { error: error.message });
    res.status(500).json({ success: false, error: '健康检查失败: ' + error.message });
  }
});

// ==================== 成本预算管理 API ====================

// 获取预算设置
router.get('/api/admin/cost/budget', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { getBudget } = require('../services/cost-budget-manager');
    const budget = await getBudget();
    res.json({ success: true, budget });
  } catch (error) {
    Logger.error('获取预算设置失败', { error: error.message });
    res.status(500).json({ success: false, error: '获取预算设置失败: ' + error.message });
  }
});

// 保存预算设置
router.post('/api/admin/cost/budget', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { saveBudget } = require('../services/cost-budget-manager');
    await saveBudget(req.body);
    res.json({ success: true, message: '预算设置已保存' });
  } catch (error) {
    Logger.error('保存预算设置失败', { error: error.message });
    res.status(500).json({ success: false, error: '保存预算设置失败: ' + error.message });
  }
});

// 获取成本告警列表
router.get('/api/admin/cost/alerts', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { getAlerts, checkCostAndAlert } = require('../services/cost-budget-manager');
    // 先检查并生成新告警
    await checkCostAndAlert();
    // 获取告警列表
    const alerts = await getAlerts(parseInt(req.query.limit) || 20);
    res.json({ success: true, alerts });
  } catch (error) {
    Logger.error('获取成本告警失败', { error: error.message });
    res.status(500).json({ success: false, error: '获取告警失败: ' + error.message });
  }
});

// ==================== 对话评价 API ====================

// 提交对话评价
router.post('/api/conversation/feedback', requireAuth, async (req, res) => {
  try {
    const { submitFeedback } = require('../services/conversation-feedback');
    const result = await submitFeedback({
      userId: req.user.id,
      ...req.body
    });
    
    // 记录A/B测试事件
    if (req.body.agentId && req.body.rating) {
      try {
        const { recordTestEvent, getTests } = require('../services/ab-testing');
        const tests = await getTests({ agentId: req.body.agentId, status: 'running', limit: 1 });
        if (tests.length > 0) {
          const eventType = req.body.rating === 'positive' ? 'positive_feedback' : 'negative_feedback';
          await recordTestEvent(tests[0].id, req.user.id, eventType);
        }
      } catch (abError) {
        // A/B测试记录失败不影响主流程
        Logger.warn('记录A/B测试事件失败', { error: abError.message });
      }
    }
    
    res.json({ success: true, ...result });
  } catch (error) {
    Logger.error('提交对话评价失败', { error: error.message });
    res.status(500).json({ success: false, error: '提交评价失败: ' + error.message });
  }
});

// 获取智能体评价统计
router.get('/api/admin/ai-agents/:agentId/feedback-stats', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { getAgentFeedbackStats } = require('../services/conversation-feedback');
    const { period = 'all' } = req.query;
    const stats = await getAgentFeedbackStats(parseInt(req.params.agentId), period);
    res.json({ success: true, stats });
  } catch (error) {
    Logger.error('获取评价统计失败', { error: error.message });
    res.status(500).json({ success: false, error: '获取统计失败: ' + error.message });
  }
});

// 获取负面反馈列表
router.get('/api/admin/ai-agents/:agentId/negative-feedback', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { getNegativeFeedback } = require('../services/conversation-feedback');
    const feedback = await getNegativeFeedback(parseInt(req.params.agentId), parseInt(req.query.limit) || 50);
    res.json({ success: true, feedback });
  } catch (error) {
    Logger.error('获取负面反馈失败', { error: error.message });
    res.status(500).json({ success: false, error: '获取反馈失败: ' + error.message });
  }
});

// ==================== 对话抽样审核 API ====================

// 自动抽样对话
router.post('/api/admin/conversations/sample', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { sampleConversations } = require('../services/conversation-audit');
    const samples = await sampleConversations(req.body);
    res.json({ success: true, samples, count: samples.length });
  } catch (error) {
    Logger.error('对话抽样失败', { error: error.message });
    res.status(500).json({ success: false, error: '抽样失败: ' + error.message });
  }
});

// 获取待审核列表
router.get('/api/admin/conversations/pending-audits', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { getPendingAudits } = require('../services/conversation-audit');
    const audits = await getPendingAudits(
      req.query.agentId ? parseInt(req.query.agentId) : null,
      parseInt(req.query.limit) || 50
    );
    res.json({ success: true, audits });
  } catch (error) {
    Logger.error('获取待审核列表失败', { error: error.message });
    res.status(500).json({ success: false, error: '获取列表失败: ' + error.message });
  }
});

// 审核对话
router.post('/api/admin/conversations/:auditId/review', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { reviewConversation } = require('../services/conversation-audit');
    await reviewConversation(parseInt(req.params.auditId), {
      reviewerId: req.user.id,
      ...req.body
    });
    res.json({ success: true, message: '审核完成' });
  } catch (error) {
    Logger.error('审核对话失败', { error: error.message });
    res.status(500).json({ success: false, error: '审核失败: ' + error.message });
  }
});

// 获取审核统计
router.get('/api/admin/conversations/audit-stats', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { getAuditStats } = require('../services/conversation-audit');
    const stats = await getAuditStats(req.query.agentId ? parseInt(req.query.agentId) : null);
    res.json({ success: true, stats });
  } catch (error) {
    Logger.error('获取审核统计失败', { error: error.message });
    res.status(500).json({ success: false, error: '获取统计失败: ' + error.message });
  }
});

// ==================== Prompt相似度检测 API ====================

// 计算两个智能体的Prompt相似度
router.post('/api/admin/prompt-similarity/calculate', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { calculateSimilarity } = require('../services/prompt-similarity');
    const { agentId1, agentId2 } = req.body;
    const result = await calculateSimilarity(agentId1, agentId2);
    res.json({ success: true, ...result });
  } catch (error) {
    Logger.error('计算相似度失败', { error: error.message });
    res.status(500).json({ success: false, error: '计算失败: ' + error.message });
  }
});

// 批量计算相似度
router.post('/api/admin/prompt-similarity/batch', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { batchCalculateSimilarity } = require('../services/prompt-similarity');
    const { threshold = 0.8 } = req.body;
    const similarPairs = await batchCalculateSimilarity(threshold);
    res.json({ success: true, similarPairs, count: similarPairs.length });
  } catch (error) {
    Logger.error('批量计算相似度失败', { error: error.message });
    res.status(500).json({ success: false, error: '批量计算失败: ' + error.message });
  }
});

// 获取相似智能体列表
router.get('/api/admin/ai-agents/:agentId/similar', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { getSimilarAgents } = require('../services/prompt-similarity');
    const { threshold = 0.7, limit = 10 } = req.query;
    const similar = await getSimilarAgents(
      parseInt(req.params.agentId),
      parseFloat(threshold),
      parseInt(limit)
    );
    res.json({ success: true, similar });
  } catch (error) {
    Logger.error('获取相似智能体失败', { error: error.message });
    res.status(500).json({ success: false, error: '获取失败: ' + error.message });
  }
});

// ==================== 操作审计日志 API ====================

// 查询操作日志
router.get('/api/admin/audit-logs', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { getAuditLogs } = require('../services/audit-log');
    const logs = await getAuditLogs({
      userId: req.query.userId ? parseInt(req.query.userId) : null,
      operationType: req.query.operationType || null,
      targetType: req.query.targetType || null,
      targetId: req.query.targetId ? parseInt(req.query.targetId) : null,
      startDate: req.query.startDate || null,
      endDate: req.query.endDate || null,
      limit: parseInt(req.query.limit) || 100,
      offset: parseInt(req.query.offset) || 0
    });
    res.json({ success: true, logs });
  } catch (error) {
    Logger.error('查询操作日志失败', { error: error.message });
    res.status(500).json({ success: false, error: '查询失败: ' + error.message });
  }
});

// 获取操作统计
router.get('/api/admin/audit-stats', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { getAuditStats } = require('../services/audit-log');
    const stats = await getAuditStats(req.query.period || 'day');
    res.json({ success: true, stats });
  } catch (error) {
    Logger.error('获取操作统计失败', { error: error.message });
    res.status(500).json({ success: false, error: '获取统计失败: ' + error.message });
  }
});

// ==================== 定时任务管理 API ====================

// 获取任务列表
router.get('/api/admin/tasks', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { getTasks } = require('../services/task-scheduler');
    const tasks = getTasks();
    res.json({ success: true, tasks });
  } catch (error) {
    Logger.error('获取任务列表失败', { error: error.message });
    res.status(500).json({ success: false, error: '获取失败: ' + error.message });
  }
});

// 手动触发任务
router.post('/api/admin/tasks/:name/trigger', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { triggerTask } = require('../services/task-scheduler');
    await triggerTask(req.params.name);
    res.json({ success: true, message: '任务已触发' });
  } catch (error) {
    Logger.error('触发任务失败', { error: error.message });
    res.status(500).json({ success: false, error: '触发失败: ' + error.message });
  }
});

// ==================== 智能体模板库增强 API ====================

// 搜索模板
router.get('/api/admin/agent-templates/search', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { searchTemplates } = require('../services/template-library-enhancement');
    const templates = await searchTemplates(req.query.keyword || '', {
      category: req.query.category || null,
      enabledOnly: req.query.enabledOnly !== 'false',
      limit: parseInt(req.query.limit) || 50,
      offset: parseInt(req.query.offset) || 0
    });
    res.json({ success: true, templates });
  } catch (error) {
    Logger.error('搜索模板失败', { error: error.message });
    res.status(500).json({ success: false, error: '搜索失败: ' + error.message });
  }
});

// 获取模板分类
router.get('/api/admin/agent-templates/categories', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { getTemplateCategories } = require('../services/template-library-enhancement');
    const categories = await getTemplateCategories();
    res.json({ success: true, categories });
  } catch (error) {
    Logger.error('获取模板分类失败', { error: error.message });
    res.status(500).json({ success: false, error: '获取失败: ' + error.message });
  }
});

// 获取热门模板
router.get('/api/admin/agent-templates/popular', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { getPopularTemplates } = require('../services/template-library-enhancement');
    const templates = await getPopularTemplates(parseInt(req.query.limit) || 10);
    res.json({ success: true, templates });
  } catch (error) {
    Logger.error('获取热门模板失败', { error: error.message });
    res.status(500).json({ success: false, error: '获取失败: ' + error.message });
  }
});

// 从模板创建智能体
router.post('/api/admin/agent-templates/:templateId/create-agent', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { createAgentFromTemplate } = require('../services/template-library-enhancement');
    const agentId = await createAgentFromTemplate(parseInt(req.params.templateId), {
      ...req.body,
      userId: req.user.id
    });
    res.json({ success: true, agentId, message: '智能体创建成功' });
  } catch (error) {
    Logger.error('从模板创建智能体失败', { error: error.message });
    res.status(500).json({ success: false, error: '创建失败: ' + error.message });
  }
});

// 获取模板统计
router.get('/api/admin/agent-templates/stats', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { getTemplateStats } = require('../services/template-library-enhancement');
    const stats = await getTemplateStats();
    res.json({ success: true, stats });
  } catch (error) {
    Logger.error('获取模板统计失败', { error: error.message });
    res.status(500).json({ success: false, error: '获取失败: ' + error.message });
  }
});

// ==================== A/B测试 API ====================

// 创建A/B测试
router.post('/ab-tests', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { createABTest } = require('../services/ab-testing');
    const testId = await createABTest({
      ...req.body,
      createdBy: req.user.id
    });
    res.json({ success: true, testId });
  } catch (error) {
    Logger.error('创建A/B测试失败', { error: error.message });
    res.status(500).json({ success: false, error: '创建失败: ' + error.message });
  }
});

// 获取测试列表
router.get('/ab-tests', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { getTests } = require('../services/ab-testing');
    const tests = await getTests({
      agentId: req.query.agentId ? parseInt(req.query.agentId) : null,
      status: req.query.status || null,
      limit: parseInt(req.query.limit) || 50
    });
    res.json({ success: true, tests });
  } catch (error) {
    Logger.error('获取测试列表失败', { error: error.message });
    res.status(500).json({ success: false, error: '获取失败: ' + error.message });
  }
});

// 启动测试
router.post('/ab-tests/:testId/start', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { startTest } = require('../services/ab-testing');
    await startTest(parseInt(req.params.testId));
    res.json({ success: true, message: '测试已启动' });
  } catch (error) {
    Logger.error('启动测试失败', { error: error.message });
    res.status(500).json({ success: false, error: '启动失败: ' + error.message });
  }
});

// 停止测试
router.post('/ab-tests/:testId/stop', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { stopTest } = require('../services/ab-testing');
    await stopTest(parseInt(req.params.testId));
    res.json({ success: true, message: '测试已停止' });
  } catch (error) {
    Logger.error('停止测试失败', { error: error.message });
    res.status(500).json({ success: false, error: '停止失败: ' + error.message });
  }
});

// 分析测试结果
router.post('/ab-tests/:testId/analyze', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { analyzeTestResults } = require('../services/ab-testing');
    const results = await analyzeTestResults(parseInt(req.params.testId));
    res.json({ success: true, results });
  } catch (error) {
    Logger.error('分析测试结果失败', { error: error.message });
    res.status(500).json({ success: false, error: '分析失败: ' + error.message });
  }
});

// 获取单个测试详情（含结果）
router.get('/ab-tests/:testId', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { getPool } = require('../models/db');
    const pool = getPool();
    const testId = parseInt(req.params.testId);
    const [rows] = await pool.execute('SELECT * FROM ab_tests WHERE id = ?', [testId]);
    if (rows.length === 0) return res.status(404).json({ success: false, error: '测试不存在' });
    const t = rows[0];
    // 获取分组事件统计
    const [events] = await pool.execute(
      `SELECT variant,
        COUNT(CASE WHEN event_type='positive_feedback' THEN 1 END) AS positive,
        COUNT(CASE WHEN event_type='negative_feedback' THEN 1 END) AS negative,
        COUNT(CASE WHEN event_type='message_sent' THEN 1 END) AS messages,
        COUNT(DISTINCT user_id) AS users
       FROM ab_test_events WHERE test_id = ? GROUP BY variant`,
      [testId]
    );
    // 获取用户分配统计
    const [assigns] = await pool.execute(
      'SELECT variant, COUNT(*) AS cnt FROM ab_test_assignments WHERE test_id = ? GROUP BY variant',
      [testId]
    );
    res.json({
      success: true,
      test: {
        ...t,
        variant_a_config: t.variant_a_config ? JSON.parse(t.variant_a_config) : null,
        variant_b_config: t.variant_b_config ? JSON.parse(t.variant_b_config) : null,
        variant_a_results: t.variant_a_results ? JSON.parse(t.variant_a_results) : null,
        variant_b_results: t.variant_b_results ? JSON.parse(t.variant_b_results) : null,
        secondary_metrics: t.secondary_metrics ? JSON.parse(t.secondary_metrics) : []
      },
      events,
      assigns
    });
  } catch (error) {
    Logger.error('获取测试详情失败', { error: error.message });
    res.status(500).json({ success: false, error: '获取失败: ' + error.message });
  }
});

// 删除测试（仅草稿/已完成可删）
router.delete('/ab-tests/:testId', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { getPool } = require('../models/db');
    const pool = getPool();
    const testId = parseInt(req.params.testId);
    const [rows] = await pool.execute('SELECT status FROM ab_tests WHERE id = ?', [testId]);
    if (rows.length === 0) return res.status(404).json({ success: false, error: '测试不存在' });
    if (rows[0].status === 'running') return res.status(400).json({ success: false, error: '运行中的测试不能删除，请先停止' });
    await pool.execute('DELETE FROM ab_test_events WHERE test_id = ?', [testId]);
    await pool.execute('DELETE FROM ab_test_assignments WHERE test_id = ?', [testId]);
    await pool.execute('DELETE FROM ab_tests WHERE id = ?', [testId]);
    Logger.info('A/B测试已删除', { testId });
    res.json({ success: true });
  } catch (error) {
    Logger.error('删除测试失败', { error: error.message });
    res.status(500).json({ success: false, error: '删除失败: ' + error.message });
  }
});

// ==================== 自动规则引擎 API ====================

// 创建规则
router.post('/api/admin/automation-rules', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { createRule } = require('../services/rule-engine');
    const ruleId = await createRule({
      ...req.body,
      createdBy: req.user.id
    });
    res.json({ success: true, ruleId });
  } catch (error) {
    Logger.error('创建规则失败', { error: error.message });
    res.status(500).json({ success: false, error: '创建失败: ' + error.message });
  }
});

// 获取规则列表
router.get('/api/admin/automation-rules', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { getRules } = require('../services/rule-engine');
    const rules = await getRules({
      enabled: req.query.enabled !== undefined ? req.query.enabled === 'true' : null,
      ruleType: req.query.ruleType || null,
      limit: parseInt(req.query.limit) || 100
    });
    res.json({ success: true, rules });
  } catch (error) {
    Logger.error('获取规则列表失败', { error: error.message });
    res.status(500).json({ success: false, error: '获取失败: ' + error.message });
  }
});

// 手动触发规则引擎
router.post('/api/admin/automation-rules/run', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { runRuleEngine } = require('../services/rule-engine');
    const result = await runRuleEngine(req.body.targetType || 'agent');
    res.json({ success: true, result });
  } catch (error) {
    Logger.error('执行规则引擎失败', { error: error.message });
    res.status(500).json({ success: false, error: '执行失败: ' + error.message });
  }
});

// ==================== 人设漂移监控 API ====================

// 建立人设基准
router.post('/api/admin/ai-agents/:agentId/persona-baseline', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { establishBaseline } = require('../services/persona-drift-monitor');
    await establishBaseline(parseInt(req.params.agentId));
    res.json({ success: true, message: '人设基准已建立' });
  } catch (error) {
    Logger.error('建立人设基准失败', { error: error.message });
    res.status(500).json({ success: false, error: '建立失败: ' + error.message });
  }
});

// 检测人设漂移
router.post('/api/admin/ai-agents/:agentId/persona-drift/detect', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { detectPersonaDrift } = require('../services/persona-drift-monitor');
    const result = await detectPersonaDrift(parseInt(req.params.agentId));
    res.json({ success: true, ...result });
  } catch (error) {
    Logger.error('检测人设漂移失败', { error: error.message });
    res.status(500).json({ success: false, error: '检测失败: ' + error.message });
  }
});

// 批量检测人设漂移
router.post('/api/admin/persona-drift/batch-detect', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { batchDetectPersonaDrift } = require('../services/persona-drift-monitor');
    const results = await batchDetectPersonaDrift(parseInt(req.query.limit) || 100);
    res.json({ success: true, results, count: results.length });
  } catch (error) {
    Logger.error('批量检测人设漂移失败', { error: error.message });
    res.status(500).json({ success: false, error: '检测失败: ' + error.message });
  }
});

// 获取人设漂移报告
router.get('/api/admin/ai-agents/:agentId/persona-drift/report', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { getPersonaDriftReport } = require('../services/persona-drift-monitor');
    const report = await getPersonaDriftReport(parseInt(req.params.agentId));
    res.json({ success: true, report });
  } catch (error) {
    Logger.error('获取人设漂移报告失败', { error: error.message });
    res.status(500).json({ success: false, error: '获取失败: ' + error.message });
  }
});

// ==================== 角色权限 API ====================

// 检查用户权限
router.get('/api/admin/users/:userId/permissions', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { getUserPermissions, getUserRoles } = require('../services/role-permissions');
    const permissions = await getUserPermissions(parseInt(req.params.userId));
    const roles = await getUserRoles(parseInt(req.params.userId));
    res.json({ success: true, permissions, roles });
  } catch (error) {
    Logger.error('获取用户权限失败', { error: error.message });
    res.status(500).json({ success: false, error: '获取失败: ' + error.message });
  }
});

// 分配角色
router.post('/api/admin/users/:userId/roles', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { assignRoleToUser } = require('../services/role-permissions');
    const { roleKey } = req.body;
    await assignRoleToUser(parseInt(req.params.userId), roleKey, req.user.id);
    res.json({ success: true, message: '角色已分配' });
  } catch (error) {
    Logger.error('分配角色失败', { error: error.message });
    res.status(500).json({ success: false, error: '分配失败: ' + error.message });
  }
});

// 移除角色
router.delete('/api/admin/users/:userId/roles/:roleKey', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { removeRoleFromUser } = require('../services/role-permissions');
    await removeRoleFromUser(parseInt(req.params.userId), req.params.roleKey);
    res.json({ success: true, message: '角色已移除' });
  } catch (error) {
    Logger.error('移除角色失败', { error: error.message });
    res.status(500).json({ success: false, error: '移除失败: ' + error.message });
  }
});

// 获取所有角色
router.get('/api/admin/roles', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { getAllRoles } = require('../services/role-permissions');
    const roles = await getAllRoles();
    res.json({ success: true, roles });
  } catch (error) {
    Logger.error('获取角色列表失败', { error: error.message });
    res.status(500).json({ success: false, error: '获取失败: ' + error.message });
  }
});

// 获取所有权限
router.get('/api/admin/permissions', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { getAllPermissions } = require('../services/role-permissions');
    const permissions = await getAllPermissions();
    res.json({ success: true, permissions });
  } catch (error) {
    Logger.error('获取权限列表失败', { error: error.message });
    res.status(500).json({ success: false, error: '获取失败: ' + error.message });
  }
});

// ==================== 红钳桌面端管理 API ====================

/**
 * GET /api/admin/hongqian/templates
 * 获取社区模板列表（支持分类、状态、关键词筛选）
 */
router.get('/hongqian/templates', requireAuth, requireAdmin, async (req, res) => {
  try {
    const pool = getPool();
    const { category = '', status = '', keyword = '', page = 1, limit = 20 } = req.query;
    const offset = (Math.max(1, Number(page)) - 1) * Math.min(100, Number(limit));
    const limitNum = Math.min(100, Number(limit));

    const where = ['1=1'];
    const params = [];
    if (category) { where.push('t.category = ?'); params.push(category); }
    if (status)   { where.push('t.status = ?');   params.push(status); }
    if (keyword)  { where.push('(t.title LIKE ? OR t.description LIKE ?)'); params.push(`%${keyword}%`, `%${keyword}%`); }

    const [countRows] = await pool.query(
      `SELECT COUNT(*) AS total FROM hongqian_community_templates t WHERE ${where.join(' AND ')}`,
      params
    );
    const total = countRows[0]?.total || 0;

    const [rows] = await pool.query(
      `SELECT t.id, t.publisher_id, t.publisher_name, t.publisher_avatar,
              t.category, t.title, t.description, t.icon, t.color,
              t.use_count, t.like_count, t.is_featured, t.is_public, t.status,
              t.created_at, t.updated_at
       FROM hongqian_community_templates t
       WHERE ${where.join(' AND ')}
       ORDER BY t.created_at DESC
       LIMIT ? OFFSET ?`,
      [...params, limitNum, offset]
    );

    res.json({ success: true, templates: rows, total, page: Number(page), limit: limitNum });
  } catch (e) {
    Logger.error('[admin] hongqian templates 查询失败', { error: e.message });
    res.status(500).json({ success: false, error: e.message });
  }
});

/**
 * PATCH /api/admin/hongqian/templates/:id/status
 * 审核模板（approved / rejected）或切换精选
 */
router.patch('/hongqian/templates/:id/status', requireAuth, requireAdmin, async (req, res) => {
  try {
    const pool = getPool();
    const id = Number(req.params.id);
    const { status, is_featured } = req.body;

    const sets = [];
    const params = [];
    if (status !== undefined)      { sets.push('status = ?');      params.push(status); }
    if (is_featured !== undefined) { sets.push('is_featured = ?'); params.push(is_featured ? 1 : 0); }
    if (!sets.length) return res.status(400).json({ success: false, error: '无更新字段' });

    params.push(id);
    await pool.query(`UPDATE hongqian_community_templates SET ${sets.join(', ')}, updated_at=NOW() WHERE id = ?`, params);

    Logger.operation('ADMIN_HONGQIAN_TPL_UPDATE', req.user.id, { templateId: id, status, is_featured });
    res.json({ success: true });
  } catch (e) {
    Logger.error('[admin] 更新模板状态失败', { error: e.message });
    res.status(500).json({ success: false, error: e.message });
  }
});

/**
 * DELETE /api/admin/hongqian/templates/:id
 * 删除模板
 */
router.delete('/hongqian/templates/:id', requireAuth, requireAdmin, async (req, res) => {
  try {
    const pool = getPool();
    const id = Number(req.params.id);
    await pool.query('DELETE FROM hongqian_template_likes WHERE template_id = ?', [id]);
    await pool.query('DELETE FROM hongqian_community_templates WHERE id = ?', [id]);
    Logger.operation('ADMIN_HONGQIAN_TPL_DELETE', req.user.id, { templateId: id });
    res.json({ success: true });
  } catch (e) {
    Logger.error('[admin] 删除模板失败', { error: e.message });
    res.status(500).json({ success: false, error: e.message });
  }
});

/**
 * GET /api/admin/hongqian/backup-stats
 * 云端备份统计概览
 */
router.get('/hongqian/backup-stats', requireAuth, requireAdmin, async (req, res) => {
  try {
    const pool = getPool();

    const [totalRows] = await pool.query(
      'SELECT COUNT(*) AS total_records, COUNT(DISTINCT user_id) AS total_users, SUM(size_bytes) AS total_bytes FROM hongqian_backups'
    ).catch(() => [[{ total_records: 0, total_users: 0, total_bytes: 0 }]]);

    const [recentRows] = await pool.query(
      `SELECT user_id, MAX(version) AS latest_ver, MAX(created_at) AS latest_at, SUM(size_bytes) AS total_bytes
       FROM hongqian_backups GROUP BY user_id ORDER BY latest_at DESC LIMIT 50`
    ).catch(() => [[]]);

    res.json({
      success: true,
      stats: {
        totalRecords: totalRows[0]?.total_records || 0,
        totalUsers: totalRows[0]?.total_users || 0,
        totalBytes: totalRows[0]?.total_bytes || 0,
      },
      recentUsers: recentRows
    });
  } catch (e) {
    Logger.error('[admin] backup stats 失败', { error: e.message });
    res.status(500).json({ success: false, error: e.message });
  }
});

/**
 * GET /api/admin/hongqian/backups
 * 查看某用户的备份列表
 */
router.get('/hongqian/backups', requireAuth, requireAdmin, async (req, res) => {
  try {
    const pool = getPool();
    const { user_id } = req.query;
    if (!user_id) return res.status(400).json({ success: false, error: '缺少 user_id' });

    const [rows] = await pool.query(
      `SELECT id, version, device_name, summary, size_bytes, created_at
       FROM hongqian_backups WHERE user_id = ? ORDER BY version DESC`,
      [user_id]
    ).catch(() => [[]]);

    res.json({ success: true, backups: rows });
  } catch (e) {
    Logger.error('[admin] 查询备份列表失败', { error: e.message });
    res.status(500).json({ success: false, error: e.message });
  }
});

/**
 * DELETE /api/admin/hongqian/backups/:id
 * 管理员删除某条备份记录
 */
router.delete('/hongqian/backups/:id', requireAuth, requireAdmin, async (req, res) => {
  try {
    const pool = getPool();
    await pool.query('DELETE FROM hongqian_backups WHERE id = ?', [Number(req.params.id)]);
    Logger.operation('ADMIN_HONGQIAN_BACKUP_DELETE', req.user.id, { backupId: req.params.id });
    res.json({ success: true });
  } catch (e) {
    Logger.error('[admin] 删除备份失败', { error: e.message });
    res.status(500).json({ success: false, error: e.message });
  }
});

// 导出 callLLMAPI 函数供其他模块使用（如智能体自动回复）
module.exports = router;
module.exports.callLLMAPI = callLLMAPI;

