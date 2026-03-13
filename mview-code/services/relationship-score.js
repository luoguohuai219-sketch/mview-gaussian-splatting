/**
 * 亲密度评分服务（0-100 分）
 *
 * 两条路通向满分：花时间（聊天）或花积分（礼物/相册/密友）
 * 满分和保持满分都很难——聊天分自然衰减，积分分永久保留
 *
 * 评分 = min(100, 时间分 + 积分分)
 *   时间分（max 50）：近 60 天消息数 × 0.025，需 2000 条才能拉满（约每天 33 条）
 *   积分分（max 50）：累计在该智能体上花的积分 / 1000，需 50000 积分（500 心意）才拉满
 *
 * 阶段映射：
 *   0-19  stranger     初识
 *   20-39 familiar     熟悉
 *   40-59 close_friend 亲近
 *   60-79 lover        亲密
 *   80-100 spouse      挚爱
 */

const { getPool } = require('../models/db');
const Logger = require('../utils/logger');

const STAGES = [
  { min: 0,  max: 19,  key: 'stranger',     label: '初识' },
  { min: 20, max: 39,  key: 'familiar',     label: '熟悉' },
  { min: 40, max: 59,  key: 'close_friend', label: '亲近' },
  { min: 60, max: 79,  key: 'lover',        label: '亲密' },
  { min: 80, max: 100, key: 'spouse',       label: '挚爱' }
];

const CHAT_WINDOW_DAYS = 60;
const CHAT_SCORE_MAX = 50;
const CHAT_SCORE_PER_MSG = 0.025;    // 2000 条 → 满 50（约 33 条/天）

const SPEND_SCORE_MAX = 50;
const SPEND_SCORE_DIVISOR = 1000;      // 50000 积分 → 满 50

/**
 * 计算用户与智能体的亲密度
 * @param {number} userId  - 真实用户 ID
 * @param {number} agentId - 智能体 ID（正数）
 * @returns {Promise<{ score: number, stage: string, label: string, chatScore: number, spendScore: number, msgCount: number, totalSpent: number }>}
 */
async function getRelationshipScore(userId, agentId) {
  if (!userId || !agentId) {
    return defaultResult();
  }

  const agentUserId = -agentId; // 虚拟用户 ID

  try {
    const pool = getPool();

    // 并行查询：聊天数 + 积分消耗
    const [chatRows, spendRows] = await Promise.all([
      pool.execute(
        `SELECT COUNT(*) AS cnt FROM messages
         WHERE sender_id = ? AND receiver_id = ?
           AND created_at > DATE_SUB(NOW(), INTERVAL ? DAY)`,
        [userId, agentUserId, CHAT_WINDOW_DAYS]
      ),
      // 礼物 + 相册解锁等——所有 user 花在这个智能体身上的积分
      // points_history：type='chat_gift' → related_id 存收礼方用户 ID
      // type='album_unlock' → related_id 存相册 ID（private_albums.id）
      pool.execute(
        `SELECT COALESCE(SUM(ABS(points)), 0) AS total FROM points_history
         WHERE user_id = ? AND points < 0
           AND (
             (type = 'chat_gift' AND related_id = ?)
             OR (type = 'album_unlock' AND related_id IN (
               SELECT id FROM private_albums WHERE owner_type = 'agent' AND owner_id = ?
             ))
           )`,
        [userId, agentUserId, agentId]
      )
    ]);

    const msgCount = (chatRows[0] && chatRows[0][0]) ? parseInt(chatRows[0][0].cnt, 10) || 0 : 0;
    const totalSpent = (spendRows[0] && spendRows[0][0]) ? parseInt(spendRows[0][0].total, 10) || 0 : 0;

    const chatScore = Math.min(msgCount * CHAT_SCORE_PER_MSG, CHAT_SCORE_MAX);
    const spendScore = Math.min(totalSpent / SPEND_SCORE_DIVISOR, SPEND_SCORE_MAX);
    const score = Math.min(100, Math.round(chatScore + spendScore));

    const stage = getStageFromScore(score);

    return {
      score,
      stage: stage.key,
      label: stage.label,
      chatScore: Math.round(chatScore * 10) / 10,
      spendScore: Math.round(spendScore * 10) / 10,
      msgCount,
      totalSpent
    };
  } catch (e) {
    Logger.warn('[亲密度] 计算失败，返回默认值', { userId, agentId, error: e.message });
    return defaultResult();
  }
}

function getStageFromScore(score) {
  for (let i = STAGES.length - 1; i >= 0; i--) {
    if (score >= STAGES[i].min) return STAGES[i];
  }
  return STAGES[0];
}

function defaultResult() {
  return { score: 0, stage: 'stranger', label: '初识', chatScore: 0, spendScore: 0, msgCount: 0, totalSpent: 0 };
}

/**
 * 仅获取阶段 key（供敏感词/prompt 等快速调用）
 */
async function getRelationshipStage(userId, agentId) {
  const { stage } = await getRelationshipScore(userId, agentId);
  return stage;
}

module.exports = {
  getRelationshipScore,
  getRelationshipStage,
  getStageFromScore,
  STAGES
};
