/**
 * 内容审核中间件
 * 对用户提交的文本、图片等内容进行审核
 */

const moderationService = require('../services/content-moderation.service');
const deepseekModeration = require('../services/deepseek-moderation.service');
const Logger = require('../utils/logger');

const DEEPSEEK_ON_BLOCK = process.env.CONTENT_MODERATION_DEEPSEEK_ON_BLOCK === 'true';

/**
 * 内容审核中间件
 * 审核请求中的文本和图片内容
 */
async function moderateContent(req, res, next) {
  try {
    // 审核聊天消息文本
    if (req.body.content || req.body.message) {
      const text = req.body.content || req.body.message;
      if (text && typeof text === 'string' && text.trim()) {
        const result = await moderationService.moderateText(text);
        if (!result.passed) {
          Logger.warn('Content moderation blocked text', {
            userId: req.user?.id,
            label: result.label,
            suggestion: result.suggestion
          });
          const payload = {
            success: false,
            error: '内容包含违规信息，请修改后重试',
            label: result.label,
            code: 'CONTENT_MODERATION_FAILED',
            canGetExplanation: true
          };
          if (DEEPSEEK_ON_BLOCK) {
            try {
              const deepseek = await deepseekModeration.explainAndRevise(text);
              if (deepseek.available && (deepseek.reason || deepseek.suggestion || deepseek.revisedText)) {
                payload.deepseek = {
                  reason: deepseek.reason,
                  suggestion: deepseek.suggestion,
                  revisedText: deepseek.revisedText
                };
              }
            } catch (e) {
              Logger.warn('DeepSeek on block failed', { error: e.message });
            }
          }
          return res.status(400).json(payload);
        }
      }
    }
    
    // 审核上传的图片
    if (req.file) {
      // 如果文件已上传到临时位置，审核文件路径
      const imagePath = req.file.path || req.file.buffer;
      if (imagePath) {
        const result = await moderationService.moderateImage(imagePath);
        if (!result.passed) {
          Logger.warn('Content moderation blocked image', {
            userId: req.user?.id,
            label: result.label,
            filename: req.file.originalname
          });
          
          return res.status(400).json({
            success: false,
            error: '图片包含违规内容，请更换后重试',
            label: result.label,
            code: 'IMAGE_MODERATION_FAILED'
          });
        }
        
        // 如果标记为需要审核，记录日志
        if (result.needsReview) {
          Logger.info('Image marked for review', {
            userId: req.user?.id,
            filename: req.file.originalname
          });
        }
      }
    }
    
    // 审核图片URL（如果通过URL上传）
    if (req.body.imageUrl && typeof req.body.imageUrl === 'string') {
      const result = await moderationService.moderateImage(req.body.imageUrl);
      if (!result.passed) {
        Logger.warn('Content moderation blocked image URL', {
          userId: req.user?.id,
          label: result.label,
          imageUrl: req.body.imageUrl
        });
        
        return res.status(400).json({
          success: false,
          error: '图片包含违规内容，请更换后重试',
          label: result.label,
          code: 'IMAGE_MODERATION_FAILED'
        });
      }
    }
    
    // 继续处理请求
    next();
  } catch (error) {
    Logger.error('Content moderation error', { 
      error: error.message,
      stack: error.stack,
      userId: req.user?.id
    });
    
    // 审核失败时的策略：
    // 保守策略：拒绝（推荐用于生产环境）
    // 宽松策略：允许但标记待审核（用于开发/测试环境）
    const failStrategy = process.env.CONTENT_MODERATION_FAIL_STRATEGY || 'block';
    
    if (failStrategy === 'block') {
      return res.status(500).json({
        success: false,
        error: '内容审核服务暂时不可用，请稍后重试',
        code: 'MODERATION_SERVICE_ERROR'
      });
    } else {
      // 宽松策略：允许通过但记录日志
      Logger.warn('Content moderation failed, allowing content (lenient mode)', {
        userId: req.user?.id
      });
      next();
    }
  }
}

/**
 * 仅审核文本的中间件（用于不需要文件上传的场景）
 */
async function moderateTextOnly(req, res, next) {
  try {
    if (req.body.content || req.body.message) {
      const text = req.body.content || req.body.message;
      if (text && typeof text === 'string' && text.trim()) {
        const result = await moderationService.moderateText(text);
        if (!result.passed) {
          Logger.warn('Content moderation blocked text', {
            userId: req.user?.id,
            label: result.label
          });
          const payload = {
            success: false,
            error: '内容包含违规信息，请修改后重试',
            label: result.label,
            code: 'CONTENT_MODERATION_FAILED',
            canGetExplanation: true
          };
          if (DEEPSEEK_ON_BLOCK) {
            try {
              const deepseek = await deepseekModeration.explainAndRevise(text);
              if (deepseek.available && (deepseek.reason || deepseek.suggestion || deepseek.revisedText)) {
                payload.deepseek = {
                  reason: deepseek.reason,
                  suggestion: deepseek.suggestion,
                  revisedText: deepseek.revisedText
                };
              }
            } catch (e) {
              Logger.warn('DeepSeek on block failed', { error: e.message });
            }
          }
          return res.status(400).json(payload);
        }
      }
    }
    next();
  } catch (error) {
    Logger.error('Text moderation error', { 
      error: error.message,
      userId: req.user?.id
    });
    
    const failStrategy = process.env.CONTENT_MODERATION_FAIL_STRATEGY || 'block';
    if (failStrategy === 'block') {
      return res.status(500).json({
        success: false,
        error: '内容审核服务暂时不可用，请稍后重试',
        code: 'MODERATION_SERVICE_ERROR'
      });
    } else {
      next();
    }
  }
}

module.exports = {
  moderateContent,
  moderateTextOnly
};
