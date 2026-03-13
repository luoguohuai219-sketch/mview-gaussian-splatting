/**
 * 文件一致性检查服务
 * 检查MinIO和数据库之间的一致性
 */

const { getPool } = require('../models/db');
const minioService = require('./minio.service');
const Logger = require('../utils/logger');
const { listAllOssKeys } = require('../models/asset');

/**
 * 检查文件一致性
 * @param {Object} options - 选项
 * @param {Number} options.limit - 每次检查的数量限制
 * @returns {Promise<{missingInMinio: Array, missingInDb: Array, sizeMismatch: Array}>}
 */
async function checkFileConsistency(options = {}) {
  const limit = options.limit || 1000;
  const missingInMinio = []; // 数据库有但MinIO没有
  const missingInDb = []; // MinIO有但数据库没有
  const sizeMismatch = []; // 大小不匹配
  
  try {
    // 1. 获取所有MinIO对象
    const minioObjects = await minioService.listAll('');
    const minioMap = new Map();
    minioObjects.forEach(obj => {
      if (obj && obj.name && !obj.prefix) {
        minioMap.set(obj.name, obj);
      }
    });
    
    // 2. 获取所有数据库记录
    const dbAssets = await listAllOssKeys();
    const dbMap = new Map();
    dbAssets.forEach(asset => {
      if (asset.ossKey) {
        dbMap.set(asset.ossKey, asset);
      }
    });
    
    // 3. 检查数据库中的记录在MinIO中是否存在
    let checkedCount = 0;
    for (const [ossKey, asset] of dbMap.entries()) {
      if (checkedCount >= limit) break;
      checkedCount++;
      
      // 跳过缩略图和特殊文件
      if (ossKey.startsWith('thumbnails/') || ossKey.endsWith('/.keep')) {
        continue;
      }
      
      const minioObj = minioMap.get(ossKey);
      if (!minioObj) {
        missingInMinio.push({
          id: asset.id,
          ossKey,
          name: asset.name,
          userId: asset.user_id
        });
      } else if (minioObj.size !== asset.size) {
        // 大小不匹配
        sizeMismatch.push({
          id: asset.id,
          ossKey,
          name: asset.name,
          dbSize: asset.size,
          minioSize: minioObj.size
        });
      }
    }
    
    // 4. 检查MinIO中的对象在数据库中是否存在
    for (const [ossKey, minioObj] of minioMap.entries()) {
      // 跳过缩略图和特殊文件
      if (ossKey.startsWith('thumbnails/') || ossKey.endsWith('/.keep')) {
        continue;
      }
      
      if (!dbMap.has(ossKey)) {
        missingInDb.push({
          ossKey,
          size: minioObj.size,
          lastModified: minioObj.lastModified
        });
      }
    }
    
    Logger.info('File consistency check completed', {
      missingInMinio: missingInMinio.length,
      missingInDb: missingInDb.length,
      sizeMismatch: sizeMismatch.length
    });
    
    return {
      missingInMinio,
      missingInDb,
      sizeMismatch,
      totalChecked: checkedCount
    };
  } catch (error) {
    Logger.error('File consistency check failed', { error: error.message });
    throw error;
  }
}

/**
 * 修复文件一致性问题
 * @param {Object} options - 选项
 * @param {boolean} options.fixMissingInDb - 是否修复MinIO有但数据库没有的记录
 * @param {boolean} options.fixMissingInMinio - 是否修复数据库有但MinIO没有的记录（标记为缺失）
 * @returns {Promise<{fixed: number, issues: Array}>}
 */
async function fixFileConsistency(options = {}) {
  const { fixMissingInDb = false, fixMissingInMinio = false } = options;
  const issues = [];
  let fixed = 0;
  
  try {
    const consistency = await checkFileConsistency();
    
    // 修复MinIO有但数据库没有的记录
    if (fixMissingInDb && consistency.missingInDb.length > 0) {
      const { createAsset } = require('../models/asset');
      const pool = getPool();
      const connection = await pool.getConnection();
      
      try {
        await connection.beginTransaction();
        
        for (const item of consistency.missingInDb) {
          try {
            // 从ossKey提取文件名和用户信息
            const pathParts = item.ossKey.split('/');
            let fileName = pathParts[pathParts.length - 1];
            
            // 去掉时间戳前缀
            const timestampPattern = /^\d+-(.+)$/;
            if (timestampPattern.test(fileName)) {
              fileName = fileName.replace(timestampPattern, '$1');
            }
            
            // 尝试从路径提取用户ID（如果路径包含用户信息）
            // 这里需要根据实际路径结构调整
            const userId = 1; // 默认用户，实际应该从路径或其他方式获取
            
            const detectType = (name) => {
              const n = name.toLowerCase();
              if (n.endsWith('.mview')) return 'mview';
              if (n.endsWith('.ply')) return 'ply';
              if (n.match(/\.(jpg|jpeg|png|webp|gif)$/)) return 'image';
              if (n.match(/\.(mp4|webm|mov|m4v)$/)) return 'video';
              if (n.match(/\.(mp3|wav|ogg|m4a|aac)$/)) return 'audio';
              return 'file';
            };
            
            await createAsset({
              userId,
              name: fileName,
              type: detectType(fileName),
              size: item.size,
              ossKey: item.ossKey,
              thumbnailUrl: null
            });
            
            fixed++;
          } catch (error) {
            issues.push(`Failed to create asset for ${item.ossKey}: ${error.message}`);
          }
        }
        
        await connection.commit();
      } catch (error) {
        await connection.rollback();
        throw error;
      } finally {
        connection.release();
      }
    }
    
    // 修复数据库有但MinIO没有的记录（标记为缺失）
    if (fixMissingInMinio && consistency.missingInMinio.length > 0) {
      const { updateAsset } = require('../models/asset');
      
      for (const item of consistency.missingInMinio) {
        try {
          // 可以添加一个字段标记文件缺失，或者直接删除记录
          // 这里选择标记为缺失（如果数据库有status字段）
          await updateAsset(item.id, { status: 0 }); // 假设0表示已删除/缺失
          fixed++;
        } catch (error) {
          issues.push(`Failed to mark asset as missing for ${item.ossKey}: ${error.message}`);
        }
      }
    }
    
    Logger.info('File consistency fix completed', { fixed, issuesCount: issues.length });
    
    return { fixed, issues };
  } catch (error) {
    Logger.error('File consistency fix failed', { error: error.message });
    throw error;
  }
}

/**
 * 清理孤立文件
 * 删除MinIO中存在但数据库中没有记录的文件（可选）
 * @param {Object} options - 选项
 * @param {boolean} options.dryRun - 是否只是模拟，不实际删除
 * @returns {Promise<{deleted: number, files: Array}>}
 */
async function cleanupOrphanFiles(options = {}) {
  const { dryRun = true } = options;
  const deleted = [];
  let deletedCount = 0;
  
  try {
    const consistency = await checkFileConsistency();
    
    for (const item of consistency.missingInDb) {
      if (dryRun) {
        deleted.push(item.ossKey);
      } else {
        try {
          await minioService.remove(item.ossKey);
          deleted.push(item.ossKey);
          deletedCount++;
        } catch (error) {
          Logger.warn('Failed to delete orphan file', { ossKey: item.ossKey, error: error.message });
        }
      }
    }
    
    Logger.info('Orphan file cleanup completed', { 
      dryRun, 
      deletedCount: dryRun ? deleted.length : deletedCount 
    });
    
    return { deleted, deletedCount: dryRun ? deleted.length : deletedCount };
  } catch (error) {
    Logger.error('Orphan file cleanup failed', { error: error.message });
    throw error;
  }
}

module.exports = {
  checkFileConsistency,
  fixFileConsistency,
  cleanupOrphanFiles
};



