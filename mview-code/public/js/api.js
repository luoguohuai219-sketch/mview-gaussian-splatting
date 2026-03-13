// API 请求封装和 Token 管理模块

/**
 * 处理 Token 过期：清除所有数据并跳转到登录界面
 */
function handleTokenExpired() {
    console.warn('🔒 [安全] Token 已过期，清除所有数据并跳转到登录界面');
    
    // 1. 清除所有认证相关的 localStorage
    removeToken();
    removeUserInfo();
    
    // 清除其他可能的 token 键名（兼容性）
    localStorage.removeItem('token');
    localStorage.removeItem('refreshToken');
    localStorage.removeItem('user_info');
    localStorage.removeItem('current_admin_user');
    
    // 2. 清除所有应用状态数据
    if (typeof clearAllLocalData === 'function') {
        clearAllLocalData();
    }
    
    // 3. 清除 AppState（如果存在）
    if (typeof AppState !== 'undefined') {
        AppState.clearUser();
        AppState.resetFiles();
    }
    
    // 4. 清除全局变量（防止显示其他用户的数据）
    if (typeof allCloudFiles !== 'undefined') allCloudFiles = [];
    if (typeof allFolders !== 'undefined') allFolders = [];
    if (typeof friendShareFiles !== 'undefined') friendShareFiles = [];
    
    // 5. 清除 URL 参数（管理员查看模式等）
    const url = new URL(window.location);
    url.searchParams.delete('adminViewUserId');
    url.searchParams.delete('adminViewPhone');
    url.searchParams.delete('adminToken');
    url.searchParams.delete('includeOrderSource');
    window.history.replaceState({}, '', url);
    
    // 6. 调用全局更新UI函数（如果存在）
    if (typeof updateUserUI === 'function') {
        updateUserUI();
    }
    
    // 7. 切换到登录界面
    if (typeof toggleInitialView === 'function') {
        toggleInitialView(false);
    }
    
    // 8. 直接退回登录界面：不在首页则跳转首页（replace 避免后退回到过期状态），再显示登录框
    if (window.location.pathname !== '/' && !window.location.pathname.startsWith('/admin')) {
        window.location.replace('/');
        return;
    }
    if (window.location.pathname.startsWith('/admin')) {
        // 管理后台：跳转到管理后台登录页，由 admin 页面自己展示登录框
        window.location.replace('/admin/');
        return;
    }
    // 首页：直接弹出登录框
    if (typeof showLoginModal === 'function') {
        showLoginModal();
    }
}

// Token 管理函数
function getToken() {
    return localStorage.getItem('auth_token');
}

function setToken(token) {
    localStorage.setItem('auth_token', token);
}

function getRefreshToken() {
    return localStorage.getItem('refresh_token');
}

function setRefreshToken(token) {
    localStorage.setItem('refresh_token', token);
}

function removeToken() {
    localStorage.removeItem('auth_token');
    localStorage.removeItem('refresh_token');
}

function getUserInfo() {
    const info = localStorage.getItem('user_info');
    return info ? JSON.parse(info) : null;
}

function setUserInfo(user) {
    localStorage.setItem('user_info', JSON.stringify(user));
}

function removeUserInfo() {
    localStorage.removeItem('user_info');
}

// Token 刷新管理
let isRefreshing = false;
let refreshPromise = null;

/**
 * 刷新 Token
 * @returns {Promise<string>} 新的 access token
 */
async function refreshToken() {
    // 如果正在刷新，等待当前刷新完成
    if (isRefreshing) {
        return await refreshPromise;
    }

    const refreshTokenValue = getRefreshToken();
    if (!refreshTokenValue) {
        throw new Error('没有Refresh Token');
    }

    isRefreshing = true;
    refreshPromise = (async () => {
        try {
            const response = await fetch('/api/auth/refresh', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify({ refreshToken: refreshTokenValue })
            });

            const data = await response.json();
            if (response.ok && data.success) {
                setToken(data.accessToken || data.token);
                return data.accessToken || data.token;
            } else {
                throw new Error(data.error || 'Token刷新失败');
            }
        } finally {
            isRefreshing = false;
            refreshPromise = null;
        }
    })();

    return await refreshPromise;
}

/**
 * API 请求封装（自动附加 Token，支持自动刷新）
 * @param {string} url - 请求 URL
 * @param {object} options - 请求选项
 * @returns {Promise<Response>} 响应对象
 */
async function apiRequest(url, options = {}) {
    const token = getToken();
    const headers = {
        ...options.headers
    };
    
    // 如果是 FormData，不要设置 Content-Type，让浏览器自动设置（包含 boundary）
    const isFormData = options.body instanceof FormData;
    if (!isFormData) {
        headers['Content-Type'] = 'application/json';
    }
    
    if (token) {
        headers['Authorization'] = `Bearer ${token}`;
    }
    
    let response;
    try {
        response = await fetch(url, {
            ...options,
            headers
        });
    } catch (error) {
        // 网络错误
        if (typeof trackApiError === 'function') {
            trackApiError({
                type: 'network_error',
                message: error.message,
                url: url,
                method: options.method || 'GET'
            });
        }
        throw error;
    }
    
    // API错误自动收集（非401/403错误，这些是认证问题）
    if (!response.ok && response.status !== 401 && response.status !== 403) {
        try {
            const errorData = await response.clone().json().catch(() => ({}));
            if (typeof trackApiError === 'function') {
                trackApiError({
                    type: 'api_error',
                    url: url,
                    method: options.method || 'GET',
                    status: response.status,
                    statusText: response.statusText,
                    error: errorData.error,
                    code: errorData.code,
                    message: errorData.message || errorData.error || `HTTP ${response.status} ${response.statusText}`
                });
            }
        } catch (e) {
            // 如果解析错误响应失败，仍然记录基本信息
            if (typeof trackApiError === 'function') {
                trackApiError({
                    type: 'api_error',
                    url: url,
                    method: options.method || 'GET',
                    status: response.status,
                    statusText: response.statusText,
                    message: `HTTP ${response.status} ${response.statusText}`
                });
            }
        }
    }
    
    // 如果 Token 过期，尝试刷新
    if (response.status === 401 && getRefreshToken()) {
        try {
            const newToken = await refreshToken();
            // 使用新Token重试请求
            headers['Authorization'] = `Bearer ${newToken}`;
            response = await fetch(url, {
                ...options,
                headers
            });
            
            // Token刷新成功后，重新获取并更新用户信息（确保用户信息始终是最新的）
            if (response.ok) {
                try {
                    // 如果当前请求是 /api/auth/me，直接使用响应数据
                    if (url.includes('/api/auth/me')) {
                        const userData = await response.clone().json();
                        if (userData.success && userData.user) {
                            // 🔒 数据隔离：验证用户信息是否正确
                            const storedUserInfo = getUserInfo();
                            if (storedUserInfo && storedUserInfo.id && userData.user.id !== storedUserInfo.id) {
                                console.error('⚠️ Token刷新后用户ID不匹配（/api/auth/me）！', {
                                    storedUserId: storedUserInfo.id,
                                    apiUserId: userData.user.id
                                });
                                handleTokenExpired();
                                return Promise.reject(new Error('用户数据异常'));
                            }
                            
                            setUserInfo(userData.user);
                            // 调用全局更新UI函数（如果存在）
                            if (typeof updateUserUI === 'function') {
                                updateUserUI();
                            }
                        }
                    } else {
                        // 其他API请求成功后，也检查并更新用户信息（避免用户信息过期）
                        // 使用独立的请求获取最新用户信息，避免影响当前请求的响应
                        setTimeout(async () => {
                            try {
                                const meResponse = await apiRequest('/api/auth/me');
                                if (meResponse.ok) {
                                    const meData = await meResponse.json();
                                    if (meData.success && meData.user) {
                                        // 🔒 数据隔离：验证用户信息是否正确
                                        const storedUserInfo = getUserInfo();
                                        if (storedUserInfo && storedUserInfo.id && meData.user.id !== storedUserInfo.id) {
                                            console.error('⚠️ Token刷新后用户ID不匹配！', {
                                                storedUserId: storedUserInfo.id,
                                                apiUserId: meData.user.id
                                            });
                                            // 清除所有数据，强制重新登录
                                            handleTokenExpired();
                                            return Promise.reject(new Error('用户数据异常'));
                                        }
                                        
                                        setUserInfo(meData.user);
                                        // 调用全局更新UI函数（如果存在）
                                        if (typeof updateUserUI === 'function') {
                                            updateUserUI();
                                        }
                                    }
                                }
                            } catch (e) {
                                console.warn('Token刷新后更新用户信息失败:', e);
                            }
                        }, 100);
                    }
                } catch (e) {
                    console.warn('Token刷新后更新用户信息失败:', e);
                }
            }
        } catch (refreshError) {
            // 刷新失败，立即清除所有数据并跳转到登录界面
            handleTokenExpired();
        }
    } else if (response.status === 401 || response.status === 403) {
        // Token 过期或权限不足，立即清除所有数据并跳转到登录界面
        handleTokenExpired();
    }
    
    return response;
}

/**
 * 健康检查
 * @returns {Promise<boolean>} 服务器是否健康
 */
async function checkHealth() {
    try {
        const resp = await fetch('/api/health');
        return resp.ok;
    } catch (error) {
        console.error('Health check failed:', error);
        return false;
    }
}

/**
 * 发送心跳
 * @returns {Promise<void>}
 */
async function sendHeartbeat() {
    try {
        const response = await apiRequest('/api/auth/heartbeat', {
            method: 'POST'
        });
        if (!response.ok) {
            console.warn('Heartbeat failed:', response.status);
        }
    } catch (error) {
        console.error('Heartbeat error:', error);
    }
}

// 导出函数（如果使用 ES6 Modules）
if (typeof module !== 'undefined' && module.exports) {
    module.exports = {
        getToken,
        setToken,
        getRefreshToken,
        setRefreshToken,
        removeToken,
        getUserInfo,
        setUserInfo,
        removeUserInfo,
        refreshToken,
        apiRequest,
        checkHealth,
        sendHeartbeat
    };
}

// 暴露到全局（供 index.html 内联脚本和 onclick 使用，与 auth.js 一致）
if (typeof window !== 'undefined') {
    window.apiRequest = apiRequest;
    window.getToken = getToken;
    window.getUserInfo = getUserInfo;
}


