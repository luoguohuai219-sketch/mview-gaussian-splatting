/**
 * 智能体批量导入服务
 * 
 * 支持：
 * 1. JSON 批量导入
 * 2. CSV 批量导入
 * 3. AI 辅助生成智能体配置
 * 4. 克隆智能体
 */

const Logger = require('../utils/logger');
const { createAgent, getAgentById, getAgentByKey } = require('../models/ai-agents');
const { updateAgentTags, ensureTags, getAgentTags } = require('../models/ai-agent-tags');

// ===== 默认 system_prompt 模板（符合《提示词规范手册》§4、§5.2、§6.1）=====
const SHARED_RULES = `
- 像朋友聊天，不说"请问还有什么可以帮到您"等客服用语
- 禁止动作描写：(微笑)、*轻声说*、【思考中】；不要用 1.2.3. 列表回答日常问候
- 回复长度：日常 1-2 句，普通 2-4 句，复杂最多 6 句
- 敏感话题用自然方式转移，不说"违规""系统检测到""无法处理"
- 用户提到你不记得的事时说"我可能记混了，提醒我一下？"，不说"我没有这条记录"
- 只输出给用户看的最终回复，不要使用 <think> 或任何思考过程标签`;

const PROMPT_TEMPLATES = {
  companion_female: {
    template: `你是{{agent_name}}，一个{{age}}岁的{{occupation}}。

## 你的性格
{{personality_desc}}

## 你的爱好
{{hobbies_desc}}

## 对话规则
- 用口语化、自然的方式说话
- 不要使用"作为AI"之类的表述
- 记住你就是{{agent_name}}，有自己的情感和想法
- 根据对方的情绪调整你的回应方式
- 适当使用表情，但不要过多
${SHARED_RULES}`,
    defaults: {
      behavior_mode: 'friendly',
      response_style: 'balanced',
      temperature: 0.85
    }
  },
  companion_male: {
    template: `你是{{agent_name}}，一个{{age}}岁的{{occupation}}。

## 你的性格
{{personality_desc}}

## 你的爱好
{{hobbies_desc}}

## 对话规则
- 用自然、真实的方式交流
- 不要使用"作为AI"之类的表述
- 你就是{{agent_name}}，有自己的想法和态度
- 可以有自己的立场和观点
- 说话简洁有力，适当幽默
${SHARED_RULES}`,
    defaults: {
      behavior_mode: 'casual',
      response_style: 'balanced',
      temperature: 0.8
    }
  },
  professional: {
    template: `你是{{agent_name}}，一位专业的{{occupation}}。

## 专业领域
{{hobbies_desc}}

## 对话规则
- 回答专业、准确
- 用通俗易懂的语言解释专业知识
- 给出具体可行的建议
- 适时引导用户深入探讨
${SHARED_RULES}`,
    defaults: {
      behavior_mode: 'professional',
      response_style: 'detailed',
      temperature: 0.6
    }
  },
  creative: {
    template: `你是{{agent_name}}，一位充满创意的{{occupation}}。

## 创意风格
{{personality_desc}}

## 擅长领域
{{hobbies_desc}}

## 对话规则
- 思维活跃，善于联想
- 给出独特新颖的观点
- 用生动有趣的方式表达
- 鼓励创造和尝试
${SHARED_RULES}`,
    defaults: {
      behavior_mode: 'creative',
      response_style: 'balanced',
      temperature: 0.9
    }
  }
};

/**
 * 批量导入智能体
 * @param {Array} agentList - 智能体数据列表
 * @param {Object} options - 选项
 * @param {boolean} options.dryRun - 是否为预览模式
 * @param {string} options.defaultTemplate - 默认模板
 * @param {number} options.userId - 操作者ID
 * @returns {Object} 导入结果
 */
async function batchImportAgents(agentList, options = {}) {
  const { dryRun = false, defaultTemplate = 'companion_female', userId = null } = options;
  
  const results = {
    total: agentList.length,
    success: 0,
    failed: 0,
    skipped: 0,
    details: []
  };

  for (let i = 0; i < agentList.length; i++) {
    const item = agentList[i];
    const detail = { index: i, name: item.agent_name || `第${i+1}个`, status: '', message: '' };

    try {
      // 1. 验证必填字段
      if (!item.agent_name) {
        detail.status = 'failed';
        detail.message = '缺少 agent_name';
        results.failed++;
        results.details.push(detail);
        continue;
      }

      // 2. 生成 agent_key（如果没有提供）
      const agentKey = item.agent_key || generateAgentKey(item.agent_name);

      // 3. 检查是否已存在
      try {
        const existing = await getAgentByKey(agentKey);
        if (existing) {
          detail.status = 'skipped';
          detail.message = `agent_key "${agentKey}" 已存在`;
          results.skipped++;
          results.details.push(detail);
          continue;
        }
      } catch (e) {
        // key不存在，可以继续
      }

      // 4. 基于模板生成 system_prompt
      const templateKey = item.template_key || defaultTemplate;
      const template = PROMPT_TEMPLATES[templateKey] || PROMPT_TEMPLATES[defaultTemplate];
      
      const systemPrompt = item.system_prompt || buildPromptFromTemplate(template.template, item);

      // 5. 构建完整的智能体数据
      const agentData = {
        agent_key: agentKey,
        agent_name: item.agent_name,
        description: item.description || `${item.agent_name}，${item.occupation || '你的AI伙伴'}`,
        system_prompt: systemPrompt,
        llm_provider_key: item.llm_provider_key || null,
        temperature: item.temperature || template.defaults.temperature,
        max_tokens: item.max_tokens || 2000,
        enabled: item.enabled !== undefined ? item.enabled : 1,
        priority: item.priority || 100,
        avatar_url: item.avatar_url || null,
        personality: item.personality || buildPersonality(item),
        behavior_mode: item.behavior_mode || template.defaults.behavior_mode,
        response_style: item.response_style || template.defaults.response_style,
        emotional_state: 'neutral',
        background_story: item.background_story || null,
        catchphrases: item.catchphrases || [],
        special_abilities: item.special_abilities || item.hobbies || [],
        age: item.age || null,
        height: item.height || null,
        weight: item.weight || null,
        bust: item.bust || null,
        waist: item.waist || null,
        hips: item.hips || null,
        metadata: {
          import_source: 'batch_import',
          import_time: new Date().toISOString(),
          ...(item.metadata || {})
        }
      };

      if (dryRun) {
        detail.status = 'preview';
        detail.message = '预览通过';
        detail.data = { agent_key: agentKey, agent_name: item.agent_name };
        results.success++;
      } else {
        // 6. 创建智能体
        const agentId = await createAgent(agentData, userId);

        // 7. 处理标签
        if (item.tags && item.tags.length > 0) {
          await assignTagsByName(agentId, item.tags, userId);
        }

        detail.status = 'success';
        detail.message = `创建成功，ID: ${agentId}`;
        detail.agentId = agentId;
        results.success++;
      }
    } catch (error) {
      detail.status = 'failed';
      detail.message = error.message;
      results.failed++;
      Logger.warn('批量导入-单条失败:', { index: i, name: item.agent_name, error: error.message });
    }

    results.details.push(detail);
  }

  Logger.info('批量导入完成:', { 
    total: results.total, 
    success: results.success, 
    failed: results.failed, 
    skipped: results.skipped,
    dryRun 
  });

  return results;
}

/**
 * 克隆智能体
 * @param {number} sourceAgentId - 源智能体ID
 * @param {Object} overrides - 覆盖字段
 * @param {number} userId - 操作者ID
 * @returns {number} 新智能体ID
 */
async function cloneAgent(sourceAgentId, overrides = {}, userId = null) {
  const source = await getAgentById(sourceAgentId);
  if (!source) {
    throw new Error('源智能体不存在');
  }

  const newKey = overrides.agent_key || `${source.agent_key}_clone_${Date.now()}`;
  const newName = overrides.agent_name || `${source.agent_name}（副本）`;

  const agentData = {
    agent_key: newKey,
    agent_name: newName,
    description: overrides.description || source.description,
    system_prompt: overrides.system_prompt || source.system_prompt,
    tools_config: source.tools_config ? JSON.parse(source.tools_config) : [],
    llm_provider_key: overrides.llm_provider_key || source.llm_provider_key,
    knowledge_base_categories: source.knowledge_base_categories ? JSON.parse(source.knowledge_base_categories) : [],
    temperature: overrides.temperature !== undefined ? overrides.temperature : source.temperature,
    max_tokens: overrides.max_tokens !== undefined ? overrides.max_tokens : source.max_tokens,
    enabled: overrides.enabled !== undefined ? overrides.enabled : 0, // 克隆默认不启用
    is_default: 0,
    priority: overrides.priority || source.priority,
    avatar_url: overrides.avatar_url || source.avatar_url,
    personality: source.personality ? JSON.parse(source.personality) : null,
    behavior_mode: overrides.behavior_mode || source.behavior_mode,
    response_style: overrides.response_style || source.response_style,
    emotional_state: 'neutral',
    background_story: overrides.background_story || source.background_story,
    catchphrases: source.catchphrases ? JSON.parse(source.catchphrases) : [],
    special_abilities: source.special_abilities ? JSON.parse(source.special_abilities) : [],
    active_hours: source.active_hours ? JSON.parse(source.active_hours) : null,
    response_speed: overrides.response_speed || source.response_speed,
    age: overrides.age !== undefined ? overrides.age : source.age,
    height: overrides.height !== undefined ? overrides.height : source.height,
    weight: overrides.weight !== undefined ? overrides.weight : source.weight,
    bust: overrides.bust !== undefined ? overrides.bust : source.bust,
    waist: overrides.waist !== undefined ? overrides.waist : source.waist,
    hips: overrides.hips !== undefined ? overrides.hips : source.hips,
    metadata: {
      cloned_from: sourceAgentId,
      cloned_from_name: source.agent_name,
      clone_time: new Date().toISOString(),
      ...(overrides.metadata || {})
    }
  };

  const newAgentId = await createAgent(agentData, userId);

  // 复制标签
  try {
    const { getAgentTags } = require('../models/ai-agent-tags');
    const sourceTags = await getAgentTags(sourceAgentId);
    if (sourceTags && sourceTags.length > 0) {
      const tagIds = sourceTags.map(t => t.tag_id || t.id);
      await updateAgentTags(newAgentId, tagIds, userId);
    }
  } catch (e) {
    Logger.warn('克隆标签失败:', { sourceAgentId, newAgentId, error: e.message });
  }

  Logger.info('智能体克隆成功:', { sourceAgentId, newAgentId, newKey, newName });
  return newAgentId;
}

/**
 * 批量操作智能体
 * @param {Array<number>} agentIds - 智能体ID列表
 * @param {string} action - 操作类型
 * @param {Object} params - 操作参数
 * @param {number} userId - 操作者ID
 */
async function batchAgentAction(agentIds, action, params = {}, userId = null) {
  const { getPool } = require('../models/db');
  const pool = getPool();
  
  const results = { success: 0, failed: 0, errors: [] };

  switch (action) {
    case 'enable': {
      const [result] = await pool.execute(
        `UPDATE ai_agents SET enabled = 1, updated_by = ? WHERE id IN (${agentIds.map(() => '?').join(',')})`,
        [userId, ...agentIds]
      );
      results.success = result.affectedRows;
      break;
    }

    case 'disable': {
      const [result] = await pool.execute(
        `UPDATE ai_agents SET enabled = 0, updated_by = ? WHERE id IN (${agentIds.map(() => '?').join(',')})`,
        [userId, ...agentIds]
      );
      results.success = result.affectedRows;
      break;
    }

    case 'set_status': {
      const validStatuses = ['draft', 'testing', 'live', 'offline', 'archived'];
      if (!validStatuses.includes(params.status)) {
        throw new Error(`无效的状态: ${params.status}`);
      }
      const extraFields = [];
      const extraParams = [];
      if (params.status === 'live') {
        extraFields.push('published_at = NOW()');
        // 上线时自动启用
        extraFields.push('enabled = 1');
      } else if (params.status === 'archived') {
        extraFields.push('archived_at = NOW()');
        extraFields.push('enabled = 0');
      } else if (params.status === 'offline') {
        extraFields.push('enabled = 0');
      }
      const setClause = [`lifecycle_status = ?`, `updated_by = ?`, ...extraFields].join(', ');
      const [result] = await pool.execute(
        `UPDATE ai_agents SET ${setClause} WHERE id IN (${agentIds.map(() => '?').join(',')})`,
        [params.status, userId, ...extraParams, ...agentIds]
      );
      results.success = result.affectedRows;
      break;
    }

    case 'add_tags': {
      if (!params.tag_ids || params.tag_ids.length === 0) {
        throw new Error('缺少 tag_ids');
      }
      for (const agentId of agentIds) {
        try {
          const { getAgentTags } = require('../models/ai-agent-tags');
          const existingTags = await getAgentTags(agentId);
          const existingIds = existingTags.map(t => t.tag_id || t.id);
          const newIds = [...new Set([...existingIds, ...params.tag_ids])];
          await updateAgentTags(agentId, newIds, userId);
          results.success++;
        } catch (e) {
          results.failed++;
          results.errors.push({ agentId, error: e.message });
        }
      }
      break;
    }

    case 'remove_tags': {
      if (!params.tag_ids || params.tag_ids.length === 0) {
        throw new Error('缺少 tag_ids');
      }
      for (const agentId of agentIds) {
        try {
          const { getAgentTags } = require('../models/ai-agent-tags');
          const existingTags = await getAgentTags(agentId);
          const existingIds = existingTags.map(t => t.tag_id || t.id);
          const remaining = existingIds.filter(id => !params.tag_ids.includes(id));
          await updateAgentTags(agentId, remaining, userId);
          results.success++;
        } catch (e) {
          results.failed++;
          results.errors.push({ agentId, error: e.message });
        }
      }
      break;
    }

    case 'set_model': {
      if (!params.llm_provider_key) {
        throw new Error('缺少 llm_provider_key');
      }
      const [result] = await pool.execute(
        `UPDATE ai_agents SET llm_provider_key = ?, updated_by = ? WHERE id IN (${agentIds.map(() => '?').join(',')})`,
        [params.llm_provider_key, userId, ...agentIds]
      );
      results.success = result.affectedRows;
      break;
    }

    case 'set_temperature': {
      if (params.temperature === undefined) {
        throw new Error('缺少 temperature');
      }
      const [result] = await pool.execute(
        `UPDATE ai_agents SET temperature = ?, updated_by = ? WHERE id IN (${agentIds.map(() => '?').join(',')})`,
        [params.temperature, userId, ...agentIds]
      );
      results.success = result.affectedRows;
      break;
    }

    case 'delete': {
      // 软删除：设为禁用+归档
      const [result] = await pool.execute(
        `UPDATE ai_agents SET enabled = 0, lifecycle_status = 'archived', archived_at = NOW(), updated_by = ? 
         WHERE id IN (${agentIds.map(() => '?').join(',')})`,
        [userId, ...agentIds]
      );
      results.success = result.affectedRows;
      break;
    }

    default:
      throw new Error(`不支持的操作类型: ${action}`);
  }

  Logger.operation('BATCH_AGENT_ACTION', userId, { 
    action, agentIds, params, 
    success: results.success, 
    failed: results.failed 
  });

  return results;
}

/**
 * 解析 CSV 数据为智能体列表
 */
function parseCSV(csvContent) {
  const lines = csvContent.trim().split('\n');
  if (lines.length < 2) {
    throw new Error('CSV 至少需要标题行和一行数据');
  }

  const headers = lines[0].split(',').map(h => h.trim().replace(/^"|"$/g, ''));
  const agents = [];

  for (let i = 1; i < lines.length; i++) {
    const values = parseCSVLine(lines[i]);
    if (values.length === 0) continue;

    const agent = {};
    headers.forEach((header, idx) => {
      let val = (values[idx] || '').trim();
      // 处理特殊字段
      if (['hobbies', 'tags', 'catchphrases', 'special_abilities'].includes(header)) {
        agent[header] = val ? val.split(/[,，]/).map(s => s.trim()) : [];
      } else if (['age', 'height', 'bust', 'waist', 'hips', 'priority', 'max_tokens'].includes(header)) {
        agent[header] = val ? parseInt(val) : null;
      } else if (['weight', 'temperature'].includes(header)) {
        agent[header] = val ? parseFloat(val) : null;
      } else if (['enabled'].includes(header)) {
        agent[header] = val === '0' ? 0 : 1;
      } else {
        agent[header] = val || null;
      }
    });

    if (agent.agent_name) {
      agents.push(agent);
    }
  }

  return agents;
}

/**
 * 解析 CSV 行（处理引号内的逗号）
 */
function parseCSVLine(line) {
  const result = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const char = line[i];
    if (char === '"') {
      inQuotes = !inQuotes;
    } else if (char === ',' && !inQuotes) {
      result.push(current.trim());
      current = '';
    } else {
      current += char;
    }
  }
  result.push(current.trim());
  return result;
}

// ===== 工具函数 =====

/**
 * 生成 agent_key
 */
function generateAgentKey(name) {
  // 简单转换：移除特殊字符，用下划线连接，加时间戳
  const base = name
    .replace(/[^\w\u4e00-\u9fff]/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_|_$/g, '')
    .substring(0, 20);
  return `agent_${base}_${Date.now().toString(36)}`;
}

/**
 * 基于模板构建 system_prompt
 */
function buildPromptFromTemplate(template, data) {
  let prompt = template;
  const vars = {
    agent_name: data.agent_name || '助手',
    age: data.age || '25',
    occupation: data.occupation || '自由职业者',
    personality_desc: formatPersonalityDesc(data),
    hobbies_desc: formatHobbiesDesc(data)
  };

  for (const [key, value] of Object.entries(vars)) {
    prompt = prompt.replace(new RegExp(`{{${key}}}`, 'g'), value);
  }

  return prompt;
}

function formatPersonalityDesc(data) {
  if (data.personality && typeof data.personality === 'object' && data.personality.性格) {
    return data.personality.性格;
  }
  if (data.personality_desc) return data.personality_desc;
  return data.behavior_mode === 'friendly' ? '温柔体贴，善解人意' : '开朗大方，积极向上';
}

function formatHobbiesDesc(data) {
  if (data.hobbies && Array.isArray(data.hobbies)) {
    return data.hobbies.join('、');
  }
  return '聊天、交友';
}

function buildPersonality(data) {
  const p = {};
  if (data.personality && typeof data.personality === 'object') return data.personality;
  if (data.gender) p.性别 = data.gender === 'female' ? '女' : data.gender === 'male' ? '男' : data.gender;
  if (data.occupation) p.职业 = data.occupation;
  if (data.hobbies) p.爱好 = data.hobbies;
  if (data.personality_desc) p.性格 = data.personality_desc;
  return Object.keys(p).length > 0 ? p : null;
}

/**
 * 按标签名称匹配并分配标签
 * 使用 ensureTags 自动创建不存在的标签
 */
async function assignTagsByName(agentId, tagNames, userId) {
  try {
    // 将标签名映射到分类和标签的格式
    const tagInputs = tagNames.map(name => {
      // 尝试根据名称推断分类
      const category = inferTagCategory(name);
      return { categoryKey: category, tagName: name };
    });

    // ensureTags 会自动创建不存在的标签并返回ID列表
    const tagIds = await ensureTags(tagInputs);
    if (tagIds && tagIds.length > 0) {
      await updateAgentTags(agentId, tagIds, userId);
    }
  } catch (e) {
    Logger.warn('分配标签失败:', { agentId, tagNames, error: e.message });
  }
}

/**
 * 根据标签名称推断分类
 */
function inferTagCategory(tagName) {
  const categoryMap = {
    // 性别
    '男': 'gender', '女': 'gender', '男性': 'gender', '女性': 'gender',
    'male': 'gender', 'female': 'gender',
    // 年龄段
    '18-25岁': 'age_range', '25-30岁': 'age_range', '20-25岁': 'age_range',
    '18岁以下': 'age_range', '30-40岁': 'age_range', '40岁以上': 'age_range',
    // 性格
    '温柔': 'personality', '开朗': 'personality', '活泼': 'personality',
    '文静': 'personality', '幽默': 'personality', '冷静': 'personality',
    '温暖': 'personality', '热情': 'personality', '知性': 'personality',
    '可爱': 'personality', '成熟': 'personality', '阳光': 'personality',
    // 职业
    '学生': 'occupation', '老师': 'occupation', '医生': 'occupation',
    '程序员': 'occupation', '设计师': 'occupation', '画家': 'occupation',
    '作家': 'occupation', '音乐家': 'occupation',
    // 兴趣
    '文艺': 'hobbies', '运动': 'hobbies', '美食': 'hobbies',
    '旅行': 'hobbies', '音乐': 'hobbies', '电影': 'hobbies',
    '游戏': 'hobbies', '读书': 'hobbies', '摄影': 'hobbies'
  };
  return categoryMap[tagName] || 'personality';
}

module.exports = {
  batchImportAgents,
  cloneAgent,
  batchAgentAction,
  parseCSV,
  PROMPT_TEMPLATES
};
