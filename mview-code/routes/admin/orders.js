/**
 * 管理后台：订单管理（列表、导出、批量下载、Tripo/混元 3D 生成、标记已下载）
 */
const express = require('express');
const router = express.Router();
const path = require('path');
const fs = require('fs');
const { requireAuth, requireAdmin } = require('../../middleware/auth');
const { createError, ERROR_CODES } = require('../../utils/error-handler');
const Logger = require('../../utils/logger');
const { getPool } = require('../../models/db');
const { getOrderByNo, completeOrder } = require('../../models/order');
const { getAssetById, createAsset } = require('../../models/asset');
const { updateStorageUsed } = require('../../models/user');
const { sanitizeFilename } = require('../../utils/validator');
const storageService = require('../../services/storage.service');
const minioService = require('../../services/minio.service');
const archiver = require('archiver');
const XLSX = require('xlsx');
const { clearCache } = require('../../utils/cache');

async function runHunyuanGenerateJob(orderNo, order, asset, credentials = {}) {
  const hunyuan3d = require('../../services/hunyuan3d.service');
  const https = require('https');
  const http = require('http');
  try {
    const imageUrl = await minioService.presignedGet(asset.oss_key, 24 * 3600);
    const submitRes = await hunyuan3d.submitHunyuanTo3DJob(imageUrl, 'GLB', credentials);
    if (!submitRes.success) {
      throw new Error(submitRes.error || '混元生3D 提交失败');
    }
    const { jobId } = submitRes;
    const maxWait = 5 * 60 * 1000;
    const pollInterval = 5000;
    const startTime = Date.now();
    let resultUrl = null;
    while (Date.now() - startTime < maxWait) {
      await new Promise(r => setTimeout(r, pollInterval));
      const queryRes = await hunyuan3d.queryHunyuanTo3DJob(jobId, credentials);
      if (!queryRes.success) {
        throw new Error(queryRes.error || '查询任务失败');
      }
      if (queryRes.status === 'DONE') {
        resultUrl = queryRes.resultUrl;
        if (resultUrl) break;
        throw new Error('混元生3D 专业版返回无结果文件');
      }
      if (queryRes.status === 'FAIL') {
        const msg = queryRes.raw?.ErrorMessage || queryRes.raw?.ErrorCode || '混元生3D 专业版生成失败';
        throw new Error(msg);
      }
    }
    if (!resultUrl) {
      throw new Error('混元生3D 生成超时');
    }
    const genBuffer = await new Promise((resolve, reject) => {
      const urlObj = new URL(resultUrl);
      const client = urlObj.protocol === 'https:' ? https : http;
      client.get(resultUrl, (res) => {
        const chunks = [];
        res.on('data', (ch) => chunks.push(ch));
        res.on('end', () => resolve(Buffer.concat(chunks)));
        res.on('error', reject);
      }).on('error', reject);
    });
    const ext = '.glb';
    const genFile = `hunyuan-${orderNo}-${Date.now()}${ext}`;
    const mime = 'model/gltf-binary';
    const userPhone = order.user_phone || `user_${order.user_id}`;
    const safeName = sanitizeFilename(genFile);
    const result = await minioService.uploadBuffer(order.user_id, genBuffer, safeName, mime, userPhone);
    const pool = getPool();
    const resultAssetId = await createAsset({
      userId: order.user_id,
      name: safeName,
      type: 'glb',
      size: genBuffer.length,
      ossKey: result.ossKey,
      thumbnailUrl: null,
      orderNo: orderNo,
      isOrderSource: 2
    });
    try {
      await updateStorageUsed(order.user_id, genBuffer.length);
    } catch (e) {
      Logger.warn('updateStorageUsed failed', { error: e.message });
    }
    await completeOrder(orderNo);
    await pool.execute('UPDATE orders SET result_asset_id = ? WHERE order_no = ?', [resultAssetId, orderNo]);
    await pool.execute('UPDATE assets SET is_order_source = 2, user_id = ? WHERE id = ?', [order.user_id, resultAssetId]);
    clearCache(`assets:user:${order.user_id}`);
    Logger.operation('HUNYUAN_GENERATE_SUCCESS', null, { orderNo, resultAssetId });
  } catch (error) {
    Logger.error('Hunyuan background job failed', { orderNo, error: error.message, stack: error.stack });
    try {
      const pool = getPool();
      await pool.execute('UPDATE orders SET status = 1, updated_at = NOW() WHERE order_no = ?', [orderNo]);
    } catch (rollbackErr) {
      Logger.warn('Hunyuan rollback failed', { orderNo, error: rollbackErr.message });
    }
  }
}

async function runTripoGenerateJob(orderNo, order, asset) {
  const { spawn } = require('child_process');
  const os = require('os');
  let tempImagePath = null;
  let outputDir = null;
  try {
    const ext = (asset.name || '').toLowerCase().match(/\.(jpg|jpeg|png|webp)$/) ? path.extname(asset.name) : '.jpg';
    tempImagePath = path.join(os.tmpdir(), `tripo-src-${orderNo}-${Date.now()}${ext}`);
    outputDir = path.join(os.tmpdir(), `tripo-out-${orderNo}-${Date.now()}`);
    const dataStream = await minioService.getStream(asset.oss_key);
    const chunks = [];
    for await (const chunk of dataStream) chunks.push(chunk);
    await fs.promises.mkdir(path.dirname(tempImagePath), { recursive: true });
    await fs.promises.writeFile(tempImagePath, Buffer.concat(chunks));
    await fs.promises.mkdir(outputDir, { recursive: true });
    let tripoCfg = null;
    try {
      const { getTripoConfig } = require('../../models/tripo-config');
      tripoCfg = await getTripoConfig();
    } catch (_) {}
    const tripoEmail = (tripoCfg && tripoCfg.email) ? tripoCfg.email : process.env.TRIPO_EMAIL;
    const tripoPassword = (tripoCfg && tripoCfg.password) ? tripoCfg.password : process.env.TRIPO_PASSWORD;
    const scriptPath = path.resolve(__dirname, '../../scripts/tripo-automation.js');
    const env = { ...process.env, TRIPO_HEADLESS: 'true', TRIPO_EMAIL: tripoEmail, TRIPO_PASSWORD: tripoPassword };
    await new Promise((resolve, reject) => {
      const proc = spawn('node', [scriptPath, tempImagePath, outputDir], { env, cwd: path.resolve(__dirname, '../..') });
      let stderr = '';
      let settled = false;
      const settle = (fn) => { if (settled) return; settled = true; fn(); };
      proc.stderr.on('data', d => { stderr += d.toString(); });
      proc.stdout && proc.stdout.on('data', d => { stderr += d.toString(); });
      const timeout = setTimeout(() => {
        try { proc.kill('SIGTERM'); } catch (_) {}
        settle(() => reject(new Error('Tripo 生成超时（6分钟）')));
      }, 6 * 60 * 1000);
      proc.on('close', (code) => {
        clearTimeout(timeout);
        if (code === 0) settle(() => resolve());
        else settle(() => reject(new Error(`Tripo 脚本退出码 ${code}: ${stderr || '未知错误'}`)));
      });
      proc.on('error', (e) => { clearTimeout(timeout); settle(() => reject(e)); });
    });
    const files = await fs.promises.readdir(outputDir).catch(() => []);
    const genFile = files.find(f => /\.(glb|obj|gltf|fbx)$/i.test(f));
    if (!genFile) {
      throw new Error('未找到生成的 3D 模型文件');
    }
    const genPath = path.join(outputDir, genFile);
    const genBuffer = await fs.promises.readFile(genPath);
    const mimeMap = { '.glb': 'model/gltf-binary', '.obj': 'text/plain', '.gltf': 'model/gltf+json', '.fbx': 'application/octet-stream' };
    const mime = mimeMap[path.extname(genFile).toLowerCase()] || 'application/octet-stream';
    const userPhone = order.user_phone || `user_${order.user_id}`;
    const safeName = sanitizeFilename(genFile);
    const result = await minioService.uploadBuffer(order.user_id, genBuffer, safeName, mime, userPhone);
    const detectType = (n) => {
      const l = (n || '').toLowerCase();
      if (l.endsWith('.glb') || l.endsWith('.gltf')) return 'glb';
      if (l.endsWith('.obj')) return 'obj';
      if (l.endsWith('.fbx')) return 'fbx';
      return 'file';
    };
    const pool = getPool();
    const resultAssetId = await createAsset({
      userId: order.user_id,
      name: safeName,
      type: detectType(genFile),
      size: genBuffer.length,
      ossKey: result.ossKey,
      thumbnailUrl: null,
      orderNo: orderNo,
      isOrderSource: 2
    });
    try {
      await updateStorageUsed(order.user_id, genBuffer.length);
    } catch (e) {
      Logger.warn('updateStorageUsed failed', { error: e.message });
    }
    await completeOrder(orderNo);
    await pool.execute('UPDATE orders SET result_asset_id = ? WHERE order_no = ?', [resultAssetId, orderNo]);
    await pool.execute('UPDATE assets SET is_order_source = 2, user_id = ? WHERE id = ?', [order.user_id, resultAssetId]);
    clearCache(`assets:user:${order.user_id}`);
    Logger.operation('TRIPO_GENERATE_SUCCESS', null, { orderNo, resultAssetId });
  } catch (error) {
    Logger.error('Tripo background job failed', { orderNo, error: error.message, stack: error.stack });
    try {
      const pool = getPool();
      await pool.execute('UPDATE orders SET status = 1, updated_at = NOW() WHERE order_no = ?', [orderNo]);
    } catch (rollbackErr) {
      Logger.warn('Tripo rollback failed', { orderNo, error: rollbackErr.message });
    }
  } finally {
    try {
      if (tempImagePath && fs.existsSync(tempImagePath)) fs.unlinkSync(tempImagePath);
      if (outputDir && fs.existsSync(outputDir)) {
        const files = fs.readdirSync(outputDir);
        files.forEach(f => { try { fs.unlinkSync(path.join(outputDir, f)); } catch (_) {} });
        fs.rmdirSync(outputDir);
      }
    } catch (e) {
      Logger.warn('Tripo cleanup failed', { error: e.message });
    }
  }
}

// 批量下载订单源素材
router.post('/orders/batch-download', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { orderNos } = req.body;
    if (!orderNos || !Array.isArray(orderNos) || orderNos.length === 0) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '请选择要下载的订单'));
    }
    const timestamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, -5);
    const zipFileName = `orders_batch_${timestamp}.zip`;
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="${zipFileName}"`);
    res.setHeader('Transfer-Encoding', 'chunked');
    const archive = archiver('zip', { zlib: { level: 6 } });
    archive.on('error', (err) => {
      Logger.error('Archive error', { error: err.message, stack: err.stack });
    });
    archive.on('warning', (err) => {
      if (err.code === 'ENOENT') Logger.warn('Archive warning', { warning: err.message });
      else Logger.error('Archive error', { error: err.message });
    });
    archive.pipe(res);
    let successCount = 0;
    let errorCount = 0;
    const filePromises = [];
    for (const orderNo of orderNos) {
      try {
        const order = await getOrderByNo(orderNo);
        if (!order) {
          Logger.warn('Order not found for batch download', { orderNo });
          errorCount++;
          continue;
        }
        const userPhone = order.user_phone || 'unknown';
        const productType = order.product_type;
        let sourceAssets = [];
        if (productType === 'service_point_shooting') {
          const pool = getPool();
          const [rows] = await pool.execute(
            'SELECT * FROM assets WHERE order_no = ? AND is_order_source = 1',
            [orderNo]
          );
          sourceAssets = rows;
        } else if (['figure_generation', 'single_image_model', 'multi_image_video_model'].includes(productType)) {
          try {
            const remark = JSON.parse(order.remark || '{}');
            if (remark.assetId) {
              const asset = await getAssetById(remark.assetId);
              if (asset) sourceAssets = [asset];
            }
          } catch (e) {
            Logger.error('Parse remark error in batch download', { orderNo, error: e.message, remark: order.remark });
          }
        }
        if (sourceAssets.length === 0) {
          Logger.warn('No source assets for order', { orderNo, productType });
          errorCount++;
          continue;
        }
        for (const asset of sourceAssets) {
          if (!asset.oss_key) continue;
          const filePromise = (async () => {
            try {
              const stream = await minioService.getStream(asset.oss_key);
              const fileName = `${userPhone}_${orderNo}_${asset.name}`;
              const filePath = `${userPhone}/${fileName}`;
              archive.append(stream, { name: filePath });
              successCount++;
            } catch (err) {
              Logger.error('Failed to add file to ZIP', { orderNo, assetName: asset.name, error: err.message });
              errorCount++;
            }
          })();
          filePromises.push(filePromise);
        }
      } catch (err) {
        Logger.error('Failed to process order in batch download', { orderNo, error: err.message });
        errorCount++;
      }
    }
    await Promise.all(filePromises);
    if (successCount === 0) {
      if (!res.headersSent) {
        return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '所选订单没有可下载的源素材。请检查服务器日志了解详情。'));
      }
      archive.abort();
      return;
    }
    archive.on('end', () => {
      Logger.info('ZIP archive finalized successfully', { successCount, errorCount });
    });
    await archive.finalize();
    const pool = getPool();
    try {
      await pool.execute(
        'UPDATE orders SET source_downloaded_at = ? WHERE order_no IN (' + orderNos.map(() => '?').join(',') + ')',
        [new Date(), ...orderNos]
      );
    } catch (err) {
      Logger.warn('Failed to update source_downloaded_at', { error: err.message });
    }
    Logger.operation('BATCH_DOWNLOAD_ORDERS', req.user.id, { orderCount: orderNos.length, successCount, errorCount, zipFileName });
  } catch (error) {
    Logger.error('Batch download error', { error: error.message, stack: error.stack });
    if (!res.headersSent) {
      res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '批量下载失败'));
    }
  }
});

// Tripo 自动生成 3D 模型（单图订单）
router.post('/orders/:orderNo/tripo-generate', requireAuth, requireAdmin, async (req, res) => {
  const orderNo = req.params.orderNo;
  try {
    const pool = getPool();
    const [orderRows] = await pool.execute(
      'SELECT o.id, o.order_no, o.product_type, o.status, o.remark, o.result_asset_id, o.user_id, u.phone as user_phone FROM orders o LEFT JOIN users u ON o.user_id = u.id WHERE o.order_no = ?',
      [orderNo]
    );
    if (!orderRows || orderRows.length === 0) {
      return res.status(404).json(createError(ERROR_CODES.NOT_FOUND, '订单不存在'));
    }
    const order = orderRows[0];
    if (order.product_type !== 'single_image_model') {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '仅支持单图生成模型订单'));
    }
    if (order.status !== 1) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '订单状态不是待处理'));
    }
    if (order.result_asset_id) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '订单已有处理结果'));
    }
    let remark = {};
    try {
      remark = typeof order.remark === 'string' ? JSON.parse(order.remark || '{}') : (order.remark || {});
    } catch (e) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '订单备注解析失败'));
    }
    const assetId = remark.assetId;
    if (!assetId) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '订单缺少源资产ID'));
    }
    const asset = await getAssetById(assetId);
    if (!asset || !asset.oss_key) {
      return res.status(404).json(createError(ERROR_CODES.NOT_FOUND, '源资产不存在或无法访问'));
    }
    if (!storageService.isMinioEnabled()) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, 'Tripo 自动生成需要启用 MinIO'));
    }
    let tripoCfg = null;
    try {
      const { getTripoConfig } = require('../../models/tripo-config');
      tripoCfg = await getTripoConfig();
    } catch (e) {
      Logger.warn('getTripoConfig failed', { error: e.message });
    }
    const tripoEmail = (tripoCfg && tripoCfg.email) ? tripoCfg.email : process.env.TRIPO_EMAIL;
    const tripoPassword = (tripoCfg && tripoCfg.password) ? tripoCfg.password : process.env.TRIPO_PASSWORD;
    if (!tripoEmail || !tripoPassword) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '请在「AI模型管理」→「3D模型生成」中填写 Tripo 邮箱和密码'));
    }
    const scriptPath = path.resolve(__dirname, '../../scripts/tripo-automation.js');
    if (!fs.existsSync(scriptPath)) {
      return res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, 'Tripo 自动化脚本不存在，请检查 scripts/tripo-automation.js'));
    }
    const { validateStateTransition } = require('../../utils/order-state-machine');
    if (validateStateTransition(order.status, 5).valid) {
      await pool.execute('UPDATE orders SET status = 5, updated_at = NOW() WHERE order_no = ?', [orderNo]);
    }
    res.status(202).json({
      success: true,
      message: '任务已提交，正在后台生成（约 5 分钟）。订单已标记为「处理中」，可关闭此页面，完成后刷新查看',
      async: true
    });
    setImmediate(() => runTripoGenerateJob(orderNo, order, asset).catch(e => {
      Logger.error('Tripo background job error', { orderNo, error: e.message, stack: e.stack });
    }));
  } catch (error) {
    Logger.error('Tripo generate error', { orderNo, error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, error.message || 'Tripo 自动生成失败'));
  }
});

// 混元自动生成 3D 模型（单图订单）
router.post('/orders/:orderNo/hunyuan-generate', requireAuth, requireAdmin, async (req, res) => {
  const orderNo = req.params.orderNo;
  try {
    const pool = getPool();
    const [orderRows] = await pool.execute(
      'SELECT o.id, o.order_no, o.product_type, o.status, o.remark, o.result_asset_id, o.user_id, u.phone as user_phone FROM orders o LEFT JOIN users u ON o.user_id = u.id WHERE o.order_no = ?',
      [orderNo]
    );
    if (!orderRows || orderRows.length === 0) {
      return res.status(404).json(createError(ERROR_CODES.NOT_FOUND, '订单不存在'));
    }
    const order = orderRows[0];
    if (order.product_type !== 'single_image_model') {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '仅支持单图生成模型订单'));
    }
    if (order.status !== 1) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '订单状态不是待处理'));
    }
    if (order.result_asset_id) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '订单已有处理结果'));
    }
    let remark = {};
    try {
      remark = typeof order.remark === 'string' ? JSON.parse(order.remark || '{}') : (order.remark || {});
    } catch (e) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '订单备注解析失败'));
    }
    const assetId = remark.assetId;
    if (!assetId) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '订单缺少源资产ID'));
    }
    const asset = await getAssetById(assetId);
    if (!asset || !asset.oss_key) {
      return res.status(404).json(createError(ERROR_CODES.NOT_FOUND, '源资产不存在或无法访问'));
    }
    if (!storageService.isMinioEnabled()) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '混元自动生成需要启用 MinIO'));
    }
    let tripoCfg = null;
    try {
      const { getTripoConfig } = require('../../models/tripo-config');
      tripoCfg = await getTripoConfig();
    } catch (e) {
      Logger.warn('getTripoConfig failed', { error: e.message });
    }
    if (!(tripoCfg && tripoCfg.hunyuanEnabled)) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '请在「AI模型管理」→「3D模型生成」中勾选「启用混元自动生成」'));
    }
    const hasConfigKeys = tripoCfg && tripoCfg.hunyuanSecretId && tripoCfg.hunyuanSecretKey;
    const hasEnvKeys = process.env.TENCENT_SECRET_ID && process.env.TENCENT_SECRET_KEY;
    if (!hasConfigKeys && !hasEnvKeys) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '请配置混元 3D API 密钥：在「3D模型生成」→「混元 3D 配置」中填写 SecretId、SecretKey，或在 .env.local 中配置 TENCENT_SECRET_ID、TENCENT_SECRET_KEY'));
    }
    const { validateStateTransition } = require('../../utils/order-state-machine');
    if (validateStateTransition(order.status, 5).valid) {
      await pool.execute('UPDATE orders SET status = 5, updated_at = NOW() WHERE order_no = ?', [orderNo]);
    }
    res.status(202).json({
      success: true,
      message: '任务已提交，正在后台生成（约 1–3 分钟）。订单已标记为「处理中」，可关闭此页面，完成后刷新查看',
      async: true
    });
    const credentials = hasConfigKeys ? { secretId: tripoCfg.hunyuanSecretId, secretKey: tripoCfg.hunyuanSecretKey } : {};
    setImmediate(() => runHunyuanGenerateJob(orderNo, order, asset, credentials).catch(e => {
      Logger.error('Hunyuan background job error', { orderNo, error: e.message, stack: e.stack });
    }));
  } catch (error) {
    Logger.error('Hunyuan generate error', { orderNo, error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, error.message || '混元自动生成失败'));
  }
});

// 标记订单源素材已下载
router.post('/orders/:orderNo/mark-downloaded', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { orderNo } = req.params;
    const pool = getPool();
    await pool.execute(
      'UPDATE orders SET source_downloaded_at = ? WHERE order_no = ?',
      [new Date(), orderNo]
    );
    Logger.operation('MARK_ORDER_DOWNLOADED', req.user.id, { orderNo });
    res.json({ success: true, message: '已标记为已下载' });
  } catch (error) {
    Logger.error('Mark order downloaded error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '标记失败'));
  }
});

// 导出订单列表（Excel/CSV）
router.get('/orders/export', requireAuth, requireAdmin, async (req, res) => {
  try {
    const format = req.query.format || 'excel';
    const fields = req.query.fields ? req.query.fields.split(',') : null;
    const pool = getPool();
    const conditions = [];
    const params = [];
    if (req.query.status !== undefined && req.query.status !== null && req.query.status !== '') {
      conditions.push('o.status = ?');
      params.push(parseInt(req.query.status, 10));
    }
    if (req.query.orderType !== undefined && req.query.orderType !== null && req.query.orderType !== '') {
      conditions.push('o.order_type = ?');
      params.push(parseInt(req.query.orderType, 10));
    }
    if (req.query.keyword) {
      conditions.push('(o.order_no LIKE ? OR o.product_name LIKE ? OR u.phone LIKE ? OR u.nickname LIKE ?)');
      const keywordPattern = `%${req.query.keyword}%`;
      params.push(keywordPattern, keywordPattern, keywordPattern, keywordPattern);
    }
    if (req.query.userId) {
      conditions.push('o.user_id = ?');
      params.push(parseInt(req.query.userId, 10));
    }
    if (req.query.startDate) {
      conditions.push('o.created_at >= ?');
      params.push(`${req.query.startDate} 00:00:00`);
    }
    if (req.query.endDate) {
      conditions.push('o.created_at <= ?');
      params.push(`${req.query.endDate} 23:59:59`);
    }
    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const [orders] = await pool.execute(
      `SELECT 
        o.id, o.order_no, o.product_name, o.product_type, o.status, o.order_type,
        o.points_cost, o.payment_method, o.transaction_id,
        o.created_at, o.paid_at, o.completed_at, o.cancelled_at,
        o.booking_time, o.remark, o.result_asset_id,
        u.id as user_id, u.phone as user_phone, u.nickname as user_nickname,
        c.name as city_name, p.name as province_name,
        ot.name as outlet_name
      FROM orders o
      LEFT JOIN users u ON o.user_id = u.id
      LEFT JOIN cities c ON u.city_id = c.id
      LEFT JOIN provinces p ON c.province_id = p.id
      LEFT JOIN outlets ot ON u.outlet_id = ot.id
      ${whereClause}
      ORDER BY o.created_at DESC`,
      params
    );
    const allFields = {
      order_no: '订单号',
      product_name: '产品名称',
      product_type: '产品类型',
      status: '订单状态',
      order_type: '订单类型',
      points_cost: '积分消耗',
      payment_method: '支付方式',
      transaction_id: '交易ID',
      user_phone: '用户手机号',
      user_nickname: '用户昵称',
      province_name: '省份',
      city_name: '城市',
      outlet_name: '网点',
      booking_time: '预约时间',
      created_at: '创建时间',
      paid_at: '支付时间',
      completed_at: '完成时间',
      cancelled_at: '取消时间',
      remark: '备注'
    };
    const exportFields = fields && fields.length > 0
      ? fields.filter(f => allFields[f])
      : Object.keys(allFields);
    const statusMap = { 0: '待支付', 1: '已支付', 2: '已完成', 3: '已取消', 4: '已退款' };
    const orderTypeMap = { 1: '会员购买', 2: '积分充值', 3: '服务购买' };
    const exportData = orders.map(order => {
      const row = {};
      exportFields.forEach(field => {
        let value = order[field];
        if (field === 'status') value = statusMap[value] || '未知';
        else if (field === 'order_type') value = orderTypeMap[value] || '未知';
        else if (field === 'points_cost') value = value || 0;
        else if (['created_at', 'paid_at', 'completed_at', 'cancelled_at', 'booking_time'].includes(field)) {
          value = value ? new Date(value).toLocaleString('zh-CN') : '';
        }
        row[allFields[field]] = value || '';
      });
      return row;
    });
    if (format === 'csv') {
      const headers = exportFields.map(f => allFields[f]);
      const csvRows = [
        headers.join(','),
        ...exportData.map(row =>
          headers.map(h => {
            const val = row[h] || '';
            if (val.toString().includes(',') || val.toString().includes('"') || val.toString().includes('\n')) {
              return `"${val.toString().replace(/"/g, '""')}"`;
            }
            return val;
          }).join(',')
        )
      ];
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="订单列表_${new Date().toISOString().split('T')[0]}.csv"`);
      res.send('\ufeff' + csvRows.join('\n'));
    } else {
      const worksheet = XLSX.utils.json_to_sheet(exportData);
      const workbook = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(workbook, worksheet, '订单列表');
      worksheet['!cols'] = exportFields.map(() => ({ wch: 18 }));
      const excelBuffer = XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' });
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.setHeader('Content-Disposition', `attachment; filename="订单列表_${new Date().toISOString().split('T')[0]}.xlsx"`);
      res.send(excelBuffer);
    }
    Logger.operation('ADMIN_EXPORT_ORDERS', req.user.id, { format, fields: exportFields, count: exportData.length });
  } catch (error) {
    Logger.error('Admin export orders error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '导出订单列表失败'));
  }
});

// 获取订单列表（管理员）
router.get('/orders', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { status, orderType, keyword, page = 1, pageSize = 20, startDate, endDate } = req.query;
    const pool = getPool();
    const conditions = [];
    const params = [];
    if (status !== undefined && status !== null && status !== '') {
      conditions.push('o.status = ?');
      params.push(parseInt(status, 10));
    }
    if (orderType !== undefined && orderType !== null && orderType !== '') {
      conditions.push('o.order_type = ?');
      params.push(parseInt(orderType, 10));
    }
    if (keyword) {
      conditions.push('(o.order_no LIKE ? OR o.product_name LIKE ? OR u.phone LIKE ? OR u.nickname LIKE ?)');
      const keywordPattern = `%${keyword}%`;
      params.push(keywordPattern, keywordPattern, keywordPattern, keywordPattern);
    }
    if (req.query.userId) {
      conditions.push('o.user_id = ?');
      params.push(parseInt(req.query.userId, 10));
    }
    if (startDate) {
      conditions.push('o.created_at >= ?');
      params.push(`${startDate} 00:00:00`);
    }
    if (endDate) {
      conditions.push('o.created_at <= ?');
      params.push(`${endDate} 23:59:59`);
    }
    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const [countRows] = await pool.execute(
      `SELECT COUNT(*) as total FROM orders o LEFT JOIN users u ON o.user_id = u.id ${whereClause}`,
      params
    );
    const total = countRows[0].total;
    const pageNum = Math.max(1, parseInt(page, 10) || 1);
    const pageSizeNum = Math.max(1, Math.min(100, parseInt(pageSize, 10) || 20));
    const offset = (pageNum - 1) * pageSizeNum;
    const [rows] = await pool.execute(
      `SELECT o.*, u.phone as user_phone, u.nickname as user_nickname, o.source_downloaded_at as source_downloaded_at
       FROM orders o LEFT JOIN users u ON o.user_id = u.id ${whereClause}
       ORDER BY o.created_at DESC LIMIT ${pageSizeNum} OFFSET ${offset}`,
      params
    );
    let stats = null;
    try {
      const [statRows] = await pool.execute(
        `SELECT
          COUNT(*) as total,
          SUM(CASE WHEN DATE(o.created_at) = CURDATE() THEN 1 ELSE 0 END) as todayCount,
          SUM(CASE WHEN DATE(o.created_at) = CURDATE() AND o.status IN (1,2) THEN COALESCE(o.points_deduction, o.points_cost, 0) ELSE 0 END) as todayPoints,
          SUM(CASE WHEN o.status IN (0,1) THEN 1 ELSE 0 END) as pendingCount
         FROM orders o LEFT JOIN users u ON o.user_id = u.id ${whereClause}`,
        params
      );
      const r = statRows[0];
      stats = {
        total: r.total != null ? Number(r.total) : total,
        todayCount: r.todayCount != null ? Number(r.todayCount) : 0,
        todayPoints: r.todayPoints != null ? Number(r.todayPoints) : 0,
        pendingCount: r.pendingCount != null ? Number(r.pendingCount) : 0
      };
    } catch (e) {
      // ignore stats failure
    }
    Logger.operation('ADMIN_GET_ORDERS', req.user.id, { status, orderType, keyword, startDate, endDate, page: pageNum, pageSize: pageSizeNum, resultCount: rows.length });
    res.json({
      success: true,
      orders: rows,
      total,
      page: pageNum,
      pageSize: pageSizeNum,
      totalPages: Math.ceil(total / pageSizeNum),
      stats
    });
  } catch (error) {
    Logger.error('Admin get orders error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '获取订单列表失败'));
  }
});

module.exports = router;
