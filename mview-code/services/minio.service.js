const Minio = require('minio');
const { sanitizeFilename } = require('../utils/validator');

// Load env (server.js already loads .env files first)

const minioClient = new Minio.Client({
  endPoint: process.env.MINIO_ENDPOINT || 'localhost',
  port: parseInt(process.env.MINIO_PORT || '9000', 10),
  useSSL: String(process.env.MINIO_USE_SSL || 'false') === 'true',
  accessKey: process.env.MINIO_ACCESS_KEY || 'minioadmin',
  secretKey: process.env.MINIO_SECRET_KEY || 'minioadmin'
});

const bucketName = process.env.MINIO_BUCKET || '3d-album-files';

async function ensureBucket() {
  const exists = await minioClient.bucketExists(bucketName).catch(() => false);
  if (!exists) {
    await minioClient.makeBucket(bucketName, 'us-east-1');
  }
}

module.exports = {
  async uploadBuffer(userId, fileBuffer, fileName, mimeType, phone = null) {
    await ensureBucket();
    // 使用统一的文件名清理函数，确保与服务器端一致
    const safeName = sanitizeFilename(fileName);
    // 如果提供了手机号，使用手机号作为文件夹名；否则使用 userId
    const userFolder = phone ? sanitizeFilename(phone) : `user_${userId}`;
    const objectName = `uploads/${userFolder}/${Date.now()}-${safeName}`;

    await minioClient.putObject(bucketName, objectName, fileBuffer, {
      'Content-Type': mimeType || 'application/octet-stream'
    });

    // 24h presigned URL for local dev
    const url = await minioClient.presignedGetObject(bucketName, objectName, 24 * 3600);
    return { url, ossKey: objectName, size: fileBuffer.length };
  },

  async uploadThumbnail(fileBuffer, fileName, mimeType = 'image/jpeg', phone = null) {
    await ensureBucket();
    // 如果提供了手机号，使用手机号作为文件夹名；否则直接存储在 thumbnails/ 下
    const userFolder = phone ? sanitizeFilename(phone) : '';
    const objectName = userFolder ? `thumbnails/${userFolder}/${fileName}` : `thumbnails/${fileName}`;
    await minioClient.putObject(bucketName, objectName, fileBuffer, {
      'Content-Type': mimeType
    });
    return { ossKey: objectName, size: fileBuffer.length };
  },

  async uploadAvatar(fileBuffer, fileName, mimeType = 'image/jpeg', phone = null) {
    await ensureBucket();
    // 如果提供了手机号，使用手机号作为文件夹名；否则直接存储在 avatars/ 下
    const userFolder = phone ? sanitizeFilename(phone) : '';
    const objectName = userFolder ? `avatars/${userFolder}/${fileName}` : `avatars/${fileName}`;
    await minioClient.putObject(bucketName, objectName, fileBuffer, {
      'Content-Type': mimeType
    });
    return { ossKey: objectName, size: fileBuffer.length };
  },

  async ensureUserRoot(phone) {
    if (!phone) {
      return;
    }
    await ensureBucket();
    const userFolder = sanitizeFilename(phone);
    const objectName = `uploads/${userFolder}/.keep`;
    try {
      await minioClient.statObject(bucketName, objectName);
    } catch (_) {
      await minioClient.putObject(bucketName, objectName, Buffer.from(''), 0, {
        'Content-Type': 'application/octet-stream'
      });
    }
  },

  async presignedGet(objectName, expiresSeconds = 3600) {
    await ensureBucket();
    return minioClient.presignedGetObject(bucketName, objectName, expiresSeconds);
  },

  async getStream(objectName) {
    await ensureBucket();
    return minioClient.getObject(bucketName, objectName);
  },

  async statObject(objectName) {
    await ensureBucket();
    return minioClient.statObject(bucketName, objectName);
  },

  async remove(objectName) {
    await ensureBucket();
    return minioClient.removeObject(bucketName, objectName);
  },

  async createFolder(folderName, phone = null) {
    await ensureBucket();
    const safe = String(folderName || '').replace(/^\/+|\/+$/g, '').replace(/[^A-Za-z0-9._-]/g, '_');
    if (!safe) throw new Error('Invalid folder name');
    // 如果提供了手机号，使用手机号作为基础路径；否则直接创建在 uploads/ 下
    const basePath = phone ? `uploads/${sanitizeFilename(phone)}/` : 'uploads/';
    const objectName = `${basePath}${safe}/.keep`;
    await minioClient.putObject(bucketName, objectName, Buffer.from(''), 0, {
      'Content-Type': 'application/octet-stream'
    });
    return true;
  },

  // 直接上传到指定路径（用于背景模型等需要自定义路径的场景）
  async uploadToPath(objectName, fileBuffer, mimeType = 'application/octet-stream') {
    await ensureBucket();
    await minioClient.putObject(bucketName, objectName, fileBuffer, {
      'Content-Type': mimeType || 'application/octet-stream'
    });
    return { ossKey: objectName, size: fileBuffer.length };
  }
};

// List all objects under a prefix
module.exports.listAll = async function listAll(prefix = '') {
  await ensureBucket();
  const list = [];
  const stream = minioClient.listObjectsV2(bucketName, prefix, true);
  return await new Promise((resolve, reject) => {
    stream.on('data', obj => list.push(obj));
    stream.on('error', reject);
    stream.on('end', () => resolve(list));
  });
};

// Check object exists (returns boolean)
module.exports.exists = async function exists(objectName) {
  try {
    await minioClient.statObject(bucketName, objectName);
    return true;
  } catch (_) {
    return false;
  }
};

// Copy object to new key
module.exports.copy = async function copy(srcKey, dstKey) {
  await ensureBucket();
  // MinIO copyObject needs source as /bucket/key
  const src = `/${bucketName}/${srcKey}`;
  await minioClient.copyObject(bucketName, dstKey, src);
};

// Remove all objects under a prefix
module.exports.removeByPrefix = async function removeByPrefix(prefix) {
  await ensureBucket();
  return await new Promise((resolve, reject) => {
    const objectsList = [];
    const stream = minioClient.listObjectsV2(bucketName, prefix, true);
    stream.on('data', obj => objectsList.push(obj.name));
    stream.on('error', reject);
    stream.on('end', async () => {
      if (objectsList.length === 0) return resolve(0);
      await minioClient.removeObjects(bucketName, objectsList);
      resolve(objectsList.length);
    });
  });
};

// Copy all objects under a prefix to a new prefix
module.exports.copyPrefix = async function copyPrefix(srcPrefix, dstPrefix) {
  await ensureBucket();
  const copied = [];
  const stream = minioClient.listObjectsV2(bucketName, srcPrefix, true);
  return await new Promise((resolve, reject) => {
    stream.on('data', async obj => {
      if (!obj || !obj.name) return;
      const rel = obj.name.substring(srcPrefix.length);
      const dstKey = dstPrefix + rel;
      const src = `/${bucketName}/${obj.name}`;
      await minioClient.copyObject(bucketName, dstKey, src);
      copied.push(dstKey);
    });
    stream.on('error', reject);
    stream.on('end', () => resolve(copied.length));
  });
};


