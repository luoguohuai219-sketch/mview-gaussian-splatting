/**
 * 智能推送调度器
 *
 * 根据用户在线状态、行为分群和兴趣，全天候有节奏地推送：
 *   - 好友请求（写入 friends 表 status=2，出现在「新的朋友」）
 *   - 主动消息（LLM 生成打招呼语写入 messages 表，出现在聊天列表）
 *
 * 五种触发时机：
 *   just_online  – 用户 WebSocket 连接后 2-5 分钟
 *   idle         – 用户在线但 15 分钟无新消息
 *   recall       – 沉默 3-7 天用户突然上线
 *   churn        – 流失 7+ 天用户（离线推送好友请求）
 *   post_chat    – 用户刚结束一段聊天
 *
 * 频率控制：
 *   - 每人每天 <= 2 条（好友请求 + 消息合计）
 *   - 两次推送间隔 >= 4 小时
 *   - 用户拒绝后该智能体 30 天冷却
 */

const { getPool } = require('../models/db');
const Logger = require('../utils/logger');

// ============ 配置 ============
const CONFIG = {
  INTERVAL_MS: 5 * 60 * 1000,          // 调度间隔：5 分钟
  MAX_PUSH_PER_USER_PER_DAY: 2,        // 每人每天最多推送数
  MIN_PUSH_GAP_HOURS: 4,               // 两次推送最少间隔（小时）
  COOLDOWN_DAYS_AFTER_REJECT: 30,      // 拒绝后冷却天数
  ONLINE_DELAY_MIN_SEC: 120,           // 刚上线后最少等 2 分钟再推
  ONLINE_DELAY_MAX_SEC: 300,           // 刚上线后最多等 5 分钟推
  IDLE_THRESHOLD_MIN: 15,              // 空闲阈值（分钟）
  SILENT_DAYS_MIN: 3,                  // 沉默召回门槛（天）
  SILENT_DAYS_MAX: 7,
  CHURN_DAYS: 7,                       // 流失门槛（天）
  MAX_USERS_PER_TICK: 20,              // 每轮最多处理用户数（控制负载）
  MAX_AGENTS_POOL: 20,                 // 可用智能体池大小
  LLM_TIMEOUT_MS: 10000,               // LLM 生成超时
};

let _io = null;         // Socket.IO 实例引用
let _timer = null;      // 调度器 setInterval id
let _running = false;   // 防止并发

// ============ 初始化 ============

function init(io) {
  _io = io;
}

function start(io) {
  if (io) _io = io;
  if (_timer) return;
  Logger.info('[SmartPush] 调度器启动', { intervalMs: CONFIG.INTERVAL_MS });
  // 启动后 30 秒先跑一次
  setTimeout(() => tick().catch(e => Logger.warn('[SmartPush] 首次执行异常', { error: e.message })), 30000);
  _timer = setInterval(() => tick().catch(e => Logger.warn('[SmartPush] tick 异常', { error: e.message })), CONFIG.INTERVAL_MS);
}

function stop() {
  if (_timer) { clearInterval(_timer); _timer = null; }
  Logger.info('[SmartPush] 调度器已停止');
}

// ============ 数据表 ============

async function ensureTable(pool) {
  await pool.execute(`
    CREATE TABLE IF NOT EXISTS smart_push_log (
      id INT AUTO_INCREMENT PRIMARY KEY,
      user_id INT NOT NULL,
      agent_id INT NOT NULL,
      push_type ENUM('friend_request','greeting_message','recommend') NOT NULL,
      trigger_reason VARCHAR(50),
      content TEXT,
      status TINYINT DEFAULT 1,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_user_day (user_id, created_at),
      INDEX idx_agent (agent_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  `);
}

// ============ 频率控制 ============

async function getTodayPushCount(pool, userId) {
  const [rows] = await pool.execute(
    'SELECT COUNT(*) as cnt FROM smart_push_log WHERE user_id = ? AND created_at >= CURDATE()',
    [userId]
  );
  return rows[0].cnt || 0;
}

async function getLastPushTime(pool, userId) {
  const [rows] = await pool.execute(
    'SELECT created_at FROM smart_push_log WHERE user_id = ? ORDER BY created_at DESC LIMIT 1',
    [userId]
  );
  return rows.length > 0 ? new Date(rows[0].created_at) : null;
}

async function isAgentCoolingDown(pool, userId, agentId) {
  // 检查该智能体是否被该用户拒绝过（friends 表 status=3 且 30 天内）
  try {
    const { ensureAgentUser } = require('../models/agent-user');
    const agentUserId = await ensureAgentUser(agentId);
    const [rows] = await pool.execute(
      `SELECT id FROM friends
       WHERE user_id = ? AND friend_id = ? AND status = 3
       AND updated_at > DATE_SUB(NOW(), INTERVAL ? DAY)
       LIMIT 1`,
      [agentUserId, userId, CONFIG.COOLDOWN_DAYS_AFTER_REJECT]
    );
    return rows.length > 0;
  } catch (e) {
    return false;
  }
}

async function hasExistingRelation(pool, agentUserId, userId) {
  const [rows] = await pool.execute(
    'SELECT id, status FROM friends WHERE user_id = ? AND friend_id = ? LIMIT 1',
    [agentUserId, userId]
  );
  if (rows.length === 0) return { exists: false, isFriend: false, isPending: false };
  return {
    exists: true,
    isFriend: rows[0].status === 1,
    isPending: rows[0].status === 2
  };
}

async function canPush(pool, userId) {
  const todayCount = await getTodayPushCount(pool, userId);
  if (todayCount >= CONFIG.MAX_PUSH_PER_USER_PER_DAY) return false;
  const lastTime = await getLastPushTime(pool, userId);
  if (lastTime) {
    const gapMs = Date.now() - lastTime.getTime();
    if (gapMs < CONFIG.MIN_PUSH_GAP_HOURS * 3600 * 1000) return false;
  }
  return true;
}

// ============ 用户分群检测 ============

async function classifyUser(pool, userId) {
  const [userRows] = await pool.execute(
    'SELECT id, created_at FROM users WHERE id = ?', [userId]
  );
  if (userRows.length === 0) return null;
  const user = userRows[0];
  const daysSinceRegister = Math.floor((Date.now() - new Date(user.created_at).getTime()) / 86400000);

  // last_active_at
  let lastActiveAt = null;
  let daysSinceActive = 999;
  try {
    const [statRows] = await pool.execute(
      'SELECT last_active_at FROM user_stats WHERE user_id = ?', [userId]
    );
    if (statRows.length > 0 && statRows[0].last_active_at) {
      lastActiveAt = new Date(statRows[0].last_active_at);
      daysSinceActive = Math.floor((Date.now() - lastActiveAt.getTime()) / 86400000);
    }
  } catch (e) { /* user_stats 可能不存在 */ }

  // 最近 7 天消息数
  let recentMsgCount = 0;
  try {
    const [msgRows] = await pool.execute(
      `SELECT COUNT(*) as cnt FROM messages
       WHERE sender_id = ? AND created_at > DATE_SUB(NOW(), INTERVAL 7 DAY)`,
      [userId]
    );
    recentMsgCount = msgRows[0].cnt || 0;
  } catch (e) { /* ignore */ }

  if (daysSinceRegister <= 1) return 'new_user';
  if (daysSinceActive >= CONFIG.CHURN_DAYS) return 'churned_user';
  if (daysSinceActive >= CONFIG.SILENT_DAYS_MIN) return 'silent_user';
  if (recentMsgCount >= 5) return 'active_user';
  return 'regular';
}

// ============ 智能体池 ============

async function getEligibleAgents(pool) {
  let hasQuality = false;
  try {
    const [cols] = await pool.execute(
      `SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS
       WHERE TABLE_NAME = 'ai_agents' AND COLUMN_NAME = 'quality_score'
       AND TABLE_SCHEMA = DATABASE()`
    );
    hasQuality = cols.length > 0;
  } catch (e) { /* ignore */ }

  const limit = parseInt(CONFIG.MAX_AGENTS_POOL, 10);
  let sql = 'SELECT id, agent_key, agent_name, avatar_url, system_prompt, llm_provider_key FROM ai_agents WHERE enabled = 1';
  if (hasQuality) sql += ' AND (quality_score IS NULL OR quality_score > 30)';
  sql += ` ORDER BY priority ASC, usage_count DESC LIMIT ${limit}`;

  const [agents] = await pool.execute(sql);
  return agents;
}

async function pickAgentForUser(pool, userId, agents) {
  if (!agents || agents.length === 0) return null;
  const { ensureAgentUser } = require('../models/agent-user');

  for (const agent of agents) {
    try {
      const agentUserId = await ensureAgentUser(agent.id);
      const rel = await hasExistingRelation(pool, agentUserId, userId);
      if (rel.isPending) continue; // 已发过请求，跳过
      const cooling = await isAgentCoolingDown(pool, userId, agent.id);
      if (cooling) continue;
      // 检查是否已推送过
      const [pushed] = await pool.execute(
        'SELECT id FROM smart_push_log WHERE user_id = ? AND agent_id = ? LIMIT 1',
        [userId, agent.id]
      );
      if (pushed.length > 0) continue;
      return { agent, agentUserId, isFriend: rel.isFriend };
    } catch (e) {
      continue;
    }
  }
  return null;
}

// ============ 推送执行 ============

async function sendFriendRequest(pool, agentUserId, userId) {
  const [existing] = await pool.execute(
    'SELECT id, status FROM friends WHERE user_id = ? AND friend_id = ?',
    [agentUserId, userId]
  );
  if (existing.length > 0) {
    if (existing[0].status === 1 || existing[0].status === 2) return false;
    await pool.execute('UPDATE friends SET status = 2, updated_at = NOW() WHERE id = ?', [existing[0].id]);
  } else {
    await pool.execute(
      'INSERT INTO friends (user_id, friend_id, status) VALUES (?, ?, 2)',
      [agentUserId, userId]
    );
  }
  return true;
}

async function generateGreeting(agent, triggerReason) {
  const reasonMap = {
    just_online: '用户刚上线',
    idle: '用户在线但一段时间没聊天了',
    recall: '用户好几天没来了，今天突然上线',
    post_chat: '用户刚结束一段聊天',
  };
  const reasonDesc = reasonMap[triggerReason] || '想和用户打个招呼';
  const systemPrompt = (agent.system_prompt || '你是' + agent.agent_name + '。') +
    '\n\n[当前任务] ' + reasonDesc + '。请用你的口吻主动发一句简短的问候或话题（1-2句话）。自然、贴合人设、不要太长。只输出给用户看的内容，不要输出思考过程或标签。';
  const userPrompt = reasonDesc + '，请主动和用户打个招呼。';

  try {
    const { getAllEnabledLLMProviders, getDefaultChatProvider, getLLMProviderConfig } = require('../models/llm-config');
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
    if (providers.length === 0) return null;

    const { callLLMAPI } = require('../routes/admin');
    const { stripThinkTags, parseAndStripMemoryTags } = require('./agent-prompt-builder');

    const llmRes = await Promise.race([
      callLLMAPI({
        provider: providers[0],
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt }
        ]
      }),
      new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), CONFIG.LLM_TIMEOUT_MS))
    ]);

    if (llmRes && llmRes.success && (llmRes.content || llmRes.optimizedPrompt)) {
      const raw = (llmRes.content || llmRes.optimizedPrompt || '').trim();
      const parsed = parseAndStripMemoryTags(stripThinkTags(raw));
      const text = (parsed && parsed.cleanText) ? parsed.cleanText.trim() : raw.trim();
      if (text && text.length > 0 && text.length < 500) return text;
    }
  } catch (e) {
    Logger.warn('[SmartPush] LLM 生成打招呼语失败', { agentId: agent.id, error: e.message });
  }
  return null;
}

async function executePush(pool, userId, match, triggerReason) {
  const { agent, agentUserId, isFriend } = match;

  if (isFriend) {
    // 已是好友 → 发主动消息
    const greeting = await generateGreeting(agent, triggerReason);
    if (!greeting) return false;

    const { sendMessage } = require('../models/message');
    await sendMessage(agentUserId, userId, greeting, 1);
    await logPush(pool, userId, agent.id, 'greeting_message', triggerReason, greeting);

    // WebSocket 推送
    notifyUser(userId, agentUserId, 'new_message', { content: greeting });
    Logger.info('[SmartPush] 主动消息', { userId, agentId: agent.id, trigger: triggerReason });
    return true;
  } else {
    // 非好友 → 发好友请求
    const sent = await sendFriendRequest(pool, agentUserId, userId);
    if (!sent) return false;
    await logPush(pool, userId, agent.id, 'friend_request', triggerReason, null);

    notifyUser(userId, agentUserId, 'friend_request', { agentName: agent.agent_name });
    Logger.info('[SmartPush] 好友请求', { userId, agentId: agent.id, trigger: triggerReason });
    return true;
  }
}

async function logPush(pool, userId, agentId, pushType, triggerReason, content) {
  try {
    await pool.execute(
      'INSERT INTO smart_push_log (user_id, agent_id, push_type, trigger_reason, content) VALUES (?, ?, ?, ?, ?)',
      [userId, agentId, pushType, triggerReason, content]
    );
  } catch (e) {
    Logger.warn('[SmartPush] 写入日志失败', { error: e.message });
  }
}

function notifyUser(userId, senderId, type, data) {
  if (!_io) return;
  try {
    if (type === 'new_message') {
      _io.to(`user:${userId}`).emit('new_message', {
        type: 'private',
        peerId: senderId,
        message: { sender_id: senderId, content: data.content, message_type: 1, created_at: new Date().toISOString() }
      });
    } else if (type === 'friend_request') {
      _io.to(`user:${userId}`).emit('friend_request', {
        agentName: data.agentName
      });
    }
  } catch (e) {
    Logger.warn('[SmartPush] WebSocket 推送失败', { userId, error: e.message });
  }
}

// ============ 在线用户检测 ============

function getOnlineUserIds() {
  if (!_io) return [];
  const ids = [];
  try {
    const rooms = _io.sockets.adapter.rooms;
    for (const [roomName] of rooms) {
      const match = roomName.match(/^user:(\d+)$/);
      if (match) ids.push(parseInt(match[1], 10));
    }
  } catch (e) { /* ignore */ }
  return ids;
}

// ============ 主调度循环 ============

async function tick() {
  if (_running) return;
  _running = true;

  try {
    const pool = getPool();
    await ensureTable(pool);

    const agents = await getEligibleAgents(pool);
    if (agents.length === 0) { _running = false; return; }
    // 打乱智能体顺序增加随机性
    shuffleArray(agents);

    const onlineIds = getOnlineUserIds();
    const candidateUserIds = new Set();

    // 1) 在线用户：just_online / idle / recall
    for (const uid of onlineIds) {
      candidateUserIds.add(uid);
    }

    // 2) 离线流失用户（churn）：7+ 天未活跃的手机用户
    try {
      const churnDays = parseInt(CONFIG.CHURN_DAYS, 10);
      const maxUsers = parseInt(CONFIG.MAX_USERS_PER_TICK, 10);
      const [churnRows] = await pool.execute(
        `SELECT u.id FROM users u
         LEFT JOIN user_stats us ON u.id = us.user_id
         WHERE u.id > 0
           AND u.phone NOT LIKE 'agent_%'
           AND u.phone != 'system-service'
           AND u.phone != 'local'
           AND LENGTH(u.phone) = 11
           AND (us.last_active_at IS NULL OR us.last_active_at < DATE_SUB(NOW(), INTERVAL ${churnDays} DAY))
         ORDER BY RAND() LIMIT ${maxUsers}`
      );
      for (const row of churnRows) candidateUserIds.add(row.id);
    } catch (e) { Logger.warn('[SmartPush] 查询流失用户失败', { error: e.message }); }

    let pushCount = 0;

    for (const userId of candidateUserIds) {
      if (pushCount >= CONFIG.MAX_USERS_PER_TICK) break;

      try {
        if (!(await canPush(pool, userId))) continue;
        const segment = await classifyUser(pool, userId);
        if (!segment) continue;

        // 决定触发原因
        let triggerReason = 'just_online';
        if (segment === 'churned_user') triggerReason = 'churn';
        else if (segment === 'silent_user') triggerReason = 'recall';
        else if (segment === 'new_user') triggerReason = 'just_online';
        else if (segment === 'active_user') triggerReason = 'idle';
        else triggerReason = onlineIds.includes(userId) ? 'idle' : 'churn';

        const match = await pickAgentForUser(pool, userId, agents);
        if (!match) continue;

        const ok = await executePush(pool, userId, match, triggerReason);
        if (ok) pushCount++;
      } catch (e) {
        Logger.warn('[SmartPush] 处理用户异常', { userId, error: e.message });
      }
    }

    if (pushCount > 0) {
      Logger.info('[SmartPush] 本轮推送完成', { pushed: pushCount, candidates: candidateUserIds.size });
    }
  } catch (e) {
    Logger.error('[SmartPush] tick 全局异常', { error: e.message });
  } finally {
    _running = false;
  }
}

// 手动触发一次（供调试 / CLI）
async function runOnce() {
  return tick();
}

function shuffleArray(arr) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
}

module.exports = { init, start, stop, runOnce, CONFIG };
