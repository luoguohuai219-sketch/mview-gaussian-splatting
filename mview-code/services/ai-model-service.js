/**
 * AI模型服务层
 * 统一管理AI模型的调用逻辑，支持新架构（功能 → 模型 → 供应商）
 */

const Logger = require('../utils/logger');
const { getBestAvailableModel } = require('../models/ai-function-config');
const { getModelProviders, getBestAvailableProvider } = require('../models/ai-model-api-mapping');
const { getApiConfig } = require('../models/banana-pro-config');
const { getLLMProviderConfig } = require('../models/llm-config');

/**
 * 根据功能获取最佳可用模型和供应商
 * @param {string} functionKey - 功能标识（image_generation, chat等）
 * @returns {Promise<Object|null>} {model, provider} 或 null
 */
async function getBestModelForFunction(functionKey) {
  try {
    // 1. 获取功能的最佳可用模型
    const functionModel = await getBestAvailableModel(functionKey);
    if (!functionModel || !functionModel.model_key) {
      Logger.warn(`功能 ${functionKey} 没有可用的模型配置`);
      return null;
    }

    // 2. 获取模型的最佳可用供应商
    const provider = await getBestAvailableProvider(functionModel.model_key);
    if (!provider) {
      Logger.warn(`模型 ${functionModel.model_key} 没有可用的供应商配置`);
      return null;
    }

    return {
      model: functionModel,
      provider: provider
    };
  } catch (error) {
    Logger.error(`获取功能 ${functionKey} 的最佳模型失败:`, error);
    return null;
  }
}

/**
 * 获取模型的所有可用供应商（按优先级排序，支持故障切换）
 * @param {string} modelKey - 模型标识
 * @returns {Promise<Array>} 供应商列表（按优先级排序）
 */
async function getModelProvidersForFailover(modelKey) {
  try {
    const providers = await getModelProviders(modelKey);
    // 过滤掉禁用的供应商，并按优先级排序
    return providers
      .filter(p => p.enabled && p.provider_enabled)
      .sort((a, b) => (a.priority || 100) - (b.priority || 100));
  } catch (error) {
    Logger.error(`获取模型 ${modelKey} 的供应商列表失败:`, error);
    return [];
  }
}

/**
 * 获取图片生成API配置（支持故障切换）
 * @param {string} providerKey - 供应商标识
 * @returns {Promise<Object|null>} API配置对象
 */
async function getImageGenerationConfig(providerKey) {
  try {
    // 图片生成使用 banana_pro_api_config 表
    const config = await getApiConfig(providerKey);
    if (!config || !config.enabled) {
      return null;
    }

    // 提取API密钥和端点（支持多个，用于故障切换）
    const apiKeys = config.apiKeys && config.apiKeys.length > 0 
      ? config.apiKeys 
      : (config.apiKey ? [config.apiKey] : []);
    const baseUrls = config.baseUrls && config.baseUrls.length > 0 
      ? config.baseUrls 
      : (config.baseUrl ? [config.baseUrl] : []);

    if (apiKeys.length === 0 || baseUrls.length === 0) {
      return null;
    }

    return {
      providerKey: providerKey,
      providerName: config.providerName || providerKey,
      apiKeys: apiKeys,
      baseUrls: baseUrls,
      extraConfig: config.extraConfig || {}
    };
  } catch (error) {
    Logger.error(`获取图片生成配置失败 (${providerKey}):`, error);
    return null;
  }
}

/**
 * 获取对话模型API配置（支持故障切换）
 * @param {string} providerKey - 供应商标识
 * @returns {Promise<Object|null>} API配置对象
 */
async function getChatModelConfig(providerKey) {
  try {
    // 对话模型使用 llm_provider_config 表
    const config = await getLLMProviderConfig(providerKey);
    if (!config || !config.enabled) {
      return null;
    }

    // 提取API密钥和端点（支持多个，用于故障切换）
    const apiKeys = config.api_keys && Array.isArray(config.api_keys) && config.api_keys.length > 0
      ? config.api_keys
      : (config.api_key ? [config.api_key] : []);
    const baseUrls = config.base_urls && Array.isArray(config.base_urls) && config.base_urls.length > 0
      ? config.base_urls
      : (config.base_url ? [config.base_url] : []);

    if (apiKeys.length === 0 || baseUrls.length === 0) {
      return null;
    }

    return {
      providerKey: providerKey,
      providerName: config.provider_name || providerKey,
      providerType: config.provider_type,
      apiKeys: apiKeys,
      baseUrls: baseUrls,
      modelName: config.model_name,
      extraConfig: config.extra_config || {}
    };
  } catch (error) {
    Logger.error(`获取对话模型配置失败 (${providerKey}):`, error);
    return null;
  }
}

/**
 * 执行带故障切换的API调用
 * @param {Array} providers - 供应商列表（按优先级排序）
 * @param {Function} callFn - 调用函数 (providerConfig) => Promise<result>
 * @param {Function} getConfigFn - 获取配置函数 (providerKey) => Promise<config>
 * @returns {Promise<Object>} 调用结果
 */
async function executeWithFailover(providers, callFn, getConfigFn) {
  let lastError = null;
  const errors = [];

  for (const provider of providers) {
    try {
      // 获取供应商配置
      let config = await getConfigFn(provider.provider_key);
      if (!config) {
        Logger.warn(`供应商 ${provider.provider_key} 配置不可用，跳过`);
        continue;
      }
      // 合并模型级 extra_config（ai_model_api_mapping 中的 model 等参数）
      if (provider.extra_config) {
        const extra = typeof provider.extra_config === 'object' ? provider.extra_config : (() => { try { return JSON.parse(provider.extra_config || '{}'); } catch { return {}; } })();
        config = { ...config, extraConfig: { ...(config.extraConfig || {}), ...extra } };
      }

      // 尝试调用（支持多个API密钥和端点的故障切换）
      const result = await callWithProviderFailover(config, callFn);
      
      if (result && result.success !== false && !result.error) {
        Logger.info(`供应商 ${provider.provider_key} 调用成功`);
        return result;
      }

      // 记录错误但继续尝试下一个供应商
      const error = result?.error || '未知错误';
      errors.push(`${provider.provider_key}: ${error}`);
      lastError = error;
      Logger.warn(`供应商 ${provider.provider_key} 调用失败: ${error}，尝试下一个供应商`);

    } catch (error) {
      errors.push(`${provider.provider_key}: ${error.message}`);
      lastError = error.message;
      Logger.warn(`供应商 ${provider.provider_key} 调用异常: ${error.message}，尝试下一个供应商`);
    }
  }

  // 所有供应商都失败
  return {
    success: false,
    error: `所有供应商都失败: ${errors.join('; ')}`,
    errors: errors
  };
}

/**
 * 在单个供应商的多个API密钥和端点之间进行故障切换
 * @param {Object} config - 供应商配置
 * @param {Function} callFn - 调用函数 (apiKey, baseUrl) => Promise<result>
 * @returns {Promise<Object>} 调用结果
 */
async function callWithProviderFailover(config, callFn) {
  const { apiKeys, baseUrls } = config;
  let lastError = null;

  // 尝试所有API密钥和端点的组合
  for (const apiKey of apiKeys) {
    for (const baseUrl of baseUrls) {
      try {
        const result = await callFn(apiKey, baseUrl, config);
        
        if (result && result.success !== false && !result.error) {
          return result;
        }

        // 记录错误但继续尝试
        lastError = result?.error || '未知错误';
        Logger.warn(`API密钥/端点组合失败: ${lastError}，尝试下一个组合`);

      } catch (error) {
        lastError = error.message;
        Logger.warn(`API密钥/端点组合异常: ${error.message}，尝试下一个组合`);
      }
    }
  }

  // 所有组合都失败
  return {
    success: false,
    error: lastError || '所有API密钥/端点组合都失败'
  };
}

/**
 * 根据功能调用图片生成（使用新架构）
 * @param {Object} params - 生成参数
 * @param {string} params.prompt - 提示词
 * @param {string} params.aspectRatio - 宽高比
 * @param {string} params.resolution - 分辨率
 * @param {Array<string>} params.referenceImageUrls - 参考图片URL数组
 * @param {Object} params.extraParams - 其他参数
 * @returns {Promise<Object>} 生成结果
 */
async function generateImageWithNewArchitecture(params) {
  try {
    // 1. 获取图片生成功能的最佳模型和供应商
    // functionKey: ai_figure_generation | ai_creation_plaza | banana_pro，由调用方传入
    const functionKey = params.functionKey || 'ai_figure_generation';
    const modelProvider = await getBestModelForFunction(functionKey);
    if (!modelProvider) {
      return {
        success: false,
        error: '没有可用的图片生成模型配置'
      };
    }

    const { model, provider } = modelProvider;

    // 2. 获取模型的所有供应商（用于故障切换）
    const allProviders = await getModelProvidersForFailover(model.model_key);

    // 3. 执行带故障切换的调用
    return await executeWithFailover(
      allProviders,
      async (apiKey, baseUrl, config) => {
        return await callImageGenerationAPI({
          apiKey,
          baseUrl,
          ...params,
          modelConfig: config.extraConfig || {}
        });
      },
      getImageGenerationConfig
    );

  } catch (error) {
    Logger.error('使用新架构生成图片失败:', error);
    return {
      success: false,
      error: error.message || '生成图片失败'
    };
  }
}

/**
 * 调用图片生成API（具体实现）
 * @param {Object} params - API参数
 * @returns {Promise<Object>} 生成结果
 */
async function callImageGenerationAPI(params) {
  const { apiKey, baseUrl, prompt, aspectRatio, resolution, referenceImageUrls, referenceImageDescriptions, modelConfig } = params;

  // 清理baseUrl，按 GrsAI 文档：Nano Banana 用 /v1/draw/nano-banana，GPT Image 用 /v1/draw/completions
  const cleanBaseUrl = baseUrl.replace(/\/+$/, '');
  const rawModel = modelConfig.model || 'nano-banana-fast';
  const isNanoBanana = rawModel.startsWith('nano-banana');
  const apiPath = isNanoBanana ? '/v1/draw/nano-banana' : '/v1/draw/completions';
  const endpoint = `${cleanBaseUrl}${apiPath}`;
  // GrsAI API 仅接受 nano-banana-fast 和 nano-banana，不接受 nano-banana-pro
  const modelName = (rawModel === 'nano-banana-pro' || String(rawModel).includes('nano-banana-pro')) ? 'nano-banana' : rawModel;

  // 构建请求体
  const requestBody = {
    model: modelName,
    prompt: prompt.trim(),
    size: aspectRatio === 'auto' ? '1:1' : aspectRatio,
    imageSize: resolution || '1K',
    n: 1,
    webHook: '-1'
  };

  if (referenceImageUrls && referenceImageUrls.length > 0) {
    requestBody.urls = Array.isArray(referenceImageUrls) ? referenceImageUrls : [referenceImageUrls];
    if (referenceImageDescriptions && Array.isArray(referenceImageDescriptions) && referenceImageDescriptions.length > 0) {
      requestBody.url_descriptions = referenceImageDescriptions;
    }
  }

  try {
    // 提交任务
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${apiKey}`
      },
      body: JSON.stringify(requestBody)
    });

    if (!response.ok) {
      const errorText = await response.text();
      return {
        success: false,
        error: `API请求失败: ${response.status} - ${errorText.substring(0, 200)}`
      };
    }

    const data = await response.json();
    
    // 兼容两种响应格式：
    // 格式1: { code: 0, data: { id: "..." } }
    // 格式2: { id: "..." }
    let taskId = null;
    if (data.code === 0 && data.data && data.data.id) {
      // 新格式
      taskId = data.data.id;
    } else if (data.id) {
      // 旧格式（直接返回id）
      taskId = data.id;
    } else {
      Logger.error('图片生成API返回格式错误:', {
        endpoint: endpoint,
        responseData: data,
        requestBody: requestBody
      });
      return {
        success: false,
        error: data.msg || data.error || `无法获取任务ID。响应: ${JSON.stringify(data).substring(0, 200)}`
      };
    }

    // 轮询结果
    const resultEndpoint = `${cleanBaseUrl}/v1/draw/result`;
    const maxWaitTime = 240000; // 4分钟
    const pollInterval = 2000; // 2秒
    const startTime = Date.now();

    while (Date.now() - startTime < maxWaitTime) {
      await new Promise(resolve => setTimeout(resolve, pollInterval));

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

      const resultData = await resultResponse.json();

      if (resultData.code !== undefined && resultData.code !== 0) {
        return {
          success: false,
          error: resultData.msg || `API错误: code ${resultData.code}`
        };
      }

      const taskData = (resultData.data && typeof resultData.data === 'object')
        ? resultData.data
        : resultData;
      const status = taskData.status;
      const results = taskData.results;

      if (status === 'succeeded' && results && Array.isArray(results) && results.length > 0) {
        const img = results[0];
        const imageUrl = typeof img === 'string' ? img : (img.url || img);
        return {
          success: true,
          imageUrl,
          taskId: taskId
        };
      }
      if (status === 'failed') {
        return {
          success: false,
          error: taskData.failure_reason || taskData.error || resultData.error || '图片生成失败'
        };
      }
    }

    return {
      success: false,
      error: '图片生成超时'
    };

  } catch (error) {
    return {
      success: false,
      error: error.message || '网络错误'
    };
  }
}

/**
 * 根据功能调用对话模型（使用新架构）
 * @param {Object} params - 对话参数
 * @param {Array} params.messages - 消息列表
 * @param {string} params.referenceImageUrl - 参考图片URL（可选）
 * @param {Array} params.tools - 工具定义（可选）
 * @returns {Promise<Object>} 对话结果
 */
async function callChatWithNewArchitecture(params) {
  try {
    // 1. 获取对话功能的最佳模型和供应商
    const modelProvider = await getBestModelForFunction('chat');
    if (!modelProvider) {
      return {
        success: false,
        error: '没有可用的对话模型配置'
      };
    }

    const { model, provider } = modelProvider;

    // 2. 获取模型的所有供应商（用于故障切换）
    const allProviders = await getModelProvidersForFailover(model.model_key);

    // 3. 执行带故障切换的调用
    return await executeWithFailover(
      allProviders,
      async (apiKey, baseUrl, config) => {
        // 调用对话API（这里需要根据实际的API格式调用）
        return await callChatAPI({
          apiKey,
          baseUrl,
          ...params,
          providerType: config.providerType,
          modelName: config.modelName,
          modelConfig: config.extraConfig || {}
        });
      },
      getChatModelConfig
    );

  } catch (error) {
    Logger.error('使用新架构调用对话模型失败:', error);
    return {
      success: false,
      error: error.message || '调用对话模型失败'
    };
  }
}

/**
 * 调用对话API（具体实现，需要根据不同的providerType调用不同的适配器）
 * @param {Object} params - API参数
 * @returns {Promise<Object>} 对话结果
 */
async function callChatAPI(params) {
  const { apiKey, baseUrl, messages, referenceImageUrl, tools, providerType, modelName } = params;

  // 根据providerType调用不同的适配器
  // 注意：这些函数在routes/admin.js中定义，但不在exports中
  // 我们需要通过动态require来访问，或者将这些适配器函数提取到独立的模块中
  // 暂时使用直接调用LLM配置的方式
  
  // 构建provider对象（符合现有适配器的格式）
  const provider = {
    providerKey: params.providerKey || 'unknown',
    providerName: params.providerName || 'Unknown',
    providerType: providerType,
    apiKey: apiKey,
    apiKeys: [apiKey], // 支持多个密钥
    baseUrl: baseUrl,
    baseUrls: [baseUrl], // 支持多个端点
    modelName: modelName,
    enabled: true
  };

  // 动态调用适配器函数（从routes/admin.js）
  // 由于这些函数不在exports中，我们需要通过其他方式调用
  // 暂时返回一个需要外部处理的格式
  return {
    provider: provider,
    messages: messages,
    referenceImageUrl: referenceImageUrl,
    tools: tools,
    // 标记需要外部处理
    _needsExternalCall: true
  };
}

module.exports = {
  getBestModelForFunction,
  getModelProvidersForFailover,
  getImageGenerationConfig,
  getChatModelConfig,
  executeWithFailover,
  generateImageWithNewArchitecture,
  callChatWithNewArchitecture
};
