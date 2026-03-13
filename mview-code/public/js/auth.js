/**
 * 认证模块
 * 处理用户登录、注册、发送验证码等功能
 */

// 显示登录模态框
function showLoginModal() {
    document.getElementById('login-modal').style.display = 'block';
}

// 关闭登录模态框
function closeLoginModal() {
    document.getElementById('login-modal').style.display = 'none';
    document.getElementById('login-error').style.display = 'none';
    document.getElementById('phone-input').value = '';
    document.getElementById('code-input').value = '';
    document.getElementById('location-selection').style.display = 'none';
    document.getElementById('province-select').innerHTML = '<option value="">请选择省/直辖市</option>';
    document.getElementById('city-select').innerHTML = '<option value="">请先选择省份</option>';
}

// 缓存省份列表和归属地信息，避免重复请求
const locationCache = {
    provinces: null,
    suggestions: new Map(), // phone -> suggestion data
    lastLoadTime: null,
    CACHE_DURATION: 5 * 60 * 1000 // 5分钟缓存
};

// 防抖函数：延迟执行，避免频繁触发
let phoneInputBlurTimer = null;

// 手机号输入框失去焦点时，检查是否需要显示省市选择
async function onPhoneInputBlur() {
    // 清除之前的定时器
    if (phoneInputBlurTimer) {
        clearTimeout(phoneInputBlurTimer);
    }
    
    // 防抖：延迟300ms执行，避免频繁触发
    phoneInputBlurTimer = setTimeout(async () => {
        const phone = document.getElementById('phone-input')?.value?.trim();
        if (!phone || !/^1[3-9]\d{9}$/.test(phone)) {
            return;
        }
        
        // 检查用户是否已存在（通过发送验证码API可以判断）
        // 这里我们在用户输入验证码后，发送验证码时再判断
        // 先加载省份列表和智能识别
        await loadProvincesAndSuggestLocation(phone);
    }, 300);
}

// 加载省份列表并智能识别手机号归属地（带缓存和防抖）
async function loadProvincesAndSuggestLocation(phone) {
    try {
        const now = Date.now();
        const provinceSelect = document.getElementById('province-select');
        if (!provinceSelect) return;
        
        // 1. 加载省份列表（使用缓存）
        let provinces = locationCache.provinces;
        if (!provinces || !locationCache.lastLoadTime || (now - locationCache.lastLoadTime > locationCache.CACHE_DURATION)) {
            // 缓存过期或不存在，重新加载
            try {
                const provincesResponse = await fetch('/api/public/provinces');
                const provincesData = await provincesResponse.json();
                
                if (provincesData.success && provincesData.provinces) {
                    // 按中文拼音排序省份列表
                    provinces = provincesData.provinces.sort((a, b) => {
                        return a.localeCompare(b, 'zh-CN');
                    });
                    
                    // 更新缓存
                    locationCache.provinces = provinces;
                    locationCache.lastLoadTime = now;
                }
            } catch (error) {
                console.warn('Failed to load provinces, using cache if available:', error);
                // 如果请求失败但有缓存，使用缓存
                if (!provinces) {
                    return; // 没有缓存且请求失败，直接返回
                }
            }
        }
        
        // 填充省份列表
        if (provinces && provinces.length > 0) {
            provinceSelect.innerHTML = '<option value="">请选择省/直辖市</option>';
            provinces.forEach(province => {
                const option = document.createElement('option');
                option.value = province;
                option.textContent = province;
                provinceSelect.appendChild(option);
            });
        }
        
        // 2. 根据手机号智能识别归属地（使用缓存）
        let suggestData = locationCache.suggestions.get(phone);
        if (!suggestData || (now - (suggestData.timestamp || 0) > locationCache.CACHE_DURATION)) {
            // 缓存过期或不存在，重新请求
            try {
                const suggestResponse = await fetch(`/api/public/suggest-location?phone=${encodeURIComponent(phone)}`);
                suggestData = await suggestResponse.json();
                
                if (suggestData) {
                    suggestData.timestamp = now;
                    locationCache.suggestions.set(phone, suggestData);
                }
            } catch (error) {
                console.warn('Failed to load location suggestion:', error);
                // 如果请求失败但有缓存，使用缓存
                if (!suggestData) {
                    return; // 没有缓存且请求失败，直接返回
                }
            }
        }
        
        // 应用归属地建议
        if (suggestData && suggestData.success && suggestData.suggested) {
            const suggested = suggestData.suggested;
            const suggestionText = document.getElementById('location-suggestion-text');
            if (suggestionText) {
                suggestionText.textContent = suggestData.message || '';
            }
            
            // 自动选择省份
            if (suggested.province) {
                provinceSelect.value = suggested.province;
                
                // 加载城市列表
                await onProvinceChange();
                
                // 如果识别到了城市ID，自动选择
                if (suggested.cityId) {
                    const citySelect = document.getElementById('city-select');
                    if (citySelect) {
                        citySelect.value = suggested.cityId;
                    }
                }
            }
        }
        
        // 显示省市选择区域（在发送验证码后显示）
        // document.getElementById('location-selection').style.display = 'block';
    } catch (error) {
        console.error('Load provinces and suggest location error:', error);
    }
}

// 省份选择变化时，加载城市列表
async function onProvinceChange() {
    const province = document.getElementById('province-select').value;
    const citySelect = document.getElementById('city-select');
    
    citySelect.innerHTML = '<option value="">加载中...</option>';
    citySelect.disabled = true;
    
    if (!province) {
        citySelect.innerHTML = '<option value="">请先选择省份</option>';
        citySelect.disabled = false;
        return;
    }
    
    try {
        const response = await fetch(`/api/public/cities?province=${encodeURIComponent(province)}`);
        const data = await response.json();
        
        if (data.success && data.cities) {
            citySelect.innerHTML = '<option value="">请选择城市</option>';
            
            // 按中文拼音排序城市列表
            const sortedCities = data.cities.sort((a, b) => {
                return a.name.localeCompare(b.name, 'zh-CN');
            });
            
            sortedCities.forEach(city => {
                const option = document.createElement('option');
                option.value = city.id;
                option.textContent = city.name;
                citySelect.appendChild(option);
            });
            citySelect.disabled = false;
        } else {
            citySelect.innerHTML = '<option value="">加载失败，请重试</option>';
            citySelect.disabled = false;
        }
    } catch (error) {
        console.error('Load cities error:', error);
        citySelect.innerHTML = '<option value="">加载失败，请重试</option>';
        citySelect.disabled = false;
    }
}

// 发送验证码
async function sendCode() {
    const phone = document.getElementById('phone-input').value.trim();
    if (!phone || !/^1[3-9]\d{9}$/.test(phone)) {
        alert('请输入正确的手机号');
        return;
    }
    
    const btn = document.getElementById('send-code-btn');
    btn.disabled = true;
    btn.textContent = '发送中...';
    
    try {
        const response = await apiRequest('/api/auth/send-code', {
            method: 'POST',
            body: JSON.stringify({ phone })
        });
        
        const data = await response.json();
        if (response.ok) {
            alert(data.message + (data.code ? ` (验证码: ${data.code})` : ''));
            
            // 只有新用户才显示省市选择
            if (data.isNewUser) {
                // 加载省市列表并智能识别（准备新用户注册）
                await loadProvincesAndSuggestLocation(phone);
                // 显示省市选择区域（新用户注册时需要）
                document.getElementById('location-selection').style.display = 'block';
            } else {
                // 老用户隐藏省市选择
                document.getElementById('location-selection').style.display = 'none';
            }
            
            // 倒计时60秒
            let countdown = 60;
            const timer = setInterval(() => {
                btn.textContent = `重新发送(${countdown}秒)`;
                countdown--;
                if (countdown < 0) {
                    clearInterval(timer);
                    btn.disabled = false;
                    btn.textContent = '发送验证码';
                }
            }, 1000);
        } else {
            showFriendlyError(data.error || '发送验证码失败');
            btn.disabled = false;
            btn.textContent = '发送验证码';
        }
    } catch (error) {
        alert('发送验证码失败: ' + error.message);
        btn.disabled = false;
        btn.textContent = '发送验证码';
    }
}

// 处理登录
async function handleLogin(event) {
    event.preventDefault();
    const phone = (document.getElementById('phone-input').value || '').trim();
    const code = (document.getElementById('code-input').value || '').trim();
    const passwordInput = document.getElementById('password-input');
    const password = passwordInput ? (passwordInput.value || '').trim() : '';
    
    // 判断是否为系统账号登录（兼容大小写与首尾空格）
    const isSystemAccount = phone.toLowerCase() === 'system-service';
    
    // 获取URL中的推荐码参数（仅普通用户）
    const urlParams = new URLSearchParams(window.location.search);
    const referralCode = !isSystemAccount ? urlParams.get('ref') : null;
    
    // 系统账号：需要密码，不需要验证码
    if (isSystemAccount) {
        if (!password) {
            document.getElementById('login-error').textContent = '系统账号需要输入密码';
            document.getElementById('login-error').style.display = 'block';
            return;
        }
    } else {
        // 普通用户：需要验证码
        if (!phone || !code) {
            document.getElementById('login-error').textContent = '请填写手机号和验证码';
            document.getElementById('login-error').style.display = 'block';
            return;
        }
    }
    
    // 检查是否显示了省市选择（说明可能是新用户，仅普通用户）
    const locationSelection = document.getElementById('location-selection');
    const isLocationVisible = !isSystemAccount && locationSelection.style.display === 'block';
    
    // 如果显示了省市选择，获取城市ID
    let cityId = null;
    if (isLocationVisible) {
        cityId = document.getElementById('city-select').value;
        if (!cityId) {
            document.getElementById('login-error').textContent = '新用户注册需要选择所在城市';
            document.getElementById('login-error').style.display = 'block';
            return;
        }
    }
    
    try {
        const requestBody = { phone };
        
        // 系统账号：使用密码登录
        if (isSystemAccount) {
            requestBody.password = password;
        } else {
            // 普通用户：使用验证码登录
            requestBody.code = code;
            // 如果有推荐码，添加到请求体中
            if (referralCode) {
                requestBody.referralCode = referralCode;
            }
            // 如果有城市ID，添加到请求体中
            if (cityId) {
                requestBody.cityId = cityId;
            }
        }
        
        const response = await apiRequest('/api/auth/login', {
            method: 'POST',
            body: JSON.stringify(requestBody)
        });
        
        const data = await response.json();
        if (response.ok && data.success) {
            // 保存双Token
            setToken(data.accessToken || data.token);
            if (data.refreshToken) {
                setRefreshToken(data.refreshToken);
            }
            setUserInfo(data.user);
            updateUserUI();
            closeLoginModal();
            if (typeof toggleInitialView === 'function') {
                toggleInitialView(true);
            }
            
            // 启动心跳功能
            startHeartbeat();
            
            // 重新加载文件列表
            await loadFiles();
            
            // 系统账号登录提示
            if (isSystemAccount) {
                showToast('✅ 系统账号登录成功！可上传资产供管理员配置为案例', 'success');
            } else {
                // 检查是否是新用户（首次登录）
                const isNewUser = isLocationVisible || !localStorage.getItem('user_guide_completed');
                if (isNewUser) {
                    // 延迟启动引导，确保页面已完全加载
                    setTimeout(() => {
                        startUserGuide();
                    }, 1500);
                }
                
                // 如果使用了推荐码，显示提示
                if (referralCode && data.user) {
                    // 检查是否是新用户（通过检查是否有昵称等判断）
                    const isNewUserByNickname = !data.user.nickname || data.user.nickname === data.user.phone;
                    if (isNewUserByNickname) {
                        showToast('注册成功！感谢您使用推荐码注册，推荐人已获得积分奖励 🎁', 'success');
                    } else {
                        showToast('登录成功！', 'success');
                    }
                } else {
                    showToast('登录成功！', 'success');
                }
            }
            
            // 清除URL中的推荐码参数（避免刷新后再次触发）
            if (referralCode) {
                const newUrl = window.location.pathname;
                window.history.replaceState({}, '', newUrl);
            }
        } else {
            document.getElementById('login-error').textContent = data.error || '登录失败';
            document.getElementById('login-error').style.display = 'block';
        }
    } catch (error) {
        document.getElementById('login-error').textContent = '登录失败: ' + error.message;
        document.getElementById('login-error').style.display = 'block';
    }
}

// 退出登录
// 清除所有本地数据（退出登录时调用）
function clearAllLocalData() {
    console.log('🧹 开始清除所有本地数据...');
    
    // 1. 停止所有定时器
    stopHeartbeat();
    if (typeof chatRefreshInterval !== 'undefined' && chatRefreshInterval) {
        clearInterval(chatRefreshInterval);
        chatRefreshInterval = null;
    }
    
    // 2. 清除所有 localStorage 数据
    const localStorageKeys = [
        'auth_token',
        'refresh_token',
        'user_info',
        'user_guide_completed',
        'token',  // 兼容旧版本
        'refreshToken',  // 兼容旧版本
        'current_admin_user',  // 管理员数据
        'aiCreationChatMessages',  // AI创作广场对话（避免下一位用户看到）
        'aiCreationDeepThinking',
        'aiCreationTemplate',
        'aiCreationGenerateMode',
        'aiCreationRefineMode'
    ];
    localStorageKeys.forEach(key => {
        try {
            localStorage.removeItem(key);
        } catch (e) {
            console.warn(`清除 localStorage.${key} 失败:`, e);
        }
    });
    
    // 3. 清除所有 sessionStorage 数据
    try {
        // 清除已知的键
        sessionStorage.removeItem('returnToChat');
        
        // 清除所有以 lastSharedFriends_ 开头的键
        const sessionKeys = Object.keys(sessionStorage);
        sessionKeys.forEach(key => {
            if (key.startsWith('lastSharedFriends_')) {
                sessionStorage.removeItem(key);
            }
        });
        
        // 可选：完全清除 sessionStorage（更彻底）
        // sessionStorage.clear();
    } catch (e) {
        console.warn('清除 sessionStorage 失败:', e);
    }
    
    // 4. 重置全局变量（使用 AppState）
    if (typeof AppState !== 'undefined') {
        AppState.resetFiles();
        AppState.setCurrentChatFriend(null);
        AppState.shares.selectedAsset = null;
    }
    // 兼容旧代码（如果 AppState 未加载）
    if (typeof allCloudFiles !== 'undefined') allCloudFiles = [];
    if (typeof allFolders !== 'undefined') allFolders = [];
    if (typeof friendShareFiles !== 'undefined') friendShareFiles = [];
    if (typeof currentChatFriendId !== 'undefined') currentChatFriendId = null;
    if (typeof selectedAssetForChat !== 'undefined') selectedAssetForChat = null;
    if (typeof currentViewedFile !== 'undefined') currentViewedFile = null;
    if (typeof currentFolder !== 'undefined') currentFolder = null;
    
    // 5. 关闭所有打开的模态框
    const modals = ['login-modal', 'chat-modal', 'asset-selector-modal', 'share-modal', 'profile-modal'];
    modals.forEach(modalId => {
        const modal = document.getElementById(modalId);
        if (modal) {
            modal.style.display = 'none';
        }
    });
    
    // 6. 清除URL参数（管理员查看模式等）
    const url = new URL(window.location);
    const hadParams = url.searchParams.toString().length > 0;
    url.searchParams.delete('adminViewUserId');
    url.searchParams.delete('adminViewPhone');
    url.searchParams.delete('adminToken');
    url.searchParams.delete('includeOrderSource');
    
    if (hadParams) {
        window.history.replaceState({}, '', url.toString());
    }
    
    console.log('✅ 已清除所有本地数据');
}

async function logout() {
    // 停止心跳功能
    stopHeartbeat();
    
    try {
        await apiRequest('/api/auth/logout', { method: 'POST' });
    } catch (error) {
        console.error('Logout error:', error);
        // 即使API调用失败，也继续清除本地数据
    }
    
    // 清除所有本地数据（包括localStorage、sessionStorage、全局变量等）
    clearAllLocalData();
    
    // 更新UI
    if (typeof updateUserUI === 'function') {
        updateUserUI();
    }
    if (typeof toggleInitialView === 'function') {
        toggleInitialView(false);
    }
    
    showToast('已退出登录', 'info');
}

// 导出函数（如果使用 ES6 Modules）
if (typeof module !== 'undefined' && module.exports) {
    module.exports = {
        showLoginModal,
        closeLoginModal,
        onPhoneInputBlur,
        loadProvincesAndSuggestLocation,
        onProvinceChange,
        sendCode,
        handleLogin,
        clearAllLocalData,
        logout
    };
}

// 暴露函数到全局作用域（供 HTML onclick 事件使用）
// 参考V2.10.18版本：所有需要在HTML中直接调用的函数都应该暴露到window对象
if (typeof window !== 'undefined') {
    window.showLoginModal = showLoginModal;
    window.closeLoginModal = closeLoginModal;
    window.sendCode = sendCode;
    window.handleLogin = handleLogin;
    window.confirmLogout = logout; // confirmLogout 实际调用 logout
}