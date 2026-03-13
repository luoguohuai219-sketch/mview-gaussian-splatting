// 日志轮转工具
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { promisify } = require('util');

const gzip = promisify(zlib.gzip);
const unlink = promisify(fs.unlink);
const stat = promisify(fs.stat);
const readdir = promisify(fs.readdir);
const rename = promisify(fs.rename);

// 默认配置
const DEFAULT_CONFIG = {
  // 单个日志文件最大大小（字节），默认10MB
  maxFileSize: 10 * 1024 * 1024,
  // 保留的日志文件数量（每个日志类型），默认5个
  maxFiles: 5,
  // 保留天数，默认5天
  maxDays: 5,
  // 是否压缩旧日志
  compress: true,
  // 日志目录
  logsDir: path.join(__dirname, '../logs')
};

/**
 * 日志轮转器类
 */
class LogRotator {
  constructor(config = {}) {
    this.config = { ...DEFAULT_CONFIG, ...config };
    this.logsDir = this.config.logsDir;
    
    // 确保日志目录存在
    if (!fs.existsSync(this.logsDir)) {
      fs.mkdirSync(this.logsDir, { recursive: true });
    }
  }

  /**
   * 获取文件大小（字节）
   */
  async getFileSize(filePath) {
    try {
      const stats = await stat(filePath);
      return stats.size;
    } catch (err) {
      if (err.code === 'ENOENT') {
        return 0;
      }
      throw err;
    }
  }

  /**
   * 检查文件是否存在
   */
  fileExists(filePath) {
    return fs.existsSync(filePath);
  }

  /**
   * 轮转日志文件（按大小）
   * @param {string} logFilePath - 日志文件路径
   * @returns {Promise<boolean>} - 是否进行了轮转
   */
  async rotateBySize(logFilePath) {
    if (!this.fileExists(logFilePath)) {
      return false;
    }

    const fileSize = await this.getFileSize(logFilePath);
    
    // 如果文件大小未超过限制，不需要轮转
    if (fileSize < this.config.maxFileSize) {
      return false;
    }

    console.log(`[LogRotator] 文件 ${path.basename(logFilePath)} 大小 ${(fileSize / 1024 / 1024).toFixed(2)}MB，超过限制，开始轮转...`);

    // 轮转现有文件
    await this.rotateFiles(logFilePath);
    
    return true;
  }

  /**
   * 轮转文件序列
   * @param {string} logFilePath - 日志文件路径
   */
  async rotateFiles(logFilePath) {
    const baseName = path.basename(logFilePath);
    const dir = path.dirname(logFilePath);
    const ext = path.extname(baseName);
    const nameWithoutExt = path.basename(baseName, ext);

    // 从最旧的文件开始轮转（倒序）
    for (let i = this.config.maxFiles - 1; i >= 1; i--) {
      const oldFile = path.join(dir, `${nameWithoutExt}.${i}${ext}`);
      const newFile = path.join(dir, `${nameWithoutExt}.${i + 1}${ext}`);

      if (this.fileExists(oldFile)) {
        // 如果压缩文件存在，也要处理
        const oldGzFile = `${oldFile}.gz`;
        const newGzFile = `${newFile}.gz`;

        if (this.fileExists(oldGzFile)) {
          if (i + 1 <= this.config.maxFiles) {
            await rename(oldGzFile, newGzFile).catch(() => {});
          } else {
            // 超过最大文件数，删除
            await unlink(oldGzFile).catch(() => {});
          }
        } else if (this.fileExists(oldFile)) {
          if (i + 1 <= this.config.maxFiles) {
            await rename(oldFile, newFile).catch(() => {});
          } else {
            // 超过最大文件数，删除
            await unlink(oldFile).catch(() => {});
          }
        }
      }
    }

    // 轮转当前文件到 .1
    const firstRotatedFile = path.join(dir, `${nameWithoutExt}.1${ext}`);
    if (this.fileExists(logFilePath)) {
      await rename(logFilePath, firstRotatedFile);
      
      // 如果启用压缩，压缩第一个轮转文件
      if (this.config.compress) {
        await this.compressFile(firstRotatedFile);
      }
    }
  }

  /**
   * 压缩文件
   * @param {string} filePath - 要压缩的文件路径
   */
  async compressFile(filePath) {
    try {
      const gzPath = `${filePath}.gz`;
      
      // 如果压缩文件已存在，跳过
      if (this.fileExists(gzPath)) {
        return;
      }

      const data = fs.readFileSync(filePath);
      const compressed = await gzip(data);
      fs.writeFileSync(gzPath, compressed);
      
      // 删除原文件
      await unlink(filePath);
      
      console.log(`[LogRotator] 已压缩: ${path.basename(filePath)} -> ${path.basename(gzPath)}`);
    } catch (err) {
      console.error(`[LogRotator] 压缩文件失败 ${filePath}:`, err.message);
    }
  }

  /**
   * 按时间轮转日志（每天一个文件）
   * @param {string} logFilePath - 日志文件路径
   * @returns {Promise<string>} - 当前应该使用的日志文件路径（可能带日期后缀）
   */
  async rotateByDate(logFilePath) {
    const today = new Date().toISOString().split('T')[0].replace(/-/g, '');
    const baseName = path.basename(logFilePath);
    const dir = path.dirname(logFilePath);
    const ext = path.extname(baseName);
    const nameWithoutExt = path.basename(baseName, ext);

    // 带日期的日志文件路径
    const datedLogFile = path.join(dir, `${nameWithoutExt}.${today}${ext}`);

    // 如果当前文件不是今天的，需要轮转
    if (this.fileExists(logFilePath)) {
      const stats = await stat(logFilePath);
      const fileDate = stats.mtime.toISOString().split('T')[0].replace(/-/g, '');
      
      if (fileDate !== today) {
        // 重命名为带日期的文件
        await rename(logFilePath, datedLogFile);
        
        // 如果启用压缩，压缩旧文件
        if (this.config.compress) {
          await this.compressFile(datedLogFile);
        }
      }
    }

    // 返回当前应该使用的文件路径（不带日期，因为每天会轮转）
    return logFilePath;
  }

  /**
   * 清理旧日志文件
   * @param {string} logFilePath - 日志文件路径（用于确定要清理的文件模式）
   */
  async cleanOldLogs(logFilePath) {
    const baseName = path.basename(logFilePath);
    const dir = path.dirname(logFilePath);
    const ext = path.extname(baseName);
    const nameWithoutExt = path.basename(baseName, ext);

    try {
      const files = await readdir(dir);
      const now = Date.now();
      const maxAge = this.config.maxDays * 24 * 60 * 60 * 1000; // 毫秒

      // 匹配该日志类型的所有文件（包括轮转文件和压缩文件）
      const pattern = new RegExp(`^${nameWithoutExt.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(\\.\\d+)?(\\.\\d{8})?${ext.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(\\.gz)?$`);

      for (const file of files) {
        if (pattern.test(file)) {
          const filePath = path.join(dir, file);
          
          try {
            const stats = await stat(filePath);
            const age = now - stats.mtime.getTime();

            // 如果文件超过保留天数，删除
            if (age > maxAge) {
              await unlink(filePath);
              console.log(`[LogRotator] 已删除旧日志: ${file} (${Math.floor(age / 24 / 60 / 60 / 1000)}天前)`);
            }
          } catch (err) {
            // 忽略文件不存在等错误
            if (err.code !== 'ENOENT') {
              console.error(`[LogRotator] 清理文件失败 ${file}:`, err.message);
            }
          }
        }
      }
    } catch (err) {
      console.error(`[LogRotator] 清理旧日志失败:`, err.message);
    }
  }

  /**
   * 轮转日志（自动选择按大小或按时间）
   * @param {string} logFilePath - 日志文件路径
   * @param {string} mode - 轮转模式: 'size' | 'date' | 'both'，默认 'size'
   */
  async rotate(logFilePath, mode = 'size') {
    try {
      if (mode === 'date' || mode === 'both') {
        await this.rotateByDate(logFilePath);
      }

      if (mode === 'size' || mode === 'both') {
        await this.rotateBySize(logFilePath);
      }

      // 清理旧日志
      await this.cleanOldLogs(logFilePath);
    } catch (err) {
      console.error(`[LogRotator] 轮转日志失败 ${logFilePath}:`, err.message);
    }
  }

  /**
   * 清理所有旧日志（用于定时任务）
   */
  async cleanAllOldLogs() {
    const logTypes = ['error', 'access', 'operation', 'slow-query'];
    
    for (const logType of logTypes) {
      const logFilePath = path.join(this.logsDir, `${logType}.log`);
      await this.cleanOldLogs(logFilePath);
    }

    console.log(`[LogRotator] 已完成所有旧日志清理`);
  }
}

module.exports = LogRotator;
