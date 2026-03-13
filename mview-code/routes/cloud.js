// 云端文件夹和资产管理相关路由
const express = require('express');
const router = express.Router();
const path = require('path');
const fs = require('fs');
const { getPool } = require('../models/db');
const { listAssetsByUser, getAssetById, deleteByIds, updateAsset } = require('../models/asset');
const { isCaseAsset } = require('../models/case-asset');
const { createFolder: createFolderRecord, deleteFolder: deleteFolderRecord, renameFolder: renameFolderRecord, findFolderByUserAndName } = require('../models/folder');
const { cancelSharesByAsset, countActiveSharesByAsset } = require('../models/friend-share');
const { validateFilename, validateFolderName, validateId } = require('../middleware/validation');
const storageService = require('../services/storage.service');
const minioService = require('../services/minio.service');
const Logger = require('../utils/logger');
const { createError, ERROR_CODES } = require('../utils/error-handler');
const { requireAuth, optionalAuth } = require('../middleware/auth');
const { sanitizeFilename } = require('../utils/validator');
const { getCurrentUserId, getUserPhone } = require('../utils/request-context');

// 缓存相关函数（从app.js导入）
// 缓存相关函数（从独立模块导入，避免循环依赖）
const { getCache, setCache, clearCache } = require('../utils/cache');

// 清除用户缓存
async function clearUserCache(req) {
  try {
    const userId = await getCurrentUserId(req);
    if (userId) {
      clearCache(`assets:user:${userId}`);
    } else {
      Logger.warn('clearUserCache: Cannot get userId, skipping cache clear', {
        path: req.path,
        hasUser: !!req.user
      });
    }
  } catch (error) {
    Logger.error('clearUserCache error', { error: error.message });
  }
}

// 辅助函数：查找与OBJ文件匹配的贴图文件
async function findMatchingTexturesForOBJ(objAsset, userId) {
  const textureSuffixes = [
    '_d', '_n', '_s', '_r', '_m', '_ao', '_e', '_h',
    '_diffuse', '_normal', '_specular', '_roughness', 
    '_metallic', '_metalness', '_ambient', '_occlusion', 
    '_emissive', '_height', '_displacement', '_bump'
  ];
  
  const objFileName = objAsset.name.toLowerCase();
  const objNameWithoutExt = path.parse(objFileName).name;
  const objBaseName = objNameWithoutExt.replace(/^\d+-/, '');
  
  console.log(`[Delete/Textures] 查找OBJ文件的贴图: ${objAsset.name}, 基础名称: ${objBaseName}`);
  
  let rows = await listAssetsByUser(userId);
  let textureAssets = rows.filter(r => {
    if (!r.name || r.type !== 'image') return false;
    const fileName = r.name.toLowerCase();
    const nameWithoutExt = fileName.substring(0, fileName.lastIndexOf('.'));
    const cleanNameWithoutExt = nameWithoutExt.replace(/^\d+-/, '');
    
    for (const suffix of textureSuffixes) {
      if (cleanNameWithoutExt.endsWith(suffix.toLowerCase())) {
        const textureBaseName = cleanNameWithoutExt.slice(0, -suffix.length);
        if (textureBaseName === objBaseName) {
          console.log(`[Delete/Textures] ✅ 从数据库找到匹配的贴图: ${r.name}`);
          return true;
        }
      }
    }
    return false;
  });
  
  if (textureAssets.length === 0 && objAsset.ossKey && storageService.isMinioEnabled()) {
    console.log(`[Delete/Textures] 数据库中未找到贴图，尝试从MinIO查找: ossKey=${objAsset.ossKey}`);
    
    try {
      const objOssKey = objAsset.ossKey;
      const objDirPath = objOssKey.substring(0, objOssKey.lastIndexOf('/') + 1);
      const minioFiles = await minioService.listAll(objDirPath);
      const imageExtensions = ['.jpg', '.jpeg', '.png', '.webp'];
      
      const minioTextureFiles = minioFiles.filter(fileObj => {
        const fileName = (fileObj.name || '').toLowerCase();
        if (!fileName || fileName.endsWith('/')) return false;
        
        const hasImageExt = imageExtensions.some(ext => fileName.endsWith(ext));
        if (!hasImageExt) return false;
        
        const fileNameOnly = fileName.substring(fileName.lastIndexOf('/') + 1);
        const nameWithoutExt = fileNameOnly.substring(0, fileNameOnly.lastIndexOf('.'));
        const cleanNameWithoutExt = nameWithoutExt.replace(/^\d+-/, '');
        
        for (const suffix of textureSuffixes) {
          if (cleanNameWithoutExt.endsWith(suffix.toLowerCase())) {
            const textureBaseName = cleanNameWithoutExt.slice(0, -suffix.length);
            if (textureBaseName === objBaseName) {
              console.log(`[Delete/Textures] ✅ 从MinIO找到匹配的贴图: ${fileNameOnly}`);
              return true;
            }
          }
        }
        return false;
      });
      
      textureAssets = minioTextureFiles.map(fileObj => ({
        name: fileObj.name.substring(fileObj.name.lastIndexOf('/') + 1),
        ossKey: fileObj.name,
        type: 'image',
        id: null
      }));
      
      console.log(`[Delete/Textures] 从MinIO找到 ${textureAssets.length} 个匹配的贴图文件`);
    } catch (minioError) {
      console.warn(`[Delete/Textures] 从MinIO查找贴图失败:`, minioError.message);
    }
  }
  
  return textureAssets;
}

// 辅助函数：查找与模型文件匹配的缩略图文件（_scr.jpg）
async function findMatchingThumbnailsForModel(modelAsset, userId) {
  const modelFileName = modelAsset.name.toLowerCase();
  const modelNameWithoutExt = path.parse(modelFileName).name;
  const modelBaseName = modelNameWithoutExt.replace(/^\d+-/, '');
  
  console.log(`[Delete/Thumbnails] 查找模型文件的缩略图: ${modelAsset.name}, 基础名称: ${modelBaseName}`);
  
  const thumbnailFiles = [];
  
  try {
    const rows = await listAssetsByUser(userId);
    const thumbnailAssets = rows.filter(r => {
      if (!r.name || r.type !== 'image') return false;
      const fileName = r.name.toLowerCase();
      
      if (!fileName.includes('_scr')) return false;
      
      const nameWithoutExt = fileName.substring(0, fileName.lastIndexOf('.'));
      const cleanNameWithoutExt = nameWithoutExt.replace(/^\d+-/, '');
      
      if (cleanNameWithoutExt.endsWith('_scr')) {
        const thumbnailBaseName = cleanNameWithoutExt.slice(0, -4);
        if (thumbnailBaseName === modelBaseName) {
          console.log(`[Delete/Thumbnails] ✅ 从数据库找到匹配的缩略图: ${r.name}`);
          return true;
        }
      }
      return false;
    });
    
    thumbnailFiles.push(...thumbnailAssets.map(a => ({
      name: a.name,
      ossKey: a.ossKey,
      type: 'thumbnail',
      id: a.id,
      source: 'database'
    })));
  } catch (dbError) {
    console.warn(`[Delete/Thumbnails] 从数据库查找缩略图失败:`, dbError.message);
  }
  
  if (modelAsset.ossKey && storageService.isMinioEnabled()) {
    try {
      const modelOssKey = modelAsset.ossKey;
      const modelDirPath = modelOssKey.substring(0, modelOssKey.lastIndexOf('/') + 1);
      const minioFiles = await minioService.listAll(modelDirPath);
      const thumbnailExtensions = ['.jpg', '.jpeg', '.png'];
      
      const minioThumbnailFiles = minioFiles.filter(fileObj => {
        const fileName = (fileObj.name || '').toLowerCase();
        if (!fileName || fileName.endsWith('/')) return false;
        
        const hasThumbnailExt = thumbnailExtensions.some(ext => fileName.endsWith(ext));
        if (!hasThumbnailExt) return false;
        
        const fileNameOnly = fileName.substring(fileName.lastIndexOf('/') + 1);
        const nameWithoutExt = fileNameOnly.substring(0, fileNameOnly.lastIndexOf('.'));
        const cleanNameWithoutExt = nameWithoutExt.replace(/^\d+-/, '');
        
        if (cleanNameWithoutExt.endsWith('_scr')) {
          const thumbnailBaseName = cleanNameWithoutExt.slice(0, -4);
          if (thumbnailBaseName === modelBaseName) {
            console.log(`[Delete/Thumbnails] ✅ 从MinIO找到匹配的缩略图: ${fileNameOnly}`);
            return true;
          }
        }
        return false;
      });
      
      minioThumbnailFiles.forEach(fileObj => {
        const fileName = fileObj.name.substring(fileObj.name.lastIndexOf('/') + 1);
        const exists = thumbnailFiles.some(t => t.ossKey === fileObj.name);
        if (!exists) {
          thumbnailFiles.push({
            name: fileName,
            ossKey: fileObj.name,
            type: 'thumbnail',
            id: null,
            source: 'minio'
          });
        }
      });
      
      console.log(`[Delete/Thumbnails] 从MinIO找到 ${minioThumbnailFiles.length} 个匹配的缩略图文件`);
    } catch (minioError) {
      console.warn(`[Delete/Thumbnails] 从MinIO查找缩略图失败:`, minioError.message);
    }
    
    try {
      const ossKeyParts = modelAsset.ossKey.split('/');
      if (ossKeyParts.length >= 2 && ossKeyParts[0] === 'uploads') {
        const userPhone = ossKeyParts[1];
        const thumbnailPrefix = `thumbnails/${userPhone}/`;
        
        try {
          const thumbnailFilesList = await minioService.listAll(thumbnailPrefix);
          const thumbnailExtensions = ['.jpg', '.jpeg', '.png'];
          
          thumbnailFilesList.forEach(fileObj => {
            const fileName = (fileObj.name || '').toLowerCase();
            if (!fileName || fileName.endsWith('/')) return;
            
            const fileNameOnly = fileName.substring(fileName.lastIndexOf('/') + 1);
            const nameWithoutExt = fileNameOnly.substring(0, fileNameOnly.lastIndexOf('.'));
            const cleanNameWithoutExt = nameWithoutExt.replace(/^\d+-/, '');
            
            const hasThumbnailExt = thumbnailExtensions.some(ext => fileName.endsWith(ext));
            if (hasThumbnailExt && cleanNameWithoutExt.endsWith('_scr')) {
              const thumbnailBaseName = cleanNameWithoutExt.slice(0, -4);
              if (thumbnailBaseName === modelBaseName) {
                const exists = thumbnailFiles.some(t => t.ossKey === fileObj.name);
                if (!exists) {
                  thumbnailFiles.push({
                    name: fileNameOnly,
                    ossKey: fileObj.name,
                    type: 'thumbnail',
                    id: null,
                    source: 'thumbnails_dir'
                  });
                  console.log(`[Delete/Thumbnails] ✅ 从thumbnails目录找到匹配的缩略图: ${fileObj.name}`);
                }
              }
            }
          });
        } catch (listError) {
          const thumbnailFileName = `${modelBaseName}_scr.jpg`;
          const thumbnailKey = `${thumbnailPrefix}${thumbnailFileName}`;
          
          const thumbnailExists = await minioService.exists(thumbnailKey);
          if (thumbnailExists) {
            const exists = thumbnailFiles.some(t => t.ossKey === thumbnailKey);
            if (!exists) {
              thumbnailFiles.push({
                name: thumbnailFileName,
                ossKey: thumbnailKey,
                type: 'thumbnail',
                id: null,
                source: 'thumbnails_dir'
              });
              console.log(`[Delete/Thumbnails] ✅ 从thumbnails目录找到匹配的缩略图: ${thumbnailKey}`);
            }
          }
        }
      }
    } catch (thumbnailsDirError) {
      console.warn(`[Delete/Thumbnails] 从thumbnails目录查找缩略图失败:`, thumbnailsDirError.message);
    }
  }
  
  return thumbnailFiles;
}

// 回收站：自动清理超过30天的文件
async function autoCleanTrash(req = null) {
  try {
    if (req) {
      const userId = await getCurrentUserId(req);
      const rows = await listAssetsByUser(userId);
      const trashed = rows.filter(r => r.ossKey && r.ossKey.startsWith('uploads/.trash/'));
      
      const now = Date.now();
      const thirtyDaysAgo = now - (30 * 24 * 60 * 60 * 1000);
      const expiredAssets = [];
      
      for (const asset of trashed) {
        const match = asset.ossKey.match(/uploads\/\.trash\/(\d+)__/);
        if (match && match[1]) {
          const trashTimestamp = parseInt(match[1], 10);
          if (trashTimestamp < thirtyDaysAgo) {
            expiredAssets.push(asset);
            Logger.info('Auto clean trash - Found expired file', {
              assetId: asset.id,
              assetName: asset.name,
              ossKey: asset.ossKey,
              trashTimestamp,
              trashDate: new Date(trashTimestamp).toISOString()
            });
          }
        }
      }
      
      if (expiredAssets.length === 0) {
        Logger.debug('Auto clean trash - No expired files found', { userId, checkedCount: trashed.length });
        return { cleaned: 0 };
      }
      
      Logger.info('Auto clean trash - Starting cleanup', {
        userId,
        expiredCount: expiredAssets.length
      });
      
      for (const asset of expiredAssets) {
        try {
          await minioService.remove(asset.ossKey);
        } catch (err) {
          Logger.error('Auto clean trash - Remove MinIO object error', { 
            ossKey: asset.ossKey, 
            error: err.message 
          });
        }
      }
      
      const assetIds = expiredAssets.map(a => a.id);
      const pool = getPool();
      
      try {
        if (assetIds.length > 0) {
          const placeholders = assetIds.map(() => '?').join(',');
          await pool.execute(`DELETE FROM shares WHERE asset_id IN (${placeholders})`, assetIds);
          await pool.execute(`DELETE FROM friend_shares WHERE asset_id IN (${placeholders})`, assetIds);
          Logger.info('Auto clean trash - Deleted shares for assets', { assetIds, count: assetIds.length });
        }
      } catch (shareDeleteError) {
        Logger.warn('Auto clean trash - Failed to delete shares', { 
          error: shareDeleteError.message,
          assetIds 
        });
      }
      
      await deleteByIds(assetIds);
      
      Logger.operation('TRASH_AUTO_CLEAN', userId, { 
        cleanedCount: expiredAssets.length,
        assetIds 
      });
      
      if (req) {
        await clearUserCache(req);
      } else {
        clearCache('assets:');
      }
      
      return { cleaned: expiredAssets.length };
    } else {
      const pool = getPool();
      const [allTrashed] = await pool.execute(
        "SELECT id, oss_key FROM assets WHERE oss_key LIKE 'uploads/.trash/%'"
      );
      
      const now = Date.now();
      const thirtyDaysAgo = now - (30 * 24 * 60 * 60 * 1000);
      const expiredAssets = [];
      
      for (const asset of allTrashed) {
        const match = asset.oss_key.match(/uploads\/\.trash\/(\d+)__/);
        if (match && match[1]) {
          const trashTimestamp = parseInt(match[1], 10);
          if (trashTimestamp < thirtyDaysAgo) {
            expiredAssets.push({ id: asset.id, ossKey: asset.oss_key });
            Logger.info('Auto clean trash (all) - Found expired file', {
              assetId: asset.id,
              ossKey: asset.oss_key,
              trashTimestamp
            });
          }
        }
      }
      
      if (expiredAssets.length === 0) {
        Logger.debug('Auto clean trash (all) - No expired files found', { checkedCount: allTrashed.length });
        return { cleaned: 0 };
      }
      
      Logger.info('Auto clean trash (all) - Starting cleanup', {
        expiredCount: expiredAssets.length
      });
      
      for (const asset of expiredAssets) {
        try {
          await minioService.remove(asset.ossKey);
        } catch (err) {
          Logger.error('Auto clean trash (all) - Remove MinIO object error', { 
            ossKey: asset.ossKey, 
            error: err.message 
          });
        }
      }
      
      const assetIds = expiredAssets.map(a => a.id);
      
      try {
        if (assetIds.length > 0) {
          const placeholders = assetIds.map(() => '?').join(',');
          await pool.execute(`DELETE FROM shares WHERE asset_id IN (${placeholders})`, assetIds);
          await pool.execute(`DELETE FROM friend_shares WHERE asset_id IN (${placeholders})`, assetIds);
          Logger.info('Auto clean trash (all) - Deleted shares for assets', { assetIds, count: assetIds.length });
        }
      } catch (shareDeleteError) {
        Logger.warn('Auto clean trash (all) - Failed to delete shares', { 
          error: shareDeleteError.message,
          assetIds 
        });
      }
      
      await deleteByIds(assetIds);
      
      Logger.operation('TRASH_AUTO_CLEAN_ALL', null, { 
        cleanedCount: expiredAssets.length,
        assetIds 
      });
      
      clearCache('assets:');
      
      return { cleaned: expiredAssets.length };
    }
  } catch (e) {
    Logger.error('Auto clean trash error', { error: e.message, stack: e.stack, req: !!req });
    return { cleaned: 0, error: e.message };
  }
}

// ==================== 云端资产管理 API ====================

// 获取资产详情
router.get('/assets/:id', requireAuth, async (req, res) => {
  try {
    const assetId = parseInt(req.params.id);
    const pool = getPool();
    
    const [rows] = await pool.execute(
      'SELECT * FROM assets WHERE id = ?',
      [assetId]
    );
    
    if (rows.length === 0) {
      return res.status(404).json(createError(ERROR_CODES.NOT_FOUND, '资产不存在'));
    }
    
    const asset = rows[0];
    
    const isOwner = asset.user_id === req.user.id;
    const isAdmin = req.user.role === 1;
    const caseAllowed = await isCaseAsset(assetId);
    if (!isOwner && !isAdmin && !caseAllowed) {
      return res.status(403).json(createError(ERROR_CODES.FORBIDDEN, '无权访问此资产'));
    }
    
    res.json({
      success: true,
      asset: {
        id: asset.id,
        name: asset.name,
        type: asset.type,
        size: asset.size,
        ossKey: asset.oss_key,
        user_id: asset.user_id
      }
    });
  } catch (error) {
    Logger.error('Get asset error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '获取资产信息失败'));
  }
});

// 下载资产文件
router.get('/assets/:id/download', requireAuth, async (req, res) => {
  try {
    const assetId = parseInt(req.params.id);
    const pool = getPool();
    
    const [rows] = await pool.execute(
      'SELECT * FROM assets WHERE id = ?',
      [assetId]
    );
    
    if (rows.length === 0) {
      return res.status(404).json(createError(ERROR_CODES.NOT_FOUND, '资产不存在'));
    }
    
    const asset = rows[0];
    
    const isOwner = asset.user_id === req.user.id;
    const isAdmin = req.user.role === 1;
    const caseAllowed = await isCaseAsset(assetId);
    if (!isOwner && !isAdmin && !caseAllowed) {
      return res.status(403).json(createError(ERROR_CODES.FORBIDDEN, '无权访问此资产'));
    }
    
    if (!asset.oss_key) {
      return res.status(404).json(createError(ERROR_CODES.NOT_FOUND, '文件路径无效'));
    }
    
    try {
      const url = await minioService.presignedGet(asset.oss_key, 3600);
      res.redirect(url);
    } catch (minioError) {
      Logger.error('Generate download URL error', { error: minioError.message, ossKey: asset.oss_key });
      res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '生成下载链接失败'));
    }
  } catch (error) {
    Logger.error('Download asset error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '下载失败'));
  }
});

// ==================== 云端文件夹管理 API ====================

// 创建文件夹
// 修复问题14：创建文件夹时检查是否已存在同名文件夹
router.post('/folders', validateFolderName, optionalAuth, async (req, res) => {
  try {
    const { name, folderName } = req.body || {};
    const target = (name || folderName || '').trim();
    if (!target) return res.status(400).json({ error: '缺少文件夹名' });
    
    const userId = await getCurrentUserId(req);
    const userPhone = req.user && req.user.phone ? req.user.phone : null;
    console.log(`[Cloud] Creating folder: ${target} for user: ${userId}, phone: ${userPhone}`);
    
    // 修复问题14：检查文件夹是否已存在
    // 1. 检查数据库中的文件夹记录
    const existingFolderRecord = await findFolderByUserAndName(userId, target);
    if (existingFolderRecord) {
      Logger.info('Folder already exists in database', { userId, folderName: target });
      return res.status(400).json({ 
        error: '文件夹已存在',
        code: 'FOLDER_ALREADY_EXISTS',
        folderName: target
      });
    }
    
    // 2. 检查MinIO中是否已存在该文件夹（通过检查.keep文件）
    if (userPhone) {
      const { sanitizeFilename } = require('../utils/validator');
      const userPhoneSanitized = sanitizeFilename(userPhone);
      const keepFilePath = `uploads/${userPhoneSanitized}/${target}/.keep`;
      
      try {
        await minioService.statObject(keepFilePath);
        // 如果.keep文件存在，说明文件夹已存在
        Logger.info('Folder already exists in MinIO', { userId, folderName: target, keepFilePath });
        return res.status(400).json({ 
          error: '文件夹已存在',
          code: 'FOLDER_ALREADY_EXISTS',
          folderName: target
        });
      } catch (statError) {
        // 如果文件不存在（NoSuchKey错误），说明文件夹不存在，可以创建
        if (statError.code !== 'NoSuchKey' && statError.code !== 'NotFound') {
          // 其他错误，记录日志但继续创建
          Logger.warn('Error checking folder existence in MinIO', { 
            userId, 
            folderName: target, 
            error: statError.message 
          });
        }
      }
    }
    
    // 文件夹不存在，可以创建
    await minioService.createFolder(target, userPhone);
    
    try {
      await createFolderRecord(userId, target);
      console.log(`[Cloud] Folder record created in database: ${target} for user: ${userId}`);
    } catch (dbError) {
      // 如果是重复键错误，说明在创建过程中文件夹已被创建（并发情况）
      if (dbError.code === 'ER_DUP_ENTRY') {
        Logger.warn('Folder was created concurrently', { userId, folderName: target });
        return res.status(400).json({ 
          error: '文件夹已存在（可能由其他操作创建）',
          code: 'FOLDER_ALREADY_EXISTS',
          folderName: target
        });
      }
      console.warn(`[Cloud] Failed to create folder record in database: ${dbError.message}`);
    }
    
    await clearUserCache(req);
    
    console.log(`[Cloud] Created folder successfully: ${target}`);
    Logger.operation('FOLDER_CREATE', userId, { folderName: target });
    res.json({ success: true, name: target });
  } catch (e) {
    console.error('Cloud folder create error:', e);
    Logger.error('Cloud folder create error', { error: e.message, target: target, stack: e.stack });
    res.status(500).json({ error: '创建失败: ' + (e.message || '未知错误') });
  }
});

// 重命名文件夹
router.post('/folders/rename', optionalAuth, async (req, res) => {
  try {
    const { oldName, newName } = req.body || {};
    if (!oldName || !newName) return res.status(400).json({ error: '缺少参数' });
    
    const userId = await getCurrentUserId(req);
    const userPhone = getUserPhone(req);
    const srcPrefix = userPhone ? `uploads/${userPhone}/${oldName}/` : `uploads/${oldName}/`;
    
    const rows = await listAssetsByUser(userId);
    const folderAssets = rows.filter(r => r.ossKey && r.ossKey.startsWith(srcPrefix) && !r.ossKey.startsWith('uploads/.trash/'));
    
    const folderRecord = await findFolderByUserAndName(userId, oldName);
    
    Logger.info('Rename folder check', { 
      userId, 
      oldName, 
      folderAssetsCount: folderAssets.length, 
      folderRecord: folderRecord ? 'exists' : 'null',
      srcPrefix,
      userPhone
    });
    
    if (folderAssets.length === 0 && !folderRecord) {
      Logger.error('Rename folder - not found or not owned by user', { 
        userId, 
        oldName, 
        folderAssetsCount: folderAssets.length,
        folderRecordExists: !!folderRecord
      });
      return res.status(404).json({ error: '文件夹不存在或不属于当前用户' });
    }
    
    const dstPrefix = userPhone ? `uploads/${userPhone}/${newName}/` : `uploads/${newName}/`;
    
    for (const asset of folderAssets) {
      const srcKey = asset.ossKey;
      const relPath = srcKey.substring(srcPrefix.length);
      const dstKey = dstPrefix + relPath;
      await minioService.copy(srcKey, dstKey);
      await minioService.remove(srcKey);
      await updateAsset(asset.id, { 'oss_key': dstKey });
    }
    
    try {
      const oldKeepKey = `${srcPrefix}.keep`;
      if (await minioService.exists(oldKeepKey)) {
        await minioService.remove(oldKeepKey);
      }
    } catch (e) {
      // 忽略 .keep 文件删除失败
    }
    
    if (folderAssets.length > 0 || folderRecord) {
      await minioService.createFolder(newName, userPhone);
    }
    
    if (folderRecord) {
      await renameFolderRecord(userId, oldName, newName);
    }
    
    Logger.operation('FOLDER_RENAME', userId, { oldName, newName, fileCount: folderAssets.length });
    await clearUserCache(req);
    res.json({ success: true });
  } catch (e) {
    Logger.error('Cloud folder rename error', { error: e.message, oldName, newName });
    res.status(500).json({ error: '重命名失败: ' + (e.message || '未知错误') });
  }
});

// 删除文件夹
router.delete('/folders/:name', optionalAuth, async (req, res) => {
  try {
    const name = decodeURIComponent(req.params.name || '');
    if (!name) return res.status(400).json({ error: '缺少文件夹名' });
    
    const userId = await getCurrentUserId(req);
    const userPhone = getUserPhone(req);
    const prefix = userPhone ? `uploads/${userPhone}/${name}/` : `uploads/${name}/`;
    
    Logger.info('Delete folder request', { folderName: name, prefix, userPhone });
    
    const rows = await listAssetsByUser(userId);
    const folderAssets = rows.filter(r => r.ossKey && r.ossKey.startsWith(prefix) && !r.ossKey.startsWith('uploads/.trash/'));
    const fileCount = folderAssets.length;
    
    const folderRecord = await findFolderByUserAndName(userId, name);
    
    Logger.info('Delete folder check', { 
      userId, 
      folderName: name, 
      fileCount, 
      folderRecord: folderRecord ? 'exists' : 'null',
      prefix,
      userPhone
    });
    
    if (fileCount === 0 && !folderRecord) {
      Logger.error('Delete folder - not found or not owned by user', { 
        userId, 
        folderName: name, 
        fileCount,
        folderRecordExists: !!folderRecord
      });
      return res.status(404).json({ error: '文件夹不存在或不属于当前用户' });
    }
    
    let trashedCount = 0;
    const errors = [];
    const baseTimestamp = Date.now();
    
    // 修复问题4：删除文件夹时，先取消所有子文件的分享
    const { countActiveSharesByAsset, cancelSharesByAsset } = require('../models/friend-share');
    let totalCanceledShares = 0;
    for (const asset of folderAssets) {
      try {
        const activeShareCount = await countActiveSharesByAsset(asset.id);
        if (activeShareCount > 0) {
          const canceledCount = await cancelSharesByAsset(asset.id);
          totalCanceledShares += canceledCount;
          Logger.info('Auto-canceled friend shares on folder delete', { 
            assetId: asset.id, 
            assetName: asset.name,
            canceledCount 
          });
        }
      } catch (shareError) {
        Logger.warn('Failed to cancel friend shares on folder delete', { 
          error: shareError.message,
          assetId: asset.id 
        });
      }
    }
    
    for (let i = 0; i < folderAssets.length; i++) {
      const asset = folderAssets[i];
      try {
        const originalKey = asset.ossKey;
        const uniqueTimestamp = baseTimestamp + i;
        const encoded = Buffer.from(originalKey, 'utf8').toString('base64');
        const trashKey = `uploads/.trash/${uniqueTimestamp}__${encoded}`;
        
        const exists = await minioService.exists(originalKey);
        if (!exists) {
          Logger.warn('File does not exist in MinIO, skipping', { ossKey: originalKey });
          await updateAsset(asset.id, { 'oss_key': trashKey });
          trashedCount++;
          continue;
        }
        
        await minioService.copy(originalKey, trashKey);
        await minioService.remove(originalKey);
        
        try {
          if (asset.thumbnailUrl && asset.thumbnailUrl.startsWith('thumbnails/')) {
            Logger.info('File moved to trash, thumbnail preserved for restore', { 
              assetId: asset.id, 
              thumbnailKey: asset.thumbnailUrl 
            });
          }
        } catch (thumbnailError) {
          // 忽略错误
        }
        
        await updateAsset(asset.id, { 'oss_key': trashKey });
        trashedCount++;
      } catch (err) {
        const errorMsg = `文件 ${asset.name || asset.id} 移动失败: ${err.message}`;
        errors.push(errorMsg);
        Logger.error('Move to trash error', { 
          assetId: asset.id, 
          assetName: asset.name,
          ossKey: asset.ossKey,
          error: err.message,
          stack: err.stack
        });
      }
    }
    
    if (fileCount > 0 && trashedCount === 0 && errors.length > 0) {
      Logger.error('All files failed to move to trash', { folderName: name, errors });
      return res.status(500).json({ 
        error: '删除失败：所有文件移动到回收站时出错',
        details: errors.join('; ')
      });
    }
    
    try {
      const keepFileKey = `${prefix}.keep`;
      const keepExists = await minioService.exists(keepFileKey);
      if (keepExists) {
        await minioService.remove(keepFileKey);
        Logger.info('Deleted folder .keep file', { folderName: name, keepFileKey });
      }
    } catch (keepError) {
      Logger.warn('Failed to delete .keep file', { folderName: name, error: keepError.message });
    }
    
    try {
      const objects = await minioService.listAll(prefix);
      const objectsToDelete = [];
      for (const obj of objects) {
        const objKey = obj.name || obj.prefix;
        if (!objKey) continue;
        
        if (objKey.startsWith(prefix) && !objKey.startsWith('uploads/.trash/')) {
          objectsToDelete.push(objKey);
        }
      }
      
      if (objectsToDelete.length > 0) {
        Logger.info('Cleaning up remaining objects in folder', { folderName: name, count: objectsToDelete.length });
        for (const objKey of objectsToDelete) {
          try {
            await minioService.remove(objKey);
            Logger.info('Deleted remaining object in folder', { folderName: name, objKey });
          } catch (removeError) {
            Logger.warn('Failed to delete remaining object', { folderName: name, objKey, error: removeError.message });
          }
        }
      }
    } catch (cleanupError) {
      Logger.warn('Failed to cleanup remaining objects in folder', { folderName: name, error: cleanupError.message });
    }
    
    if (folderRecord) {
      try {
        await deleteFolderRecord(userId, name);
        console.log(`[Cloud] Deleted folder record from database: ${name} for user: ${userId}`);
      } catch (dbError) {
        console.warn(`[Cloud] Failed to delete folder record from database: ${dbError.message}`);
      }
    }
    
    Logger.operation('FOLDER_DELETE', userId, {
      folderName: name,
      fileCount: fileCount,
      trashedCount: trashedCount,
      canceledShares: totalCanceledShares,
      errors: errors.length
    });
    
    await clearUserCache(req);
    res.json({ 
      success: true,
      fileCount: fileCount,
      trashedCount: trashedCount,
      canceledShares: totalCanceledShares,
      errors: errors.length > 0 ? errors : undefined
    });
  } catch (e) {
    Logger.error('Delete folder error', { error: e.message, stack: e.stack, name: req.params.name });
    res.status(500).json({ error: '删除失败: ' + (e.message || '未知错误') });
  }
});

// ==================== 云端文件操作 API ====================

// 删除资产（移入回收站）
router.delete('/assets/:id', validateId, optionalAuth, async (req, res) => {
  try {
    const id = Number(req.params.id);
    const userId = await getCurrentUserId(req);
    if (!userId) {
      return res.status(401).json(createError(ERROR_CODES.UNAUTHORIZED, '需要登录'));
    }
    const rows = await listAssetsByUser(userId);
    const asset = rows.find(r => r.id === id);
    if (!asset) {
      Logger.error('Delete file - asset not found', { userId, assetId: id, availableIds: rows.map(r => r.id) });
      return res.status(404).json({ error: '记录不存在' });
    }
    
    try {
      const activeShareCount = await countActiveSharesByAsset(id);
      if (activeShareCount > 0) {
        const canceledCount = await cancelSharesByAsset(id);
        Logger.info('Auto-canceled friend shares on file delete', { 
          assetId: id, 
          userId,
          canceledCount 
        });
      }
    } catch (shareError) {
      Logger.warn('Failed to cancel friend shares on delete', { 
        error: shareError.message,
        assetId: id 
      });
    }
    
    if (asset.type === 'composition') {
      const originalKey = asset.ossKey || `composition_${id}`;
      const encoded = Buffer.from(originalKey, 'utf8').toString('base64');
      const trashKey = `uploads/.trash/${Date.now()}__${encoded}`;
      
      await updateAsset(id, { 'oss_key': trashKey });
      
      Logger.info('Moved composition to trash', { 
        assetId: id, 
        userId, 
        originalKey,
        trashKey
      });
      return res.json({ success: true, message: '组合已移入回收站' });
    }
    
    if (!asset.ossKey) {
      await deleteByIds([id]);
      Logger.info('Deleted asset (no MinIO operation)', { 
        assetId: id, 
        userId, 
        type: asset.type
      });
      return res.json({ success: true });
    }
    
    const originalKey = asset.ossKey;
    const encoded = Buffer.from(originalKey, 'utf8').toString('base64');
    const trashKey = `uploads/.trash/${Date.now()}__${encoded}`;
    await minioService.copy(originalKey, trashKey);
    await minioService.remove(originalKey);
    
    let deletedTextureCount = 0;
    if (asset.name && asset.name.toLowerCase().endsWith('.obj')) {
      try {
        console.log(`[Delete] 删除OBJ文件，查找匹配的贴图文件: ${asset.name}`);
        const textureAssets = await findMatchingTexturesForOBJ(asset, userId);
        
        if (textureAssets.length > 0) {
          console.log(`[Delete] 找到 ${textureAssets.length} 个匹配的贴图文件，准备删除`);
          
          for (const textureAsset of textureAssets) {
            try {
              if (textureAsset.id) {
                const textureOriginalKey = textureAsset.ossKey;
                const textureEncoded = Buffer.from(textureOriginalKey, 'utf8').toString('base64');
                const textureTrashKey = `uploads/.trash/${Date.now()}__${textureEncoded}`;
                
                await minioService.copy(textureOriginalKey, textureTrashKey);
                await minioService.remove(textureOriginalKey);
                await updateAsset(textureAsset.id, { 'oss_key': textureTrashKey });
                
                console.log(`[Delete] ✅ 贴图文件已移到回收站: ${textureAsset.name} (id: ${textureAsset.id})`);
                deletedTextureCount++;
              } else if (textureAsset.ossKey) {
                await minioService.remove(textureAsset.ossKey);
                console.log(`[Delete] ✅ 贴图文件已直接从MinIO删除: ${textureAsset.name}`);
                deletedTextureCount++;
              }
            } catch (textureError) {
              console.warn(`[Delete] ⚠️ 删除贴图文件失败: ${textureAsset.name}`, textureError.message);
              Logger.warn('Failed to delete texture file', {
                textureName: textureAsset.name,
                textureOssKey: textureAsset.ossKey,
                error: textureError.message
              });
            }
          }
          
          Logger.info('Deleted texture files with OBJ', {
            objAssetId: id,
            objAssetName: asset.name,
            textureCount: deletedTextureCount,
            totalFound: textureAssets.length
          });
        }
      } catch (textureFindError) {
        console.warn(`[Delete] ⚠️ 查找贴图文件失败:`, textureFindError.message);
        Logger.warn('Failed to find texture files for OBJ', {
          objAssetId: id,
          error: textureFindError.message
        });
      }
    }
    
    let deletedThumbnailCount = 0;
    try {
      const fileExt = path.extname(asset.name).toLowerCase();
      const isModelFile = fileExt === '.mview' || fileExt === '.ply' || fileExt === '.obj';
      
      if (isModelFile) {
        console.log(`[Delete] 删除模型文件，查找匹配的缩略图文件: ${asset.name}`);
        const thumbnailFiles = await findMatchingThumbnailsForModel(asset, userId);
        
        if (thumbnailFiles.length > 0) {
          console.log(`[Delete] 找到 ${thumbnailFiles.length} 个匹配的缩略图文件，准备删除`);
          
          for (const thumbnailFile of thumbnailFiles) {
            try {
              if (thumbnailFile.ossKey) {
                if (thumbnailFile.ossKey.startsWith('uploads/')) {
                  if (thumbnailFile.id) {
                    const thumbnailOriginalKey = thumbnailFile.ossKey;
                    const thumbnailEncoded = Buffer.from(thumbnailOriginalKey, 'utf8').toString('base64');
                    const thumbnailTrashKey = `uploads/.trash/${Date.now()}__${thumbnailEncoded}`;
                    
                    await minioService.copy(thumbnailOriginalKey, thumbnailTrashKey);
                    await minioService.remove(thumbnailOriginalKey);
                    await updateAsset(thumbnailFile.id, { 'oss_key': thumbnailTrashKey });
                    
                    console.log(`[Delete] ✅ uploads目录下的缩略图文件已移到回收站: ${thumbnailFile.name} (id: ${thumbnailFile.id})`);
                    deletedThumbnailCount++;
                  } else {
                    await minioService.remove(thumbnailFile.ossKey);
                    console.log(`[Delete] ✅ uploads目录下的缩略图文件已直接从MinIO删除: ${thumbnailFile.name}`);
                    deletedThumbnailCount++;
                  }
                } else if (thumbnailFile.ossKey.startsWith('thumbnails/')) {
                  const thumbnailExists = await minioService.exists(thumbnailFile.ossKey);
                  if (thumbnailExists) {
                    await minioService.remove(thumbnailFile.ossKey);
                    console.log(`[Delete] ✅ thumbnails目录下的缩略图文件已删除: ${thumbnailFile.name} (${thumbnailFile.ossKey})`);
                    deletedThumbnailCount++;
                    
                    if (thumbnailFile.id) {
                      try {
                        await deleteByIds([thumbnailFile.id]);
                        console.log(`[Delete] ✅ 缩略图数据库记录已删除: ${thumbnailFile.id}`);
                      } catch (dbDeleteError) {
                        Logger.warn('Failed to delete thumbnail database record', {
                          thumbnailId: thumbnailFile.id,
                          error: dbDeleteError.message
                        });
                      }
                    }
                  }
                }
              }
            } catch (thumbnailError) {
              console.warn(`[Delete] ⚠️ 删除缩略图文件失败: ${thumbnailFile.name}`, thumbnailError.message);
              Logger.warn('Failed to delete thumbnail file', {
                thumbnailName: thumbnailFile.name,
                thumbnailOssKey: thumbnailFile.ossKey,
                error: thumbnailError.message
              });
            }
          }
          
          Logger.info('Deleted thumbnail files with model', {
            modelAssetId: id,
            modelAssetName: asset.name,
            thumbnailCount: deletedThumbnailCount,
            totalFound: thumbnailFiles.length
          });
        }
      }
      
      if (asset.thumbnailUrl && asset.thumbnailUrl.startsWith('thumbnails/')) {
        Logger.info('File moved to trash, thumbnail preserved for restore', { 
          assetId: id, 
          thumbnailKey: asset.thumbnailUrl 
        });
      }
    } catch (thumbnailError) {
      Logger.warn('Failed to process thumbnails on delete', {
        assetId: id,
        error: thumbnailError.message
      });
    }
    
    await updateAsset(asset.id, { 'oss_key': trashKey });
    await clearUserCache(req);
    
    const responseMessage = {
      success: true, 
      trashed: true,
      ...(deletedTextureCount > 0 && { deletedTextures: deletedTextureCount }),
      ...(deletedThumbnailCount > 0 && { deletedThumbnails: deletedThumbnailCount })
    };
    
    res.json(responseMessage);
  } catch (e) {
    Logger.error('Delete asset error', { error: e.message, stack: e.stack, id: req.params.id });
    res.status(500).json({ error: '删除失败: ' + (e.message || '未知错误') });
  }
});

// 重命名文件
router.post('/rename', validateId, validateFilename, optionalAuth, async (req, res) => {
  try {
    const { id, newName } = req.body || {};
    if (!id || !newName) return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '缺少参数'));
    const userId = await getCurrentUserId(req);
    if (!userId) {
      return res.status(401).json(createError(ERROR_CODES.UNAUTHORIZED, '需要登录'));
    }
    const rows = await listAssetsByUser(userId);
    const asset = rows.find(r => r.id === Number(id));
    if (!asset) {
      Logger.error('Rename file - asset not found', { userId, assetId: id, availableIds: rows.map(r => r.id) });
      return res.status(404).json({ error: '记录不存在' });
    }
    if (!asset.ossKey) {
      Logger.error('Rename file - asset has no ossKey', { userId, assetId: id, assetName: asset.name });
      return res.status(404).json({ error: '记录不存在' });
    }
    
    if (asset.type === 'composition') {
      await updateAsset(asset.id, { 'name': newName });
      await clearUserCache(req);
      Logger.info('Renamed composition asset', { 
        assetId: id, 
        userId,
        oldName: asset.name,
        newName: newName
      });
      return res.json({ success: true });
    }
    
    const parts = asset.ossKey.split('/');
    parts[parts.length - 1] = newName;
    const newKey = parts.join('/');
    await minioService.copy(asset.ossKey, newKey);
    await minioService.remove(asset.ossKey);
    await updateAsset(asset.id, { 'name': newName, 'oss_key': newKey });
    await clearUserCache(req);
    res.json({ success: true });
  } catch (e) {
    console.error('Cloud rename error:', e);
    res.status(500).json({ error: '重命名失败' });
  }
});

// 移动文件
router.post('/move', validateId, validateFolderName, optionalAuth, async (req, res) => {
  try {
    const { id, targetFolder } = req.body || {};
    if (!id) return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '缺少参数'));
    const userId = await getCurrentUserId(req);
    if (!userId) {
      return res.status(401).json(createError(ERROR_CODES.UNAUTHORIZED, '需要登录'));
    }
    const userPhone = getUserPhone(req);
    const rows = await listAssetsByUser(userId);
    const asset = rows.find(r => r.id === Number(id));
    if (!asset) {
      Logger.error('Move file - asset not found', { userId, assetId: id, availableIds: rows.map(r => r.id) });
      return res.status(404).json({ error: '记录不存在' });
    }
    if (!asset.ossKey) {
      Logger.error('Move file - asset has no ossKey', { userId, assetId: id, assetName: asset.name });
      return res.status(404).json({ error: '记录不存在' });
    }
    
    if (asset.type === 'composition') {
      let safePrefix = (targetFolder || '').replace(/^\/+|\/+$/g, '');
      
      let newKey;
      if (safePrefix && !safePrefix.startsWith('uploads/')) {
        const compositionId = asset.ossKey.replace(/^.*composition_/, 'composition_');
        newKey = userPhone ? `uploads/${userPhone}/${safePrefix}/${compositionId}` : `uploads/${safePrefix}/${compositionId}`;
      } else if (safePrefix && safePrefix.startsWith('uploads/')) {
        const compositionId = asset.ossKey.replace(/^.*composition_/, 'composition_');
        newKey = `${safePrefix}/${compositionId}`;
      } else {
        const compositionId = asset.ossKey.replace(/^.*composition_/, 'composition_');
        newKey = userPhone ? `uploads/${userPhone}/${compositionId}` : `uploads/${compositionId}`;
      }
      
      await updateAsset(asset.id, { 'oss_key': newKey });
      
      Logger.operation('COMPOSITION_MOVE', userId, {
        assetId: asset.id,
        assetName: asset.name,
        from: asset.ossKey,
        to: newKey,
        targetFolder: targetFolder
      });
      
      await clearUserCache(req);
      return res.json({ success: true, message: '组合已移动' });
    }
    
    const fileName = asset.ossKey.split('/').pop();
    
    let safePrefix = (targetFolder || '').replace(/^\/+|\/+$/g, '');
    
    if (safePrefix && !safePrefix.startsWith('uploads/')) {
      safePrefix = userPhone ? `uploads/${userPhone}/${safePrefix}` : `uploads/${safePrefix}`;
    } else if (!safePrefix) {
      safePrefix = userPhone ? `uploads/${userPhone}` : 'uploads';
    }
    
    const newKey = `${safePrefix}/${fileName}`;
    
    const currentKeyNormalized = asset.ossKey.startsWith('uploads/') 
      ? asset.ossKey 
      : `uploads/${asset.ossKey}`;
    const newKeyNormalized = newKey.startsWith('uploads/')
      ? newKey
      : `uploads/${newKey}`;
    
    if (newKeyNormalized === currentKeyNormalized) {
      return res.json({ success: true, noop: true, message: '文件已在目标位置' });
    }
    
    await minioService.copy(currentKeyNormalized, newKeyNormalized);
    await minioService.remove(currentKeyNormalized);
    
    await updateAsset(asset.id, { 'oss_key': newKeyNormalized });
    
    Logger.operation('FILE_MOVE', userId, {
      assetId: asset.id,
      from: currentKeyNormalized,
      to: newKeyNormalized,
      thumbnailUrl: asset.thumbnailUrl || null
    });
    await clearUserCache(req);
    res.json({ success: true });
  } catch (e) {
    console.error('Cloud move error:', e);
    res.status(500).json({ error: '移动失败: ' + (e.message || '未知错误') });
  }
});

// ==================== 回收站管理 API ====================

// 获取回收站列表
router.get('/trash', optionalAuth, async (req, res) => {
  try {
    const userId = await getCurrentUserId(req);
    if (!userId) {
      return res.json({ assets: [] });
    }
    
    try {
      await autoCleanTrash(req);
    } catch (cleanError) {
      Logger.warn('Auto clean trash failed, continuing with list', { error: cleanError.message });
    }
    
    const rows = await listAssetsByUser(userId);
    const trashed = rows.filter(r => {
      if (!r.ossKey || !r.ossKey.startsWith('uploads/.trash/')) return false;
      
      // 过滤掉贴图文件和缩略图文件（参考V2.10.18版本）
      if (r.name) {
        const fileName = r.name.toLowerCase();
        
        // 去掉时间戳前缀（如果存在）：格式为 "timestamp-filename"
        const nameWithoutTimestamp = fileName.replace(/^\d+-/, '');
        
        // 获取文件名（不含扩展名）
        const lastDotIndex = nameWithoutTimestamp.lastIndexOf('.');
        if (lastDotIndex > 0) {
          const nameWithoutExt = nameWithoutTimestamp.substring(0, lastDotIndex);
          
          // 过滤掉缩略图文件（_scr.jpg, _scr.jpeg, _scr.png 等）
          // 检查文件名（不含扩展名）是否以 _scr 结尾
          if (nameWithoutExt.endsWith('_scr')) {
            Logger.debug('Filtering thumbnail file from trash', { assetId: r.id, fileName: r.name });
            return false;
          }
          
          // 过滤掉贴图文件（OBJ模型的贴图）
          // 只检查图片类型的文件，避免误判其他文件
          if (r.type === 'image') {
            const textureSuffixes = [
              '_d', '_n', '_s', '_r', '_m', '_ao', '_e', '_h',
              '_diffuse', '_normal', '_specular', '_roughness', 
              '_metallic', '_metalness', '_ambient', '_occlusion', 
              '_emissive', '_height', '_displacement', '_bump',
              'base_color', 'basecolor'
            ];
            
            // 检查是否以贴图后缀结尾
            const isTexture = textureSuffixes.some(suffix => 
              nameWithoutExt.endsWith(suffix.toLowerCase())
            );
            
            if (isTexture) {
              Logger.debug('Filtering texture file from trash', { assetId: r.id, fileName: r.name });
              return false;
            }
          }
        }
      }
      
      return true;
    });
    res.json({ assets: trashed });
  } catch (e) {
    Logger.error('Get trash error', { error: e.message, stack: e.stack });
    res.status(500).json({ error: '获取回收站列表失败' });
  }
});

// 恢复文件
router.post('/restore', validateId, optionalAuth, async (req, res) => {
  try {
    const { id } = req.body || {};
    if (!id) return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '缺少参数'));
    const userId = await getCurrentUserId(req);
    if (!userId) {
      return res.status(401).json(createError(ERROR_CODES.UNAUTHORIZED, '需要登录'));
    }
    const rows = await listAssetsByUser(userId);
    const asset = rows.find(r => r.id === Number(id));
    if (!asset || !asset.ossKey) return res.status(404).json(createError(ERROR_CODES.ASSET_NOT_FOUND));
    if (!asset.ossKey.startsWith('uploads/.trash/')) return res.status(400).json({ error: '对象不在回收站' });
    
    const parts = asset.ossKey.split('__');
    const b64 = parts[1];
    if (!b64) return res.status(400).json({ error: '无原路径信息' });
    const originalKey = Buffer.from(b64, 'base64').toString('utf8');
    
    Logger.info('Restore attempt', { 
      assetId: asset.id, 
      trashKey: asset.ossKey, 
      originalKey,
      assetType: asset.type
    });
    
    if (asset.type === 'composition') {
      await updateAsset(asset.id, { 'oss_key': originalKey });
      Logger.info('Composition restored from trash', { 
        assetId: asset.id, 
        originalKey 
      });
      await clearUserCache(req);
      return res.json({ success: true, message: '组合已还原' });
    }
    
    const trashFileExists = await minioService.exists(asset.ossKey);
    
    if (!trashFileExists) {
      Logger.warn('Trash file not found on restore', { 
        assetId: asset.id, 
        ossKey: asset.ossKey,
        assetName: asset.name,
        originalKey 
      });
      
      return res.status(404).json(createError(ERROR_CODES.FILE_NOT_FOUND, 
        `回收站中的文件已不存在，无法还原（原路径：${originalKey}）。文件可能已被永久删除或自动清理。`));
    }
    
    const originalExists = await minioService.exists(originalKey);
    if (originalExists) {
      Logger.warn('Original file already exists on restore', { assetId: asset.id, originalKey });
      try {
        await minioService.remove(originalKey);
      } catch (removeError) {
        Logger.warn('Failed to remove existing file before restore', { originalKey, error: removeError.message });
        return res.status(409).json(createError(ERROR_CODES.INVALID_REQUEST, '目标位置已存在文件，无法还原'));
      }
    }
    
    try {
      await minioService.copy(asset.ossKey, originalKey);
      Logger.info('File copied from trash to original location', { 
        assetId: asset.id, 
        from: asset.ossKey, 
        to: originalKey 
      });
    } catch (copyError) {
      Logger.error('Failed to copy file from trash', { 
        assetId: asset.id, 
        trashKey: asset.ossKey, 
        originalKey, 
        error: copyError.message 
      });
      return res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, `还原失败：${copyError.message || '文件复制失败'}`));
    }
    
    if (asset.type !== 'composition') {
      try {
        await minioService.remove(asset.ossKey);
        Logger.info('Trash file removed after restore', { assetId: asset.id, trashKey: asset.ossKey });
      } catch (removeError) {
        Logger.warn('Failed to remove trash file after restore', { 
          assetId: asset.id, 
          trashKey: asset.ossKey, 
          error: removeError.message 
        });
      }
    }
    
    const updateFields = { 'oss_key': originalKey };
    
    // 修复：还原文件时，同时还原对应的缩略图文件（参考V2.10.18版本）
    // 如果是模型文件，查找并还原匹配的缩略图文件
    if (asset.name && (asset.name.toLowerCase().endsWith('.obj') || asset.name.toLowerCase().endsWith('.ply') || asset.name.toLowerCase().endsWith('.mview'))) {
      try {
        const thumbnailFiles = await findMatchingThumbnailsForModel(asset, userId);
        
        for (const thumbnailFile of thumbnailFiles) {
          if (thumbnailFile.ossKey && thumbnailFile.ossKey.startsWith('uploads/.trash/')) {
            // 缩略图文件也在回收站中，需要还原
            const thumbnailParts = thumbnailFile.ossKey.split('__');
            const thumbnailB64 = thumbnailParts[1];
            if (thumbnailB64) {
              const thumbnailOriginalKey = Buffer.from(thumbnailB64, 'base64').toString('utf8');
              
              // 检查原位置是否已存在文件
              const thumbnailOriginalExists = await minioService.exists(thumbnailOriginalKey);
              if (thumbnailOriginalExists) {
                Logger.warn('Thumbnail original location already exists, removing first', { 
                  thumbnailOriginalKey,
                  thumbnailFileId: thumbnailFile.id
                });
                await minioService.remove(thumbnailOriginalKey);
              }
              
              // 从回收站复制回原位置
              await minioService.copy(thumbnailFile.ossKey, thumbnailOriginalKey);
              await minioService.remove(thumbnailFile.ossKey);
              
              // 更新数据库中的缩略图文件记录
              if (thumbnailFile.id) {
                await updateAsset(thumbnailFile.id, { 'oss_key': thumbnailOriginalKey });
                Logger.info('Restored thumbnail file from trash', { 
                  thumbnailFileId: thumbnailFile.id,
                  thumbnailName: thumbnailFile.name,
                  from: thumbnailFile.ossKey,
                  to: thumbnailOriginalKey
                });
              }
            }
          }
        }
      } catch (thumbnailRestoreError) {
        Logger.warn('Failed to restore thumbnail files', {
          assetId: asset.id,
          error: thumbnailRestoreError.message
        });
      }
    }
    
    // 检查并处理数据库中的thumbnailUrl字段（thumbnails/目录下的缩略图）
    if (asset.thumbnailUrl && asset.thumbnailUrl.startsWith('thumbnails/')) {
      const thumbnailExists = await minioService.exists(asset.thumbnailUrl);
      const localThumbnailPath = path.join(__dirname, '../', asset.thumbnailUrl);
      const localThumbnailExists = fs.existsSync(localThumbnailPath);
      
      if (!thumbnailExists && !localThumbnailExists) {
        Logger.warn('Thumbnail file not found on restore', { 
          assetId: asset.id, 
          thumbnailUrl: asset.thumbnailUrl 
        });
      }
      
      Logger.info('Restored file with thumbnail', { 
        assetId: asset.id, 
        thumbnailUrl: asset.thumbnailUrl,
        thumbnailExists: thumbnailExists || localThumbnailExists
      });
    }
    
    await updateAsset(asset.id, updateFields);
    
    // 修复问题10：恢复文件后自动恢复分享
    const { restoreSharesByAsset } = require('../models/friend-share');
    try {
      const restoredShareCount = await restoreSharesByAsset(asset.id);
      if (restoredShareCount > 0) {
        Logger.info('Restored friend shares after file restore', { 
          assetId: asset.id, 
          restoredShareCount 
        });
      }
    } catch (shareRestoreError) {
      // 如果恢复分享失败，记录警告但不影响文件恢复的主流程
      Logger.warn('Failed to restore friend shares after file restore', { 
        assetId: asset.id, 
        error: shareRestoreError.message 
      });
    }
    
    Logger.operation('FILE_RESTORE', userId, { 
      assetId: asset.id, 
      from: asset.ossKey, 
      to: originalKey,
      thumbnailUrl: asset.thumbnailUrl || null
    });
    await clearUserCache(req);
    res.json({ success: true });
  } catch (e) {
    Logger.error('Cloud restore error', { error: e.message, stack: e.stack, assetId: req.body?.id });
    res.status(500).json({ error: '还原失败: ' + (e.message || '未知错误') });
  }
});

// 永久删除
router.delete('/trash/permanent', optionalAuth, async (req, res) => {
  try {
    const { ids } = req.body || {};
    if (!ids || !Array.isArray(ids) || ids.length === 0) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '缺少参数'));
    }
    const userId = await getCurrentUserId(req);
    if (!userId) {
      return res.status(401).json(createError(ERROR_CODES.UNAUTHORIZED, '需要登录'));
    }
    const rows = await listAssetsByUser(userId);
    const assetsToDelete = rows.filter(r => ids.includes(r.id) && r.ossKey && r.ossKey.startsWith('uploads/.trash/'));
    
    if (assetsToDelete.length === 0) {
      return res.status(404).json({ error: '未找到可删除的对象' });
    }
    
    for (const asset of assetsToDelete) {
      try {
        let deletedTextureCount = 0;
        if (asset.name && asset.name.toLowerCase().endsWith('.obj')) {
          try {
            console.log(`[Permanent Delete] 永久删除OBJ文件，查找匹配的贴图文件: ${asset.name}`);
            
            const parts = asset.ossKey.split('__');
            const b64 = parts[1];
            if (b64) {
              const originalKey = Buffer.from(b64, 'base64').toString('utf8');
              const tempAsset = {
                name: asset.name,
                ossKey: originalKey,
                type: asset.type
              };
              
              const textureAssets = await findMatchingTexturesForOBJ(tempAsset, userId);
              
              if (textureAssets.length > 0) {
                console.log(`[Permanent Delete] 找到 ${textureAssets.length} 个匹配的贴图文件，准备永久删除`);
                
                for (const textureAsset of textureAssets) {
                  try {
                    if (textureAsset.id) {
                      const textureRows = await listAssetsByUser(userId);
                      const textureDbAsset = textureRows.find(r => r.id === textureAsset.id);
                      
                      if (textureDbAsset && textureDbAsset.ossKey) {
                        if (textureDbAsset.ossKey.startsWith('uploads/.trash/')) {
                          await minioService.remove(textureDbAsset.ossKey);
                          console.log(`[Permanent Delete] ✅ 贴图文件已永久删除: ${textureAsset.name} (id: ${textureAsset.id})`);
                          deletedTextureCount++;
                        }
                      }
                    } else if (textureAsset.ossKey) {
                      await minioService.remove(textureAsset.ossKey);
                      console.log(`[Permanent Delete] ✅ 贴图文件已直接从MinIO永久删除: ${textureAsset.name}`);
                      deletedTextureCount++;
                    }
                  } catch (textureError) {
                    console.warn(`[Permanent Delete] ⚠️ 永久删除贴图文件失败: ${textureAsset.name}`, textureError.message);
                  }
                }
                
                Logger.info('Permanently deleted texture files with OBJ', {
                  objAssetId: asset.id,
                  objAssetName: asset.name,
                  textureCount: deletedTextureCount,
                  totalFound: textureAssets.length
                });
              }
            }
          } catch (textureFindError) {
            console.warn(`[Permanent Delete] ⚠️ 查找贴图文件失败:`, textureFindError.message);
          }
        }
        
        if (asset.type === 'composition') {
          await deleteByIds([asset.id]);
          Logger.info('Permanently deleted composition', { 
            assetId: asset.id, 
            userId,
            assetName: asset.name
          });
          continue;
        }
        
        try {
          await minioService.remove(asset.ossKey);
        } catch (removeError) {
          Logger.warn('MinIO file not found on permanent delete', { 
            assetId: asset.id, 
            ossKey: asset.ossKey,
            error: removeError.message 
          });
        }
        
        let deletedThumbnailCount = 0;
        try {
          const fileExt = path.extname(asset.name).toLowerCase();
          const isModelFile = fileExt === '.mview' || fileExt === '.ply' || fileExt === '.obj';
          
          if (isModelFile) {
            console.log(`[Permanent Delete] 永久删除模型文件，查找匹配的缩略图文件: ${asset.name}`);
            
            let assetForSearch = asset;
            if (asset.ossKey && asset.ossKey.startsWith('uploads/.trash/')) {
              const parts = asset.ossKey.split('__');
              const b64 = parts[1];
              if (b64) {
                const originalKey = Buffer.from(b64, 'base64').toString('utf8');
                assetForSearch = {
                  ...asset,
                  ossKey: originalKey
                };
              }
            }
            
            const thumbnailFiles = await findMatchingThumbnailsForModel(assetForSearch, userId);
            
            if (thumbnailFiles.length > 0) {
              console.log(`[Permanent Delete] 找到 ${thumbnailFiles.length} 个匹配的缩略图文件，准备永久删除`);
              
              for (const thumbnailFile of thumbnailFiles) {
                try {
                  if (thumbnailFile.ossKey) {
                    const thumbnailExists = await minioService.exists(thumbnailFile.ossKey);
                    if (thumbnailExists) {
                      await minioService.remove(thumbnailFile.ossKey);
                      console.log(`[Permanent Delete] ✅ 缩略图文件已永久删除: ${thumbnailFile.name} (${thumbnailFile.ossKey})`);
                      deletedThumbnailCount++;
                      Logger.info('Deleted thumbnail on permanent delete', { 
                        assetId: asset.id, 
                        thumbnailKey: thumbnailFile.ossKey,
                        thumbnailName: thumbnailFile.name
                      });
                    }
                    
                    const localThumbnailPath = path.join(__dirname, '../', thumbnailFile.ossKey);
                    if (fs.existsSync(localThumbnailPath)) {
                      try {
                        fs.unlinkSync(localThumbnailPath);
                        Logger.info('Deleted local thumbnail on permanent delete', { 
                          assetId: asset.id, 
                          localPath: localThumbnailPath 
                        });
                      } catch (localDeleteError) {
                        Logger.warn('Failed to delete local thumbnail', { 
                          assetId: asset.id, 
                          localPath: localThumbnailPath, 
                          error: localDeleteError.message 
                        });
                      }
                    }
                    
                    if (thumbnailFile.id) {
                      try {
                        await deleteByIds([thumbnailFile.id]);
                        console.log(`[Permanent Delete] ✅ 缩略图数据库记录已删除: ${thumbnailFile.id}`);
                      } catch (dbDeleteError) {
                        Logger.warn('Failed to delete thumbnail database record', {
                          thumbnailId: thumbnailFile.id,
                          error: dbDeleteError.message
                        });
                      }
                    }
                  }
                } catch (thumbnailError) {
                  console.warn(`[Permanent Delete] ⚠️ 永久删除缩略图文件失败: ${thumbnailFile.name}`, thumbnailError.message);
                  Logger.warn('Failed to delete thumbnail on permanent delete', {
                    thumbnailName: thumbnailFile.name,
                    thumbnailOssKey: thumbnailFile.ossKey,
                    error: thumbnailError.message
                  });
                }
              }
              
              Logger.info('Permanently deleted thumbnail files with model', {
                modelAssetId: asset.id,
                modelAssetName: asset.name,
                thumbnailCount: deletedThumbnailCount,
                totalFound: thumbnailFiles.length
              });
            }
          } else {
            let thumbnailKey = null;
            if (asset.thumbnailUrl && asset.thumbnailUrl.startsWith('thumbnails/')) {
              thumbnailKey = asset.thumbnailUrl;
            }
            
            if (thumbnailKey) {
              const thumbnailExists = await minioService.exists(thumbnailKey);
              if (thumbnailExists) {
                await minioService.remove(thumbnailKey);
                Logger.info('Deleted thumbnail on permanent delete', { assetId: asset.id, thumbnailKey });
                deletedThumbnailCount++;
              }
              
              const localThumbnailPath = path.join(__dirname, '../', thumbnailKey);
              if (fs.existsSync(localThumbnailPath)) {
                try {
                  fs.unlinkSync(localThumbnailPath);
                  Logger.info('Deleted local thumbnail on permanent delete', { assetId: asset.id, localPath: localThumbnailPath });
                } catch (localDeleteError) {
                  Logger.warn('Failed to delete local thumbnail', { assetId: asset.id, localPath: localThumbnailPath, error: localDeleteError.message });
                }
              }
            }
          }
        } catch (thumbnailError) {
          Logger.warn('Failed to delete thumbnail on permanent delete', { 
            assetId: asset.id, 
            error: thumbnailError.message 
          });
        }
      } catch (err) {
        Logger.error('Remove MinIO object error', { ossKey: asset.ossKey, error: err.message });
      }
    }
    
    const assetIds = assetsToDelete.map(a => a.id);
    const pool = getPool();
    
    // 修复问题16：在删除分享记录之前，先更新相关消息状态
    const { markMessagesAsAssetDeleted } = require('../models/message');
    try {
      const updatedMessagesCount = await markMessagesAsAssetDeleted(assetIds);
      if (updatedMessagesCount > 0) {
        Logger.info('Marked messages as asset deleted', { 
          assetIds, 
          updatedMessagesCount 
        });
      }
    } catch (messageUpdateError) {
      Logger.warn('Failed to update messages for deleted assets', { 
        error: messageUpdateError.message,
        assetIds 
      });
    }
    
    try {
      if (assetIds.length > 0) {
        const placeholders = assetIds.map(() => '?').join(',');
        await pool.execute(`DELETE FROM shares WHERE asset_id IN (${placeholders})`, assetIds);
        Logger.info('Deleted shares for assets', { assetIds, count: assetIds.length });
      }
      
      if (assetIds.length > 0) {
        const placeholders = assetIds.map(() => '?').join(',');
        await pool.execute(`DELETE FROM friend_shares WHERE asset_id IN (${placeholders})`, assetIds);
        Logger.info('Deleted friend_shares for assets', { assetIds, count: assetIds.length });
      }
    } catch (shareDeleteError) {
      Logger.warn('Failed to delete shares before permanent delete', { 
        error: shareDeleteError.message,
        assetIds 
      });
    }
    
    await deleteByIds(assetIds);
    
    Logger.operation('FILE_PERMANENT_DELETE', userId, { assetIds, count: assetIds.length });
    await clearUserCache(req);
    res.json({ success: true, deleted: assetIds.length });
  } catch (e) {
    Logger.error('Permanent delete error', { error: e.message, stack: e.stack });
    res.status(500).json({ error: '永久删除失败: ' + (e.message || '未知错误') });
  }
});

// 导出 autoCleanTrash 函数供 server.js 的定时任务使用
module.exports = router;
module.exports.autoCleanTrash = autoCleanTrash;

