/**
 * 分享模块
 * 处理分享链接创建、好友分享、分享管理等功能
 */

// 全局变量（如果不存在则初始化）
if (typeof currentShareAssetId === 'undefined') {
    var currentShareAssetId = null;
}
if (typeof currentShareAssetName === 'undefined') {
    var currentShareAssetName = null;
}
if (typeof currentShareId === 'undefined') {
    var currentShareId = null;
}
if (typeof shareFriendsList === 'undefined') {
    var shareFriendsList = [];
}

// 显示分享对话框
async function showShareDialog(assetId, assetName) {
    const userInfo = getUserInfo();
    if (!userInfo) {
        showToast('请先登录', 'warning');
        return;
    }
    
    currentShareAssetId = assetId;
    currentShareAssetName = assetName;
    
    const modal = document.getElementById('share-modal');
    const filenameEl = document.getElementById('share-modal-filename');
    
    if (!modal || !filenameEl) return;
    
    filenameEl.textContent = removeFileExtension ? removeFileExtension(assetName) : assetName;
    
    // 重置表单
    const allowDownload = document.getElementById('share-allow-download');
    const allowComment = document.getElementById('share-allow-comment');
    const usePassword = document.getElementById('share-use-password');
    const setExpiry = document.getElementById('share-set-expiry');
    const passwordInput = document.getElementById('share-password');
    const passwordInputDiv = document.getElementById('share-password-input');
    const expiryInputDiv = document.getElementById('share-expiry-input');
    const linkResult = document.getElementById('share-link-result');
    const errorDiv = document.getElementById('share-error');
    
    if (allowDownload) allowDownload.checked = false;
    if (allowComment) allowComment.checked = false;
    if (usePassword) usePassword.checked = false;
    if (setExpiry) setExpiry.checked = false;
    if (passwordInput) passwordInput.value = '';
    if (passwordInputDiv) passwordInputDiv.style.display = 'none';
    if (expiryInputDiv) expiryInputDiv.style.display = 'none';
    if (linkResult) linkResult.style.display = 'none';
    if (errorDiv) {
        errorDiv.style.display = 'none';
        errorDiv.textContent = '';
    }
    
    // 查询该文件是否已有分享（如果失败不影响对话框打开）
    try {
        const shareResponse = await apiRequest('/api/shares/my');
        
        if (shareResponse.ok) {
            const shareData = await shareResponse.json();
            if (shareData.success && shareData.shares) {
                // 查找该文件的公开链接分享
                const existingLinkShare = shareData.shares.find(s => 
                    s.assetId === assetId && s.shareType === 'link'
                );
                
                if (existingLinkShare) {
                    // 显示已有链接
                    const linkInput = document.getElementById('share-link-url');
                    const resultDiv = document.getElementById('share-link-result');
                    const qrcodeImg = document.getElementById('share-qrcode-img');
                    
                    if (linkInput && resultDiv) {
                        linkInput.value = existingLinkShare.shareUrl || '';
                        resultDiv.style.display = 'block';
                        
                        // 生成或显示二维码
                        const qrcodeContainer = document.getElementById('share-qrcode-container');
                        if (qrcodeContainer && qrcodeImg) {
                            if (existingLinkShare.qrcodeUrl) {
                                qrcodeImg.src = existingLinkShare.qrcodeUrl;
                                qrcodeContainer.style.display = 'block';
                            } else if (existingLinkShare.shareUrl && typeof QRCode !== 'undefined') {
                                try {
                                    QRCode.toDataURL(existingLinkShare.shareUrl, { width: 200 }, (err, url) => {
                                        if (!err && url && qrcodeImg) {
                                            qrcodeImg.src = url;
                                            qrcodeContainer.style.display = 'block';
                                        }
                                    });
                                } catch (e) {
                                    console.warn('Failed to generate QR code:', e);
                                    qrcodeContainer.style.display = 'none';
                                }
                            } else {
                                qrcodeContainer.style.display = 'none';
                            }
                        }
                        
                        // 保存已有的分享ID
                        currentShareId = existingLinkShare.id;
                    }
                }
                
                // 查找该文件的好友分享
                const existingFriendShares = shareData.shares.filter(s => 
                    s.assetId === assetId && s.shareType === 'friend' && s.status !== 2
                );
                
                if (existingFriendShares.length > 0) {
                    const lastSharedFriendIds = existingFriendShares.map(s => s.friendId);
                    try {
                        sessionStorage.setItem(`lastSharedFriends_${assetId}`, JSON.stringify(lastSharedFriendIds));
                    } catch (e) {
                        console.warn('Failed to save last shared friends:', e);
                    }
                } else {
                    try {
                        sessionStorage.removeItem(`lastSharedFriends_${assetId}`);
                    } catch (e) {
                        console.warn('Failed to remove last shared friends:', e);
                    }
                }
            }
        }
    } catch (error) {
        console.warn('Failed to load existing shares (non-blocking):', error.message);
    }
    
    // 切换到公开链接标签
    if (typeof switchShareTab === 'function') {
        switchShareTab('link');
    }
    
    modal.style.display = 'block';
}

// 关闭分享对话框
function closeShareModal() {
    const modal = document.getElementById('share-modal');
    if (modal) {
        modal.style.display = 'none';
    }
    currentShareAssetId = null;
    currentShareAssetName = null;
    currentShareId = null;
}

// 切换分享标签
async function switchShareTab(tab) {
    const linkTab = document.getElementById('share-tab-link');
    const friendTab = document.getElementById('share-tab-friend');
    const linkContent = document.getElementById('share-link-content');
    const friendContent = document.getElementById('share-friend-content');
    
    if (!linkTab || !friendTab || !linkContent || !friendContent) return;
    
    if (tab === 'link') {
        linkTab.classList.add('active');
        linkTab.style.background = '#667eea';
        linkTab.style.color = 'white';
        friendTab.classList.remove('active');
        friendTab.style.background = 'transparent';
        friendTab.style.color = '#667eea';
        linkContent.style.display = 'block';
        friendContent.style.display = 'none';
    } else {
        friendTab.classList.add('active');
        friendTab.style.background = '#667eea';
        friendTab.style.color = 'white';
        linkTab.classList.remove('active');
        linkTab.style.background = 'transparent';
        linkTab.style.color = '#667eea';
        linkContent.style.display = 'none';
        friendContent.style.display = 'block';
        
        // 加载亲友列表
        await loadShareFriendsList();
    }
}

// 加载分享用的群聊和亲友列表
async function loadShareFriendsList() {
    const groupContainer = document.getElementById('share-group-list');
    const friendContainer = document.getElementById('share-friend-list');
    
    if (!groupContainer || !friendContainer) return;
    
    try {
        // 加载分组列表
        const groupResponse = await apiRequest('/api/friends/groups');
        
        let groupData;
        try {
            groupData = await groupResponse.json();
        } catch (jsonError) {
            if (groupResponse.status === 404) {
                        groupContainer.innerHTML = '<div style="text-align: center; color: #999; padding: 10px; font-size: 12px;">群功能暂不可用</div>';
            } else {
                groupContainer.innerHTML = '<div style="text-align: center; color: #999; padding: 10px; font-size: 12px;">加载群聊失败</div>';
            }
            groupData = { success: false };
        }
        
        if (groupResponse.ok && groupData.success) {
            const groups = groupData.groups || [];
            if (groups.length === 0) {
                groupContainer.innerHTML = '<div style="text-align: center; color: #999; padding: 10px; font-size: 12px;">还没有群聊，可以跳过</div>';
            } else {
                groupContainer.innerHTML = groups.map(group => {
                    return `
                        <label style="display: flex; align-items: center; gap: 12px; padding: 10px; background: #fff; border-radius: 8px; margin-bottom: 6px; cursor: pointer; transition: background 0.2s;">
                            <input type="checkbox" value="${group.id}" class="share-group-checkbox" style="width: 18px; height: 18px;">
                            <div style="width: 8px; height: 8px; border-radius: 50%; background: ${group.color || '#667eea'}; flex-shrink: 0;"></div>
                            <div style="flex: 1; min-width: 0;">
                                <div style="font-size: 14px; color: #333; font-weight: 500; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">${group.name || '未命名群聊'}</div>
                                <div style="font-size: 12px; color: #999;">${group.memberCount || 0} 个成员</div>
                            </div>
                        </label>
                    `;
                }).join('');
            }
        } else {
            groupContainer.innerHTML = '<div style="text-align: center; color: #999; padding: 10px; font-size: 12px;">加载群聊失败</div>';
        }
        
        // 加载亲友列表
        const friendResponse = await apiRequest('/api/friends');
        const friendData = await friendResponse.json();
        
        if (friendResponse.ok && friendData.success) {
            const friends = friendData.friends || [];
            
            // 获取上次分享的好友ID（如果有）
            let lastSharedFriendIds = [];
            if (currentShareAssetId) {
                try {
                    const lastSharedStr = sessionStorage.getItem(`lastSharedFriends_${currentShareAssetId}`);
                    if (lastSharedStr) {
                        lastSharedFriendIds = JSON.parse(lastSharedStr);
                    }
                } catch (e) {
                    console.warn('Failed to load last shared friends:', e);
                }
            }
            
            if (friends.length === 0) {
                friendContainer.innerHTML = '<div style="text-align: center; color: #999; padding: 10px; font-size: 12px;">还没有亲友，可以先添加亲友</div>';
            } else {
                friendContainer.innerHTML = friends.map(friend => {
                    const checked = lastSharedFriendIds.includes(friend.id) ? 'checked' : '';
                    let avatarHtml = '👤';
                    if (friend.avatarUrl) {
                        avatarHtml = `<img src="${friend.avatarUrl}" alt="${friend.nickname}" style="width: 100%; height: 100%; object-fit: cover; border-radius: 50%;" onerror="this.parentElement.innerHTML='👤'; this.onerror=null;">`;
                    }
                    
                    return `
                        <label style="display: flex; align-items: center; gap: 12px; padding: 10px; background: #fff; border-radius: 8px; margin-bottom: 6px; cursor: pointer; transition: background 0.2s;">
                            <input type="checkbox" value="${friend.id}" class="share-friend-checkbox" ${checked} style="width: 18px; height: 18px;">
                            <div style="width: 36px; height: 36px; border-radius: 50%; background: linear-gradient(135deg, #667eea 0%, #764ba2 100%); display: flex; align-items: center; justify-content: center; font-size: 18px; color: white; flex-shrink: 0; overflow: hidden;">
                                ${avatarHtml}
                            </div>
                            <div style="flex: 1; min-width: 0;">
                                <div style="font-size: 14px; color: #333; font-weight: 500; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">${friend.nickname || friend.phone || '用户'}</div>
                                <div style="font-size: 12px; color: #999; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">${friend.phone || ''}</div>
                            </div>
                        </label>
                    `;
                }).join('');
            }
        } else {
            friendContainer.innerHTML = '<div style="text-align: center; color: #999; padding: 10px; font-size: 12px;">加载亲友列表失败</div>';
        }
    } catch (error) {
        console.error('Load share friends list error:', error);
        if (groupContainer) {
            groupContainer.innerHTML = '<div style="text-align: center; color: #dc3545; padding: 10px; font-size: 12px;">加载失败</div>';
        }
        if (friendContainer) {
            friendContainer.innerHTML = '<div style="text-align: center; color: #dc3545; padding: 10px; font-size: 12px;">加载失败</div>';
        }
    }
}

// 切换分享密码显示
function toggleSharePassword() {
    const checked = document.getElementById('share-use-password');
    const passwordInput = document.getElementById('share-password-input');
    if (!checked || !passwordInput) return;
    
    passwordInput.style.display = checked.checked ? 'block' : 'none';
}

// 切换有效期输入框
function toggleShareExpiry() {
    const checked = document.getElementById('share-set-expiry');
    const expiryInput = document.getElementById('share-expiry-input');
    if (!checked || !expiryInput) return;
    
    expiryInput.style.display = checked.checked ? 'block' : 'none';
}

// 创建分享链接
async function createShareLink() {
    if (!currentShareAssetId) {
        alert('请先选择要分享的文件');
        return;
    }
    
    const errorDiv = document.getElementById('share-error');
    if (!errorDiv) return;
    
    errorDiv.style.display = 'none';
    
    try {
        const shareType = 2; // 公开链接
        const usePassword = document.getElementById('share-use-password');
        const passwordInput = document.getElementById('share-password');
        const setExpiry = document.getElementById('share-set-expiry');
        const expiryDateInput = document.getElementById('share-expiry-date');
        const allowDownload = document.getElementById('share-allow-download');
        const allowComment = document.getElementById('share-allow-comment');
        
        const password = usePassword && usePassword.checked && passwordInput ? passwordInput.value : null;
        const expiresAt = setExpiry && setExpiry.checked && expiryDateInput && expiryDateInput.value
            ? new Date(expiryDateInput.value + 'T23:59:59').toISOString()
            : null;
        const allowDownloadValue = allowDownload ? allowDownload.checked : false;
        const allowCommentValue = allowComment ? allowComment.checked : false;
        
        if (password && password.length < 4) {
            errorDiv.textContent = '密码至少4位';
            errorDiv.style.display = 'block';
            return;
        }
        
        if (expiresAt) {
            const dateObj = new Date(expiresAt);
            if (isNaN(dateObj.getTime())) {
                errorDiv.textContent = '日期格式不正确';
                errorDiv.style.display = 'block';
                return;
            }
        }
        
        const response = await apiRequest('/api/shares', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                assetId: currentShareAssetId,
                shareType,
                password: password || null,
                expiresAt: expiresAt || null,
                allowDownload: allowDownloadValue,
                allowComment: allowCommentValue
            })
        });
        
        const data = await response.json();
        
        if (!response.ok || !data.success) {
            throw new Error(data.error || '创建分享失败');
        }
        
        errorDiv.style.display = 'none';
        errorDiv.textContent = '';
        
        // 显示分享链接
        const resultDiv = document.getElementById('share-link-result');
        const linkInput = document.getElementById('share-link-url');
        const qrcodeImg = document.getElementById('share-qrcode-img');
        
        if (!resultDiv || !linkInput) {
            throw new Error('找不到分享链接显示元素');
        }
        
        linkInput.value = data.share.shareUrl || '';
        
        // 设置二维码
        const qrcodeContainer = document.getElementById('share-qrcode-container');
        if (data.share.qrcodeUrl) {
            if (qrcodeContainer && qrcodeImg) {
                qrcodeImg.src = data.share.qrcodeUrl;
                qrcodeImg.onerror = () => {
                    if (qrcodeContainer) qrcodeContainer.style.display = 'none';
                };
                qrcodeContainer.style.display = 'block';
            }
        } else {
            if (qrcodeContainer) qrcodeContainer.style.display = 'none';
        }
        
        resultDiv.style.display = 'block';
        
        // 自动复制链接
        try {
            if (typeof copyShareLink === 'function') {
                copyShareLink();
            }
        } catch (copyError) {
            console.warn('Failed to copy link automatically:', copyError);
        }
        
        // 刷新视图
        if (typeof refreshAllViews === 'function') {
            setTimeout(async () => {
                try {
                    await refreshAllViews();
                } catch (err) {
                    console.error('Failed to reload files after share:', err);
                }
            }, 500);
        }
        
    } catch (error) {
        console.error('Create share link error:', error);
        errorDiv.textContent = error.message || '创建分享失败';
        errorDiv.style.display = 'block';
    }
}

// 复制分享链接
function copyShareLink() {
    try {
        const linkInput = document.getElementById('share-link-url');
        if (!linkInput || !linkInput.value) {
            console.warn('Share link input not found or empty');
            return;
        }
        linkInput.select();
        linkInput.setSelectionRange(0, 99999);
        document.execCommand('copy');
        alert('分享链接已复制到剪贴板！');
    } catch (error) {
        console.error('Copy link error:', error);
        const linkInput = document.getElementById('share-link-url');
        if (linkInput && linkInput.value && navigator.clipboard) {
            navigator.clipboard.writeText(linkInput.value).then(() => {
                alert('分享链接已复制到剪贴板！');
            }).catch(() => {
                console.warn('Clipboard API also failed');
            });
        }
    }
}

// 创建好友分享
async function createFriendShare() {
    if (!currentShareAssetId) {
        alert('请先选择要分享的文件');
        return;
    }
    
    const errorDiv = document.getElementById('share-error');
    if (!errorDiv) return;
    
    errorDiv.style.display = 'none';
    
    try {
        // 收集选中的分组ID
        const groupCheckboxes = document.querySelectorAll('.share-group-checkbox:checked');
        const groupIds = Array.from(groupCheckboxes).map(cb => Number(cb.value));
        
        // 收集选中的亲友ID
        const friendCheckboxes = document.querySelectorAll('.share-friend-checkbox:checked');
        const friendIds = Array.from(friendCheckboxes).map(cb => Number(cb.value));
        
        // 至少选择一个分组或亲友
        if (groupIds.length === 0 && friendIds.length === 0) {
            errorDiv.textContent = '请至少选择一个分组或亲友';
            errorDiv.style.display = 'block';
            return;
        }
        
        const messageInput = document.getElementById('share-friend-message');
        const message = messageInput ? messageInput.value.trim() || null : null;
        
        // 调用API创建好友分享
        const response = await apiRequest('/api/friends/shares', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                assetId: currentShareAssetId,
                friendIds: friendIds.length > 0 ? friendIds : undefined,
                groupIds: groupIds.length > 0 ? groupIds : undefined,
                message: message
            })
        });
        
        const data = await response.json();
        
        if (!response.ok || !data.success) {
            throw new Error(data.error || '创建好友分享失败');
        }
        
        // 保存本次分享的好友ID到 sessionStorage
        if (friendIds.length > 0) {
            try {
                sessionStorage.setItem(`lastSharedFriends_${currentShareAssetId}`, JSON.stringify(friendIds));
            } catch (e) {
                console.warn('Failed to save last shared friends:', e);
            }
        }
        
        alert('分享成功！');
        closeShareModal();
        
        // 刷新视图
        if (typeof refreshAllViews === 'function') {
            setTimeout(async () => {
                try {
                    await refreshAllViews();
                } catch (err) {
                    console.error('Failed to reload files after share:', err);
                }
            }, 500);
        }
        
    } catch (error) {
        console.error('Create friend share error:', error);
        errorDiv.textContent = error.message || '创建好友分享失败';
        errorDiv.style.display = 'block';
    }
}

// 显示我的分享
async function showMyShares() {
    const userInfo = getUserInfo();
    if (!userInfo) {
        showToast('请先登录', 'warning');
        return;
    }
    
    const modal = document.getElementById('my-shares-modal');
    if (!modal) return;
    
    modal.style.display = 'block';
    await loadMyShares();
}

// 加载我的分享列表
async function loadMyShares() {
    const loading = document.getElementById('my-shares-loading');
    const empty = document.getElementById('my-shares-empty');
    const list = document.getElementById('my-shares-list');
    
    if (!loading || !empty || !list) return;
    
    loading.style.display = 'flex';
    empty.style.display = 'none';
    list.style.display = 'none';
    
    try {
        const response = await apiRequest('/api/shares/my');
        const data = await response.json();
        
        if (!response.ok || !data.success) {
            throw new Error(data.error || '加载分享列表失败');
        }
        
        const shares = data.shares || [];
        
        if (shares.length === 0) {
            loading.style.display = 'none';
            empty.style.display = 'block';
            return;
        }
        
        // 渲染分享列表（简化版，完整版在 index.html 中）
        list.innerHTML = shares.map(share => {
            const createdAt = new Date(share.createdAt).toLocaleString('zh-CN');
            const assetName = removeFileExtension ? removeFileExtension(share.assetName) : share.assetName;
            
            if (share.shareType === 'link') {
                const expiresAt = share.expiresAt ? new Date(share.expiresAt).toLocaleString('zh-CN') : '永不过期';
                const isExpired = share.expiresAt && new Date(share.expiresAt) < new Date();
                
                return `
                    <div style="border: 1px solid #e5e5e5; border-radius: 8px; padding: 16px; margin-bottom: 12px; background: #fff;">
                        <div style="display: flex; align-items: flex-start; gap: 12px;">
                            <div style="font-size: 32px; flex-shrink: 0;">📄</div>
                            <div style="flex: 1; min-width: 0;">
                                <div style="display: flex; align-items: center; gap: 8px; margin-bottom: 8px;">
                                    <h3 style="font-size: 16px; color: #333; margin: 0;">${escapeHtml(assetName)}</h3>
                                    <span style="padding: 2px 8px; background: #e3f2fd; color: #1976d2; border-radius: 12px; font-size: 11px;">公开链接</span>
                                </div>
                                <div style="font-size: 12px; color: #999; margin-bottom: 12px;">
                                    <div>创建时间：${createdAt}</div>
                                    <div>过期时间：${expiresAt}</div>
                                    ${isExpired ? '<div style="color: #dc3545;">⚠️ 已过期</div>' : ''}
                                </div>
                                <div style="display: flex; gap: 8px;">
                                    <input type="text" value="${escapeHtml(share.shareUrl)}" readonly 
                                        style="flex: 1; padding: 8px; border: 1px solid #ddd; border-radius: 6px; font-size: 12px; background: #f8f9fa;">
                                    <button onclick="copyShareLinkToClipboard('${share.shareUrl}', ${share.id})" 
                                        style="padding: 8px 16px; background: #667eea; color: white; border: none; border-radius: 6px; font-size: 12px; cursor: pointer;">
                                        复制链接
                                    </button>
                                    <button onclick="deleteShareConfirm(${share.id})" 
                                        style="padding: 8px 16px; background: #fee; color: #dc3545; border: none; border-radius: 6px; font-size: 12px; cursor: pointer;">
                                        删除
                                    </button>
                                </div>
                            </div>
                        </div>
                    </div>
                `;
            } else if (share.shareType === 'friend') {
                const statusText = share.status === 0 ? '未读' : share.status === 1 ? '已读' : '已取消';
                
                return `
                    <div style="border: 1px solid #e5e5e5; border-radius: 8px; padding: 16px; margin-bottom: 12px; background: #fff;">
                        <div style="display: flex; align-items: flex-start; gap: 12px;">
                            <div style="font-size: 32px; flex-shrink: 0;">📄</div>
                            <div style="flex: 1; min-width: 0;">
                                <div style="display: flex; align-items: center; gap: 8px; margin-bottom: 8px;">
                                    <h3 style="font-size: 16px; color: #333; margin: 0;">${escapeHtml(assetName)}</h3>
                                    <span style="padding: 2px 8px; background: #f3e5f5; color: #7b1fa2; border-radius: 12px; font-size: 11px;">好友分享</span>
                                    <span style="padding: 2px 8px; background: #f0f0f0; color: #666; border-radius: 12px; font-size: 11px;">${statusText}</span>
                                </div>
                                <div style="font-size: 12px; color: #999; margin-bottom: 12px;">
                                    <div>分享时间：${createdAt}</div>
                                </div>
                                <div style="display: flex; gap: 8px;">
                                    <button onclick="cancelFriendShareConfirm(${share.id})" 
                                        style="padding: 8px 16px; background: #fee; color: #dc3545; border: none; border-radius: 6px; font-size: 12px; cursor: pointer;">
                                        ${share.status === 2 ? '已取消' : '取消分享'}
                                    </button>
                                </div>
                            </div>
                        </div>
                    </div>
                `;
            }
            return '';
        }).join('');
        
        loading.style.display = 'none';
        list.style.display = 'block';
        
    } catch (error) {
        console.error('Load my shares error:', error);
        loading.style.display = 'none';
        empty.style.display = 'block';
    }
}

// 确认删除分享
function deleteShareConfirm(shareId) {
    if (confirm('确定要删除这个分享链接吗？删除后将无法访问。')) {
        deleteShare(shareId);
    }
}

// 删除分享
async function deleteShare(shareId) {
    try {
        const response = await apiRequest(`/api/shares/${shareId}`, {
            method: 'DELETE'
        });
        
        const data = await response.json();
        
        if (!response.ok || !data.success) {
            throw new Error(data.error || '删除分享失败');
        }
        
        alert('删除成功！');
        await loadMyShares();
        
        // 刷新文件列表
        if (typeof loadFiles === 'function') {
            setTimeout(() => {
                loadFiles().catch(err => console.error('Failed to reload files after delete share:', err));
            }, 500);
        }
        
    } catch (error) {
        console.error('Delete share error:', error);
        alert('删除失败：' + (error.message || '未知错误'));
    }
}

// 取消好友分享确认
function cancelFriendShareConfirm(shareId) {
    if (confirm('确定要取消这个分享吗？取消后好友将无法再查看该文件。')) {
        cancelFriendShare(shareId);
    }
}

// 取消好友分享
async function cancelFriendShare(shareId) {
    try {
        const response = await apiRequest(`/api/friends/shares/${shareId}/cancel`, {
            method: 'DELETE'
        });
        
        const data = await response.json();
        
        if (!response.ok || !data.success) {
            throw new Error(data.error || '取消分享失败');
        }
        
        alert('取消分享成功！');
        await loadMyShares();
        
        // 刷新文件列表
        if (typeof loadFiles === 'function') {
            setTimeout(() => {
                loadFiles().catch(err => console.error('Failed to reload files after cancel share:', err));
            }, 500);
        }
        
    } catch (error) {
        console.error('Cancel friend share error:', error);
        alert('取消分享失败：' + (error.message || '未知错误'));
    }
}

// 关闭我的分享模态框
function closeMySharesModal(event) {
    if (event && event.target.id === 'my-shares-modal') {
        const modal = document.getElementById('my-shares-modal');
        if (modal) modal.style.display = 'none';
    } else if (!event) {
        const modal = document.getElementById('my-shares-modal');
        if (modal) modal.style.display = 'none';
    }
}

// 复制分享链接到剪贴板（用于我的分享列表）
function copyShareLinkToClipboard(url, shareId) {
    try {
        if (navigator.clipboard) {
            navigator.clipboard.writeText(url).then(() => {
                alert('分享链接已复制到剪贴板！');
            }).catch(() => {
                // 降级方案
                const input = document.getElementById(`share-url-${shareId}`);
                if (input) {
                    input.select();
                    document.execCommand('copy');
                    alert('分享链接已复制到剪贴板！');
                }
            });
        } else {
            const input = document.getElementById(`share-url-${shareId}`);
            if (input) {
                input.select();
                document.execCommand('copy');
                alert('分享链接已复制到剪贴板！');
            }
        }
    } catch (error) {
        console.error('Copy share link error:', error);
        alert('复制失败，请手动复制');
    }
}

// 导出函数到模块系统（如果存在）
if (typeof module !== 'undefined' && module.exports) {
    module.exports = {
        showShareDialog,
        closeShareModal,
        switchShareTab,
        loadShareFriendsList,
        toggleSharePassword,
        toggleShareExpiry,
        createShareLink,
        copyShareLink,
        createFriendShare,
        showMyShares,
        loadMyShares,
        deleteShareConfirm,
        deleteShare,
        cancelFriendShareConfirm,
        cancelFriendShare,
        closeMySharesModal,
        copyShareLinkToClipboard
    };
}

// 暴露函数到全局作用域（供 HTML onclick 事件使用）
// 参考V2.10.18版本：所有需要在HTML中直接调用的函数都应该暴露到window对象
if (typeof window !== 'undefined') {
    window.showShareDialog = showShareDialog;
    window.closeShareModal = closeShareModal;
    window.switchShareTab = switchShareTab;
    window.loadShareFriendsList = loadShareFriendsList;
    window.toggleSharePassword = toggleSharePassword;
    window.toggleShareExpiry = toggleShareExpiry;
    window.createShareLink = createShareLink;
    window.copyShareLink = copyShareLink;
    window.createFriendShare = createFriendShare;
    window.showMyShares = showMyShares;
    window.loadMyShares = loadMyShares;
    window.deleteShareConfirm = deleteShareConfirm;
    window.deleteShare = deleteShare;
    window.cancelFriendShareConfirm = cancelFriendShareConfirm;
    window.cancelFriendShare = cancelFriendShare;
    window.closeMySharesModal = closeMySharesModal;
    window.copyShareLinkToClipboard = copyShareLinkToClipboard;
}

