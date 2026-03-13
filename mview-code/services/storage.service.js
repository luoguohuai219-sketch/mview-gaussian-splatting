const minioService = require('./minio.service');

const useMinio = String(process.env.USE_MINIO || 'true') === 'true';

module.exports = {
  isMinioEnabled() {
    return useMinio;
  },

  async uploadFile(userId, fileBuffer, fileName, mimeType, phone = null) {
    if (!useMinio) {
      throw new Error('MinIO disabled: set USE_MINIO=true to enable object storage.');
    }
    return minioService.uploadBuffer(userId, fileBuffer, fileName, mimeType, phone);
  },

  async ensureUserRoot(phone) {
    if (!useMinio || !phone) {
      return;
    }
    return minioService.ensureUserRoot(phone);
  }
};


