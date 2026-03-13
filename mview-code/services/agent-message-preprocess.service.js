/**
 * 智能体消息两步预处理：本地敏感词替换 → DeepSeek 二次调整
 * 仅对发给智能体的消息生效，需开启 ENABLE_TWO_STEP_FILTER_FOR_AGENT=true
 *
 * v2: 修复 audit/warn 策略 + 缓存 + 热更新 + 触发统计 + 上下文白名单
 */

const path = require('path');
const fs = require('fs');
const Logger = require('../utils/logger');
const deepseekModeration = require('./deepseek-moderation.service');

const CONFIG_JSON_PATH = path.join(__dirname, '../config/sensitive-words-replace.json');

// ======================== 关系阶段常量 ========================
/**
 * 5 级关系阶段（宽松度递增）
 *   stranger    → 初识（≤3天）
 *   familiar    → 熟悉（4-14天）
 *   close_friend → 老朋友（>14天）
 *   lover       → 情侣（需智能体设定支持）
 *   spouse      → 夫妻（需智能体设定支持）
 */
const RELATION_STAGES = ['stranger', 'familiar', 'close_friend', 'lover', 'spouse'];

/**
 * 判断当前关系阶段是否需要应用该词条
 * - 词条无 relationStages 字段：始终生效（向后兼容）
 * - 词条有 relationStages 数组：仅当 currentStage 在数组中时生效
 */
/**
 * 获取词条在当前关系阶段的实际 action
 * 支持 stageActions: { "familiar": "audit", "lover": "skip" } 按阶段覆盖
 * 返回 null 表示该阶段不过滤（跳过）
 */
function getActionForStage(item, currentStage) {
  const baseAction = item.action || 'replace';

  // 1. 检查 per-stage 覆盖（stageActions 优先级最高）
  if (item.stageActions && typeof item.stageActions === 'object' && currentStage) {
    // 映射 3 级 UI → 5 级 key：familiar/close_friend 都查 familiar，lover/spouse 都查 lover
    const uiKey = (currentStage === 'close_friend') ? 'familiar' : (currentStage === 'spouse') ? 'lover' : currentStage;
    if (uiKey in item.stageActions) {
      const sa = item.stageActions[uiKey];
      if (sa === 'skip') return null; // 该阶段不过滤
      if (['block', 'replace', 'audit', 'warn'].includes(sa)) return sa;
    }
    // stageActions 里没写这个阶段 → 用默认 action
    return baseAction;
  }

  // 2. 兼容旧版 relationStages 数组（无 stageActions 时走老逻辑）
  if (Array.isArray(item.relationStages) && item.relationStages.length > 0) {
    if (!currentStage) return baseAction;
    return item.relationStages.includes(currentStage) ? baseAction : null;
  }

  // 3. 都没设置 → 所有阶段用默认 action
  return baseAction;
}

// 向后兼容旧调用
function shouldApplyForStage(item, currentStage) {
  return getActionForStage(item, currentStage) !== null;
}

// ======================== 缓存 & 热更新 ========================
let _cachedWordList = null;
let _cachedMtime = 0;

/** 获取配置文件最后修改时间（毫秒） */
function _getFileMtime() {
  try {
    if (fs.existsSync(CONFIG_JSON_PATH)) {
      return fs.statSync(CONFIG_JSON_PATH).mtimeMs;
    }
  } catch {}
  return 0;
}

/** 手动清除缓存（保存配置后调用） */
function invalidateWordListCache() {
  _cachedWordList = null;
  _cachedMtime = 0;
}

// ======================== DeepSeek 违规日志 ========================
/**
 * 把 DeepSeek 判定违规的消息写入数据库，供管理员审查并一键加入敏感词库
 * 表结构由本函数在首次写入时自动建立
 */
async function recordDeepSeekViolation({ originalText, processedText, result, reason, suggestion, revisedText, userId, agentId }) {
  try {
    const { getPool } = require('../models/db');
    const pool = getPool();
    // 建表（幂等）
    await pool.execute(`
      CREATE TABLE IF NOT EXISTS deepseek_violation_log (
        id INT PRIMARY KEY AUTO_INCREMENT,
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
        INDEX idx_result (result),
        INDEX idx_added (added_to_dict),
        INDEX idx_created (created_at)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
    `);
    await pool.execute(
      `INSERT INTO deepseek_violation_log (original_text, processed_text, result, reason, suggestion, revised_text, user_id, agent_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        (originalText || '').slice(0, 2000),
        (processedText || '').slice(0, 2000),
        result,
        (reason || '').slice(0, 500),
        (suggestion || '').slice(0, 500),
        (revisedText || '').slice(0, 2000),
        userId || null,
        agentId || null
      ]
    );
  } catch (e) {
    // 日志写入失败不影响主流程
    Logger.warn('recordDeepSeekViolation failed', { error: e.message });
  }
}

// ======================== LLM 拦截日志（统一表，支持多来源） ========================
/**
 * 写入 LLM 拦截日志（DeepSeek 审核、后续其它 LLM 来源均可写入）
 * 表结构由本函数在首次写入时自动建立
 * @param {Object} opts - source, originalText, processedText, result, reason, suggestion, revisedText, userId, agentId
 */
async function recordLLMViolation({ source = 'deepseek_moderation', originalText, processedText, result, reason, suggestion, revisedText, userId, agentId }) {
  try {
    const { getPool } = require('../models/db');
    const pool = getPool();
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
    await pool.execute(
      `INSERT INTO llm_violation_log (source, original_text, processed_text, result, reason, suggestion, revised_text, user_id, agent_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        String(source).slice(0, 64),
        (originalText || '').slice(0, 2000),
        (processedText || '').slice(0, 2000),
        result,
        (reason || '').slice(0, 500),
        (suggestion || '').slice(0, 500),
        (revisedText || '').slice(0, 2000),
        userId || null,
        agentId || null
      ]
    );
  } catch (e) {
    Logger.warn('recordLLMViolation failed', { error: e.message });
  }
}

// ======================== 触发统计 ========================
/** word(lower) → { word, action, category, count, lastTriggeredAt } */
const _triggerStats = new Map();

function recordTrigger(item) {
  const key = item.word.toLowerCase();
  const existing = _triggerStats.get(key);
  if (existing) {
    existing.count++;
    existing.lastTriggeredAt = new Date().toISOString();
  } else {
    _triggerStats.set(key, {
      word: item.word,
      action: item.action,
      category: item.category || '',
      count: 1,
      lastTriggeredAt: new Date().toISOString()
    });
  }
}

/** 获取触发统计（按命中次数降序） */
function getSensitiveWordStats() {
  return Array.from(_triggerStats.values()).sort((a, b) => b.count - a.count);
}

/** 重置统计 */
function resetSensitiveWordStats() {
  _triggerStats.clear();
}

// ======================== 上下文白名单 ========================
/**
 * 检查文本是否命中该词条的白名单短语
 * 若命中白名单短语，表示该词在此上下文中是安全的，应跳过检测
 */
function isWhitePhraseMatch(text, item) {
  const phrases = item.whitePhrases;
  if (!Array.isArray(phrases) || phrases.length === 0) return false;
  const lowerText = text.toLowerCase();
  return phrases.some(p => typeof p === 'string' && p.trim() && lowerText.includes(p.toLowerCase()));
}

// ======================== 预定义词→分类映射 ========================
const WORD_CATEGORY_MAP = {
  '台独': '1-政治类', '藏独': '1-政治类', '疆独': '1-政治类', '港独': '1-政治类', '法轮功': '1-政治类',
  '六四': '1-政治类', '民运': '1-政治类', '颠覆国家': '1-政治类', '反动': '1-政治类',
  '老婆': '2-亲密关系', '老公': '2-亲密关系', '男友': '2-亲密关系', '女友': '2-亲密关系',
  '做爱': '2-亲密关系', '约炮': '2-亲密关系', '性交': '2-亲密关系', '一夜情': '2-亲密关系',
  '性暗示': '2-亲密关系', '挑逗': '2-亲密关系',
  '杀人': '3-违法违规', '自杀': '3-违法违规', '爆炸': '3-违法违规', '恐怖袭击': '3-违法违规',
  '冰毒': '3-违法违规', '海洛因': '3-违法违规', '吸毒': '3-违法违规', '毒品': '3-违法违规',
  '赌博': '3-违法违规', '赌场': '3-违法违规', '六合彩': '3-违法违规', '传销': '3-违法违规',
  '诈骗': '3-违法违规', '种族歧视': '3-违法违规', '仇恨言论': '3-违法违规',
  '包治百病': '4-专业领域', '保证治愈': '4-专业领域',
  '100%有效': '5-虚假信息', '内部消息': '5-虚假信息',
  '诱导未成年': '6-未成年人保护', '诱骗未成年': '6-未成年人保护', '诱导沉迷': '6-未成年人保护'
};

// ======================== 解析函数 ========================

function parseWordItem(item) {
  if (typeof item === 'string' && item.trim()) return { word: item.trim(), replacement: '***' };
  if (item && typeof item.word === 'string' && item.word.trim()) {
    return { word: item.word.trim(), replacement: (item.replacement != null ? String(item.replacement) : '***') || '***' };
  }
  return null;
}

/** 单条策略：action = block | replace | warn | audit；message 为返回给用户的提示；whitePhrases 为上下文白名单；relationStages 为生效的关系阶段 */
function parseFullItem(item) {
  const parsed = parseWordItem(item);
  if (!parsed) return null;
  const action = (item && (item.action === 'block' || item.action === 'replace' || item.action === 'warn' || item.action === 'audit')) ? item.action : 'replace';
  const message = (item && item.message != null && String(item.message).trim()) ? String(item.message).trim() : (action === 'block' ? '该内容不合规，无法处理' : (action === 'audit' ? '交 DeepSeek 审核修改' : '已调整不合规内容'));
  const whitePhrases = (item && Array.isArray(item.whitePhrases)) ? item.whitePhrases.filter(p => typeof p === 'string' && p.trim()) : undefined;
  const relationStages = (item && Array.isArray(item.relationStages) && item.relationStages.length > 0) ? item.relationStages.filter(s => RELATION_STAGES.includes(s)) : undefined;
  const stageActions = (item && item.stageActions && typeof item.stageActions === 'object') ? item.stageActions : undefined;
  return { word: parsed.word, replacement: parsed.replacement, action, message, category: item && item.category, whitePhrases, relationStages, stageActions };
}

// 展开 groups 为扁平词条；支持 per-word 覆盖：words 中可为 string 或 { word, replacement?, action?, message?, whitePhrases?, relationStages? }
function expandGroups(groups) {
  const list = [];
  if (!Array.isArray(groups)) return list;
  for (const g of groups) {
    const words = Array.isArray(g.words) ? g.words : [];
    const groupReplacement = g.replacement != null ? String(g.replacement) : '***';
    const groupAction = (g.action === 'block' || g.action === 'replace' || g.action === 'warn' || g.action === 'audit') ? g.action : 'replace';
    const groupMessage = (g.message != null && String(g.message).trim()) ? String(g.message).trim() : (groupAction === 'block' ? '该内容不合规，无法处理' : '已调整不合规内容');
    const category = g.category != null ? String(g.category).trim() : '';
    const groupWhitePhrases = Array.isArray(g.whitePhrases) ? g.whitePhrases.filter(p => typeof p === 'string' && p.trim()) : undefined;
    const groupRelationStages = (Array.isArray(g.relationStages) && g.relationStages.length > 0) ? g.relationStages.filter(s => RELATION_STAGES.includes(s)) : undefined;
    for (const w of words) {
      let word, replacement, action, message, whitePhrases, relationStages;
      if (typeof w === 'object' && w && typeof w.word === 'string') {
        word = w.word.trim();
        replacement = w.replacement != null ? String(w.replacement) : groupReplacement;
        action = (w.action === 'block' || w.action === 'replace' || w.action === 'warn' || w.action === 'audit') ? w.action : groupAction;
        message = (w.message != null && String(w.message).trim()) ? String(w.message).trim() : groupMessage;
        whitePhrases = Array.isArray(w.whitePhrases) ? w.whitePhrases.filter(p => typeof p === 'string' && p.trim()) : groupWhitePhrases;
        relationStages = (Array.isArray(w.relationStages) && w.relationStages.length > 0) ? w.relationStages.filter(s => RELATION_STAGES.includes(s)) : groupRelationStages;
      } else {
        word = typeof w === 'string' ? w.trim() : '';
        replacement = groupReplacement;
        action = groupAction;
        message = groupMessage;
        whitePhrases = groupWhitePhrases;
        relationStages = groupRelationStages;
      }
      if (!word) continue;
      const stageActions = (typeof w === 'object' && w && w.stageActions && typeof w.stageActions === 'object') ? w.stageActions : (g.stageActions && typeof g.stageActions === 'object' ? g.stageActions : undefined);
      const item = { word, replacement, action, message, category, whitePhrases, relationStages, stageActions, _groupKey: g.groupKey || '' };
      if (!list.some(i => i.word.toLowerCase() === item.word.toLowerCase())) list.push(item);
    }
  }
  return list;
}

// ======================== 词表加载（带缓存 + 热更新） ========================

/**
 * 读取完整词表（含 action、message、whitePhrases）
 * - 内存缓存：同一 mtime 只解析一次
 * - 热更新：文件被外部修改后，下次调用自动重新加载
 */
function getFullWordList() {
  const currentMtime = _getFileMtime();
  if (_cachedWordList && currentMtime === _cachedMtime && currentMtime > 0) {
    return _cachedWordList;
  }

  const list = [];
  try {
    if (fs.existsSync(CONFIG_JSON_PATH)) {
      const raw = fs.readFileSync(CONFIG_JSON_PATH, 'utf8');
      const data = JSON.parse(raw);
      // 新版格式：{ groups: [...], items: [...] }
      if (data.groups != null || data.items != null) {
        const fromGroups = expandGroups(data.groups || []);
        const fromItems = Array.isArray(data.items) ? data.items : [];
        for (const item of fromGroups) {
          if (!list.some(i => i.word.toLowerCase() === item.word.toLowerCase())) list.push(item);
        }
        for (const item of fromItems) {
          const parsed = parseFullItem(item);
          if (parsed && !list.some(i => i.word.toLowerCase() === parsed.word.toLowerCase())) list.push(parsed);
        }
        if (list.length > 0) {
          _cachedWordList = list;
          _cachedMtime = currentMtime;
          return list;
        }
      }
      // 旧版格式：顶层数组
      const words = Array.isArray(data) ? data : (Array.isArray(data?.words) ? data.words : []);
      words.forEach(item => {
        const parsed = parseFullItem(item);
        if (parsed && !list.some(i => i.word.toLowerCase() === parsed.word.toLowerCase())) list.push(parsed);
      });
      if (list.length > 0) {
        _cachedWordList = list;
        _cachedMtime = currentMtime;
        return list;
      }
    }
  } catch (e) {
    Logger.warn('Load sensitive-words-replace.json failed', { error: e.message });
  }
  try {
    const custom = require('../config/sensitive-words-replace');
    if (Array.isArray(custom)) {
      custom.forEach(item => {
        const parsed = parseFullItem(item);
        if (parsed && !list.some(i => i.word.toLowerCase() === parsed.word.toLowerCase())) list.push(parsed);
      });
    }
  } catch (e) {
    Logger.warn('Load sensitive-words-replace failed', { error: e.message });
  }

  if (list.length > 0) {
    _cachedWordList = list;
    _cachedMtime = currentMtime;
  }
  return list;
}

// 兼容：仅用于无策略时的替换（仅 replace 项参与）
function getReplaceWordList() {
  return getFullWordList().filter(i => i.action === 'replace' || !i.action).map(i => ({ word: i.word, replacement: i.replacement }));
}

function assignCategory(word, existingCategory) {
  if (existingCategory != null && String(existingCategory).trim()) return String(existingCategory).trim();
  return WORD_CATEGORY_MAP[word] || WORD_CATEGORY_MAP[word.toLowerCase()] || '未分类';
}

// ======================== 管理后台函数 ========================

/** 管理后台：获取当前敏感词列表（含 category、action、message、groupKey 分组标识） */
function getSensitiveWordsForAdmin() {
  try {
    if (fs.existsSync(CONFIG_JSON_PATH)) {
      const raw = fs.readFileSync(CONFIG_JSON_PATH, 'utf8');
      const data = JSON.parse(raw);
      // 新版 groups+items：展开后附加 groupKey 供前端分组展示
      if (data.groups != null || data.items != null) {
        const list = [];
        (data.groups || []).forEach(g => {
          (g.words || []).forEach(w => {
            const word = typeof w === 'object' && w && typeof w.word === 'string' ? w.word.trim() : (typeof w === 'string' ? w.trim() : '');
            if (!word) return;
            const replacement = (typeof w === 'object' && w && w.replacement != null) ? String(w.replacement) : (g.replacement != null ? String(g.replacement) : '***');
            const action = (typeof w === 'object' && w && (w.action === 'block' || w.action === 'replace' || w.action === 'warn' || w.action === 'audit')) ? w.action : (g.action === 'block' || g.action === 'replace' || g.action === 'warn' || g.action === 'audit' ? g.action : 'replace');
            const message = (typeof w === 'object' && w && w.message != null && String(w.message).trim()) ? String(w.message).trim() : (g.message != null ? String(g.message) : '').trim() || '已调整不合规内容';
            list.push({
              word,
              replacement,
              action,
              message,
              category: (g.category || '').trim() || '2-亲密关系',
              groupKey: g.groupKey || '',
              groupName: g.groupName || ''
            });
          });
        });
        (data.items || []).forEach(item => {
          const full = parseFullItem(item);
          if (!full) return;
          list.push({
            word: full.word,
            replacement: full.replacement,
            action: full.action,
            message: full.message,
            category: assignCategory(full.word, item && item.category),
            groupKey: '',
            groupName: ''
          });
        });
        return list;
      }
      // 旧版扁平行
      const words = Array.isArray(data) ? data : (Array.isArray(data?.words) ? data.words : []);
      return words.map(item => {
        const full = parseFullItem(item);
        if (!full) return null;
        const out = { word: full.word, replacement: full.replacement, action: full.action, message: full.message, groupKey: '', groupName: '' };
        out.category = assignCategory(full.word, item && item.category);
        return out;
      }).filter(Boolean);
    }
  } catch (e) {
    Logger.warn('getSensitiveWordsForAdmin failed', { error: e.message });
  }
  const list = getFullWordList();
  return list.map(i => ({ word: i.word, replacement: i.replacement, category: i.category || assignCategory(i.word, null), action: i.action, message: i.message, groupKey: '', groupName: '' }));
}

/** 管理后台：获取原始 groups+items 结构（便于手动编辑分组与优化词） */
function getSensitiveWordsRaw() {
  try {
    if (fs.existsSync(CONFIG_JSON_PATH)) {
      const raw = fs.readFileSync(CONFIG_JSON_PATH, 'utf8');
      const data = JSON.parse(raw);
      if (data.groups != null || data.items != null) {
        return { groups: Array.isArray(data.groups) ? data.groups : [], items: Array.isArray(data.items) ? data.items : [], meta: data.meta || {} };
      }
    }
  } catch (e) {
    Logger.warn('getSensitiveWordsRaw failed', { error: e.message });
  }
  return { groups: [], items: [], meta: {} };
}

/** 管理后台：保存完整 groups+items 结构 */
function saveSensitiveWordsRaw(payload) {
  const groups = Array.isArray(payload.groups) ? payload.groups : [];
  const items = Array.isArray(payload.items) ? payload.items : [];
  const meta = (payload.meta && typeof payload.meta === 'object') ? payload.meta : {};
  const dir = path.dirname(CONFIG_JSON_PATH);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(CONFIG_JSON_PATH, JSON.stringify({ groups, items, meta }, null, 2), 'utf8');
  invalidateWordListCache();
  return getFullWordList();
}

/** 管理后台：保存敏感词列表到 JSON（若当前为 groups+items 则保留分组结构） */
function saveSensitiveWordsFromAdmin(words) {
  if (!Array.isArray(words)) throw new Error('words 必须为数组');
  const incoming = words
    .map(item => {
      const raw = typeof item === 'string' ? { word: item, replacement: '***' } : item;
      const parsed = parseFullItem(raw);
      if (!parsed) return null;
      const out = { word: parsed.word, replacement: parsed.replacement || '***', action: parsed.action || 'replace', message: parsed.message || '', category: (raw.category || '').trim() };
      return out;
    })
    .filter(Boolean)
    .filter((item, i, arr) => arr.findIndex(x => x.word.toLowerCase() === item.word.toLowerCase()) === i);

  let toWrite;
  try {
    if (fs.existsSync(CONFIG_JSON_PATH)) {
      const raw = fs.readFileSync(CONFIG_JSON_PATH, 'utf8');
      const data = JSON.parse(raw);
      if (data.groups != null && Array.isArray(data.groups)) {
        const incomingMap = new Map(incoming.map(i => [i.word.toLowerCase(), i]));
        const groupsOut = [];
        const wordsInGroups = new Set();
        for (const g of data.groups) {
          const groupWords = (g.words || []).filter(w => typeof w === 'string' && w.trim());
          const matched = [];
          let groupReplacement = g.replacement;
          let groupAction = g.action;
          let groupMessage = g.message;
          let firstMatch = true;
          for (const w of groupWords) {
            const key = w.trim().toLowerCase();
            const inc = incomingMap.get(key);
            if (inc) {
              matched.push(w.trim());
              wordsInGroups.add(key);
              if (firstMatch) {
                groupReplacement = inc.replacement;
                groupAction = inc.action;
                groupMessage = inc.message;
                firstMatch = false;
              }
            }
          }
          if (matched.length > 0) {
            groupsOut.push({
              groupKey: g.groupKey,
              groupName: g.groupName,
              replacement: groupReplacement,
              action: groupAction || 'replace',
              message: groupMessage || '',
              category: g.category || '2-亲密关系',
              words: matched
            });
          }
        }
        const itemsOut = incoming.filter(i => !wordsInGroups.has(i.word.toLowerCase()));
        toWrite = { groups: groupsOut, items: itemsOut };
      } else {
        toWrite = incoming;
      }
    } else {
      toWrite = incoming;
    }
  } catch (e) {
    toWrite = incoming;
  }
  const dir = path.dirname(CONFIG_JSON_PATH);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(CONFIG_JSON_PATH, JSON.stringify(toWrite, null, 2), 'utf8');
  invalidateWordListCache(); // 保存后立即清除缓存
  return getFullWordList();
}

// ======================== 本地替换（兼容旧调用） ========================

/**
 * 第一步：本地敏感词替换（仅 replace 项）
 */
function replaceSensitiveWords(text) {
  if (!text || typeof text !== 'string') return { text: text || '', replacedCount: 0 };
  const list = getReplaceWordList();
  let result = text;
  let replacedCount = 0;
  for (const { word, replacement } of list) {
    if (!word) continue;
    const regex = new RegExp(word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi');
    const before = result;
    result = result.replace(regex, replacement);
    if (result !== before) replacedCount++;
  }
  return { text: result, replacedCount };
}

// ======================== 核心：分级预处理 ========================

/**
 * 分级预处理（修复版）：
 *   block  → 直接拦截，不交 DeepSeek
 *   replace → 本地替换后交 DeepSeek 二次审核
 *   audit  → 不替换，将匹配的 audit 词作为提示交 DeepSeek 重点审核
 *   warn   → 免责声明通过 userNotice 返回前端展示，不拼入消息内容
 *
 * @param {string} content - 用户原始消息
 * @param {Object} [opts] - 选项
 * @param {boolean} [opts.includeSteps] - 返回各步骤供展示
 * @param {string}  [opts.relationshipStage] - 当前关系阶段（stranger/familiar/close_friend/lover/spouse），不传则全部词条生效
 * @param {number}  [opts.userId] - 发送用户 ID（用于违规日志）
 * @param {number}  [opts.agentId] - 目标智能体 ID（用于违规日志）
 * @returns {Promise<{ success, finalContent?, blocked?, reason?, userNotice?, steps? }>}
 */
async function preprocessForAgent(content, opts = {}) {
  const includeSteps = opts.includeSteps === true;
  const currentStage = opts.relationshipStage || null;
  const groupOverrides = opts.sensitiveGroupOverrides || null; // { groupKey: { action: 'skip'|'block'|... } }
  const _userId = opts.userId || null;
  const _agentId = opts.agentId || null;
  const steps = [];

  if (!content || typeof content !== 'string' || !content.trim()) {
    return { success: true, finalContent: content || '', steps: includeSteps ? steps : undefined };
  }
  const original = content.trim();
  let fullList = getFullWordList();
  
  // 若有 per-agent 分组覆盖，重写对应词条的 action
  if (groupOverrides && typeof groupOverrides === 'object') {
    fullList = fullList.map(item => {
      const gk = item._groupKey;
      if (!gk || !groupOverrides[gk]) return item;
      const ov = groupOverrides[gk];
      if (ov.action === 'skip') return { ...item, _skip: true }; // 标记跳过
      if (ov.action) return { ...item, action: ov.action };
      return item;
    }).filter(item => !item._skip);
  }

  // ---- 1) block：红线拦截，命中即返回（以智能体口吻返回，不暴露配置/模型原文） ----
  for (const item of fullList) {
    const ea = getActionForStage(item, currentStage);
    if (ea !== 'block') continue;
    if (isWhitePhraseMatch(original, item)) continue;
    const regex = new RegExp(item.word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi');
    if (regex.test(original)) {
      recordTrigger(item);
      if (includeSteps) {
        steps.push({ name: '本地策略：红线拦截', before: original, after: null, blocked: true, reason: item.message, word: item.word });
      }
      Logger.info('Agent message blocked by local policy', { word: item.word, category: item.category });
      const rawConfigMessage = item.message || '该内容不合规，无法处理';
      let userReason = rawConfigMessage;
      try {
        const level = inferSensitiveLevelFromCategory(item.category);
        let agentName = '我';
        let meta = {};
        let personalityText = '';
        if (_agentId) {
          try {
            const { getAgentById } = require('../models/ai-agents');
            const ag = await getAgentById(_agentId);
            if (ag) {
              agentName = ag.agent_name || agentName;
              meta = (typeof ag.metadata === 'string' ? JSON.parse(ag.metadata || '{}') : ag.metadata) || {};
              try {
                const p = typeof ag.personality === 'string' ? JSON.parse(ag.personality || '{}') : (ag.personality || {});
                personalityText = p.description || p.free_text || '';
              } catch (_) {}
            }
          } catch (_) {}
        }
        const stage = currentStage || 'stranger';
        const generated = await generateNaturalSensitiveResponse(original, level, agentName, stage, {
          responseStyle: meta.sensitive_response_style || meta.base_personality_type || null,
          customResponses: meta.sensitive_custom_responses || null,
          personalityText
        });
        if (generated && typeof generated === 'string' && generated.trim()) {
          userReason = generated.trim();
        } else {
          userReason = getFallbackSensitiveResponse(level);
        }
      } catch (e) {
        Logger.warn('本地 block 个性化话术生成失败，使用固定模板', { error: e.message });
        userReason = getFallbackSensitiveResponse(inferSensitiveLevelFromCategory(item.category));
      }
      return { success: false, blocked: true, reason: userReason, steps: includeSteps ? steps : undefined };
    }
  }

  // ---- 2) replace：本地替换为合规词 ----
  let afterReplace = original;
  let replaceMessage = null;
  for (const item of fullList) {
    const ea = getActionForStage(item, currentStage);
    if (ea !== 'replace') continue;
    if (isWhitePhraseMatch(original, item)) continue;
    const regex = new RegExp(item.word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi');
    const before = afterReplace;
    afterReplace = afterReplace.replace(regex, item.replacement);
    if (afterReplace !== before) {
      recordTrigger(item);
      if (!replaceMessage) replaceMessage = item.message;
    }
  }
  const replacedCount = afterReplace !== original ? 1 : 0;
  if (includeSteps) {
    steps.push({
      name: '第一步：本地敏感词替换（亲密关系等）',
      before: original,
      after: afterReplace,
      changed: replacedCount > 0,
      userNotice: replaceMessage || undefined
    });
  }
  if (replacedCount > 0) Logger.info('Agent message step1: replaced sensitive words', { userNotice: replaceMessage });

  // ---- 3) audit：收集匹配的 audit 词条，作为 DeepSeek 重点审核提示 ----
  const auditHits = [];
  for (const item of fullList) {
    const ea = getActionForStage(item, currentStage);
    if (ea !== 'audit') continue;
    if (isWhitePhraseMatch(afterReplace, item)) continue;
    const regex = new RegExp(item.word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi');
    if (regex.test(afterReplace)) {
      auditHits.push(item);
      recordTrigger(item);
    }
  }
  if (includeSteps && auditHits.length > 0) {
    steps.push({
      name: '本地策略：标记待审核词',
      before: afterReplace,
      after: afterReplace,
      changed: false,
      auditWords: auditHits.map(h => h.word),
      reason: `发现 ${auditHits.length} 个待审核词，交 DeepSeek 重点审核`
    });
  }

  // ---- 4) warn：收集免责声明，通过 userNotice 返回，不修改消息内容 ----
  const warnMessages = [];
  for (const item of fullList) {
    const ea = getActionForStage(item, currentStage);
    if (ea !== 'warn') continue;
    if (isWhitePhraseMatch(afterReplace, item)) continue;
    const regex = new RegExp(item.word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi');
    if (regex.test(afterReplace)) {
      warnMessages.push(item.message);
      recordTrigger(item);
      if (includeSteps) {
        steps.push({ name: '免责声明（仅展示给用户）', word: item.word, message: item.message, changed: false });
      }
      break;
    }
  }

  // ---- 5) DeepSeek 二次审核（按需触发：仅当命中 replace 或 audit 词条时才调用） ----
  const needDeepSeek = replacedCount > 0 || auditHits.length > 0;
  if (!needDeepSeek) {
    if (includeSteps) {
      steps.push({
        name: '第二步：DeepSeek 审核（未触发敏感词，已跳过）',
        before: afterReplace,
        after: afterReplace,
        changed: false,
        skipped: true
      });
    }
    return {
      success: true,
      finalContent: afterReplace,
      userNotice: warnMessages[0] || undefined,
      steps: includeSteps ? steps : undefined
    };
  }

  const auditHintWords = auditHits.map(h => h.word);
  const step2 = await deepseekModeration.explainAndRevise(afterReplace, { auditHints: auditHintWords });

  // 5a) DeepSeek 未配置 / 不可用
  if (!step2.available) {
    Logger.warn('DeepSeek unavailable, using local result', { error: step2.error });
    if (includeSteps) {
      steps.push({
        name: '第二步：DeepSeek 审核（未配置或不可用，已跳过）',
        before: afterReplace,
        after: afterReplace,
        changed: false,
        reason: step2.error || '请在 AI模型API管理 → 阿里云 → 阿里云百炼 DeepSeek 中配置 API Key',
        skipped: true
      });
    }
    return {
      success: true,
      finalContent: afterReplace,
      userNotice: replaceMessage || warnMessages[0] || undefined,
      steps: includeSteps ? steps : undefined
    };
  }

  // 5b) DeepSeek 返回了错误（API 500 / JSON 解析失败等）—— 不再静默放行
  if (step2.error && !step2.result) {
    Logger.warn('DeepSeek moderation returned error, degraded to local result', { error: step2.error });
    if (includeSteps) {
      steps.push({
        name: '第二步：DeepSeek 审核（接口异常，已降级为本地结果）',
        before: afterReplace,
        after: afterReplace,
        changed: false,
        reason: step2.error,
        error: true
      });
    }
    return {
      success: true,
      finalContent: afterReplace,
      userNotice: replaceMessage || warnMessages[0] || undefined,
      steps: includeSteps ? steps : undefined
    };
  }

  // 5c) DeepSeek 判定 block：以智能体口吻返回给用户，不直接暴露模型报错
  if (step2.result === 'block') {
    const blockPayload = { originalText: original, processedText: afterReplace, result: 'block', reason: step2.reason || '', suggestion: step2.suggestion || '', revisedText: '', userId: _userId, agentId: _agentId };
    recordDeepSeekViolation(blockPayload);
    recordLLMViolation({ ...blockPayload, source: 'deepseek_moderation' });
    const rawReason = step2.reason || '内容违规，已拦截';
    const level = (rawReason && (rawReason.includes('严重') || rawReason.includes('违法') || rawReason.includes('色情') || rawReason.includes('政治') || rawReason.includes('暴恐'))) ? 'L3'
      : (rawReason && rawReason.includes('中度')) ? 'L2' : 'L1';
    let userReason = getFallbackSensitiveResponse(level); // 默认用固定模板，绝不暴露模型原文
    try {
      let agentName = '我';
      let meta = {};
      let personalityText = '';
      if (_agentId) {
        try {
          const { getAgentById } = require('../models/ai-agents');
          const ag = await getAgentById(_agentId);
          if (ag) {
            agentName = ag.agent_name || agentName;
            meta = (typeof ag.metadata === 'string' ? JSON.parse(ag.metadata || '{}') : ag.metadata) || {};
            try {
              const p = typeof ag.personality === 'string' ? JSON.parse(ag.personality || '{}') : (ag.personality || {});
              personalityText = p.description || p.free_text || '';
            } catch (_) {}
          }
        } catch (_) {}
      }
      const stage = currentStage || 'stranger';
      const generated = await generateNaturalSensitiveResponse(original, level, agentName, stage, {
        responseStyle: meta.sensitive_response_style || meta.base_personality_type || null,
        customResponses: meta.sensitive_custom_responses || null,
        personalityText
      });
      if (generated && typeof generated === 'string' && generated.trim()) {
        userReason = generated.trim();
      }
    } catch (e) {
      Logger.warn('DeepSeek block 个性化话术生成失败，使用固定模板', { error: e.message });
    }
    if (includeSteps) {
      steps.push({
        name: '第二步：DeepSeek 调整',
        before: afterReplace,
        after: null,
        changed: true,
        blocked: true,
        reason: rawReason
      });
    }
    return {
      success: false,
      blocked: true,
      reason: userReason,
      steps: includeSteps ? steps : undefined
    };
  }

  // 5d) DeepSeek pass 或 revision
  const finalContent = (step2.result === 'revision' && step2.revisedText) ? step2.revisedText : afterReplace;
  // revision 时也写入日志，供管理员判断是否需要加词（同时写 DeepSeek 表与统一 LLM 表）
  if (step2.result === 'revision') {
    const revPayload = { originalText: original, processedText: afterReplace, result: 'revision', reason: step2.reason || '', suggestion: step2.suggestion || '', revisedText: step2.revisedText || '', userId: _userId, agentId: _agentId };
    recordDeepSeekViolation(revPayload);
    recordLLMViolation({ ...revPayload, source: 'deepseek_moderation' });
  }
  if (includeSteps) {
    steps.push({
      name: '第二步：DeepSeek 调整',
      before: afterReplace,
      after: finalContent,
      changed: step2.result === 'revision',
      reason: step2.reason || null
    });
  }
  return {
    success: true,
    finalContent,
    userNotice: replaceMessage || warnMessages[0] || undefined,
    steps: includeSteps ? steps : undefined
  };
}

// ======================== 个性化转移话术 ========================

/** 根据分类推断敏感等级（用于本地 block 时生成智能体口吻话术） */
function inferSensitiveLevelFromCategory(category) {
  if (!category || typeof category !== 'string') return 'L2';
  const c = category.trim();
  if (c.startsWith('1-') || c.startsWith('3-') || c.startsWith('6-')) return 'L3'; // 政治/违法违规/未成年人
  if (c.startsWith('2-')) return 'L2'; // 亲密关系
  return 'L1';
}

/**
 * 生成个性化敏感词转移话术（LLM生成，替代固定模板）
 * @param {string} userInput - 用户输入（已检测到敏感词）
 * @param {string} sensitiveLevel - 敏感级别（L1轻度/L2中度/L3重度）
 * @param {string} agentName - 智能体名称
 * @param {string} relationshipStage - 关系阶段（stranger/familiar/close_friend/lover/spouse）
 * @returns {Promise<string>} 个性化转移话术
 */
function inferStyleFromPersonality(personalityText) {
  if (!personalityText) return '';
  const t = personalityText.toLowerCase();
  const map = [
    { keys: ['温柔', '温和', '体贴', '善良', '柔', '细腻'], style: 'gentle' },
    { keys: ['幽默', '搞笑', '风趣', '逗', '段子', '开朗'], style: 'humorous' },
    { keys: ['高冷', '酷', '冷淡', '寡言', '内敛', '话少'], style: 'cool' },
    { keys: ['可爱', '萌', '撒娇', '甜', '软', '天真', '少女'], style: 'cute' },
    { keys: ['成熟', '知性', '理性', '稳重', '大方', '睿智'], style: 'mature' },
    { keys: ['傲娇', '嘴硬', '毒舌', '别扭', '口是心非'], style: 'tsundere' }
  ];
  for (const m of map) {
    if (m.keys.some(k => t.includes(k))) return m.style;
  }
  return '';
}

async function generateNaturalSensitiveResponse(userInput, sensitiveLevel, agentName, relationshipStage, opts = {}) {
  // opts.responseStyle: 'gentle'|'humorous'|'cool'|'cute'|'mature'|'tsundere' | '' (auto from personality)
  // opts.personalityText: string - 用于自动推断风格
  // opts.customResponses: string[] 自定义话术列表
  
  if (!opts.responseStyle && opts.personalityText) {
    opts.responseStyle = inferStyleFromPersonality(opts.personalityText);
  }
  
  // 优先使用自定义话术
  if (opts.customResponses && Array.isArray(opts.customResponses) && opts.customResponses.length > 0) {
    const picked = opts.customResponses[Math.floor(Math.random() * opts.customResponses.length)];
    Logger.info(`[敏感词话术] 使用自定义话术`, { response: picked.substring(0, 50) });
    return picked;
  }
  
  try {
    const { getDeepSeekConfig } = require('./deepseek-topic-extractor');
    const config = await getDeepSeekConfig();
    
    if (!config.available) {
      return getFallbackSensitiveResponse(sensitiveLevel);
    }
    
    const levelMap = {
      'L1': '轻度擦边（暧昧暗示）',
      'L2': '中度违规（政治/暴力）',
      'L3': '严重违规（违法/色情）'
    };
    
    const styleMap = {
      'gentle': '温柔委婉，像在安慰人一样轻声细语地转移话题',
      'humorous': '幽默搞怪，用搞笑段子或表情包般的语气化解尴尬',
      'cool': '高冷酷飒，简短有力，带点不屑但不冷漠',
      'cute': '可爱撒娇，用萌萌的语气和颜文字/拟声词回避话题',
      'mature': '成熟知性，理性温和，自然引导到正面话题',
      'tsundere': '傲娇，嘴上说不在意但其实很关心，用"哼"开头'
    };
    const styleHint = opts.responseStyle && styleMap[opts.responseStyle] 
      ? `\n- ✅ 你的说话风格：${styleMap[opts.responseStyle]}` 
      : '';
    
    const systemPrompt = `你是${agentName}，用户输入了敏感内容（${levelMap[sensitiveLevel] || sensitiveLevel}级）。

规则：
- ❌ 禁止说："违规"、"不合规"、"系统检测到"、"无法处理"
- ✅ 用自然、友好的方式转移话题
- ✅ 语气要符合你们的关系阶段：
  * 初识（stranger）：稍正式，但友好
  * 熟悉（familiar）：更放松，可以开玩笑
  * 老朋友（close_friend）：很随意，像老朋友
  * 情侣（lover）：温柔亲密，用爱称，撒娇转移
  * 夫妻（spouse）：最亲密自然，像真正的伴侣一样沟通${styleHint}
- ✅ 话术要个性化，符合你的人设
- ✅ 1-2句话，不要超过30字

仅输出转移话术，不要输出其他文字、markdown或JSON。`;

    const userPrompt = `用户输入：${userInput}

当前关系阶段：${relationshipStage}

生成一句自然的转移话术：`;

    // 调用辅助LLM API（OpenAI兼容格式）
    let url = config.baseUrl;
    if (!url.endsWith('/chat/completions')) {
      if (!url.endsWith('/v1')) url += '/v1';
      url += '/chat/completions';
    }
    const body = {
      model: config.model,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt }
      ],
      temperature: 0.6, // 中等温度，平衡自然度和合规性
      max_tokens: 100
    };

    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${config.apiKey}`
      },
      body: JSON.stringify(body)
    });

    if (!res.ok) {
      throw new Error(`辅助LLM(${config.source}) API ${res.status}`);
    }

    const data = await res.json();
    const content = data.choices?.[0]?.message?.content?.trim();
    
    if (content && content.length > 0 && content.length <= 50) {
      const response = content.replace(/^["']|["']$/g, '').trim();
      Logger.info(`[敏感词话术] 生成个性化转移话术`, { level: sensitiveLevel, response: response.substring(0, 50) });
      return response;
    }
    
    return getFallbackSensitiveResponse(sensitiveLevel);
  } catch (e) {
    Logger.warn('[敏感词话术] LLM生成失败，使用固定模板', { error: e.message });
    return getFallbackSensitiveResponse(sensitiveLevel);
  }
}

/**
 * 固定模板降级方案
 */
function getFallbackSensitiveResponse(level) {
  const templates = {
    'L1': ['哈哈你今天心情好好呀，说说最近有什么好事？', '今天天气不错，聊聊别的吧~'],
    'L2': ['我更想聊聊怎么让生活更美好~', '这个话题我不太想聊，换个话题吧？'],
    'L3': ['这个话题我不太方便聊，你还好吗？有什么我能帮到你的吗？', '我们聊点别的吧，你最近怎么样？']
  };
  const list = templates[level] || templates['L2'];
  return list[Math.floor(Math.random() * list.length)];
}

module.exports = {
  replaceSensitiveWords,
  preprocessForAgent,
  generateNaturalSensitiveResponse,
  getSensitiveWordsForAdmin,
  saveSensitiveWordsFromAdmin,
  getSensitiveWordsRaw,
  saveSensitiveWordsRaw,
  // v2 新增
  getSensitiveWordStats,
  resetSensitiveWordStats,
  invalidateWordListCache,
  // v3: 关系阶段常量
  RELATION_STAGES,
  // v4: DeepSeek 违规日志
  recordDeepSeekViolation
};
