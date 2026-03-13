// 文件管理相关路由
const express = require('express');
const router = express.Router();
const path = require('path');
const fs = require('fs');
const { createError, ERROR_CODES } = require('../utils/error-handler');
const Logger = require('../utils/logger');

// API 路由：获取目录中的媒体与模型文件列表（支持分组）
router.get('/', (req, res) => {
  const filesDir = path.join(__dirname, '../files');
  const thumbnailsDir = path.join(__dirname, '../thumbnails');
  
  // 确保 files 目录存在
  if (!fs.existsSync(filesDir)) {
    fs.mkdirSync(filesDir, { recursive: true });
  }
  
  // 获取缩略图文件名列表
  let thumbnailFiles = [];
  if (fs.existsSync(thumbnailsDir)) {
    thumbnailFiles = fs.readdirSync(thumbnailsDir);
  }
  
  // 辅助函数：查找文件的缩略图
  const findThumbnail = (fileName) => {
    const fileBaseName = path.parse(fileName).name;
    // 优先查找 .jpg 格式（处理后的统一格式）
    let thumbnail = thumbnailFiles.find(thumb => {
      const thumbBaseName = path.parse(thumb).name;
      const thumbExt = path.extname(thumb).toLowerCase();
      return thumbBaseName === fileBaseName && thumbExt === '.jpg';
    });
    // 如果没有找到 .jpg，查找其他格式（兼容旧文件）
    if (!thumbnail) {
      thumbnail = thumbnailFiles.find(thumb => {
        const thumbBaseName = path.parse(thumb).name;
        return thumbBaseName === fileBaseName;
      });
    }
    return thumbnail || null;
  };
  
  try {
    const items = fs.readdirSync(filesDir);
    const result = {
      files: [],
      folders: []
    };
    
    const isSupported = (name) => {
      const n = name.toLowerCase();
      return (
        n.endsWith('.mview') ||
        n.endsWith('.ply') ||
        n.endsWith('.jpg') || n.endsWith('.jpeg') || n.endsWith('.png') || n.endsWith('.webp') || n.endsWith('.gif') ||
        n.endsWith('.mp4') || n.endsWith('.webm') || n.endsWith('.mov') || n.endsWith('.m4v') ||
        n.endsWith('.mp3') || n.endsWith('.wav') || n.endsWith('.ogg') || n.endsWith('.m4a') || n.endsWith('.aac')
      );
    };

    const detectType = (name) => {
      const n = name.toLowerCase();
      if (n.endsWith('.mview')) return 'mview';
      if (n.endsWith('.ply')) return 'ply';
      if (n.endsWith('.obj')) return 'obj';
      if (n.endsWith('.jpg') || n.endsWith('.jpeg') || n.endsWith('.png') || n.endsWith('.webp') || n.endsWith('.gif')) return 'image';
      if (n.endsWith('.mp4') || n.endsWith('.webm') || n.endsWith('.mov') || n.endsWith('.m4v')) return 'video';
      if (n.endsWith('.mp3') || n.endsWith('.wav') || n.endsWith('.ogg') || n.endsWith('.m4a') || n.endsWith('.aac')) return 'audio';
      return 'file';
    };

    items.forEach(item => {
      const itemPath = path.join(filesDir, item);
      const stats = fs.statSync(itemPath);
      
      if (stats.isDirectory()) {
        // 文件夹
        const folderFiles = fs.readdirSync(itemPath)
          .filter(file => isSupported(file))
          .map(file => {
            const filePath = path.join(itemPath, file);
            const fileStats = fs.statSync(filePath);
            let thumbnail = findThumbnail(file);
            
            return {
              name: file,
              path: `/files/${item}/${file}`,
              size: fileStats.size,
              modified: fileStats.mtime,
              thumbnail: thumbnail,
              type: detectType(file)
            };
          })
          .sort((a, b) => b.modified - a.modified);
        
        result.folders.push({
          name: item,
          path: `/files/${item}`,
          fileCount: folderFiles.length,
          files: folderFiles,
          modified: stats.mtime
        });
      } else if (isSupported(item)) {
        // 根目录支持的文件
        let thumbnail = findThumbnail(item);
        
        result.files.push({
          name: item,
          path: `/files/${item}`,
          size: stats.size,
          modified: stats.mtime,
          thumbnail: thumbnail,
          type: detectType(item)
        });
      }
    });
    
    // 按修改时间排序
    result.files.sort((a, b) => b.modified - a.modified);
    result.folders.sort((a, b) => b.modified - a.modified);
    
    res.json(result);
  } catch (error) {
    Logger.error('Get files error', { error: error.message, stack: error.stack });
    res.status(500).json({ error: 'Failed to read files directory' });
  }
});

// 移动文件
router.post('/move', (req, res) => {
  try {
    const { fileName, targetFolder, sourceFolder } = req.body;
    
    if (!fileName) {
      return res.status(400).json({ error: '缺少文件名' });
    }
    
    const filesDir = path.join(__dirname, '../files');
    
    // 构建源文件路径
    const sourcePath = sourceFolder ? 
      path.join(filesDir, sourceFolder, fileName) : 
      path.join(filesDir, fileName);
    
    // 构建目标文件路径
    const targetPath = targetFolder ? 
      path.join(filesDir, targetFolder, fileName) : 
      path.join(filesDir, fileName);
    
    // 检查原文件是否存在
    if (!fs.existsSync(sourcePath)) {
      return res.status(404).json({ error: '原文件不存在' });
    }
    
    // 检查目标位置是否已存在文件
    if (fs.existsSync(targetPath)) {
      return res.status(400).json({ error: '目标位置已存在同名文件' });
    }
    
    // 如果目标文件夹不存在，创建它
    if (targetFolder) {
      const targetDir = path.join(filesDir, targetFolder);
      if (!fs.existsSync(targetDir)) {
        fs.mkdirSync(targetDir, { recursive: true });
      }
    }
    
    // 移动文件
    fs.renameSync(sourcePath, targetPath);
    
    res.json({ 
      success: true, 
      message: '文件移动成功',
      newPath: targetFolder ? `/files/${targetFolder}/${fileName}` : `/files/${fileName}`
    });
  } catch (error) {
    Logger.error('Move file error', { error: error.message, stack: error.stack });
    res.status(500).json({ error: '文件移动失败' });
  }
});

// 重命名文件
router.post('/rename', (req, res) => {
  try {
    const { oldName, newName, folder } = req.body;
    
    if (!oldName || !newName) {
      return res.status(400).json({ error: '缺少必要参数' });
    }
    
    // 验证文件名
    const validExtensions = ['.mview', '.ply', '.jpg', '.jpeg', '.png', '.webp', '.gif', '.mp4', '.webm', '.mov', '.m4v', '.mp3', '.wav', '.ogg', '.m4a', '.aac'];
    const oldExt = validExtensions.find(ext => oldName.toLowerCase().endsWith(ext));
    const newExt = validExtensions.find(ext => newName.toLowerCase().endsWith(ext));
    
    if (!oldExt || !newExt) {
      return res.status(400).json({ error: '文件名必须以 .mview 或 .ply 结尾' });
    }
    
    const filesDir = path.join(__dirname, '../files');
    const oldPath = folder ? 
      path.join(filesDir, folder, oldName) : 
      path.join(filesDir, oldName);
    const newPath = folder ? 
      path.join(filesDir, folder, newName) : 
      path.join(filesDir, newName);
    
    // 检查原文件是否存在
    if (!fs.existsSync(oldPath)) {
      return res.status(404).json({ error: '原文件不存在' });
    }
    
    // 检查新文件名是否已存在
    if (fs.existsSync(newPath)) {
      return res.status(400).json({ error: '目标文件名已存在' });
    }
    
    // 重命名文件
    fs.renameSync(oldPath, newPath);
    
    res.json({ 
      success: true, 
      message: '文件重命名成功',
      newPath: folder ? `/files/${folder}/${newName}` : `/files/${newName}`
    });
  } catch (error) {
    Logger.error('Rename file error', { error: error.message, stack: error.stack });
    res.status(500).json({ error: '文件重命名失败' });
  }
});

// 删除文件
router.delete('/:filename', (req, res) => {
  try {
    const filename = req.params.filename;
    const filePath = path.join(__dirname, '../files', filename);
    
    if (!fs.existsSync(filePath)) {
      return res.status(404).json({ error: '文件不存在' });
    }
    
    fs.unlinkSync(filePath);
    res.json({ success: true, message: '文件删除成功' });
  } catch (error) {
    Logger.error('Delete file error', { error: error.message, stack: error.stack });
    res.status(500).json({ error: '文件删除失败' });
  }
});

module.exports = router;

