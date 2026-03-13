/**
 * 中国用户年龄层级配置
 * 用于推荐、运营、文案按世代/人生阶段区分（同样问题在不同年龄用户侧可呈现不同）。
 * 与 docs/中国用户年龄层级与产品设计.md 保持一致。
 */

// 按年龄划分的「世代」（区间不重叠：银发 55+ 优先，再 X/Y/Z/α）
const GENERATIONS = [
  { key: 'gen_alpha', name: 'α世代', nameShort: '10后', birthFrom: 2010, birthTo: null, ageMin: 0, ageMax: 14 },
  { key: 'gen_z', name: 'Z世代', nameShort: '00后', birthFrom: 1995, birthTo: 2009, ageMin: 15, ageMax: 29 },
  { key: 'gen_y', name: 'Y世代', nameShort: '90/85后', birthFrom: 1980, birthTo: 1994, ageMin: 30, ageMax: 44 },
  { key: 'gen_x', name: 'X世代', nameShort: '80/75后', birthFrom: 1965, birthTo: 1979, ageMin: 45, ageMax: 54 },
  { key: 'silver', name: '银发族', nameShort: '银发', birthFrom: null, birthTo: 1964, ageMin: 55, ageMax: null }
];

// 银发族细分（可选，用于更精细运营）
const SILVER_SUB = [
  { key: 'silver_young', name: '银发青年', ageMin: 55, ageMax: 64 },
  { key: 'silver_mid', name: '银发中年', ageMin: 65, ageMax: 74 },
  { key: 'silver_old', name: '银发老年', ageMin: 75, ageMax: null }
];

// 人生阶段（与「引力签」等产品对齐，便于推荐与文案）
const LIFE_STAGES = [
  { key: 'student_high_school', name: '高中生', ageMin: 15, ageMax: 18 },
  { key: 'student_uni', name: '高校在读', ageMin: 18, ageMax: 22 },
  { key: 'student_grad', name: '硕博在读', ageMin: 22, ageMax: 28 },
  { key: 'career_new', name: '职场新人', ageMin: 22, ageMax: 28 },
  { key: 'career_mid', name: '职场骨干', ageMin: 28, ageMax: 45 },
  { key: 'family_married', name: '已婚', ageMin: 25, ageMax: null },
  { key: 'family_with_kids', name: '已婚有娃', ageMin: 28, ageMax: null },
  { key: 'silver_active', name: '银发活跃', ageMin: 55, ageMax: 74 },
  { key: 'silver_elder', name: '银发高龄', ageMin: 75, ageMax: null }
];

// 智能体 age 标签 key（如 ai_agent_tags.category_key='age'）到世代的映射
const AGENT_AGE_TAG_TO_GENERATION = {
  preschool: 'gen_alpha',
  elementary: 'gen_alpha',
  middle_school: 'gen_alpha',
  high_school: 'gen_z',
  university: 'gen_z',
  twenties: 'gen_z',
  thirties: 'gen_y',
  forties: 'gen_y',
  fifties: 'gen_x',
  sixties: 'silver',
  seventies: 'silver',
  eighties_plus: 'silver'
};

/**
 * 根据当前年龄（或出生年）得到世代 key
 * @param {number} ageOrBirthYear - 当前年龄（岁）或出生年份（四位数）
 * @param {boolean} isBirthYear - 若为 true 则第一参数视为出生年
 * @returns {string|null} 世代 key
 */
function getGenerationKey(ageOrBirthYear, isBirthYear = false) {
  if (ageOrBirthYear == null || ageOrBirthYear === '') return null;
  const nowYear = new Date().getFullYear();
  const age = isBirthYear ? nowYear - ageOrBirthYear : ageOrBirthYear;
  // 从高到低匹配，保证 55+ 先匹配银发
  for (const g of GENERATIONS) {
    if (g.ageMin != null && age < g.ageMin) continue;
    if (g.ageMax != null && age > g.ageMax) continue;
    return g.key;
  }
  return null;
}

/**
 * 根据年龄得到主要人生阶段 key（取第一个匹配）
 * @param {number} age - 当前年龄
 * @returns {string|null}
 */
function getLifeStageKey(age) {
  if (age == null || age === '') return null;
  const stage = LIFE_STAGES.find(s => {
    if (s.ageMin != null && age < s.ageMin) return false;
    if (s.ageMax != null && age > s.ageMax) return false;
    return true;
  });
  return stage ? stage.key : null;
}

/**
 * 智能体 age 标签 key 映射到世代
 * @param {string} agentAgeTagKey - 如 'twenties', 'thirties'
 * @returns {string|null}
 */
function agentAgeTagToGeneration(agentAgeTagKey) {
  return AGENT_AGE_TAG_TO_GENERATION[agentAgeTagKey] || null;
}

module.exports = {
  GENERATIONS,
  SILVER_SUB,
  LIFE_STAGES,
  AGENT_AGE_TAG_TO_GENERATION,
  getGenerationKey,
  getLifeStageKey,
  agentAgeTagToGeneration
};
