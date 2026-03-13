/**
 * 订单处理自动化服务
 * 监听下载文件夹，自动解压和整理订单ZIP文件
 */

const chokidar = require('chokidar');
const fs = require('fs');
const path = require('path');
const extractZip = require('extract-zip');
const os = require('os');
const Logger = require('../utils/logger');

class OrderProcessorService {
  constructor(config = {}) {
    this.config = {
      enabled: config.enabled !== false, // 默认启用
      workDirectory: config.workDirectory || path.join(process.cwd(), 'order_processing'),
      watchDirectory: config.watchDirectory || this.getDefaultDownloadFolder(),
      filePatterns: ['orders_batch_*.zip'],
      moveToBackup: config.moveToBackup !== false,
      ...config
    };
    
    this.watcher = null;
    this.isRunning = false;
  }

  /**
   * 获取默认下载文件夹
   */
  getDefaultDownloadFolder() {
    const homeDir = os.homedir();
    const platform = os.platform();
    
    if (platform === 'win32') {
      return path.join(homeDir, 'Downloads');
    } else if (platform === 'darwin') {
      return path.join(homeDir, 'Downloads');
    } else {
      return path.join(homeDir, 'Downloads');
    }
  }

  /**
   * 确保目录结构存在
   */
  ensureDirectoryStructure() {
    const workDir = this.config.workDirectory;
    
    if (!fs.existsSync(workDir)) {
      fs.mkdirSync(workDir, { recursive: true });
      Logger.info('Order Processor: Created work directory', { path: workDir });
    }

    const subDirs = ['待处理', '处理中', '已完成', '备份', '日志'];
    subDirs.forEach(dir => {
      const fullPath = path.join(workDir, dir);
      if (!fs.existsSync(fullPath)) {
        fs.mkdirSync(fullPath, { recursive: true });
      }
    });
  }

  /**
   * 写入处理日志
   */
  writeLog(zipFileName, userCount, fileCount, success = true) {
    try {
      const logDir = path.join(this.config.workDirectory, '日志');
      const logFile = path.join(logDir, 'processing.log');
      const timestamp = new Date().toLocaleString('zh-CN');
      const status = success ? '成功' : '失败';
      const logEntry = `[${timestamp}] ${status} - ${zipFileName} | 用户数: ${userCount} | 文件数: ${fileCount}\n`;

      fs.appendFileSync(logFile, logEntry, 'utf8');
    } catch (error) {
      Logger.error('Order Processor: Failed to write log', { error: error.message });
    }
  }

  /**
   * 移动文件到备份目录
   */
  moveToBackup(zipPath) {
    if (!this.config.moveToBackup) return;

    try {
      const backupDir = path.join(this.config.workDirectory, '备份');
      const fileName = path.basename(zipPath);
      const backupPath = path.join(backupDir, fileName);

      let finalBackupPath = backupPath;
      if (fs.existsSync(backupPath)) {
        const timestamp = new Date().getTime();
        const ext = path.extname(fileName);
        const name = path.basename(fileName, ext);
        finalBackupPath = path.join(backupDir, `${name}_${timestamp}${ext}`);
      }

      fs.renameSync(zipPath, finalBackupPath);
      Logger.info('Order Processor: Backed up ZIP', { file: fileName });
    } catch (error) {
      Logger.error('Order Processor: Failed to backup ZIP', { error: error.message });
    }
  }

  /**
   * 检查文件是否匹配模式
   */
  matchesPattern(fileName) {
    return this.config.filePatterns.some(pattern => {
      const regex = new RegExp(pattern.replace('*', '.*'));
      return regex.test(fileName);
    });
  }

  /**
   * 处理ZIP文件
   */
  async processZipFile(zipPath) {
    const zipFileName = path.basename(zipPath);
    Logger.info('Order Processor: Processing ZIP', { file: zipFileName });

    const pendingDir = path.join(this.config.workDirectory, '待处理');
    
    try {
      // 等待文件完全写入
      await new Promise(resolve => setTimeout(resolve, 1000));

      // 解压到待处理目录
      await extractZip(zipPath, { dir: pendingDir });
      
      // 统计解压的文件
      const extractedFiles = fs.readdirSync(pendingDir);
      const userFolders = extractedFiles.filter(file => {
        const fullPath = path.join(pendingDir, file);
        return fs.statSync(fullPath).isDirectory();
      });

      let totalFiles = 0;
      userFolders.forEach(folder => {
        const folderPath = path.join(pendingDir, folder);
        if (fs.statSync(folderPath).isDirectory()) {
          const files = fs.readdirSync(folderPath);
          totalFiles += files.length;
        }
      });

      Logger.info('Order Processor: Extraction completed', { 
        file: zipFileName,
        userCount: userFolders.length, 
        fileCount: totalFiles 
      });

      // 写入日志
      this.writeLog(zipFileName, userFolders.length, totalFiles, true);

      // 移动原始ZIP到备份
      this.moveToBackup(zipPath);

    } catch (error) {
      Logger.error('Order Processor: Processing failed', { 
        file: zipFileName,
        error: error.message,
        stack: error.stack
      });
      this.writeLog(zipFileName, 0, 0, false);
    }
  }

  /**
   * 启动监听
   */
  start() {
    if (!this.config.enabled) {
      Logger.info('Order Processor: Disabled by configuration');
      return;
    }

    if (this.isRunning) {
      Logger.warn('Order Processor: Already running');
      return;
    }

    const watchDir = this.config.watchDirectory;
    
    if (!fs.existsSync(watchDir)) {
      Logger.warn('Order Processor: Watch directory does not exist', { path: watchDir });
      return;
    }

    // 确保工作目录结构存在
    this.ensureDirectoryStructure();

    Logger.info('Order Processor: Starting...', {
      watchDirectory: watchDir,
      workDirectory: this.config.workDirectory,
      patterns: this.config.filePatterns
    });

    // 处理已存在的ZIP文件
    try {
      const existingFiles = fs.readdirSync(watchDir);
      const existingZips = existingFiles.filter(file => 
        this.matchesPattern(file) && path.extname(file).toLowerCase() === '.zip'
      );

      if (existingZips.length > 0) {
        Logger.info('Order Processor: Found existing ZIP files', { count: existingZips.length });
        existingZips.forEach(file => {
          const fullPath = path.join(watchDir, file);
          this.processZipFile(fullPath);
        });
      }
    } catch (error) {
      Logger.error('Order Processor: Failed to process existing files', { error: error.message });
    }

    // 创建文件监听器
    this.watcher = chokidar.watch(watchDir, {
      persistent: true,
      ignoreInitial: true,
      awaitWriteFinish: {
        stabilityThreshold: 2000,
        pollInterval: 100
      }
    });

    this.watcher.on('add', (filePath) => {
      const fileName = path.basename(filePath);
      
      if (this.matchesPattern(fileName) && path.extname(fileName).toLowerCase() === '.zip') {
        Logger.info('Order Processor: Detected new file', { file: fileName });
        this.processZipFile(filePath);
      }
    });

    this.watcher.on('error', (error) => {
      Logger.error('Order Processor: Watcher error', { error: error.message });
    });

    this.isRunning = true;
    Logger.info('Order Processor: Started successfully');
  }

  /**
   * 停止监听
   */
  stop() {
    if (!this.isRunning) {
      return;
    }

    if (this.watcher) {
      this.watcher.close();
      this.watcher = null;
    }

    this.isRunning = false;
    Logger.info('Order Processor: Stopped');
  }

  /**
   * 获取状态
   */
  getStatus() {
    return {
      enabled: this.config.enabled,
      running: this.isRunning,
      watchDirectory: this.config.watchDirectory,
      workDirectory: this.config.workDirectory
    };
  }
}

// 单例实例
let instance = null;

/**
 * 初始化订单处理服务
 */
function initOrderProcessor(config = {}) {
  if (instance) {
    Logger.warn('Order Processor: Already initialized');
    return instance;
  }

  instance = new OrderProcessorService(config);
  instance.start();
  
  return instance;
}

/**
 * 获取订单处理服务实例
 */
function getOrderProcessor() {
  return instance;
}

/**
 * 停止订单处理服务
 */
function stopOrderProcessor() {
  if (instance) {
    instance.stop();
    instance = null;
  }
}

module.exports = {
  initOrderProcessor,
  getOrderProcessor,
  stopOrderProcessor,
  OrderProcessorService
};

