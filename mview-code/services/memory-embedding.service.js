/**
 * 记忆 Embedding 服务
 *
 * 封装 text-embedding-v3 (DashScope) 调用和余弦相似度计算。
 * 供 agent-user-memories 模型在写入/检索时使用。
 *
 * 降级策略：API Key 未配置或调用失败时返回 null，上层回退到按 importance 排序。
 */

const Logger = require('../utils/logger');

const EMBEDDING_MODEL = 'text-embedding-v3';
const EMBEDDING_DIMENSIONS = 512;
const DASHSCOPE_EMBEDDING_URL = 'https://dashscope.aliyuncs.com/compatible-mode/v1/embeddings';

let _cachedApiKey = undefined; // undefined = 未检测；null = 不可用；string = 可用

/**
 * 获取 DashScope API Key（优先 llm_provider_config 表，其次环境变量）
 */
async function getEmbeddingApiKey() {
  if (_cachedApiKey !== undefined) return _cachedApiKey;

  // 1. 从 llm_provider_config 表查找
  try {
    const { getLLMProviderConfig } = require('../models/llm-config');
    for (const key of ['bailian', 'dashscope', 'aliyun']) {
      const cfg = await getLLMProviderConfig(key);
      if (cfg && cfg.apiKey) {
        _cachedApiKey = cfg.apiKey;
        Logger.info(`[Embedding] 使用 llm_provider_config(${key}) 的 API Key`);
        return _cachedApiKey;
      }
    }
  } catch (_) { /* 表不存在等情况，继续降级 */ }

  // 2. 环境变量兜底
  const envKey = process.env.DASHSCOPE_API_KEY || process.env.QWEN_API_KEY;
  if (envKey) {
    _cachedApiKey = envKey;
    Logger.info('[Embedding] 使用环境变量 DASHSCOPE_API_KEY / QWEN_API_KEY');
    return _cachedApiKey;
  }

  _cachedApiKey = null;
  Logger.debug('[Embedding] 未找到 DashScope API Key，embedding 功能禁用');
  return null;
}

/**
 * 检查 embedding 服务是否可用
 */
async function isEmbeddingAvailable() {
  return !!(await getEmbeddingApiKey());
}

/**
 * 调用 text-embedding-v3 生成向量
 * @param {string} text - 待编码文本
 * @returns {Promise<number[]|null>} 512 维浮点数组，失败返回 null
 */
async function generateEmbedding(text) {
  if (!text || text.trim().length < 2) return null;

  const apiKey = await getEmbeddingApiKey();
  if (!apiKey) return null;

  try {
    const resp = await fetch(DASHSCOPE_EMBEDDING_URL, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${apiKey}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        model: EMBEDDING_MODEL,
        input: text.trim().substring(0, 2000),
        dimensions: EMBEDDING_DIMENSIONS
      })
    });

    if (!resp.ok) {
      const errText = await resp.text().catch(() => '');
      Logger.warn('[Embedding] DashScope 返回非 200', { status: resp.status, body: errText.substring(0, 200) });
      return null;
    }

    const data = await resp.json();
    const embedding = data?.data?.[0]?.embedding;
    if (!Array.isArray(embedding) || embedding.length === 0) {
      Logger.warn('[Embedding] 返回格式异常', { dataKeys: Object.keys(data || {}) });
      return null;
    }

    return embedding;
  } catch (e) {
    Logger.warn('[Embedding] 调用失败', { error: e.message });
    return null;
  }
}

/**
 * 批量生成 embedding（单次最多 10 条，DashScope 限制）
 * @param {string[]} texts
 * @returns {Promise<(number[]|null)[]>}
 */
async function generateEmbeddings(texts) {
  if (!texts || texts.length === 0) return [];

  const apiKey = await getEmbeddingApiKey();
  if (!apiKey) return texts.map(() => null);

  const validTexts = texts.map(t => (t || '').trim().substring(0, 2000));
  const results = new Array(texts.length).fill(null);

  // DashScope 每次最多 10 条
  for (let i = 0; i < validTexts.length; i += 10) {
    const batch = validTexts.slice(i, i + 10);
    const batchIndices = batch.map((_, j) => i + j);

    // 跳过空文本
    const nonEmpty = [];
    const nonEmptyIndices = [];
    batch.forEach((t, j) => {
      if (t.length >= 2) {
        nonEmpty.push(t);
        nonEmptyIndices.push(batchIndices[j]);
      }
    });
    if (nonEmpty.length === 0) continue;

    try {
      const resp = await fetch(DASHSCOPE_EMBEDDING_URL, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${apiKey}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          model: EMBEDDING_MODEL,
          input: nonEmpty,
          dimensions: EMBEDDING_DIMENSIONS
        })
      });

      if (!resp.ok) continue;

      const data = await resp.json();
      const embeddings = data?.data;
      if (Array.isArray(embeddings)) {
        embeddings.forEach((item, j) => {
          if (item?.embedding && j < nonEmptyIndices.length) {
            results[nonEmptyIndices[j]] = item.embedding;
          }
        });
      }
    } catch (e) {
      Logger.warn('[Embedding] 批量调用失败', { error: e.message, batch: i });
    }
  }

  return results;
}

/**
 * 余弦相似度
 * @param {number[]} a
 * @param {number[]} b
 * @returns {number} -1 到 1
 */
function cosineSimilarity(a, b) {
  if (!a || !b || a.length !== b.length) return 0;
  let dot = 0, normA = 0, normB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  return denom === 0 ? 0 : dot / denom;
}

/**
 * 重置 API Key 缓存（用于配置变更后刷新）
 */
function resetApiKeyCache() {
  _cachedApiKey = undefined;
}

module.exports = {
  generateEmbedding,
  generateEmbeddings,
  cosineSimilarity,
  isEmbeddingAvailable,
  resetApiKeyCache,
  EMBEDDING_MODEL,
  EMBEDDING_DIMENSIONS
};
