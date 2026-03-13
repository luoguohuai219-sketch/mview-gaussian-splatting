/**
 * 内容审核服务
 * 支持文本、图片、视频审核
 * 使用腾讯云内容安全API，降级方案使用本地敏感词库
 */

const Logger = require('../utils/logger');
const https = require('https');
const http = require('http');
const fs = require('fs');
const path = require('path');

class ContentModerationService {
  constructor() {
    // 是否启用腾讯云内容安全（需要配置环境变量）
    this.tencentEnabled = !!(
      process.env.TENCENT_SECRET_ID && 
      process.env.TENCENT_SECRET_KEY
    );
    
    // 如果启用了腾讯云，初始化客户端
    if (this.tencentEnabled) {
      try {
        const tencentcloud = require('tencentcloud-sdk-nodejs');
        const TmsClient = tencentcloud.tms.v20201229.Client;
        
        this.tmsClient = new TmsClient({
          credential: {
            secretId: process.env.TENCENT_SECRET_ID,
            secretKey: process.env.TENCENT_SECRET_KEY,
          },
          region: process.env.TENCENT_REGION || 'ap-beijing',
        });
        
        Logger.info('Tencent Cloud Content Moderation initialized');
      } catch (error) {
        Logger.warn('Failed to initialize Tencent Cloud SDK, using local moderation only', {
          error: error.message
        });
        this.tencentEnabled = false;
      }
    }
  }

  /**
   * 文本审核
   * @param {String} text - 要审核的文本
   * @returns {Promise<Object>} { passed: boolean, label?: string, suggestion?: string, score?: number }
   */
  async moderateText(text) {
    if (!text || typeof text !== 'string') {
      return { passed: true };
    }

    // 方案1：腾讯云文本内容安全（如果已配置）
    if (this.tencentEnabled && this.tmsClient) {
      try {
        const params = {
          Content: text,
          BizType: process.env.TENCENT_BIZ_TYPE || 'default',
        };
        
        const response = await this.tmsClient.TextModeration(params);
        
        // 返回结果：Label=Normal（正常）、Label=Polity（涉政）、Label=Porn（色情）、Label=Abuse（谩骂）
        if (response.Label === 'Normal') {
          return { passed: true, label: 'Normal' };
        } else {
          Logger.warn('Text moderation failed', {
            label: response.Label,
            suggestion: response.Suggestion,
            score: response.Score
          });
          
          return {
            passed: false,
            label: response.Label,
            suggestion: response.Suggestion, // Pass/Review/Block
            score: response.Score // 置信度 0-100
          };
        }
      } catch (error) {
        Logger.warn('Tencent Cloud text moderation error, falling back to local', {
          error: error.message
        });
        // 降级到本地敏感词库
        return this.localTextModeration(text);
      }
    }

    // 方案2：本地敏感词库（降级方案）
    return this.localTextModeration(text);
  }

  /**
   * 图片审核
   * @param {String} imageUrl - 图片URL或文件路径
   * @returns {Promise<Object>} { passed: boolean, label?: string, score?: number, needsReview?: boolean }
   */
  async moderateImage(imageUrl) {
    if (!imageUrl) {
      return { passed: true };
    }

    // 方案1：腾讯云图片内容安全（如果已配置）
    if (this.tencentEnabled && this.tmsClient) {
      try {
        const tencentcloud = require('tencentcloud-sdk-nodejs');
        const ImsClient = tencentcloud.ims.v20201229.Client;
        
        const imsClient = new ImsClient({
          credential: {
            secretId: process.env.TENCENT_SECRET_ID,
            secretKey: process.env.TENCENT_SECRET_KEY,
          },
          region: process.env.TENCENT_REGION || 'ap-beijing',
        });
        
        // 下载图片并转换为base64
        const imageBase64 = await this.downloadImageAsBase64(imageUrl);
        
        const params = {
          ImageBase64: imageBase64,
          BizType: process.env.TENCENT_BIZ_TYPE || 'default',
        };
        
        const response = await imsClient.ImageModeration(params);
        
        // 返回结果：Label=Normal（正常）、Label=Porn（色情）、Label=Polity（涉政）、Label=Terrorism（暴恐）
        if (response.Label === 'Normal') {
          return { passed: true, label: 'Normal' };
        } else {
          Logger.warn('Image moderation failed', {
            label: response.Label,
            score: response.Score
          });
          
          return {
            passed: false,
            label: response.Label,
            score: response.Score,
          };
        }
      } catch (error) {
        Logger.error('Image moderation error', { error: error.message });
        // 降级：允许通过但标记为待审核
        return { passed: true, needsReview: true };
      }
    }

    // 方案2：本地审核（基础检查，如文件大小、类型等）
    // 对于图片，如果没有第三方API，默认通过但标记为待审核
    return { passed: true, needsReview: true };
  }

  /**
   * 视频审核（预留接口）
   * @param {String} videoUrl - 视频URL或文件路径
   * @returns {Promise<Object>} { passed: boolean, label?: string }
   */
  async moderateVideo(videoUrl) {
    if (!videoUrl) {
      return { passed: true };
    }

    // 暂时使用基础检查，后续可集成腾讯云视频内容安全
    // 检查文件大小、类型等
    return { passed: true, needsReview: true };
  }

  /**
   * 本地敏感词库审核（降级方案）
   * @param {String} text - 要审核的文本
   * @returns {Object} { passed: boolean, label?: string, matchedWord?: string }
   */
  localTextModeration(text) {
    try {
      const sensitiveWords = require('../utils/sensitive-words');
      
      if (!Array.isArray(sensitiveWords) || sensitiveWords.length === 0) {
        // 如果没有敏感词库，默认通过
        return { passed: true };
      }

      const lowerText = text.toLowerCase();
      
      for (const word of sensitiveWords) {
        if (typeof word === 'string' && lowerText.includes(word.toLowerCase())) {
          Logger.warn('Local text moderation detected sensitive word', {
            matchedWord: word
          });
          
          return {
            passed: false,
            label: 'Sensitive',
            matchedWord: word
          };
        }
      }
      
      return { passed: true };
    } catch (error) {
      Logger.warn('Local text moderation error', { error: error.message });
      // 如果敏感词库加载失败，默认通过（避免影响正常使用）
      return { passed: true };
    }
  }

  /**
   * 下载图片并转换为base64
   * @param {String} imageUrl - 图片URL或文件路径
   * @returns {Promise<String>} base64编码的图片
   */
  async downloadImageAsBase64(imageUrl) {
    return new Promise((resolve, reject) => {
      // 如果是本地文件路径
      if (imageUrl.startsWith('/') || imageUrl.startsWith('./') || !imageUrl.startsWith('http')) {
        try {
          const filePath = path.isAbsolute(imageUrl) 
            ? imageUrl 
            : path.join(process.cwd(), imageUrl.startsWith('/') ? imageUrl.slice(1) : imageUrl);
          
          if (fs.existsSync(filePath)) {
            const imageBuffer = fs.readFileSync(filePath);
            const base64 = imageBuffer.toString('base64');
            resolve(base64);
            return;
          }
        } catch (error) {
          // 如果读取本地文件失败，尝试作为URL处理
        }
      }

      // 如果是URL，下载图片
      const protocol = imageUrl.startsWith('https') ? https : http;
      
      protocol.get(imageUrl, (response) => {
        if (response.statusCode !== 200) {
          reject(new Error(`Failed to download image: ${response.statusCode}`));
          return;
        }

        const chunks = [];
        response.on('data', (chunk) => chunks.push(chunk));
        response.on('end', () => {
          const buffer = Buffer.concat(chunks);
          const base64 = buffer.toString('base64');
          resolve(base64);
        });
      }).on('error', (error) => {
        reject(error);
      });
    });
  }
}

// 导出单例
module.exports = new ContentModerationService();
