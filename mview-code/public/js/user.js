/**
 * 用户模块
 * 处理用户信息、个人资料、头像等功能
 */

// 显示用户菜单
function showUserMenu() {
    const menu = document.getElementById('user-menu');
    if (!menu) return;
    
    menu.classList.toggle('show');
    
    // 点击外部关闭菜单
    document.addEventListener('click', function closeMenu(e) {
        if (!e.target.closest('.user-info')) {
            menu.classList.remove('show');
            document.removeEventListener('click', closeMenu);
        }
    });
}

// 显示用户统计信息
async function showUserStatistics() {
    const userInfo = getUserInfo();
    if (!userInfo) {
        showToast('请先登录', 'warning');
        return;
    }
    
    try {
        const response = await apiRequest('/api/auth/statistics');
        const data = await response.json();
        
        if (response.ok && data.success) {
            const stats = data.statistics;
            
            // 格式化存储大小
            const formatSize = (bytes) => {
                if (bytes === 0) return '0 B';
                const k = 1024;
                const sizes = ['B', 'KB', 'MB', 'GB', 'TB'];
                const i = Math.floor(Math.log(bytes) / Math.log(k));
                return Math.round(bytes / Math.pow(k, i) * 100) / 100 + ' ' + sizes[i];
            };
            
            const message = `
📊 用户统计信息

📁 文件总数：${stats.totalFiles} 个
📂 文件夹数：${stats.totalFolders} 个
💾 总大小：${formatSize(stats.totalSize)}

📋 文件类型分布：
  • .mview 文件：${stats.filesByType.mview} 个
  • .ply 文件：${stats.filesByType.ply} 个
  • 图片文件：${stats.filesByType.image} 个
  • 视频文件：${stats.filesByType.video} 个
  • 音频文件：${stats.filesByType.audio} 个
  • 其他文件：${stats.filesByType.file} 个
💿 存储使用：
  已使用：${formatSize(stats.storageUsed)} / ${formatSize(stats.storageQuota)}
  使用率：${stats.storagePercent}%
            `.trim();
            
            alert(message);
        } else {
            throw new Error(data.error || '获取统计信息失败');
        }
    } catch (error) {
        alert('获取统计信息失败: ' + error.message);
    }
    
    const menu = document.getElementById('user-menu');
    if (menu) {
        menu.classList.remove('show');
    }
}

// 更新我的页面信息
async function updateProfilePage() {
    const userInfo = getUserInfo();
    const profileName = document.getElementById('profile-page-name');
    const profilePhone = document.getElementById('profile-page-phone');
    const profileAvatar = document.getElementById('profile-page-avatar');
    const profileAvatarImg = document.getElementById('profile-page-avatar-img');
    const pointsBadge = document.getElementById('profile-points-badge');
    const checkinStreak = document.getElementById('profile-checkin-streak');
    
    // 检查元素是否存在
    if (!profileName || !profilePhone || !profileAvatar || !profileAvatarImg) {
        return;
    }
    
    const pointsDisplay = document.getElementById('profile-points-display');
    const levelDisplay = document.getElementById('profile-level-display');
    const levelName = document.getElementById('profile-level-name');
    const profileStats = document.getElementById('profile-page-stats');
    
    if (userInfo) {
        profileName.textContent = userInfo.nickname || userInfo.phone || '用户';
        profilePhone.textContent = userInfo.phone || '未登录';
        
        // 显示积分信息
        let pointsBalance = 0;
        if (userInfo.points !== null && userInfo.points !== undefined) {
            pointsBalance = Number(userInfo.points);
        } else {
            // 如果没有积分信息，尝试从API获取
            try {
                const pointsResponse = await apiRequest('/api/points/balance');
                if (pointsResponse.ok) {
                    const pointsData = await pointsResponse.json();
                    if (pointsData.success) {
                        pointsBalance = pointsData.balance || 0;
                    }
                }
            } catch (e) {
                console.warn('Failed to load points:', e);
            }
        }
        
        if (pointsDisplay) {
            pointsDisplay.textContent = pointsBalance.toLocaleString();
        }
        var heartsDisplay = document.getElementById('profile-hearts-display');
        if (heartsDisplay) {
            heartsDisplay.textContent = '约' + Math.floor(pointsBalance / 100) + '心意';
        }
        if (pointsBadge) {
            pointsBadge.textContent = pointsBalance.toLocaleString();
        }
        
        // 显示会员等级
        if (levelDisplay && levelName) {
            const membershipLevel = userInfo.membershipLevel || 0;
            levelDisplay.textContent = `Lv.${membershipLevel}`;
            
            // 根据等级设置名称
            const levelNames = {
                0: '免费版',
                1: '标准版',
                2: '高级版',
                3: '专业版'
            };
            levelName.textContent = (userInfo.membership && userInfo.membership.name) || levelNames[membershipLevel] || '免费版';
        }
        
        // 显示头像
        if (userInfo.avatarUrl) {
            // 使用统一的头像URL规范化函数
            profileAvatarImg.src = normalizeAvatarUrl(userInfo.avatarUrl, true);
            profileAvatarImg.style.display = 'block';
            profileAvatar.innerHTML = '';
            profileAvatar.appendChild(profileAvatarImg);
        } else {
            profileAvatarImg.style.display = 'none';
            const defaultAvatar = getDefaultAvatarHTML(userInfo.id, userInfo.phone, 42, 'width: 100%; height: 100%; border-radius: 50%; background: linear-gradient(135deg, #667eea 0%, #764ba2 100%); display: flex; align-items: center; justify-content: center;');
            profileAvatar.innerHTML = defaultAvatar;
        }
        
        // 显示签到连续天数
        if (checkinStreak && userInfo.checkinStreak !== undefined) {
            checkinStreak.textContent = `${userInfo.checkinStreak || 0} 天`;
        }
    } else {
        profileName.textContent = '未登录';
        profilePhone.textContent = '请先登录';
        if (pointsDisplay) pointsDisplay.textContent = '0';
        if (pointsBadge) pointsBadge.textContent = '0';
        var heartsDisplay = document.getElementById('profile-hearts-display');
        if (heartsDisplay) heartsDisplay.textContent = '约0心意';
        if (levelDisplay) levelDisplay.textContent = 'Lv.0';
        if (levelName) levelName.textContent = '免费版';
        const defaultAvatar = getDefaultAvatarHTML(null, null, 42, 'width: 100%; height: 100%; border-radius: 50%; background: linear-gradient(135deg, #667eea 0%, #764ba2 100%); display: flex; align-items: center; justify-content: center;');
        profileAvatar.innerHTML = defaultAvatar;
        if (checkinStreak) checkinStreak.textContent = '0 天';
    }
}

// 更新用户界面（顶部用户信息）
function updateUserUI() {
    const userInfo = getUserInfo();
    const userInfoDiv = document.querySelector('.user-info');
    const userNameSpan = document.getElementById('user-name');
    const userAvatarDiv = document.getElementById('user-avatar');
    
    if (!userInfo) {
        // 未登录状态
        if (userNameSpan) userNameSpan.textContent = '登录';
        if (userAvatarDiv) {
            const userIconSVG = getDefaultAvatarSVG(null, null, 18);
            userAvatarDiv.innerHTML = userIconSVG;
            userAvatarDiv.style.background = 'linear-gradient(135deg, #667eea 0%, #764ba2 100%)';
            userAvatarDiv.style.color = 'white';
            userAvatarDiv.style.display = 'flex';
            userAvatarDiv.style.alignItems = 'center';
            userAvatarDiv.style.justifyContent = 'center';
        }
        return;
    }
    
    // 已登录状态
    if (userNameSpan) {
        userNameSpan.textContent = userInfo.nickname || userInfo.phone || '用户';
    }
    
    if (userAvatarDiv) {
        if (userInfo.avatarUrl) {
            // 使用统一的头像URL规范化函数
            const avatarUrl = normalizeAvatarUrl(userInfo.avatarUrl, true);
            
            const img = document.createElement('img');
            img.src = avatarUrl;
            img.alt = userInfo.nickname || '用户';
            img.style.cssText = 'width: 100%; height: 100%; object-fit: cover; border-radius: 50%;';
            
            const userIconSVG = getDefaultAvatarSVG(userInfo.id, userInfo.phone, 18);
            
            img.onerror = function() {
                userAvatarDiv.innerHTML = userIconSVG;
                userAvatarDiv.style.background = 'linear-gradient(135deg, #667eea 0%, #764ba2 100%)';
                userAvatarDiv.style.color = 'white';
                userAvatarDiv.style.display = 'flex';
                userAvatarDiv.style.alignItems = 'center';
                userAvatarDiv.style.justifyContent = 'center';
            };
            
            userAvatarDiv.innerHTML = '';
            userAvatarDiv.style.background = 'transparent';
            userAvatarDiv.appendChild(img);
        } else {
            const userIconSVG = getDefaultAvatarSVG(userInfo.id, userInfo.phone, 18);
            userAvatarDiv.innerHTML = userIconSVG;
            userAvatarDiv.style.background = 'linear-gradient(135deg, #667eea 0%, #764ba2 100%)';
            userAvatarDiv.style.color = 'white';
            userAvatarDiv.style.display = 'flex';
            userAvatarDiv.style.alignItems = 'center';
            userAvatarDiv.style.justifyContent = 'center';
        }
    }
}

// 显示用户信息编辑模态框
async function showProfileModal() {
    const userInfo = getUserInfo();
    if (!userInfo) {
        showToast('请先登录', 'warning');
        return;
    }
    
    const nicknameInput = document.getElementById('profile-nickname');
    const bioInput = document.getElementById('profile-bio');
    const emailInput = document.getElementById('profile-email');
    const phoneInput = document.getElementById('profile-phone');
    const avatarInput = document.getElementById('avatar-input');
    
    if (nicknameInput) nicknameInput.value = userInfo.nickname || '';
    if (bioInput) bioInput.value = userInfo.bio || '';
    if (emailInput) emailInput.value = userInfo.email || '';
    if (phoneInput) phoneInput.value = userInfo.phone || '';
    if (avatarInput) avatarInput.value = '';
    
    // 加载地址预览
    await loadProfileAddressPreview();
    
    const modal = document.getElementById('profile-modal');
    const menu = document.getElementById('user-menu');
    if (modal) modal.style.display = 'block';
    if (menu) menu.classList.remove('show');
}

// 加载地址预览（在"我的资料"中显示）
async function loadProfileAddressPreview() {
    const previewDiv = document.getElementById('profile-address-preview');
    if (!previewDiv) return;

    try {
        // TODO: 接入地址列表 API 后在此根据条数显示摘要
        previewDiv.textContent = '暂无收货地址';
        previewDiv.className = 'profile-address-preview';
    } catch (error) {
        previewDiv.textContent = '暂无收货地址';
        previewDiv.className = 'profile-address-preview';
    }
}

// 地址管理完成后刷新预览
function refreshProfileAddressPreview() {
    const previewDiv = document.getElementById('profile-address-preview');
    if (previewDiv) {
        loadProfileAddressPreview();
    }
}

// 关闭用户信息编辑模态框
function closeProfileModal(event) {
    if (event && event.target.id === 'profile-modal') {
        const modal = document.getElementById('profile-modal');
        if (modal) modal.style.display = 'none';
    } else if (!event) {
        const modal = document.getElementById('profile-modal');
        if (modal) modal.style.display = 'none';
    }
    const errorDiv = document.getElementById('profile-error');
    if (errorDiv) errorDiv.style.display = 'none';
}

// 处理头像选择（格式：JPG/PNG/WEBP，大小≤10MB）
function handleAvatarSelect(event) {
    const file = event.target.files[0];
    if (!file) return;
    
    const validTypes = ['image/jpeg', 'image/jpg', 'image/png', 'image/webp'];
    if (!validTypes.includes(file.type)) {
        alert('请选择 JPG、PNG 或 WEBP 格式的图片');
        event.target.value = '';
        return;
    }
    
    if (file.size > 10 * 1024 * 1024) {
        alert('图片大小不能超过 10MB');
        event.target.value = '';
        return;
    }
    
    // 不显示预览，直接验证通过即可
}

// 处理资料更新
async function handleProfileUpdate(event) {
    event.preventDefault();
    
    const nicknameInput = document.getElementById('profile-nickname');
    const bioInput = document.getElementById('profile-bio');
    const emailInput = document.getElementById('profile-email');
    const avatarInput = document.getElementById('avatar-input');
    const errorDiv = document.getElementById('profile-error');
    
    if (!nicknameInput || !errorDiv) return;
    
    const nickname = nicknameInput.value.trim();
    const bio = bioInput ? bioInput.value.trim() : '';
    const email = emailInput ? emailInput.value.trim() : '';
    const avatarFile = avatarInput ? avatarInput.files[0] : null;
    
    errorDiv.style.display = 'none';
    
    try {
        // 构建FormData
        const formData = new FormData();
        formData.append('nickname', nickname);
        if (bio) formData.append('bio', bio);
        if (email) formData.append('email', email);
        if (avatarFile) formData.append('avatar', avatarFile);
        
        const response = await apiRequest('/api/auth/profile', {
            method: 'PUT',
            body: formData
        });
        
        const data = await response.json();
        
        if (!response.ok || !data.success) {
            throw new Error(data.error || '更新资料失败');
        }
        
        // 更新本地用户信息
        if (data.user) {
            setUserInfo(data.user);
            updateUserUI();
            updateProfilePage();
        }
        
        closeProfileModal();
        showToast('资料更新成功！', 'success');
        
    } catch (error) {
        console.error('Update profile error:', error);
        errorDiv.textContent = error.message || '更新资料失败';
        errorDiv.style.display = 'block';
    }
}

// 显示修改手机号模态框
function showChangePhoneModal() {
    const modal = document.getElementById('change-phone-modal');
    const profileModal = document.getElementById('profile-modal');
    if (modal) modal.style.display = 'block';
    if (profileModal) profileModal.style.display = 'none';
}

// 关闭修改手机号模态框
function closeChangePhoneModal(event) {
    if (event && event.target.id === 'change-phone-modal') {
        const modal = document.getElementById('change-phone-modal');
        if (modal) modal.style.display = 'none';
    } else if (!event) {
        const modal = document.getElementById('change-phone-modal');
        if (modal) modal.style.display = 'none';
    }
    const errorDiv = document.getElementById('change-phone-error');
    const newPhoneInput = document.getElementById('new-phone-input');
    const newCodeInput = document.getElementById('new-code-input');
    if (errorDiv) errorDiv.style.display = 'none';
    if (newPhoneInput) newPhoneInput.value = '';
    if (newCodeInput) newCodeInput.value = '';
}

// 发送新手机号验证码
async function sendNewPhoneCode() {
    const newPhoneInput = document.getElementById('new-phone-input');
    if (!newPhoneInput) return;
    
    const newPhone = newPhoneInput.value.trim();
    if (!newPhone || !/^1[3-9]\d{9}$/.test(newPhone)) {
        alert('请输入正确的手机号');
        return;
    }
    
    const btn = document.getElementById('send-new-code-btn');
    if (!btn) return;
    
    btn.disabled = true;
    btn.textContent = '发送中...';
    
    try {
        const response = await apiRequest('/api/auth/send-code', {
            method: 'POST',
            body: JSON.stringify({ phone: newPhone })
        });
        
        const data = await response.json();
        if (response.ok) {
            alert(data.message + (data.code ? ` (验证码: ${data.code})` : ''));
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

// 处理修改手机号
async function handleChangePhone(event) {
    event.preventDefault();
    
    const newPhoneInput = document.getElementById('new-phone-input');
    const newCodeInput = document.getElementById('new-code-input');
    const errorDiv = document.getElementById('change-phone-error');
    
    if (!newPhoneInput || !newCodeInput || !errorDiv) return;
    
    const newPhone = newPhoneInput.value.trim();
    const code = newCodeInput.value.trim();
    
    if (!newPhone || !code) {
        errorDiv.textContent = '请填写手机号和验证码';
        errorDiv.style.display = 'block';
        return;
    }
    
    errorDiv.style.display = 'none';
    
    try {
        const response = await apiRequest('/api/auth/change-phone', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ phone: newPhone, code })
        });
        
        const data = await response.json();
        
        if (!response.ok || !data.success) {
            throw new Error(data.error || '修改手机号失败');
        }
        
        // 更新本地用户信息
        if (data.user) {
            setUserInfo(data.user);
            updateUserUI();
            updateProfilePage();
        }
        
        closeChangePhoneModal();
        showToast('手机号修改成功！', 'success');
        
    } catch (error) {
        console.error('Change phone error:', error);
        errorDiv.textContent = error.message || '修改手机号失败';
        errorDiv.style.display = 'block';
    }
}

// 导出函数
if (typeof module !== 'undefined' && module.exports) {
    module.exports = {
        showUserMenu,
        showUserStatistics,
        updateProfilePage,
        updateUserUI,
        showProfileModal,
        loadProfileAddressPreview,
        refreshProfileAddressPreview,
        closeProfileModal,
        handleAvatarSelect,
        handleProfileUpdate,
        showChangePhoneModal,
        closeChangePhoneModal,
        sendNewPhoneCode,
        handleChangePhone
    };
}

// 暴露函数到全局作用域（供 HTML onclick 事件使用）
// 参考V2.10.18版本：所有需要在HTML中直接调用的函数都应该暴露到window对象
if (typeof window !== 'undefined') {
    window.showProfileModal = showProfileModal;
    window.closeProfileModal = closeProfileModal;
    window.showChangePhoneModal = showChangePhoneModal;
    window.closeChangePhoneModal = closeChangePhoneModal;
}
