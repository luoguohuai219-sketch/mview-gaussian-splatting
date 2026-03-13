/**
 * BananaPro 预设数据模型
 * 处理场景/模板的云端存储、系统预设和分享功能
 */

const { getPool } = require('./db');
const Logger = require('../utils/logger');

/**
 * 生成分享码
 */
function generateShareCode() {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
  let code = '';
  for (let i = 0; i < 8; i++) {
    code += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return code;
}

/**
 * 创建预设（场景/模板）
 */
async function createTemplate(templateData, userId = null) {
  const pool = getPool();
  try {
    const {
      name,
      description,
      type = 'scene',
      application_type = 'banana_pro',
      application_types, // 新增：支持多个应用场景
      category,
      tags = [],
      data,
      thumbnail_url,
      thumbnailUrl,
      thumbnail_minio_key,
      thumbnailMinioKey,
      thumbnailBase64,
      status = 'published',
      language = 'zh-CN',
      is_featured = false,
      isFeatured,
      isSystem = false,
      isPublic = false,
      shareEnabled = false,
      shareExpiresAt = null
    } = templateData;

    // 验证必填字段
    if (!name || !data) {
      throw new Error('预设名称和数据不能为空');
    }

    // 生成分享码（如果启用分享）
    let shareCode = null;
    if (shareEnabled) {
      shareCode = generateShareCode();
      // 确保分享码唯一
      let attempts = 0;
      while (attempts < 10) {
        const [existing] = await pool.execute(
          'SELECT id FROM banana_pro_templates WHERE share_code = ?',
          [shareCode]
        );
        if (existing.length === 0) break;
        shareCode = generateShareCode();
        attempts++;
      }
    }

    // 计算文件大小
    const fileSize = JSON.stringify(data).length;

    // 处理缩略图URL（支持多种字段名）
    const finalThumbnailUrl = thumbnail_url || thumbnailUrl || null;
    
    // 处理缩略图MinIO Key（支持多种字段名）
    const finalThumbnailMinioKey = thumbnail_minio_key || thumbnailMinioKey || null;

    // 处理is_featured（支持多种字段名）
    const finalIsFeatured = is_featured || isFeatured || false;

    // 处理 application_types（支持新的多选格式）
    let finalApplicationTypes;
    if (application_types) {
      // 如果提供了 application_types，使用它（应该是数组）
      finalApplicationTypes = Array.isArray(application_types) 
        ? JSON.stringify(application_types) 
        : application_types;
    } else {
      // 否则，将单个 application_type 转为数组
      finalApplicationTypes = JSON.stringify([application_type]);
    }

    // 插入数据
    const [result] = await pool.execute(
      `INSERT INTO banana_pro_templates (
        name, description, type, application_type, application_types, category, tags, data,
        thumbnail_url, thumbnail_minio_key, thumbnail_base64,
        status, language, is_featured,
        is_system, user_id, is_public,
        share_code, share_enabled, share_expires_at,
        file_size
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        name,
        description || null,
        type,
        application_type,
        finalApplicationTypes,
        category || null,
        JSON.stringify(tags),
        JSON.stringify(data),
        finalThumbnailUrl,
        finalThumbnailMinioKey,
        thumbnailBase64 || null,
        status,
        language,
        finalIsFeatured ? 1 : 0,
        isSystem ? 1 : 0,
        userId,
        isPublic ? 1 : 0,
        shareCode,
        shareEnabled ? 1 : 0,
        shareExpiresAt || null,
        fileSize
      ]
    );

    return {
      id: result.insertId,
      name,
      shareCode
    };
  } catch (error) {
    Logger.error('创建BananaPro预设失败:', error);
    throw error;
  }
}

/**
 * 获取预设列表
 */
async function getTemplates(options = {}) {
  const pool = getPool();
  try {
    const {
      type = null, // 'scene' 或 'template'
      category = null,
      isSystem = null, // true=仅系统预设, false=仅用户预设, null=全部
      userId = null, // 获取特定用户的预设
      isPublic = null, // true=仅公开, false=仅私有, null=全部
      search = null, // 搜索关键词
      page = 1,
      pageSize = 20,
      orderBy = 'created_at', // 'created_at', 'usage_count', 'like_count'
      order = 'DESC' // 'ASC' 或 'DESC'
    } = options;

    let query = 'SELECT * FROM banana_pro_templates WHERE 1=1';
    const params = [];

    // 类型过滤
    if (type) {
      query += ' AND type = ?';
      params.push(type);
    }

    // 分类过滤
    if (category) {
      query += ' AND category = ?';
      params.push(category);
    }

    // 系统预设过滤
    if (isSystem !== null) {
      query += ' AND is_system = ?';
      params.push(isSystem ? 1 : 0);
    }

    // 用户过滤
    if (userId !== null) {
      if (isSystem === null || !isSystem) {
        // 如果查询用户预设，需要包含系统预设
        query += ' AND (user_id = ? OR is_system = 1)';
        params.push(userId);
      } else {
        query += ' AND user_id = ?';
        params.push(userId);
      }
    } else {
      // 如果没有指定用户，只显示系统预设和公开预设
      query += ' AND (is_system = 1 OR is_public = 1)';
    }

    // 公开性过滤
    if (isPublic !== null && userId === null) {
      query += ' AND is_public = ?';
      params.push(isPublic ? 1 : 0);
    }

    // 搜索过滤
    if (search) {
      query += ' AND (name LIKE ? OR description LIKE ?)';
      const searchPattern = `%${search}%`;
      params.push(searchPattern, searchPattern);
    }

    // 排序
    const validOrderBy = ['created_at', 'updated_at', 'usage_count', 'like_count', 'view_count'];
    const orderByField = validOrderBy.includes(orderBy) ? orderBy : 'created_at';
    const orderDirection = order.toUpperCase() === 'ASC' ? 'ASC' : 'DESC';
    query += ` ORDER BY ${orderByField} ${orderDirection}`;

    // 分页
    const pageNum = parseInt(page) || 1;
    const pageSizeNum = parseInt(pageSize) || 20;
    const offset = (pageNum - 1) * pageSizeNum;
    query += ` LIMIT ${pageSizeNum} OFFSET ${offset}`;

    const [rows] = await pool.execute(query, params);

    // 解析JSON字段
    return rows.map(row => ({
      ...row,
      tags: row.tags ? (typeof row.tags === 'string' ? JSON.parse(row.tags) : row.tags) : [],
      data: row.data ? (typeof row.data === 'string' ? JSON.parse(row.data) : row.data) : null,
      isSystem: row.is_system === 1,
      isPublic: row.is_public === 1,
      shareEnabled: row.share_enabled === 1
    }));
  } catch (error) {
    Logger.error('获取BananaPro预设列表失败:', error);
    throw error;
  }
}

/**
 * 根据ID获取预设
 */
async function getTemplateById(id, incrementView = false) {
  const pool = getPool();
  try {
    const [rows] = await pool.execute(
      'SELECT * FROM banana_pro_templates WHERE id = ?',
      [id]
    );

    if (rows.length === 0) {
      return null;
    }

    const row = rows[0];

    // 增加查看次数
    if (incrementView) {
      await pool.execute(
        'UPDATE banana_pro_templates SET view_count = view_count + 1 WHERE id = ?',
        [id]
      );
    }

    // 如果有 thumbnail_minio_key，重新生成签名URL
    let thumbnailUrl = row.thumbnail_url;
    if (row.thumbnail_minio_key) {
      try {
        const minioService = require('../services/minio.service');
        thumbnailUrl = await minioService.presignedGet(row.thumbnail_minio_key, 7 * 24 * 3600);
      } catch (err) {
        Logger.error('生成模板缩略图签名URL失败:', { templateId: row.id, error: err.message });
      }
    }

    return {
      ...row,
      thumbnail_url: thumbnailUrl,
      tags: row.tags ? (typeof row.tags === 'string' ? JSON.parse(row.tags) : row.tags) : [],
      data: row.data ? (typeof row.data === 'string' ? JSON.parse(row.data) : row.data) : null,
      isSystem: row.is_system === 1,
      isPublic: row.is_public === 1,
      shareEnabled: row.share_enabled === 1
    };
  } catch (error) {
    Logger.error('获取BananaPro预设失败:', error);
    throw error;
  }
}

/**
 * 根据分享码获取预设
 */
async function getTemplateByShareCode(shareCode) {
  const pool = getPool();
  try {
    const [rows] = await pool.execute(
      `SELECT * FROM banana_pro_templates 
       WHERE share_code = ? 
       AND share_enabled = 1 
       AND (share_expires_at IS NULL OR share_expires_at > NOW())`,
      [shareCode]
    );

    if (rows.length === 0) {
      return null;
    }

    const row = rows[0];

    // 增加查看次数
    await pool.execute(
      'UPDATE banana_pro_templates SET view_count = view_count + 1 WHERE id = ?',
      [row.id]
    );

    // 如果有 thumbnail_minio_key，重新生成签名URL
    let thumbnailUrl = row.thumbnail_url;
    if (row.thumbnail_minio_key) {
      try {
        const minioService = require('../services/minio.service');
        thumbnailUrl = await minioService.presignedGet(row.thumbnail_minio_key, 7 * 24 * 3600);
      } catch (err) {
        Logger.error('生成分享模板缩略图签名URL失败:', { templateId: row.id, error: err.message });
      }
    }

    return {
      ...row,
      thumbnail_url: thumbnailUrl,
      tags: row.tags ? (typeof row.tags === 'string' ? JSON.parse(row.tags) : row.tags) : [],
      data: row.data ? (typeof row.data === 'string' ? JSON.parse(row.data) : row.data) : null,
      isSystem: row.is_system === 1,
      isPublic: row.is_public === 1,
      shareEnabled: row.share_enabled === 1
    };
  } catch (error) {
    Logger.error('根据分享码获取BananaPro预设失败:', error);
    throw error;
  }
}

/**
 * 更新预设
 */
async function updateTemplate(id, templateData, userId = null) {
  const pool = getPool();
  try {
    // 检查权限
    const [existing] = await pool.execute(
      'SELECT user_id, is_system FROM banana_pro_templates WHERE id = ?',
      [id]
    );

    if (existing.length === 0) {
      throw new Error('预设不存在');
    }

    const template = existing[0];

    // 权限检查（已简化，允许管理员修改系统预设）
    // 注意：这里假设能访问到此API的用户都是管理员
    // 如果需要更严格的权限控制，应该在中间件中检查管理员角色
    
    // 用户只能修改自己的预设（系统预设user_id为null，管理员可以修改）
    if (template.user_id !== null && template.user_id !== userId && userId !== null) {
      throw new Error('无权修改此预设');
    }

    const {
      name,
      description,
      type,
      application_type,
      application_types, // 新增：支持多个应用场景
      category,
      tags,
      data,
      thumbnail_url,
      thumbnailUrl,
      thumbnail_minio_key,
      thumbnailMinioKey,
      thumbnailBase64,
      status,
      language,
      is_featured,
      isFeatured,
      isPublic,
      shareEnabled,
      shareExpiresAt
    } = templateData;

    const updates = [];
    const params = [];

    if (type !== undefined) {
      updates.push('type = ?');
      params.push(type);
    }
    if (name !== undefined) {
      updates.push('name = ?');
      params.push(name);
    }
    if (description !== undefined) {
      updates.push('description = ?');
      params.push(description);
    }
    if (application_type !== undefined) {
      updates.push('application_type = ?');
      params.push(application_type);
    }
    if (application_types !== undefined) {
      updates.push('application_types = ?');
      const finalTypes = Array.isArray(application_types) 
        ? JSON.stringify(application_types) 
        : application_types;
      params.push(finalTypes);
    }
    if (category !== undefined) {
      updates.push('category = ?');
      params.push(category);
    }
    if (tags !== undefined) {
      updates.push('tags = ?');
      params.push(JSON.stringify(tags));
    }
    if (data !== undefined) {
      updates.push('data = ?');
      params.push(JSON.stringify(data));
      // 更新文件大小
      updates.push('file_size = ?');
      params.push(JSON.stringify(data).length);
    }
    if (thumbnail_url !== undefined) {
      updates.push('thumbnail_url = ?');
      params.push(thumbnail_url);
    } else if (thumbnailUrl !== undefined) {
      updates.push('thumbnail_url = ?');
      params.push(thumbnailUrl);
    }
    if (thumbnail_minio_key !== undefined) {
      updates.push('thumbnail_minio_key = ?');
      params.push(thumbnail_minio_key);
    } else if (thumbnailMinioKey !== undefined) {
      updates.push('thumbnail_minio_key = ?');
      params.push(thumbnailMinioKey);
    }
    if (thumbnailBase64 !== undefined) {
      updates.push('thumbnail_base64 = ?');
      params.push(thumbnailBase64);
    }
    if (status !== undefined) {
      updates.push('status = ?');
      params.push(status);
    }
    if (language !== undefined) {
      updates.push('language = ?');
      params.push(language);
    }
    const finalIsFeatured = is_featured !== undefined ? is_featured : isFeatured;
    if (finalIsFeatured !== undefined) {
      updates.push('is_featured = ?');
      params.push(finalIsFeatured ? 1 : 0);
    }
    if (isPublic !== undefined) {
      updates.push('is_public = ?');
      params.push(isPublic ? 1 : 0);
    }
    if (shareEnabled !== undefined) {
      updates.push('share_enabled = ?');
      params.push(shareEnabled ? 1 : 0);
      
      // 如果启用分享但没有分享码，生成一个
      if (shareEnabled && !template.share_code) {
        let shareCode = generateShareCode();
        let attempts = 0;
        while (attempts < 10) {
          const [existing] = await pool.execute(
            'SELECT id FROM banana_pro_templates WHERE share_code = ?',
            [shareCode]
          );
          if (existing.length === 0) break;
          shareCode = generateShareCode();
          attempts++;
        }
        updates.push('share_code = ?');
        params.push(shareCode);
      }
    }
    if (shareExpiresAt !== undefined) {
      updates.push('share_expires_at = ?');
      params.push(shareExpiresAt);
    }

    if (updates.length === 0) {
      return { id, updated: false };
    }

    params.push(id);
    await pool.execute(
      `UPDATE banana_pro_templates SET ${updates.join(', ')} WHERE id = ?`,
      params
    );

    return { id, updated: true };
  } catch (error) {
    Logger.error('更新BananaPro预设失败:', error);
    throw error;
  }
}

/**
 * 删除预设
 * @param {number} id - 模板 ID
 * @param {number|null} userId - 当前用户 ID
 * @param {object} [options] - { allowSystemDelete: true 时表示管理员可删除系统预设 }
 */
async function deleteTemplate(id, userId = null, options = {}) {
  const pool = getPool();
  try {
    const [existing] = await pool.execute(
      'SELECT user_id, is_system FROM banana_pro_templates WHERE id = ?',
      [id]
    );

    if (existing.length === 0) {
      throw new Error('预设不存在');
    }

    const template = existing[0];
    const adminOverride = options.allowSystemDelete === true;

    // 系统预设：仅管理员（allowSystemDelete）可删，否则不允许
    if (template.is_system === 1) {
      if (!adminOverride) {
        throw new Error('系统预设不能删除');
      }
    } else {
      // 非系统预设：本人可删自己的；管理员可删任意（含 user_id 为空的无主模板）
      const tid = template.user_id == null ? null : Number(template.user_id);
      const uid = userId == null ? null : Number(userId);
      const isOwner = (tid === uid);
      if (!isOwner && !adminOverride) {
        throw new Error('无权删除此预设');
      }
    }

    await pool.execute('DELETE FROM banana_pro_templates WHERE id = ?', [id]);
    return true;
  } catch (error) {
    Logger.error('删除BananaPro预设失败:', error);
    throw error;
  }
}

/**
 * 记录预设使用
 */
async function recordTemplateUsage(templateId, userId = null) {
  const pool = getPool();
  try {
    // 插入使用记录
    await pool.execute(
      'INSERT INTO banana_pro_template_usage (template_id, user_id) VALUES (?, ?)',
      [templateId, userId]
    );

    // 更新使用次数
    await pool.execute(
      'UPDATE banana_pro_templates SET usage_count = usage_count + 1 WHERE id = ?',
      [templateId]
    );

    return true;
  } catch (error) {
    Logger.error('记录预设使用失败:', error);
    // 不抛出错误，使用记录失败不影响主流程
    return false;
  }
}

/**
 * 点赞/取消点赞预设
 */
async function toggleTemplateLike(templateId, userId) {
  const pool = getPool();
  try {
    // 检查是否已点赞
    const [existing] = await pool.execute(
      'SELECT id FROM banana_pro_template_likes WHERE template_id = ? AND user_id = ?',
      [templateId, userId]
    );

    if (existing.length > 0) {
      // 取消点赞
      await pool.execute(
        'DELETE FROM banana_pro_template_likes WHERE template_id = ? AND user_id = ?',
        [templateId, userId]
      );
      await pool.execute(
        'UPDATE banana_pro_templates SET like_count = GREATEST(like_count - 1, 0) WHERE id = ?',
        [templateId]
      );
      return { liked: false };
    } else {
      // 点赞
      await pool.execute(
        'INSERT INTO banana_pro_template_likes (template_id, user_id) VALUES (?, ?)',
        [templateId, userId]
      );
      await pool.execute(
        'UPDATE banana_pro_templates SET like_count = like_count + 1 WHERE id = ?',
        [templateId]
      );
      return { liked: true };
    }
  } catch (error) {
    Logger.error('点赞预设失败:', error);
    throw error;
  }
}

/**
 * 检查用户是否已点赞
 */
async function isTemplateLikedByUser(templateId, userId) {
  const pool = getPool();
  try {
    const [rows] = await pool.execute(
      'SELECT id FROM banana_pro_template_likes WHERE template_id = ? AND user_id = ?',
      [templateId, userId]
    );
    return rows.length > 0;
  } catch (error) {
    Logger.error('检查点赞状态失败:', error);
    return false;
  }
}

/**
 * 收藏/取消收藏预设（使用 banana_pro_template_favorites 表，若表不存在则静默失败）
 */
async function toggleTemplateFavorite(templateId, userId) {
  const pool = getPool();
  try {
    const [existing] = await pool.execute(
      'SELECT id FROM banana_pro_template_favorites WHERE template_id = ? AND user_id = ?',
      [templateId, userId]
    );
    if (existing.length > 0) {
      await pool.execute(
        'DELETE FROM banana_pro_template_favorites WHERE template_id = ? AND user_id = ?',
        [templateId, userId]
      );
      return { favored: false };
    }
    await pool.execute(
      'INSERT INTO banana_pro_template_favorites (template_id, user_id) VALUES (?, ?)',
      [templateId, userId]
    );
    return { favored: true };
  } catch (error) {
    Logger.error('收藏预设失败:', error);
    throw error;
  }
}

/**
 * 检查用户是否已收藏
 */
async function isTemplateFavoritedByUser(templateId, userId) {
  const pool = getPool();
  try {
    const [rows] = await pool.execute(
      'SELECT id FROM banana_pro_template_favorites WHERE template_id = ? AND user_id = ?',
      [templateId, userId]
    );
    return rows.length > 0;
  } catch (error) {
    Logger.error('检查收藏状态失败:', error);
    return false;
  }
}

/**
 * 获取预设统计信息
 */
async function getTemplateStats(templateId) {
  const pool = getPool();
  try {
    const [rows] = await pool.execute(
      `SELECT 
        usage_count,
        like_count,
        view_count,
        (SELECT COUNT(*) FROM banana_pro_template_usage WHERE template_id = ?) as total_uses,
        (SELECT COUNT(*) FROM banana_pro_template_likes WHERE template_id = ?) as total_likes
      FROM banana_pro_templates 
      WHERE id = ?`,
      [templateId, templateId, templateId]
    );

    if (rows.length === 0) {
      return null;
    }

    return rows[0];
  } catch (error) {
    Logger.error('获取预设统计失败:', error);
    throw error;
  }
}

module.exports = {
  createTemplate,
  getTemplates,
  getTemplateById,
  getTemplateByShareCode,
  updateTemplate,
  deleteTemplate,
  recordTemplateUsage,
  toggleTemplateLike,
  isTemplateLikedByUser,
  getTemplateStats,
  toggleTemplateFavorite,
  isTemplateFavoritedByUser
};
