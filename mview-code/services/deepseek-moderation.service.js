/**
 * DeepSeek 内容审核增强服务（与智能体对话/LLM 完全独立）
 * 在基础审核未通过时，用 DeepSeek 提供：解释原因、修改建议、合规改写文案
 * 配置：llm_provider_config 中 provider_key='deepseek-moderation'，或环境变量 DEEPSEEK_MODERATION_*
 * 不共用智能体/LLM 的 deepseek/deepseek-v3 配置，更换供应商互不影响
 */

const Logger = require('../utils/logger');

const DEFAULT_BASE_URL = 'https://api.deepseek.com';
const DEFAULT_MODEL = 'deepseek-chat';

const SYSTEM_PROMPT = `你是内容合规审核助手，遵循中国法律法规与公序良俗。仅输出一行 JSON，不要输出任何其他文字、markdown 或换行。

对用户输入的文字进行合规判断，并严格按以下标准输出：

1. **pass**：内容合规，可正常发布。
2. **revision**：存在不当表述但可修改后发布。**必须判为 revision 的情况包括**：
   - 低俗暗示、暧昧不当的亲密关系用语（如炮友、约炮、一夜情、开房、上床等及其变体）
   - 人身攻击、侮辱、易引发误解的表述
   - 过于露骨的性暗示
   请给出简要原因、修改建议，并直接输出一段改写后的合规文案（revisedText）。**改写时必须严格保持用户原意**：只替换不合规的用词或句式，不改动用户想表达的意思、情感和诉求；revisedText 应是用户原意的合规表述，可酌情改为「朋友」「伙伴」等中性称呼，而非解释、概括或偏离原意的替代。
3. **block**：严重违规，不得展示（如涉政、暴恐、违法、儿童不良、明确违法广告等）。仅输出原因，不输出 revisedText。

输出格式（仅此一行 JSON）：
{"result":"pass"|"revision"|"block","reason":"简短说明（pass 时可空）","suggestion":"修改建议（仅 revision 时填写）","revisedText":"改写后的合规文案（仅 revision 时填写，且必须是可直接使用的完整文本，严格保持原意）"}`;

/** 内容审核专用 provider_key，与智能体/LLM 的 deepseek、deepseek-v3、aliyun 等完全隔离 */
const MODERATION_PROVIDER_KEY = 'deepseek-moderation';

/**
 * 获取 DeepSeek 审核专用配置
 * 优先使用「DeepSeek 内容审核」模型在管理后台关联的供应商（可与 DeepSeek-V3.2 共用 aliyun-deepseek）
 * 1. ai_model_api_mapping 中 model_key='deepseek-moderation' 关联的 provider（如 aliyun-deepseek）
 * 2. llm_provider_config 中 provider_key='deepseek-moderation'
 * 3. 环境变量 DEEPSEEK_MODERATION_* 或 DEEPSEEK_*
 */
async function getDeepSeekConfig() {
  try {
    // 1. 优先使用模型关联的供应商（与 DeepSeek-V3.2 可共用 aliyun-deepseek）
    const { getBestAvailableProvider } = require('../models/ai-model-api-mapping');
    const modelProvider = await getBestAvailableProvider('deepseek-moderation');
    if (modelProvider) {
      const baseUrlRaw = modelProvider.base_url || (() => {
        const urls = modelProvider.base_urls;
        if (Array.isArray(urls)) return urls[0];
        try { return (urls ? JSON.parse(urls) : [])[0]; } catch { return null; }
      })();
      const baseUrl = (baseUrlRaw || '').replace(/\/$/, '');
      const apiKey = modelProvider.api_key || (() => {
        const keys = modelProvider.api_keys;
        if (Array.isArray(keys)) return keys[0];
        try { return (keys ? JSON.parse(keys) : [])[0]; } catch { return null; }
      })();
      if (baseUrl && apiKey) {
        const modelName = modelProvider.model_name || (() => {
          const names = modelProvider.model_names;
          if (Array.isArray(names)) return names[0];
          try { return (names ? JSON.parse(names) : [])[0]; } catch { return null; }
        })() || DEFAULT_MODEL;
        return { baseUrl, apiKey, model: modelName || DEFAULT_MODEL, available: true };
      }
    }
    // 2. 回退到独立 deepseek-moderation 配置（若存在且已启用）
    const { getLLMProviderConfig } = require('../models/llm-config');
    const config = await getLLMProviderConfig(MODERATION_PROVIDER_KEY);
    if (config && config.baseUrl && (config.apiKey || (config.apiKeys && config.apiKeys.length > 0))) {
      const baseUrl = (config.baseUrl || '').replace(/\/$/, '');
      const apiKey = config.apiKey || (config.apiKeys && config.apiKeys[0]);
      const model = config.modelName || (config.modelNames && config.modelNames[0]) || DEFAULT_MODEL;
      return { baseUrl, apiKey, model: model || DEFAULT_MODEL, available: true };
    }
  } catch (e) {
    Logger.warn('DeepSeek moderation config from DB failed', { error: e.message });
  }
  const apiKey = process.env.DEEPSEEK_MODERATION_API_KEY || process.env.DEEPSEEK_API_KEY;
  const baseUrl = (process.env.DEEPSEEK_MODERATION_BASE_URL || process.env.DEEPSEEK_BASE_URL || DEFAULT_BASE_URL).replace(/\/$/, '');
  const model = process.env.DEEPSEEK_MODERATION_MODEL || process.env.DEEPSEEK_MODEL || DEFAULT_MODEL;
  if (!apiKey) return { available: false };
  return { baseUrl, apiKey, model, available: true };
}

/**
 * 调用 DeepSeek 进行合规判断，并返回解释原因、修改建议与（若可改写）合规文案
 * @param {string} text - 待审核的文本
 * @param {Object} [opts] - { auditHints: string[] } 需要重点关注的词汇列表
 * @returns {Promise<{ available: boolean, result?: 'pass'|'revision'|'block', reason?: string, suggestion?: string, revisedText?: string, error?: string }>}
 */
async function explainAndRevise(text, opts = {}) {
  if (!text || typeof text !== 'string' || !text.trim()) {
    return { available: true, result: 'pass' };
  }
  const config = await getDeepSeekConfig();
  if (!config.available) {
    return { available: false, error: 'DeepSeek 未配置' };
  }
  const url = `${config.baseUrl}/chat/completions`;
  // 构建用户消息：若有 audit 提示词，追加重点关注说明
  let userContent = `请审核以下内容：\n\n${text.trim()}`;
  const auditHints = opts.auditHints;
  if (Array.isArray(auditHints) && auditHints.length > 0) {
    userContent += `\n\n[审核提示：请特别关注以下词汇的使用是否合规，结合上下文判断是否需要修改：${auditHints.join('、')}]`;
  }
  const body = {
    model: config.model,
    messages: [
      { role: 'system', content: SYSTEM_PROMPT },
      { role: 'user', content: userContent }
    ],
    temperature: 0,
    max_tokens: 1024
  };
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${config.apiKey}`
      },
      body: JSON.stringify(body)
    });
    if (!res.ok) {
      const errText = await res.text();
      Logger.warn('DeepSeek moderation API error', { status: res.status, body: errText.slice(0, 200) });
      return { available: true, error: `接口错误: ${res.status}` };
    }
    const data = await res.json();
    const content = data.choices?.[0]?.message?.content?.trim();
    if (!content) {
      return { available: true, error: '未返回有效内容' };
    }
    const jsonStr = content.replace(/^```\w*\n?|\n?```$/g, '').trim();
    let parsed;
    try {
      parsed = JSON.parse(jsonStr);
    } catch (e) {
      Logger.warn('DeepSeek moderation JSON parse failed', { raw: content.slice(0, 300) });
      return { available: true, error: '解析结果失败' };
    }
    const result = (parsed.result === 'revision' || parsed.result === 'block') ? parsed.result : 'pass';
    return {
      available: true,
      result,
      reason: parsed.reason || '',
      suggestion: parsed.suggestion || '',
      revisedText: result === 'revision' && parsed.revisedText ? String(parsed.revisedText).trim() : undefined
    };
  } catch (err) {
    Logger.error('DeepSeek moderation request failed', { error: err.message });
    return { available: true, error: err.message };
  }
}

/**
 * 仅获取合规改写文案（在已知需要修改时调用）
 * @param {string} text - 原文本
 * @param {string} [reason] - 可选，已知的违规原因，便于模型针对性改写
 * @returns {{ available: boolean, success?: boolean, revisedText?: string, reason?: string, suggestion?: string, error?: string }}
 */
async function getCompliantRevision(text, reason) {
  const out = await explainAndRevise(text);
  if (!out.available) return { available: false, success: false, error: out.error };
  if (out.error && !out.result) return { available: true, success: false, error: out.error };
  if (out.result === 'pass') return { available: true, success: true, revisedText: text, reason: '' };
  if (out.result === 'revision' && out.revisedText) return { available: true, success: true, revisedText: out.revisedText, reason: out.reason || '', suggestion: out.suggestion };
  return { available: true, success: false, error: out.reason || '内容违规，无法自动改写', reason: out.reason };
}

module.exports = {
  getDeepSeekConfig,
  explainAndRevise,
  getCompliantRevision
};
