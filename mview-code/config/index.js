/**
 * 配置统一入口（仅读 process.env，不加载 env 文件）
 * 使用前需已执行 require('./config/loadEnv')（由 server.js / app.js 在入口处完成）
 */
module.exports = {
  port: process.env.PORT ? Number(process.env.PORT) : 8081,
  nodeEnv: process.env.NODE_ENV || 'development',
  isTest: process.env.NODE_ENV === 'test',

  db: {
    host: process.env.DB_HOST || 'localhost',
    port: process.env.DB_PORT ? Number(process.env.DB_PORT) : 3306,
    user: process.env.DB_USER || 'root',
    password: process.env.DB_PASSWORD || '',
    database: process.env.DB_NAME || '3d_album',
    connectionLimit: process.env.DB_CONNECTION_LIMIT ? Number(process.env.DB_CONNECTION_LIMIT) : 50
  },

  jwt: {
    secret: process.env.JWT_SECRET || 'local-dev-secret-key-change-in-production',
    refreshSecret: process.env.JWT_REFRESH_SECRET || process.env.JWT_SECRET || 'local-dev-secret-key-change-in-production',
    expiresIn: process.env.JWT_EXPIRES_IN || '8h',
    refreshExpiresIn: process.env.JWT_REFRESH_EXPIRES_IN || '30d'
  }
};
