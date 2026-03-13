const mysql = require('mysql2/promise');

let pool;

function getPool() {
  if (!pool) {
    const config = require('../config');
    const db = config.db;
    pool = mysql.createPool({
      host: db.host,
      port: db.port,
      user: db.user,
      password: db.password,
      database: db.database,
      connectionLimit: db.connectionLimit,
      waitForConnections: true,
      queueLimit: 0,
      enableKeepAlive: true,
      keepAliveInitialDelay: 0,
      charset: 'utf8mb4',
      connectTimeout: 10000
    });
    
    // ✅ 连接后设置字符集和时区，确保所有查询使用UTF-8和北京时间
    pool.on('connection', (connection) => {
      connection.query("SET NAMES 'utf8mb4' COLLATE 'utf8mb4_unicode_ci'");
      connection.query("SET CHARACTER SET utf8mb4");
      // 设置时区为北京时间（UTC+8）
      connection.query("SET time_zone = '+08:00'");
    });
  }
  return pool;
}

module.exports = { getPool };


