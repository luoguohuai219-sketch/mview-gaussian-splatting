/**
 * 腾讯混元生3D 服务（专业版）
 * 调用 SubmitHunyuanTo3DProJob / QueryHunyuanTo3DProJob 实现图片转 3D
 * 参考：https://cloud.tencent.com/document/product/1284/75540
 * 使用 TC3-HMAC-SHA256 签名调用 API
 */
const crypto = require('crypto');
const https = require('https');
const Logger = require('../utils/logger');

const AI3D_HOST = 'ai3d.tencentcloudapi.com';
const AI3D_SERVICE = 'ai3d';
const AI3D_VERSION = '2025-05-13';

function sign(key, msg) {
  return crypto.createHmac('sha256', key).update(msg).digest();
}

function getSignatureKey(secretKey, date, service) {
  const kDate = sign(Buffer.from('TC3' + secretKey, 'utf8'), date);
  const kService = sign(kDate, service);
  const kSigning = sign(kService, 'tc3_request');
  return kSigning;
}

/**
 * @param {string} action - API Action
 * @param {object} payload - 请求体
 * @param {{ secretId?: string, secretKey?: string }} [credentials] - 可选，不传则用 process.env
 */
async function tc3Request(action, payload, credentials = {}) {
  const secretId = credentials.secretId || process.env.TENCENT_SECRET_ID;
  const secretKey = credentials.secretKey || process.env.TENCENT_SECRET_KEY;
  if (!secretId || !secretKey) {
    return { success: false, error: '请配置混元 3D API 密钥：在管理后台「3D模型生成」→「混元 3D 配置」中填写 SecretId、SecretKey，或在 .env.local 中配置 TENCENT_SECRET_ID、TENCENT_SECRET_KEY' };
  }
  const region = process.env.TENCENT_REGION || 'ap-guangzhou';
  const timestamp = Math.floor(Date.now() / 1000);
  const date = new Date(timestamp * 1000).toISOString().slice(0, 10);

  const body = JSON.stringify(payload);
  const bodyHash = crypto.createHash('sha256').update(body).digest('hex');
  const httpRequestMethod = 'POST';
  const canonicalUri = '/';
  const canonicalQueryString = '';
  const canonicalHeaders = `content-type:application/json; charset=utf-8\nhost:${AI3D_HOST}\nx-tc-action:${action}\nx-tc-region:${region}\nx-tc-timestamp:${timestamp}\nx-tc-version:${AI3D_VERSION}\n`;
  const signedHeaders = 'content-type;host;x-tc-action;x-tc-region;x-tc-timestamp;x-tc-version';
  const hashedRequestPayload = bodyHash;
  const canonicalRequest = `${httpRequestMethod}\n${canonicalUri}\n${canonicalQueryString}\n${canonicalHeaders}\n${signedHeaders}\n${hashedRequestPayload}`;
  const algorithm = 'TC3-HMAC-SHA256';
  const credentialScope = `${date}/${AI3D_SERVICE}/tc3_request`;
  const hashedCanonicalRequest = crypto.createHash('sha256').update(canonicalRequest).digest('hex');
  const stringToSign = `${algorithm}\n${timestamp}\n${credentialScope}\n${hashedCanonicalRequest}`;
  const signingKey = getSignatureKey(secretKey, date, AI3D_SERVICE);
  const signature = crypto.createHmac('sha256', signingKey).update(stringToSign).digest('hex');
  const authorization = `${algorithm} Credential=${secretId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;

  const opts = {
    hostname: AI3D_HOST,
    port: 443,
    path: '/',
    method: 'POST',
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Host': AI3D_HOST,
      'X-TC-Action': action,
      'X-TC-Region': region,
      'X-TC-Timestamp': String(timestamp),
      'X-TC-Version': AI3D_VERSION,
      'Authorization': authorization
    }
  };

  return new Promise((resolve, reject) => {
    const req = https.request(opts, (res) => {
      let data = '';
      res.on('data', (chunk) => { data += chunk; });
      res.on('end', () => {
        try {
          const j = JSON.parse(data);
          if (j.Response?.Error) {
            resolve({ success: false, error: j.Response.Error.Message || j.Response.Error.Code || 'API 错误' });
          } else {
            resolve({ success: true, data: j.Response });
          }
        } catch (e) {
          resolve({ success: false, error: '解析响应失败: ' + e.message });
        }
      });
    });
    req.on('error', (e) => {
      Logger.error('混元生3D 请求失败', { action, error: e.message });
      resolve({ success: false, error: e.message });
    });
    req.setTimeout(60000, () => {
      req.destroy();
      resolve({ success: false, error: '请求超时' });
    });
    req.write(body);
    req.end();
  });
}

/**
 * 提交混元生3D 专业版任务
 * @param {string} imageUrl - 图片 URL
 * @param {{ secretId?: string, secretKey?: string }} [credentials] - 可选，不传则用 process.env
 */
async function submitHunyuanTo3DJob(imageUrl, _resultFormat, credentials = {}) {
  const r = await tc3Request('SubmitHunyuanTo3DProJob', { ImageUrl: imageUrl }, credentials);
  if (!r.success) return r;
  const jobId = r.data?.JobId;
  if (!jobId) return { success: false, error: '未返回 JobId' };
  return { success: true, jobId };
}

/**
 * 查询混元生3D 专业版任务
 * 专业版 Status: WAIT(等待) RUN(处理中) DONE(成功) FAIL(失败)
 * 成功时 ResultFile3Ds 为 [{Url, Type}, ...]
 * @param {string} jobId
 * @param {{ secretId?: string, secretKey?: string }} [credentials] - 可选
 */
async function queryHunyuanTo3DJob(jobId, credentials = {}) {
  const r = await tc3Request('QueryHunyuanTo3DProJob', { JobId: jobId }, credentials);
  if (!r.success) return r;
  const status = r.data?.Status; // WAIT|RUN|DONE|FAIL
  const resultFile3Ds = r.data?.ResultFile3Ds || [];
  // 优先取 GLB 格式 URL，否则取第一个
  let resultUrl = null;
  if (resultFile3Ds.length) {
    const glb = resultFile3Ds.find(f => (f.Type || '').toUpperCase() === 'GLB');
    resultUrl = (glb && glb.Url) || (resultFile3Ds[0] && resultFile3Ds[0].Url) || null;
  }
  return { success: true, status, resultUrl, resultFile3Ds, raw: r.data };
}

module.exports = { submitHunyuanTo3DJob, queryHunyuanTo3DJob };
