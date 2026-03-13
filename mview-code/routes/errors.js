/**
 * 前端错误上报API
 * 接收前端自动收集的错误信息并记录到日志
 */

const express = require('express');
const router = express.Router();
const Logger = require('../utils/logger');
const { createOrUpdateError } = require('../models/frontend-error');

/**
 * 接收前端错误上报
 * POST /api/errors
 * 
 * Body: {
 *   errors: [
 *     {
 *       type: 'javascript_error' | 'promise_rejection' | 'api_error' | 'network_error',
 *       message: string,
 *       stack: string,
 *       filename: string,
 *       lineno: number,
 *       colno: number,
 *       url: string,
 *       userAgent: string,
 *       userId: number,
 *       sessionId: string,
 *       timestamp: string,
 *       deviceInfo: object,
 *       ...other fields
 *     }
 *   ]
 * }
 */
router.post('/', async (req, res) => {
  try {
    const { errors } = req.body;
    
    // 验证请求格式
    if (!Array.isArray(errors) || errors.length === 0) {
      return res.status(400).json({ 
        success: false, 
        error: 'Invalid request format: errors must be a non-empty array' 
      });
    }
    
    // 记录每个错误（同时写入日志和数据库）
    const savePromises = errors.map(async (error) => {
      const errorLog = {
        type: error.type || 'unknown',
        message: error.message || 'No message',
        stack: error.stack,
        filename: error.filename,
        lineno: error.lineno,
        colno: error.colno,
        url: error.url || error.deviceInfo?.url,
        userAgent: error.userAgent || error.deviceInfo?.userAgent,
        userId: error.userId,
        sessionId: error.sessionId,
        timestamp: error.timestamp,
        deviceInfo: error.deviceInfo,
        // API错误特有字段
        apiUrl: error.url,
        apiMethod: error.method,
        apiStatus: error.status,
        apiError: error.error,
        apiCode: error.code,
        // Promise rejection特有字段
        reason: error.reason,
        errorName: error.errorName,
        errorMessage: error.errorMessage
      };
      
      // 根据错误类型记录不同级别的日志
      if (error.type === 'javascript_error' || error.type === 'promise_rejection') {
        Logger.error('Frontend JavaScript error', errorLog);
      } else if (error.type === 'api_error') {
        Logger.warn('Frontend API error', errorLog);
      } else if (error.type === 'network_error') {
        Logger.warn('Frontend network error', errorLog);
      } else {
        Logger.error('Frontend error', errorLog);
      }
      
      // 存储到数据库（异步，不阻塞响应）
      try {
        await createOrUpdateError(errorLog);
      } catch (dbError) {
        // 数据库错误不影响日志记录
        Logger.error('Failed to save error to database', { 
          error: dbError.message,
          originalError: errorLog 
        });
      }
    });
    
    // 等待所有错误保存完成（但不阻塞响应）
    Promise.all(savePromises).catch(err => {
      Logger.error('Error saving batch to database', { error: err.message });
    });
    
    // 返回成功响应
    res.json({ 
      success: true, 
      received: errors.length 
    });
    
  } catch (error) {
    Logger.error('Error reporting API failed', { 
      error: error.message,
      stack: error.stack 
    });
    
    res.status(500).json({ 
      success: false, 
      error: 'Internal server error' 
    });
  }
});

module.exports = router;
