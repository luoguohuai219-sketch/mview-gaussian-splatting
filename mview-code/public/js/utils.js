// 工具函数模块

/**
 * 显示 Toast 提示消息
 * @param {string} message - 消息内容
 * @param {string} type - 消息类型：'success' | 'error' | 'warning' | 'info'
 * @param {string} title - 消息标题（可选）
 */
function showToast(message, type = 'info', title = '') {
    const toast = document.createElement('div');
    toast.className = `toast toast-${type}`;
    
    const colors = {
        success: '#4caf50',
        error: '#f44336',
        warning: '#ff9800',
        info: '#2196f3'
    };
    
    toast.style.cssText = `
        position: fixed;
        top: 20px;
        right: 20px;
        background: ${colors[type] || colors.info};
        color: white;
        padding: 16px 24px;
        border-radius: 8px;
        box-shadow: 0 4px 12px rgba(0,0,0,0.15);
        z-index: 10000;
        max-width: 400px;
        animation: slideInRight 0.3s ease-out;
        font-size: 14px;
        line-height: 1.5;
    `;
    
    if (title) {
        toast.innerHTML = `<div style="font-weight: 600; margin-bottom: 4px;">${title}</div><div>${message}</div>`;
    } else {
        toast.textContent = message;
    }
    
    document.body.appendChild(toast);
    
    // 添加动画样式（如果还没有）
    if (!document.getElementById('toast-animations')) {
        const style = document.createElement('style');
        style.id = 'toast-animations';
        style.textContent = `
            @keyframes slideInRight {
                from { transform: translateX(100%); opacity: 0; }
                to { transform: translateX(0); opacity: 1; }
            }
            @keyframes slideOutRight {
                from { transform: translateX(0); opacity: 1; }
                to { transform: translateX(100%); opacity: 0; }
            }
        `;
        document.head.appendChild(style);
    }
    
    const duration = type === 'error' ? 5000 : 3000;
    setTimeout(() => {
        toast.style.animation = 'slideOutRight 0.3s ease-in';
        setTimeout(() => toast.remove(), 300);
    }, duration);
}

/**
 * 格式化文件大小
 * @param {number} bytes - 字节数
 * @returns {string} 格式化后的文件大小
 */
function formatFileSize(bytes) {
    if (bytes === 0) return '0 Bytes';
    const k = 1024;
    const sizes = ['Bytes', 'KB', 'MB', 'GB', 'TB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
}

/**
 * HTML 转义
 * @param {string} text - 要转义的文本
 * @returns {string} 转义后的文本
 */
function escapeHtml(text) {
    const div = document.createElement('div');
    div.textContent = text;
    return div.innerHTML;
}

/**
 * 收集设备信息（用于反馈系统）
 * @returns {Object} 设备信息对象
 */
function collectDeviceInfo() {
    try {
        const info = {
            userAgent: navigator.userAgent || '',
            platform: navigator.platform || '',
            language: navigator.language || '',
            languages: navigator.languages || [],
            screenWidth: screen.width || 0,
            screenHeight: screen.height || 0,
            screenColorDepth: screen.colorDepth || 0,
            timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || '',
            cookieEnabled: navigator.cookieEnabled || false,
            onLine: navigator.onLine !== undefined ? navigator.onLine : true,
            timestamp: new Date().toISOString()
        };
        
        // 尝试检测浏览器类型
        const ua = navigator.userAgent.toLowerCase();
        if (ua.includes('chrome') && !ua.includes('edg')) {
            info.browser = 'Chrome';
        } else if (ua.includes('firefox')) {
            info.browser = 'Firefox';
        } else if (ua.includes('safari') && !ua.includes('chrome')) {
            info.browser = 'Safari';
        } else if (ua.includes('edg')) {
            info.browser = 'Edge';
        } else {
            info.browser = 'Unknown';
        }
        
        // 尝试检测操作系统
        if (ua.includes('win')) {
            info.os = 'Windows';
        } else if (ua.includes('mac')) {
            info.os = 'macOS';
        } else if (ua.includes('linux')) {
            info.os = 'Linux';
        } else if (ua.includes('android')) {
            info.os = 'Android';
        } else if (ua.includes('ios') || ua.includes('iphone') || ua.includes('ipad')) {
            info.os = 'iOS';
        } else {
            info.os = 'Unknown';
        }
        
        return info;
    } catch (error) {
        console.error('收集设备信息失败:', error);
        return {
            error: error.message,
            timestamp: new Date().toISOString()
        };
    }
}

/**
 * JavaScript 字符串转义（处理空格与引号）
 * @param {string} str - 要转义的字符串
 * @returns {string} 转义后的字符串
 */
function escapeJsString(str) {
    return String(str ?? '')
        .replace(/\\/g, '\\\\')
        .replace(/'/g, "\\'")
        .replace(/"/g, '\\"')
        .replace(/\n/g, '\\n')
        .replace(/\r/g, '\\r')
        .replace(/\t/g, '\\t');
}

/**
 * 格式化日期
 * @param {Date|string|number} date - 日期对象、日期字符串或时间戳
 * @param {string} format - 格式字符串（可选）
 * @returns {string} 格式化后的日期字符串
 */
function formatDate(date, format = 'YYYY-MM-DD HH:mm:ss') {
    const d = date instanceof Date ? date : new Date(date);
    if (isNaN(d.getTime())) return '';
    
    const year = d.getFullYear();
    const month = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    const hours = String(d.getHours()).padStart(2, '0');
    const minutes = String(d.getMinutes()).padStart(2, '0');
    const seconds = String(d.getSeconds()).padStart(2, '0');
    
    return format
        .replace('YYYY', year)
        .replace('MM', month)
        .replace('DD', day)
        .replace('HH', hours)
        .replace('mm', minutes)
        .replace('ss', seconds);
}

/**
 * 防抖函数
 * @param {Function} func - 要防抖的函数
 * @param {number} delay - 延迟时间（毫秒）
 * @returns {Function} 防抖后的函数
 */
function debounce(func, delay = 300) {
    let timeoutId;
    return function (...args) {
        clearTimeout(timeoutId);
        timeoutId = setTimeout(() => func.apply(this, args), delay);
    };
}

/**
 * 节流函数
 * @param {Function} func - 要节流的函数
 * @param {number} delay - 延迟时间（毫秒）
 * @returns {Function} 节流后的函数
 */
function throttle(func, delay = 300) {
    let lastCall = 0;
    return function (...args) {
        const now = Date.now();
        if (now - lastCall >= delay) {
            lastCall = now;
            return func.apply(this, args);
        }
    };
}

/**
 * 显示友好的错误提示
 * @param {string} errorMessage - 错误消息
 * @param {string|null} errorCode - 错误代码（可选）
 */
function showFriendlyError(errorMessage, errorCode = null) {
    // 尝试匹配错误消息
    let friendlyMessage = errorMessage;
    let solution = '';
    
    // 从全局配置中获取错误消息映射（如果已加载）
    const errorMessages = window.ERROR_MESSAGES || {};
    const errorSolutions = window.ERROR_SOLUTIONS || {};
    
    for (const [key, value] of Object.entries(errorMessages)) {
        if (errorMessage.includes(key) || errorCode === key) {
            friendlyMessage = value;
            solution = errorSolutions[key] || '';
            break;
        }
    }
    
    // 显示错误提示
    if (solution) {
        showToast(`${friendlyMessage}\n\n💡 ${solution}`, 'error');
    } else {
        showToast(friendlyMessage, 'error');
    }
}

/**
 * 验证手机号格式
 * @param {string} phone - 手机号
 * @returns {boolean} 是否有效
 */
function validatePhone(phone) {
    return /^1[3-9]\d{9}$/.test(phone);
}

/**
 * 验证邮箱格式
 * @param {string} email - 邮箱
 * @returns {boolean} 是否有效
 */
function validateEmail(email) {
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

/**
 * 深拷贝对象
 * @param {*} obj - 要拷贝的对象
 * @returns {*} 拷贝后的对象
 */
function deepClone(obj) {
    if (obj === null || typeof obj !== 'object') return obj;
    if (obj instanceof Date) return new Date(obj.getTime());
    if (obj instanceof Array) return obj.map(item => deepClone(item));
    if (typeof obj === 'object') {
        const cloned = {};
        for (const key in obj) {
            if (obj.hasOwnProperty(key)) {
                cloned[key] = deepClone(obj[key]);
            }
        }
        return cloned;
    }
}

/**
 * 根据用户ID或手机号生成稳定的随机数（0-7）
 * @param {string|number} identifier - 用户ID或手机号
 * @returns {number} 0-7之间的数字
 */
function getStableRandomIndex(identifier) {
    if (!identifier) return 0;
    const str = String(identifier);
    let hash = 0;
    for (let i = 0; i < str.length; i++) {
        const char = str.charCodeAt(i);
        hash = ((hash << 5) - hash) + char;
        hash = hash & hash; // 转换为32位整数
    }
    return Math.abs(hash) % 8;
}

/**
 * 获取随机默认头像SVG（根据用户ID或手机号稳定分配）
 * @param {string|number} userId - 用户ID（可选，用于稳定分配）
 * @param {string} phone - 手机号（可选，用于稳定分配）
 * @param {number} size - 图标大小（默认18）
 * @returns {string} SVG图标的HTML字符串
 */
function getDefaultAvatarSVG(userId = null, phone = null, size = 18) {
    // 优先使用用户ID，如果没有则使用手机号，确保同一用户总是得到相同的头像
    // 将ID转换为字符串以确保一致性
    let identifier = null;
    if (userId !== null && userId !== undefined && userId !== '') {
        identifier = String(userId);
    } else if (phone !== null && phone !== undefined && phone !== '') {
        identifier = String(phone);
    }
    
    // 如果没有标识符，使用固定值0（未登录用户统一使用第一个头像）
    const index = identifier ? getStableRandomIndex(identifier) : 0;
    
    // 8种不同的用户图标SVG
    const avatars = [
        // 1. 标准用户图标
        `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="white" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"></path><circle cx="12" cy="7" r="4"></circle></svg>`,
        // 2. 带帽子的用户
        `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="white" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"></path><circle cx="12" cy="7" r="3"></circle><path d="M12 4v3M9 5h6"></path></svg>`,
        // 3. 微笑用户
        `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="white" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"></path><circle cx="12" cy="7" r="4"></circle><path d="M9 12h.01M15 12h.01"></path><path d="M12 15c-1.5 0-2.5-1-2.5-2.5"></path></svg>`,
        // 4. 长发用户
        `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="white" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"></path><circle cx="12" cy="7" r="4"></circle><path d="M8 7c0-1.5 1.5-2 4-2s4 .5 4 2"></path></svg>`,
        // 5. 短发用户
        `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="white" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"></path><circle cx="12" cy="7" r="4"></circle><path d="M10 6c0-1 1-1.5 2-1.5s2 .5 2 1.5"></path></svg>`,
        // 6. 眼镜用户
        `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="white" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"></path><circle cx="12" cy="7" r="4"></circle><circle cx="10" cy="7" r="1.5" fill="none"></circle><circle cx="14" cy="7" r="1.5" fill="none"></circle><path d="M8 7h8"></path></svg>`,
        // 7. 胡子用户
        `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="white" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"></path><circle cx="12" cy="7" r="4"></circle><path d="M10 10h4M10 12h4"></path></svg>`,
        // 8. 圆脸用户
        `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="white" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"></circle><circle cx="12" cy="7" r="3"></circle><path d="M7 18c1-2 2.5-3 5-3s4 1 5 3"></path></svg>`
    ];
    
    return avatars[index];
}

/**
 * 规范化头像URL（统一处理相对路径、绝对路径、缓存等）
 * @param {string} avatarUrl - 原始头像URL
 * @param {boolean} addTimestamp - 是否添加时间戳防止缓存（默认true）
 * @returns {string} 规范化后的头像URL
 */
function normalizeAvatarUrl(avatarUrl, addTimestamp = true) {
    if (!avatarUrl || typeof avatarUrl !== 'string') {
        return '';
    }
    
    let normalized = avatarUrl.trim();
    
    // 处理相对路径
    if (!normalized.startsWith('http://') && !normalized.startsWith('https://') && !normalized.startsWith('data:')) {
        if (normalized.startsWith('/')) {
            normalized = window.location.origin + normalized;
        } else {
            normalized = window.location.origin + '/' + normalized;
        }
    }
    
    // 添加时间戳防止缓存（如果需要）
    if (addTimestamp && normalized && !normalized.includes('t=')) {
        normalized += (normalized.includes('?') ? '&' : '?') + 't=' + Date.now();
    }
    
    return normalized;
}

/**
 * 获取默认头像HTML（包含背景和图标）
 * @param {string|number} userId - 用户ID（可选）
 * @param {string} phone - 手机号（可选）
 * @param {number} size - 图标大小（默认18）
 * @param {string} containerStyle - 容器样式（可选）
 * @returns {string} 完整的头像HTML字符串
 */
function getDefaultAvatarHTML(userId = null, phone = null, size = 18, containerStyle = '') {
    const svg = getDefaultAvatarSVG(userId, phone, size);
    const defaultStyle = 'background: linear-gradient(135deg, #667eea 0%, #764ba2 100%); display: flex; align-items: center; justify-content: center; color: white;';
    const style = containerStyle || defaultStyle;
    return `<div style="${style}">${svg}</div>`;
}

// 导出函数（如果使用 ES6 Modules）
if (typeof module !== 'undefined' && module.exports) {
    module.exports = {
        showToast,
        formatFileSize,
        escapeHtml,
        escapeJsString,
        formatDate,
        debounce,
        throttle,
        showFriendlyError,
        validatePhone,
        validateEmail,
        deepClone,
        getDefaultAvatarSVG,
        getDefaultAvatarHTML,
        getStableRandomIndex,
        normalizeAvatarUrl
    };
}

// 暴露函数到全局作用域（供 HTML onclick 事件和其他模块使用）
// 参考V2.10.18版本：所有需要在HTML中直接调用的函数都应该暴露到window对象
if (typeof window !== 'undefined') {
    window.showToast = showToast;
    window.showFriendlyError = showFriendlyError;
    window.getDefaultAvatarSVG = getDefaultAvatarSVG;
    window.getDefaultAvatarHTML = getDefaultAvatarHTML;
    window.normalizeAvatarUrl = normalizeAvatarUrl;
    
    // ========== Toast/Notification 兼容性适配层 ==========
    // 为了兼容新程序可能使用的不同 Toast/Notification API，提供多种调用方式
    
    // 1. 兼容 showNotification (常见别名)
    if (typeof window.showNotification === 'undefined') {
        window.showNotification = function(message, type = 'info', duration = null) {
            // 如果传入 duration，忽略 title 参数
            if (typeof duration === 'number') {
                // 创建自定义 toast，支持 duration
                const toast = document.createElement('div');
                toast.className = `toast toast-${type}`;
                
                const colors = {
                    success: '#4caf50',
                    error: '#f44336',
                    warning: '#ff9800',
                    info: '#2196f3'
                };
                
                toast.style.cssText = `
                    position: fixed;
                    top: 20px;
                    right: 20px;
                    background: ${colors[type] || colors.info};
                    color: white;
                    padding: 16px 24px;
                    border-radius: 8px;
                    box-shadow: 0 4px 12px rgba(0,0,0,0.15);
                    z-index: 10000;
                    max-width: 400px;
                    animation: slideInRight 0.3s ease-out;
                    font-size: 14px;
                    line-height: 1.5;
                `;
                
                toast.textContent = message;
                document.body.appendChild(toast);
                
                // 添加动画样式（如果还没有）
                if (!document.getElementById('toast-animations')) {
                    const style = document.createElement('style');
                    style.id = 'toast-animations';
                    style.textContent = `
                        @keyframes slideInRight {
                            from { transform: translateX(100%); opacity: 0; }
                            to { transform: translateX(0); opacity: 1; }
                        }
                        @keyframes slideOutRight {
                            from { transform: translateX(0); opacity: 1; }
                            to { transform: translateX(100%); opacity: 0; }
                        }
                    `;
                    document.head.appendChild(style);
                }
                
                setTimeout(() => {
                    toast.style.animation = 'slideOutRight 0.3s ease-in';
                    setTimeout(() => toast.remove(), 300);
                }, duration);
            } else {
                // 使用标准 showToast
                showToast(message, type);
            }
        };
    }
    
    // 2. 兼容 Toast 对象/类（如果新程序使用类方式）
    if (typeof window.Toast === 'undefined') {
        window.Toast = {
            success: (message, title) => showToast(message, 'success', title || ''),
            error: (message, title) => showToast(message, 'error', title || ''),
            warning: (message, title) => showToast(message, 'warning', title || ''),
            info: (message, title) => showToast(message, 'info', title || ''),
            show: (message, type = 'info', title = '') => showToast(message, type, title)
        };
    }
    
    // 3. 兼容 Notification 对象（如果新程序使用 Notification API）
    if (typeof window.NotificationAPI === 'undefined') {
        window.NotificationAPI = {
            show: (message, type = 'info', options = {}) => {
                const { title, duration } = options;
                if (duration) {
                    window.showNotification(message, type, duration);
                } else {
                    showToast(message, type, title || '');
                }
            },
            success: (message, options) => window.NotificationAPI.show(message, 'success', options),
            error: (message, options) => window.NotificationAPI.show(message, 'error', options),
            warning: (message, options) => window.NotificationAPI.show(message, 'warning', options),
            info: (message, options) => window.NotificationAPI.show(message, 'info', options)
        };
    }
}


