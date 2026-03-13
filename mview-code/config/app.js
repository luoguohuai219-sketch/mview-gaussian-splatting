// Express应用配置
const express = require('express');
const cors = require('cors');
const compression = require('compression');
const cookieParser = require('cookie-parser');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const path = require('path');

/**
 * 创建并配置Express应用
 * @returns {express.Application} Express应用实例
 */
function createApp() {
  const app = express();

  // ========== 基础中间件 ==========
  
  // CORS配置
  app.use(cors({
    origin: process.env.CORS_ORIGIN || true,
    credentials: true
  }));

  // 响应压缩
  app.use(compression());

  // Cookie解析
  app.use(cookieParser());

  // 请求体解析
  app.use(express.json({ limit: '100mb' }));
  app.use(express.urlencoded({ extended: true, limit: '100mb' }));

  // 安全头
  app.use(helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'", "https://cdn.jsdelivr.net"],
        scriptSrc: ["'self'", "'unsafe-inline'", "https://cdn.jsdelivr.net"],
        imgSrc: ["'self'", "data:", "blob:", "http://localhost:*", "https://*"],
        connectSrc: ["'self'", "http://localhost:*", "ws://localhost:*", "wss://*"],
        fontSrc: ["'self'", "https://cdn.jsdelivr.net"],
        objectSrc: ["'none'"],
        mediaSrc: ["'self'", "blob:"],
        frameSrc: ["'none'"]
      }
    },
    crossOriginEmbedderPolicy: false
  }));

  // API限流（开发/测试环境禁用）
  if (process.env.NODE_ENV === 'production' && process.env.DISABLE_RATE_LIMIT !== 'true' && process.env.AUTH_MODE !== 'local') {
    const apiLimiter = rateLimit({
      windowMs: 15 * 60 * 1000, // 15分钟
      max: 1000, // 每个IP最多1000次请求
      message: '请求过于频繁，请稍后再试',
      standardHeaders: true,
      legacyHeaders: false
    });
    app.use('/api/', apiLimiter);
  } else {
    // 开发/测试环境：禁用频率限制，但设置响应头
    app.use('/api/', (req, res, next) => {
      res.setHeader('X-RateLimit-Limit', '10000');
      res.setHeader('X-RateLimit-Remaining', '9999');
      res.setHeader('X-RateLimit-Reset', Math.ceil((Date.now() + 60000) / 1000));
      next();
    });
  }

  // 访问日志中间件（简化版，详细日志在server.js中）
  app.use((req, res, next) => {
    const start = Date.now();
    res.on('finish', () => {
      const duration = Date.now() - start;
      if (duration > 1000) {
        console.log(`[慢请求] ${req.method} ${req.path} - ${duration}ms`);
      }
    });
    next();
  });

  // 静态文件服务
  app.use(express.static(path.join(__dirname, '../public')));
  app.use('/admin', express.static(path.join(__dirname, '../admin')));
  app.use('/marmoset', express.static(path.join(__dirname, '../marmoset')));
  app.use('/shaders', express.static(path.join(__dirname, '../shaders')));
  app.use('/thumbnails', express.static(path.join(__dirname, '../thumbnails')));

  return app;
}

module.exports = { createApp };


