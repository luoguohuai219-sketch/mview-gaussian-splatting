// 配置常量
const CONFIG = {
    // API 基础路径
    API_BASE_URL: '',
    
    // 文件上传限制
    MAX_FILE_SIZE: 500 * 1024 * 1024, // 500MB
    
    // 支持的文件类型
    ALLOWED_FILE_TYPES: {
        model: ['.mview', '.ply', '.obj'],
        image: ['.jpg', '.jpeg', '.png', '.webp', '.gif'],
        video: ['.mp4', '.webm', '.mov', '.m4v'],
        audio: ['.mp3', '.wav', '.ogg', '.m4a', '.aac']
    },
    
    // Toast 显示时长（毫秒）
    TOAST_DURATION: {
        success: 3000,
        error: 5000,
        warning: 3000,
        info: 3000
    },
    
    // 防抖延迟（毫秒）
    DEBOUNCE_DELAY: 300,
    
    // 分页配置
    PAGINATION: {
        defaultPageSize: 20,
        maxPageSize: 100
    },
    
    // 缓存配置
    CACHE: {
        tokenKey: 'auth_token',
        refreshTokenKey: 'refresh_token',
        userInfoKey: 'user_info'
    },
    
    // 调试配置
    DEBUG: {
        // 是否启用调试日志（可通过 localStorage 控制）
        enabled: localStorage.getItem('DEBUG_MODE') === 'true' || false,
        // 日志级别：'all', 'warn', 'error', 'none'
        level: localStorage.getItem('DEBUG_LEVEL') || 'warn'
    }
};

// 错误消息映射
const ERROR_MESSAGES = {
    '网络错误': '网络连接失败，请检查您的网络设置',
    '登录已过期': '登录已过期，请重新登录',
    '权限不足': '您没有权限执行此操作',
    '文件不存在': '文件不存在或已被删除',
    '文件已存在': '文件已存在，请先删除或重命名',
    '文件大小超出限制': '文件大小超过500MB限制，请选择较小的文件',
    '不支持的文件类型': '不支持的文件类型，请选择.mview、.ply、图片、视频或音频文件',
    '存储空间不足': '存储空间不足，请清理文件或升级会员',
    '验证码错误': '验证码错误，请重新输入',
    '验证码已过期': '验证码已过期，请重新获取',
    '请求过于频繁': '操作过于频繁，请稍后再试',
    '服务器内部错误': '服务器暂时无法处理请求，请稍后重试',
    '订单不存在': '订单不存在或已被删除',
    '订单状态不正确': '订单状态不正确，无法执行此操作',
    '积分不足': '积分不足，请先充值积分'
};

// 错误解决方案映射
const ERROR_SOLUTIONS = {
    '网络错误': '请检查网络连接，或稍后重试',
    '登录已过期': '请点击右上角头像，选择"退出登录"后重新登录',
    '权限不足': '请联系管理员获取权限',
    '文件不存在': '文件可能已被删除，请刷新页面查看最新状态',
    '文件已存在': '可以在文件列表中查找该文件，或先删除同名文件',
    '文件大小超出限制': '请选择小于500MB的文件，或使用压缩工具减小文件大小',
    '不支持的文件类型': '请选择.mview、.ply、图片（jpg/png/webp/gif）、视频（mp4/webm/mov/m4v）或音频（mp3/wav/ogg/m4a/aac）文件',
    '存储空间不足': '可以删除不需要的文件，或升级会员获得更多存储空间',
    '验证码错误': '请检查验证码是否正确，或重新获取验证码',
    '验证码已过期': '验证码有效期为5分钟，请重新获取',
    '请求过于频繁': '请等待1分钟后再试',
    '服务器内部错误': '如果问题持续存在，请联系客服',
    '订单不存在': '请刷新页面查看最新订单列表',
    '订单状态不正确': '请查看订单详情了解当前状态',
    '积分不足': '可以在会员中心充值积分'
};

// 调试日志工具函数
const debugLog = {
    log: function(...args) {
        if (CONFIG.DEBUG.enabled && (CONFIG.DEBUG.level === 'all' || CONFIG.DEBUG.level === 'log')) {
            console.log(...args);
        }
    },
    warn: function(...args) {
        if (CONFIG.DEBUG.enabled && (CONFIG.DEBUG.level === 'all' || CONFIG.DEBUG.level === 'warn' || CONFIG.DEBUG.level === 'log')) {
            console.warn(...args);
        }
    },
    error: function(...args) {
        // 错误日志始终输出
        console.error(...args);
    },
    info: function(...args) {
        if (CONFIG.DEBUG.enabled && (CONFIG.DEBUG.level === 'all' || CONFIG.DEBUG.level === 'log')) {
            console.info(...args);
        }
    }
};

// 暴露到全局作用域（供 index.html 中的函数使用）
if (typeof window !== 'undefined') {
    window.CONFIG = CONFIG;
    window.ERROR_MESSAGES = ERROR_MESSAGES;
    window.ERROR_SOLUTIONS = ERROR_SOLUTIONS;
    window.debugLog = debugLog;
    
    // 提供快捷方式启用/禁用调试
    window.enableDebug = function(level = 'all') {
        localStorage.setItem('DEBUG_MODE', 'true');
        localStorage.setItem('DEBUG_LEVEL', level);
        CONFIG.DEBUG.enabled = true;
        CONFIG.DEBUG.level = level;
        console.log('✅ 调试模式已启用，级别:', level);
    };
    
    window.disableDebug = function() {
        localStorage.setItem('DEBUG_MODE', 'false');
        CONFIG.DEBUG.enabled = false;
        console.log('✅ 调试模式已禁用');
    };
}

// 导出配置（如果使用 ES6 Modules）
if (typeof module !== 'undefined' && module.exports) {
    module.exports = { CONFIG, ERROR_MESSAGES, ERROR_SOLUTIONS, debugLog };
}

