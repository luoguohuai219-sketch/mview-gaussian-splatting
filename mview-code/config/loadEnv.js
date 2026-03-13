/**
 * 环境变量加载（唯一入口）
 * 由 server.js 在启动时最先加载；若直接 require('app')（如测试），app.js 顶部也会 require 本模块，保证 env 已就绪。
 */
const path = require('path');
const fs = require('fs');
const dotenv = require('dotenv');

const runtimeEnv = process.env.NODE_ENV || 'development';
const envFileMap = {
  production: '.env.production',
  test: '.env.test'
};
const preferredEnvFile = envFileMap[runtimeEnv] || '.env.local';
const preferredEnvPath = path.resolve(process.cwd(), preferredEnvFile);
const localEnvPath = path.resolve(process.cwd(), '.env.local');

if (fs.existsSync(preferredEnvPath)) {
  dotenv.config({ path: preferredEnvPath });
} else if (preferredEnvFile !== '.env.local' && fs.existsSync(localEnvPath)) {
  dotenv.config({ path: localEnvPath });
} else {
  dotenv.config({ path: preferredEnvPath });
}

dotenv.config({ path: path.resolve(process.cwd(), '.env') });

module.exports = {};
