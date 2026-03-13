/**
 * 智能体消息两步预处理中间件
 * 用户发给智能体的消息：第一步本地敏感词替换 → 第二步 DeepSeek 调整 → 确认后发给通义千问等
 * 需开启 ENABLE_TWO_STEP_FILTER_FOR_AGENT=true
 *
 * v3: 传入关系阶段（stranger/familiar/close_friend/lover/spouse），实现差异化敏感词过滤
 */

const { isAgentUser, getAgentIdFromUserId } = require('../models/agent-user');
const { preprocessForAgent } = require('../services/agent-message-preprocess.service');
const Logger = require('../utils/logger');

const ENABLED = process.env.ENABLE_TWO_STEP_FILTER_FOR_AGENT === 'true';

/**
 * 预处理智能体消息：本地敏感词替换 + DeepSeek 调整（按关系阶段差异化）
 */
async function preprocessAgentMessageContent(req, res, next) {
  if (!ENABLED) return next();

  const receiverId = req.body?.receiverId != null ? Number(req.body.receiverId) : null;
  if (receiverId === null || receiverId === undefined || isNaN(receiverId)) return next();
  if (!isAgentUser(receiverId)) return next();

  const raw = req.body.content || req.body.message;
  if (!raw || typeof raw !== 'string' || !raw.trim()) return next();

  // 解析关系阶段 + agent metadata
  let relationshipStage = null;
  let sensitiveGroupOverrides = null;
  const senderId = req.user?.id || req.user?.userId || null;
  if (senderId) {
    try {
      const agentId = getAgentIdFromUserId(receiverId);
      if (agentId) {
        const { getRelationshipStage } = require('../services/relationship-score');
        relationshipStage = await getRelationshipStage(senderId, agentId);
        // 读取 per-agent 敏感词覆盖
        try {
          const { getAgentById } = require('../models/ai-agents');
          const ag = await getAgentById(agentId);
          if (ag) {
            const meta = typeof ag.metadata === 'string' ? JSON.parse(ag.metadata) : (ag.metadata || {});
            if (meta.sensitive_group_overrides) sensitiveGroupOverrides = meta.sensitive_group_overrides;
          }
        } catch (_) {}
      }
    } catch (e) {
      Logger.debug('Middleware: failed to resolve relationship stage', { error: e.message });
    }
  }

  let agentId = null;
  try { agentId = getAgentIdFromUserId(receiverId); } catch (_) {}

  try {
    const out = await preprocessForAgent(raw.trim(), {
      relationshipStage,
      sensitiveGroupOverrides,
      userId: senderId,
      agentId
    });
    if (!out.success && out.blocked) {
      Logger.warn('Agent message blocked by two-step filter', { receiverId, reason: out.reason });
      return res.status(400).json({
        success: false,
        error: out.reason || '内容违规，无法发送',
        code: 'CONTENT_MODERATION_FAILED',
        canGetExplanation: true
      });
    }
    if (out.finalContent != null) {
      req.body.content = out.finalContent;
      if (req.body.message != null) req.body.message = out.finalContent;
    }
    if (out.userNotice != null && String(out.userNotice).trim()) {
      req.agentMessageUserNotice = String(out.userNotice).trim();
    }
  } catch (e) {
    Logger.error('Agent message preprocess failed', { error: e.message });
    return res.status(500).json({
      success: false,
      error: '消息预处理失败，请稍后重试',
      code: 'PREPROCESS_ERROR'
    });
  }
  next();
}

module.exports = {
  preprocessAgentMessageContent
};
