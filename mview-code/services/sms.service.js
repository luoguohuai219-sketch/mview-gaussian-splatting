/**
 * 短信服务（验证码发送）
 * 本地开发模式：使用固定验证码，不发送真实短信
 * 生产模式：集成阿里云短信服务或腾讯云短信服务
 */

const Logger = require('../utils/logger');

const AUTH_MODE = process.env.AUTH_MODE || 'local';
const SMS_PROVIDER = process.env.SMS_PROVIDER || 'aliyun'; // aliyun | tencent

/**
 * 发送验证码
 * @param {String} phone - 手机号
 * @returns {String} 验证码
 */
async function sendCode(phone) {
  // 生成6位随机验证码
  const code = Math.floor(100000 + Math.random() * 900000).toString();
  
  if (AUTH_MODE === 'local') {
    // 本地开发模式：固定验证码，不发送真实短信
    const fixedCode = '123456';
    Logger.info('SMS Code (Local Mode)', { phone, code: fixedCode });
    return fixedCode;
  }
  
  // 生产模式：发送真实短信
  try {
    if (SMS_PROVIDER === 'aliyun') {
      await sendAliyunSMS(phone, code);
    } else if (SMS_PROVIDER === 'tencent') {
      await sendTencentSMS(phone, code);
    } else {
      throw new Error(`不支持的短信服务商: ${SMS_PROVIDER}`);
    }
    
    Logger.info('SMS Code Sent', { phone, provider: SMS_PROVIDER });
    return code;
  } catch (error) {
    Logger.error('Send SMS Error', { phone, provider: SMS_PROVIDER, error: error.message });
    throw error;
  }
}

/**
 * 发送阿里云短信
 * @param {String} phone - 手机号
 * @param {String} code - 验证码
 */
async function sendAliyunSMS(phone, code) {
  const accessKeyId = process.env.ALIYUN_SMS_ACCESS_KEY_ID;
  const accessKeySecret = process.env.ALIYUN_SMS_ACCESS_KEY_SECRET;
  const signName = process.env.ALIYUN_SMS_SIGN_NAME || '3D模型分享空间';
  const templateCode = process.env.ALIYUN_SMS_TEMPLATE_CODE;
  
  if (!accessKeyId || !accessKeySecret) {
    throw new Error('阿里云短信配置不完整：缺少 ACCESS_KEY_ID 或 ACCESS_KEY_SECRET');
  }
  
  if (!templateCode) {
    throw new Error('阿里云短信配置不完整：缺少 TEMPLATE_CODE');
  }
  
  // 尝试使用 @alicloud/dysmsapi20170525 SDK
  try {
    const Dysmsapi20170525 = require('@alicloud/dysmsapi20170525').default;
    const OpenApi = require('@alicloud/openapi-client').default;
    const Util = require('@alicloud/tea-util').default;
    
    const config = new OpenApi.Config({
      accessKeyId: accessKeyId,
      accessKeySecret: accessKeySecret,
    });
    config.endpoint = 'dysmsapi.aliyuncs.com';
    
    const client = new Dysmsapi20170525(config);
    const sendSmsRequest = new Dysmsapi20170525.models.SendSmsRequest({
      phoneNumbers: phone,
      signName: signName,
      templateCode: templateCode,
      templateParam: JSON.stringify({ code: code }),
    });
    
    const runtime = new Util.RuntimeOptions({});
    const response = await client.sendSmsWithOptions(sendSmsRequest, runtime);
    
    if (response.body.code !== 'OK') {
      throw new Error(`阿里云短信发送失败: ${response.body.message || response.body.code}`);
    }
    
    Logger.info('Aliyun SMS Sent', { phone, requestId: response.body.requestId });
  } catch (error) {
    // 如果SDK未安装，使用HTTP API方式
    if (error.code === 'MODULE_NOT_FOUND' || error.message.includes('Cannot find module')) {
      Logger.warn('Aliyun SMS SDK not found, using HTTP API', { error: error.message });
      await sendAliyunSMSViaHTTP(phone, code, accessKeyId, accessKeySecret, signName, templateCode);
    } else {
      throw error;
    }
  }
}

/**
 * 使用HTTP API发送阿里云短信（兼容方案）
 */
async function sendAliyunSMSViaHTTP(phone, code, accessKeyId, accessKeySecret, signName, templateCode) {
  const crypto = require('crypto');
  const https = require('https');
  const querystring = require('querystring');
  
  const params = {
    PhoneNumbers: phone,
    SignName: signName,
    TemplateCode: templateCode,
    TemplateParam: JSON.stringify({ code: code }),
    AccessKeyId: accessKeyId,
    Format: 'JSON',
    SignatureMethod: 'HMAC-SHA1',
    SignatureVersion: '1.0',
    SignatureNonce: Math.random().toString(),
    Timestamp: new Date().toISOString().replace(/[:\-]|\.\d{3}/g, ''),
    Version: '2017-05-25',
    Action: 'SendSms',
  };
  
  // 生成签名
  const sortedParams = Object.keys(params).sort().map(key => {
    return `${encodeURIComponent(key)}=${encodeURIComponent(params[key])}`;
  }).join('&');
  
  const stringToSign = `POST&${encodeURIComponent('/')}&${encodeURIComponent(sortedParams)}`;
  const signature = crypto.createHmac('sha1', `${accessKeySecret}&`).update(stringToSign).digest('base64');
  params.Signature = signature;
  
  const postData = querystring.stringify(params);
  
  return new Promise((resolve, reject) => {
    const options = {
      hostname: 'dysmsapi.aliyuncs.com',
      path: '/',
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'Content-Length': Buffer.byteLength(postData),
      },
    };
    
    const req = https.request(options, (res) => {
      let data = '';
      res.on('data', (chunk) => { data += chunk; });
      res.on('end', () => {
        try {
          const result = JSON.parse(data);
          if (result.Code === 'OK') {
            resolve(result);
          } else {
            reject(new Error(`阿里云短信发送失败: ${result.Message || result.Code}`));
          }
        } catch (e) {
          reject(new Error(`解析响应失败: ${e.message}`));
        }
      });
    });
    
    req.on('error', reject);
    req.write(postData);
    req.end();
  });
}

/**
 * 发送腾讯云短信
 * @param {String} phone - 手机号
 * @param {String} code - 验证码
 */
async function sendTencentSMS(phone, code) {
  const secretId = process.env.TENCENT_SMS_SECRET_ID;
  const secretKey = process.env.TENCENT_SMS_SECRET_KEY;
  const sdkAppId = process.env.TENCENT_SMS_SDK_APP_ID;
  const signName = process.env.TENCENT_SMS_SIGN_NAME || '3D模型分享空间';
  const templateId = process.env.TENCENT_SMS_TEMPLATE_ID;
  
  if (!secretId || !secretKey || !sdkAppId || !templateId) {
    throw new Error('腾讯云短信配置不完整：缺少必要的配置项');
  }
  
  // 使用腾讯云SDK（如果已安装）
  try {
    const tencentcloud = require('tencentcloud-sdk-nodejs');
    const SmsClient = tencentcloud.sms.v20210111.Client;
    
    const client = new SmsClient({
      credential: {
        secretId: secretId,
        secretKey: secretKey,
      },
      region: 'ap-guangzhou',
    });
    
    const params = {
      PhoneNumberSet: [`+86${phone}`],
      SmsSdkAppId: sdkAppId,
      SignName: signName,
      TemplateId: templateId,
      TemplateParamSet: [code],
    };
    
    const response = await client.SendSms(params);
    
    if (response.SendStatusSet && response.SendStatusSet[0] && response.SendStatusSet[0].Code === 'Ok') {
      Logger.info('Tencent SMS Sent', { phone, requestId: response.RequestId });
    } else {
      const errorMsg = response.SendStatusSet?.[0]?.Message || '未知错误';
      throw new Error(`腾讯云短信发送失败: ${errorMsg}`);
    }
  } catch (error) {
    if (error.code === 'MODULE_NOT_FOUND' || error.message.includes('Cannot find module')) {
      Logger.warn('Tencent SMS SDK not found, please install tencentcloud-sdk-nodejs', { error: error.message });
      throw new Error('腾讯云短信SDK未安装，请运行: npm install tencentcloud-sdk-nodejs');
    } else {
      throw error;
    }
  }
}

module.exports = {
  sendCode
};


