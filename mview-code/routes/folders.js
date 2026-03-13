/**
 * 本地文件系统文件夹 API（创建/重命名/删除）
 * 操作对象为项目根目录下 files/ 目录，用于兼容本地存储模式。
 */
const express = require('express');
const path = require('path');
const fs = require('fs');
const router = express.Router();
const { validateFolderName } = require('../middleware/validation');

const FILES_DIR = path.join(__dirname, '..', 'files');

router.post('/folders', validateFolderName, (req, res) => {
  try {
    const { folderName } = req.body;
    if (!folderName || folderName.trim() === '') {
      return res.status(400).json({ error: '文件夹名称不能为空' });
    }
    const folderPath = path.join(FILES_DIR, folderName.trim());
    if (fs.existsSync(folderPath)) {
      return res.status(400).json({ error: '文件夹已存在' });
    }
    fs.mkdirSync(folderPath, { recursive: true });
    res.json({ success: true, message: '文件夹创建成功', folderName: folderName.trim() });
  } catch (error) {
    console.error('Create folder error:', error);
    res.status(500).json({ error: '文件夹创建失败' });
  }
});

router.post('/folders/rename', (req, res) => {
  try {
    const { oldName, newName } = req.body;
    if (!oldName || !newName) {
      return res.status(400).json({ error: '缺少必要参数' });
    }
    const oldPath = path.join(FILES_DIR, oldName);
    const newPath = path.join(FILES_DIR, newName);
    if (!fs.existsSync(oldPath)) {
      return res.status(404).json({ error: '原文件夹不存在' });
    }
    if (fs.existsSync(newPath)) {
      return res.status(400).json({ error: '目标文件夹名已存在' });
    }
    fs.renameSync(oldPath, newPath);
    res.json({ success: true, message: '文件夹重命名成功', newName });
  } catch (error) {
    console.error('Rename folder error:', error);
    res.status(500).json({ error: '文件夹重命名失败' });
  }
});

router.delete('/folders/:folderName', (req, res) => {
  try {
    const folderName = req.params.folderName;
    const folderPath = path.join(FILES_DIR, folderName);
    if (!fs.existsSync(folderPath)) {
      return res.status(404).json({ error: '文件夹不存在' });
    }
    const files = fs.readdirSync(folderPath);
    const visibleFiles = files.filter(name => {
      const lower = name.toLowerCase();
      if (name.startsWith('.')) return false;
      if (lower === 'desktop.ini' || lower === 'thumbs.db') return false;
      return true;
    });
    if (visibleFiles.length > 0) {
      return res.status(400).json({ error: '文件夹不为空，无法删除' });
    }
    fs.rmdirSync(folderPath);
    res.json({ success: true, message: '文件夹删除成功' });
  } catch (error) {
    console.error('Delete folder error:', error);
    res.status(500).json({ error: '文件夹删除失败' });
  }
});

module.exports = router;
