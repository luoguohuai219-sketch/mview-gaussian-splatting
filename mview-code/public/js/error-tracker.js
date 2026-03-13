/**
 * 前端错误自动收集模块
 * 自动捕获和上报JavaScript错误、Promise rejection和API错误
 */

// 错误队列
let errorQueue = [];
const MAX_QUEUE_SIZE = 50;
const BATCH_SIZE = 10;
let isSubmitting = false;

// 生成会话ID（每个页面加载时生成一次）
let sessionId = null;
function getSessionId() {
    if (!sessionId) {
        sessionId = 'session_' + Date.now() + '_' + Math.random().toString(36).substr(2, 9);
    }
    return sessionId;
}

// 获取用户ID
function getUserId() {
    try {
        if (typeof getUserInfo === 'function') {
            const userInfo = getUserInfo();
            return userInfo ? userInfo.id : null;
        }
        return null;
    } catch (e) {
        return null;
    }
}

// 获取设备信息
function getDeviceInfo() {
    return {
        userAgent: navigator.userAgent,
        platform: navigator.platform,
        language: navigator.language,
        screenWidth: window.screen.width,
        screenHeight: window.screen.height,
        windowWidth: window.innerWidth,
        windowHeight: window.innerHeight,
        url: window.location.href,
        referrer: document.referrer || ''
    };
}

/**
 * 追踪错误
 */
function trackError(errorInfo) {
    // 忽略某些已知的错误（如第三方脚本错误）
    if (shouldIgnoreError(errorInfo)) {
        return;
    }

    const errorData = {
        ...errorInfo,
        timestamp: new Date().toISOString(),
        userId: getUserId(),
        sessionId: getSessionId(),
        deviceInfo: getDeviceInfo()
    };
    
    // 添加到队列
    errorQueue.push(errorData);
    
    // 限制队列大小
    if (errorQueue.length > MAX_QUEUE_SIZE) {
        errorQueue.shift();
    }
    
    // 批量上报
    if (errorQueue.length >= BATCH_SIZE && !isSubmitting) {
        submitErrors();
    }
    
    // 显示用户友好的错误提示（仅对代码错误，不包含资源加载失败）
    if ((errorInfo.type === 'javascript_error' || errorInfo.type === 'promise_rejection') &&
        errorInfo.type !== 'resource_load_error') {
        setTimeout(() => {
            if (typeof showToast === 'function') {
                showToast('系统出现错误，已自动记录', 'error', '错误提示');
            }
        }, 100);
    }
    
    // 开发环境下在控制台输出
    // 注意：浏览器中没有 process.env，使用 hostname 判断
    if (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1') {
        console.error('🔴 [Error Tracker]', errorData);
    }
}

/**
 * 判断是否应该忽略错误
 */
function shouldIgnoreError(errorInfo) {
    // 忽略来自浏览器扩展的错误
    if (errorInfo.filename && (
        errorInfo.filename.includes('chrome-extension://') ||
        errorInfo.filename.includes('moz-extension://') ||
        errorInfo.filename.includes('safari-extension://')
    )) {
        return true;
    }
    
    // 忽略某些第三方库的已知错误
    if (errorInfo.message && (
        errorInfo.message.includes('Script error') ||
        errorInfo.message.includes('Non-Error promise rejection')
    )) {
        return true;
    }
    
    // 忽略 QR 码库的已知错误（外部库，不影响核心功能）
    if (errorInfo.filename && errorInfo.filename.includes('qrcode.min.js')) {
        // QR 码库的错误通常是版本兼容性问题，不影响核心功能
        // 可以选择记录但不显示，或者完全忽略
        return true;  // 完全忽略，减少控制台噪音
    }
    
    // 忽略 MinIO/静态资源的加载失败（resource_load_error 会设置 message，故单独判断）
    if (errorInfo.type === 'resource_load_error' && errorInfo.filename && (
        errorInfo.filename.indexOf('localhost:9000') !== -1 ||
        errorInfo.filename.indexOf('3d-album-files') !== -1 ||
        errorInfo.filename.indexOf('/avatars/') !== -1
    )) {
        return true;
    }
    
    // 忽略「仅页面 origin、无行列信息」的资源加载失败（浏览器常把 document URL 当 filename，无法定位具体资源，易刷屏）
    if (errorInfo.type === 'resource_load_error' && errorInfo.lineno === undefined && errorInfo.colno === undefined) {
        const u = (errorInfo.filename || '').trim();
        const origin = typeof window !== 'undefined' && window.location ? window.location.origin : '';
        if (origin && (u === origin || u === origin + '/')) {
            return true;
        }
    }
    
    // 忽略没有详细信息的脚本错误（message、lineno、colno 都是 undefined）
    // 多为跨域或资源加载失败（如图片/脚本 404、CORS），难以追踪且易造成干扰
    if (!errorInfo.message && errorInfo.lineno === undefined && errorInfo.colno === undefined) {
        // 来自 MinIO/静态资源的加载失败，不弹 toast、不重复上报
        if (errorInfo.filename && (
            errorInfo.filename.indexOf('localhost:9000') !== -1 ||
            errorInfo.filename.indexOf('3d-album-files') !== -1
        )) {
            return true;
        }
        return false;  // 其他不完整错误仍记录
    }
    
    return false;
}

/**
 * 追踪API错误
 */
function trackApiError(errorInfo) {
    trackError({
        type: 'api_error',
        ...errorInfo
    });
}

/**
 * 提交错误到服务器
 */
async function submitErrors() {
    if (isSubmitting || errorQueue.length === 0) {
        return;
    }
    
    isSubmitting = true;
    const errorsToSubmit = errorQueue.splice(0, BATCH_SIZE);
    
    try {
        const token = typeof getToken === 'function' ? getToken() : null;
        const response = await fetch('/api/errors', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                ...(token ? { 'Authorization': `Bearer ${token}` } : {})
            },
            body: JSON.stringify({ errors: errorsToSubmit })
        });
        
        if (!response.ok) {
            throw new Error(`HTTP ${response.status}`);
        }
        
        // 提交成功，继续处理队列中的错误
        if (errorQueue.length >= BATCH_SIZE) {
            setTimeout(submitErrors, 1000);
        }
    } catch (error) {
        // 提交失败，重新加入队列（限制重试次数）
        errorsToSubmit.forEach(err => {
            if (!err.retryCount) err.retryCount = 0;
            if (err.retryCount < 3) {
                err.retryCount++;
                errorQueue.unshift(err);
            }
        });
        
        console.error('Failed to submit errors:', error);
        
        // 延迟重试
        setTimeout(() => {
            if (errorQueue.length > 0 && !isSubmitting) {
                isSubmitting = false;
                submitErrors();
            } else {
                isSubmitting = false;
            }
        }, 5000);
    } finally {
        if (errorQueue.length < BATCH_SIZE) {
            isSubmitting = false;
        }
    }
}

/**
 * 监听全局JavaScript错误
 */
window.addEventListener('error', (event) => {
    const filename = event.filename || event.target?.src || event.target?.href || 'unknown';
    const hasNoDetail = event.message == null && event.lineno == null && event.colno == null;
    // 资源加载失败（如图片/脚本 404、跨域）通常无 message/lineno/colno，标记类型便于过滤
    const type = hasNoDetail && filename !== 'unknown' ? 'resource_load_error' : 'javascript_error';
    trackError({
        type: type,
        message: event.message ?? (hasNoDetail ? '资源加载失败' : undefined),
        filename: filename,
        resourceUrl: (event.target && (event.target.src || event.target.href)) || undefined,
        lineno: event.lineno,
        colno: event.colno,
        stack: event.error?.stack,
        errorName: event.error?.name,
        errorMessage: event.error?.message
    });
}, true); // 使用捕获阶段，确保能捕获所有错误

/**
 * 监听Promise rejection错误
 */
window.addEventListener('unhandledrejection', (event) => {
    trackError({
        type: 'promise_rejection',
        message: event.reason?.message || String(event.reason),
        stack: event.reason?.stack,
        errorName: event.reason?.name,
        reason: String(event.reason)
    });
});

/**
 * 页面卸载时提交剩余错误
 */
window.addEventListener('beforeunload', () => {
    if (errorQueue.length > 0 && navigator.sendBeacon) {
        try {
            const token = typeof getToken === 'function' ? getToken() : null;
            const data = JSON.stringify({ errors: errorQueue });
            const blob = new Blob([data], { type: 'application/json' });
            // sendBeacon 不支持自定义 headers，所以无法发送 token
            // 但错误上报API应该允许匿名上报（用于未登录用户的错误）
            navigator.sendBeacon('/api/errors', blob);
        } catch (e) {
            console.error('Failed to send errors via beacon:', e);
        }
    }
});

// 定期提交错误（每30秒）
setInterval(() => {
    if (errorQueue.length > 0 && !isSubmitting) {
        submitErrors();
    }
}, 30000);

// 导出函数供其他模块使用
if (typeof window !== 'undefined') {
    window.trackError = trackError;
    window.trackApiError = trackApiError;
}

console.log('✅ [Error Tracker] 前端错误自动收集已启用');
