/**
 * 内容审核相关 API
 * - 使用 DeepSeek 解释违规原因、给修改建议、生成合规改写
 */

const express = require('express');
const router = express.Router();
const { requireAuth } = require('../middleware/auth');
const { explainAndRevise, getCompliantRevision } = require('../services/deepseek-moderation.service');
const Logger = require('../utils/logger');

/**
 * POST /api/moderation/explain-revise
 * 对一段文本进行合规判断，并返回：解释原因、修改建议、合规改写（若为 revision）
 * body: { text: string }
 */
router.post('/explain-revise', requireAuth, async (req, res) => {
  try {
    const text = req.body?.text;
    if (text === undefined || text === null) {
      return res.status(400).json({
        success: false,
        error: '请提供要审核的文本',
        code: 'MISSING_TEXT'
      });
    }
    if (typeof text !== 'string') {
      return res.status(400).json({
        success: false,
        error: 'text 必须为字符串',
        code: 'INVALID_TEXT'
      });
    }
    if (text.length > 10000) {
      return res.status(400).json({
        success: false,
        error: '文本长度不能超过 10000 字',
        code: 'TEXT_TOO_LONG'
      });
    }

    const result = await explainAndRevise(text.trim());
    if (!result.available) {
      return res.status(503).json({
        success: false,
        error: result.error || 'DeepSeek 审核服务不可用',
        code: 'DEEPSEEK_UNAVAILABLE'
      });
    }
    if (result.error && !result.result) {
      return res.status(200).json({
        success: true,
        result: 'pass',
        message: result.error
      });
    }

    return res.json({
      success: true,
      result: result.result || 'pass',
      reason: result.reason,
      suggestion: result.suggestion,
      revisedText: result.revisedText
    });
  } catch (err) {
    Logger.error('explain-revise failed', { error: err.message });
    res.status(500).json({
      success: false,
      error: '服务异常，请稍后重试',
      code: 'SERVER_ERROR'
    });
  }
});

/**
 * POST /api/moderation/compliant-revision
 * 仅获取合规改写稿（已知内容不合规时，请求生成可发布版本）
 * body: { text: string, reason?: string }
 */
router.post('/compliant-revision', requireAuth, async (req, res) => {
  try {
    const text = req.body?.text;
    const reason = req.body?.reason;
    if (text === undefined || text === null) {
      return res.status(400).json({
        success: false,
        error: '请提供原文',
        code: 'MISSING_TEXT'
      });
    }
    if (typeof text !== 'string') {
      return res.status(400).json({
        success: false,
        error: 'text 必须为字符串',
        code: 'INVALID_TEXT'
      });
    }
    if (text.length > 10000) {
      return res.status(400).json({
        success: false,
        error: '文本长度不能超过 10000 字',
        code: 'TEXT_TOO_LONG'
      });
    }

    const out = await getCompliantRevision(text.trim(), typeof reason === 'string' ? reason.trim() : undefined);
    if (!out.available) {
      return res.status(503).json({
        success: false,
        error: out.error || 'DeepSeek 服务不可用',
        code: 'DEEPSEEK_UNAVAILABLE'
      });
    }
    if (!out.success) {
      return res.status(200).json({
        success: false,
        error: out.error || '无法生成合规改写',
        revisedText: null,
        reason: out.reason
      });
    }

    return res.json({
      success: true,
      revisedText: out.revisedText || null,
      reason: out.reason,
      suggestion: out.suggestion
    });
  } catch (err) {
    Logger.error('compliant-revision failed', { error: err.message });
    res.status(500).json({
      success: false,
      error: '服务异常，请稍后重试',
      code: 'SERVER_ERROR'
    });
  }
});

module.exports = router;
