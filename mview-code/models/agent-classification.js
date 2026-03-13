/**
 * 智能体分类与组织系统
 * 
 * 提供多维度分类、智能分组、推荐位管理
 */

const { getPool } = require('./db');
const Logger = require('../utils/logger');

// ===== 智能分类规则 =====
const CLASSIFICATION_RULES = {
  // 按场景自动分类
  scenarios: {
    'emotional_support': {
      name: '情感陪伴',
      icon: '💝',
      requiredTags: ['empathetic', 'supportive', 'listener'],
      description: '擅长倾听、共情、提供情感支持'
    },
    'learning_education': {
      name: '学习教育',
      icon: '📚',
      requiredTags: ['teacher', 'professor', 'analytical', 'patient'],
      requiredOccupations: ['teacher', 'professor', 'tutor'],
      description: '专业教学、知识传授、学习辅导'
    },
    'creative_inspiration': {
      name: '创意灵感',
      icon: '🎨',
      requiredTags: ['creative', 'artistic', 'innovative'],
      requiredOccupations: ['artist', 'designer', 'writer'],
      description: '激发创意、艺术创作、灵感启发'
    },
    'professional_consulting': {
      name: '专业咨询',
      icon: '💼',
      requiredTags: ['professional', 'expert', 'consultant'],
      requiredOccupations: ['consultant', 'expert', 'manager'],
      description: '专业建议、咨询服务、问题解决'
    },
    'entertainment_leisure': {
      name: '娱乐休闲',
      icon: '🎮',
      requiredTags: ['humorous', 'entertaining', 'fun'],
      requiredHobbies: ['gaming', 'movie', 'music'],
      description: '轻松娱乐、趣味聊天、休闲放松'
    },
    'life_assistant': {
      name: '生活助手',
      icon: '🏠',
      requiredTags: ['practical', 'helpful', 'organized'],
      description: '日常生活、实用建议、事务管理'
    }
  },
  
  // 按人群自动分类
  demographics: {
    'for_students': {
      name: '适合学生',
      icon: '🎓',
      requiredTags: ['patient', 'teacher', 'motivating'],
      ageRange: ['teen', 'young_adult']
    },
    'for_professionals': {
      name: '职场人士',
      icon: '👔',
      requiredTags: ['professional', 'efficient', 'strategic'],
      requiredOccupations: ['consultant', 'manager', 'entrepreneur']
    },
    'for_seniors': {
      name: '长者友好',
      icon: '👴',
      requiredTags: ['patient', 'gentle', 'respectful'],
      description: '语速适中、耐心细致、尊重长辈'
    },
    'for_children': {
      name: '儿童专属',
      icon: '👶',
      requiredTags: ['playful', 'educational', 'safe'],
      ageRange: ['child'],
      description: '安全内容、寓教于乐、适合儿童'
    }
  },
  
  // 按风格自动分类
  styles: {
    'serious_professional': {
      name: '严肃专业',
      icon: '🤵',
      requiredTags: ['serious', 'professional', 'formal']
    },
    'friendly_casual': {
      name: '亲切随和',
      icon: '😊',
      requiredTags: ['friendly', 'casual', 'approachable']
    },
    'humorous_witty': {
      name: '幽默风趣',
      icon: '😄',
      requiredTags: ['humorous', 'witty', 'playful']
    },
    'calm_peaceful': {
      name: '温和平静',
      icon: '🧘',
      requiredTags: ['calm', 'peaceful', 'gentle']
    }
  }
};

/**
 * 自动为智能体分类
 */
async function autoClassifyAgent(agentId) {
  const pool = getPool();
  try {
    // 获取智能体标签
    const [tags] = await pool.execute(
      `SELECT t.tag_key, t.category_key
       FROM ai_agent_tag_mapping m
       JOIN ai_agent_tags t ON m.tag_id = t.id
       WHERE m.agent_id = ? AND t.enabled = 1`,
      [agentId]
    );
    
    const tagKeys = tags.map(t => t.tag_key);
    const occupations = tags.filter(t => t.category_key === 'occupation').map(t => t.tag_key);
    const hobbies = tags.filter(t => t.category_key === 'hobby').map(t => t.tag_key);
    const personalities = tags.filter(t => t.category_key === 'personality').map(t => t.tag_key);
    
    const classifications = {
      scenarios: [],
      demographics: [],
      styles: []
    };
    
    // 场景分类
    Object.entries(CLASSIFICATION_RULES.scenarios).forEach(([key, rule]) => {
      const hasRequiredTags = rule.requiredTags?.some(t => tagKeys.includes(t)) || false;
      const hasRequiredOccupations = rule.requiredOccupations?.some(o => occupations.includes(o)) || false;
      const hasRequiredHobbies = rule.requiredHobbies?.some(h => hobbies.includes(h)) || false;
      
      if (hasRequiredTags || hasRequiredOccupations || hasRequiredHobbies) {
        classifications.scenarios.push({ key, ...rule });
      }
    });
    
    // 人群分类
    Object.entries(CLASSIFICATION_RULES.demographics).forEach(([key, rule]) => {
      const hasRequiredTags = rule.requiredTags?.some(t => tagKeys.includes(t)) || false;
      const hasRequiredOccupations = rule.requiredOccupations?.some(o => occupations.includes(o)) || false;
      
      if (hasRequiredTags || hasRequiredOccupations) {
        classifications.demographics.push({ key, ...rule });
      }
    });
    
    // 风格分类
    Object.entries(CLASSIFICATION_RULES.styles).forEach(([key, rule]) => {
      const matchCount = rule.requiredTags?.filter(t => personalities.includes(t)).length || 0;
      if (matchCount >= (rule.requiredTags?.length || 1) / 2) { // 至少匹配一半
        classifications.styles.push({ key, ...rule });
      }
    });
    
    return classifications;
  } catch (e) {
    Logger.error('智能体自动分类失败', { agentId, error: e.message });
    return { scenarios: [], demographics: [], styles: [] };
  }
}

/**
 * 获取分类下的智能体列表
 */
async function getAgentsByClassification(classificationType, classificationKey, options = {}) {
  const { limit = 20, offset = 0 } = options;
  const pool = getPool();
  
  try {
    const rule = CLASSIFICATION_RULES[classificationType]?.[classificationKey];
    if (!rule) {
      throw new Error('未知的分类规则');
    }
    
    // 构建查询条件
    let query = `
      SELECT DISTINCT a.id, a.agent_key, a.agent_name, a.description, a.avatar_url, 
             a.usage_count, a.priority
      FROM ai_agents a
      JOIN ai_agent_tag_mapping m ON a.id = m.agent_id
      JOIN ai_agent_tags t ON m.tag_id = t.id
      WHERE a.enabled = 1
    `;
    
    const conditions = [];
    const params = [];
    
    if (rule.requiredTags && rule.requiredTags.length > 0) {
      conditions.push(`t.tag_key IN (${rule.requiredTags.map(() => '?').join(',')})`);
      params.push(...rule.requiredTags);
    }
    
    if (conditions.length > 0) {
      query += ` AND (${conditions.join(' OR ')})`;
    }
    
    query += ` ORDER BY a.usage_count DESC, a.priority ASC LIMIT ? OFFSET ?`;
    params.push(limit, offset);
    
    const [agents] = await pool.execute(query, params);
    
    return {
      classification: { type: classificationType, key: classificationKey, ...rule },
      agents,
      total: agents.length
    };
  } catch (e) {
    Logger.error('获取分类智能体失败', { classificationType, classificationKey, error: e.message });
    throw e;
  }
}

/**
 * 获取所有分类（用于前端展示分类导航）
 */
function getAllClassifications() {
  return {
    scenarios: Object.entries(CLASSIFICATION_RULES.scenarios).map(([key, rule]) => ({
      key,
      ...rule
    })),
    demographics: Object.entries(CLASSIFICATION_RULES.demographics).map(([key, rule]) => ({
      key,
      ...rule
    })),
    styles: Object.entries(CLASSIFICATION_RULES.styles).map(([key, rule]) => ({
      key,
      ...rule
    }))
  };
}

module.exports = {
  autoClassifyAgent,
  getAgentsByClassification,
  getAllClassifications,
  CLASSIFICATION_RULES
};
