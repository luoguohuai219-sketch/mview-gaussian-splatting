/**
 * 资产模块
 * 处理文件列表、上传、删除、资产选择等功能
 */

// 全局变量（如果不存在则初始化）
if (typeof allCloudFiles === 'undefined') {
    var allCloudFiles = [];
}
if (typeof allFolders === 'undefined') {
    var allFolders = [];
}
if (typeof friendShareFiles === 'undefined') {
    var friendShareFiles = [];
}
if (typeof selectedAssetForChat === 'undefined') {
    var selectedAssetForChat = null;
}
if (typeof currentFolder === 'undefined') {
    var currentFolder = null;
}
if (typeof currentViewMode === 'undefined') {
    var currentViewMode = 'folder'; // 'folder' 或 'grid'
}

// 显示重复文件对话框
function showDuplicateFileDialog(result) {
    const modal = document.getElementById('duplicate-file-modal');
    const icon = document.getElementById('duplicate-file-icon');
    const title = document.getElementById('duplicate-file-title');
    const message = document.getElementById('duplicate-file-message');
    const tips = document.getElementById('duplicate-file-tips');
    
    if (!modal || !icon || !title || !message || !tips) return;
    
    // 根据文件位置设置不同的图标和样式
    if (result.isInTrash) {
        icon.textContent = '🗑️';
        title.textContent = '文件在回收站中';
        message.textContent = `文件"${result.filename}"已存在于回收站中。`;
        tips.style.display = 'block';
        // 更新步骤文本
        const step1 = document.getElementById('duplicate-step-1');
        const step2 = document.getElementById('duplicate-step-2');
        const step3 = document.getElementById('duplicate-step-3');
        if (step1) step1.textContent = '打开回收站';
        if (step2) step2.textContent = '找到该文件并永久删除';
        if (step3) step3.textContent = '重新上传文件';
    } else {
        icon.textContent = '📁';
        title.textContent = '文件已存在';
        message.textContent = `文件"${result.filename}"已存在于"资产"中。`;
        tips.style.display = 'block';
        tips.style.background = '#e8f5e9';
        tips.style.borderColor = '#4caf50';
        const tipDiv = tips.querySelector('div');
        if (tipDiv) {
            tipDiv.style.color = '#2e7d32';
            tipDiv.textContent = '💡 提示：';
        }
        const tipOl = tips.querySelector('ol');
        if (tipOl) {
            tipOl.style.color = '#2e7d32';
        }
        // 更新步骤文本
        const step1 = document.getElementById('duplicate-step-1');
        const step2 = document.getElementById('duplicate-step-2');
        const step3 = document.getElementById('duplicate-step-3');
        if (step1) step1.textContent = '如需替换，请先删除原文件';
        if (step2) step2.textContent = '或者重命名新文件后再上传';
        if (step3) {
            step3.textContent = '';
            step3.style.display = 'none';
        }
    }
    
    modal.style.display = 'block';
}

// 关闭重复文件对话框
function closeDuplicateFileDialog() {
    const modal = document.getElementById('duplicate-file-modal');
    if (!modal) return;
    
    modal.style.display = 'none';
    
    // 重置样式
    const tips = document.getElementById('duplicate-file-tips');
    if (tips) {
        tips.style.background = '#fff3cd';
        tips.style.borderColor = '#ffc107';
        const tipDiv = tips.querySelector('div');
        if (tipDiv) {
            tipDiv.style.color = '#856404';
            tipDiv.textContent = '💡 解决方法：';
        }
        const tipOl = tips.querySelector('ol');
        if (tipOl) {
            tipOl.style.color = '#856404';
        }
        const step3 = document.getElementById('duplicate-step-3');
        if (step3) {
            step3.style.display = 'list-item';
        }
    }
}

// 获取资产类型标签
function getAssetTypeLabel(type) {
    const labels = {
        'mview': '3D模型',
        'ply': 'PLY文件',
        'obj': 'OBJ模型',
        'image': '图片',
        'video': '视频',
        'audio': '音频',
        'composition': '组合'
    };
    return labels[type] || type;
}

// 打开资产选择器（用于聊天中分享资产）
async function openAssetSelector() {
    // 🔒 数据隔离：管理员查看模式下不能分享资产
    const urlParams = new URLSearchParams(window.location.search);
    const adminViewUserId = urlParams.get('adminViewUserId');
    if (adminViewUserId) {
        alert('管理员查看模式下不能分享资产');
        return;
    }
    
    const userInfo = getUserInfo();
    if (!userInfo) {
        alert('请先登录');
        return;
    }
    
    const modal = document.getElementById('asset-selector-modal');
    const loading = document.getElementById('asset-selector-loading');
    const grid = document.getElementById('asset-selector-grid');
    const empty = document.getElementById('asset-selector-empty');
    
    if (!modal || !loading || !grid || !empty) return;
    
    modal.style.display = 'flex';
    loading.style.display = 'block';
    grid.style.display = 'none';
    empty.style.display = 'none';
    
    try {
        // 获取当前用户的资产列表
        const response = await apiRequest('/api/assets');
        const data = await response.json();
        
        if (!data.assets || data.assets.length === 0) {
            loading.style.display = 'none';
            empty.style.display = 'block';
            return;
        }
        
        const placeholderSvg = 'data:image/svg+xml;base64,PHN2ZyB3aWR0aD0iMTUwIiBoZWlnaHQ9IjE1MCIgeG1sbnM9Imh0dHA6Ly93d3cudzMub3JnLzIwMDAvc3ZnIj48cmVjdCB3aWR0aD0iMTAwJSIgaGVpZ2h0PSIxMDAlIiBmaWxsPSIjZjVmNWY1Ii8+PHRleHQgeD0iNTAlIiB5PSI1MCUiIGZvbnQtc2l6ZT0iMTQiIGZpbGw9IiM5OTkiIHRleHQtYW5jaG9yPSJtaWRkbGUiIGRvbWluYW50LWJhc2VsaW5lPSJtaWRkbGUiPuWVhuWTgeS4ujwvdGV4dD48L3N2Zz4=';
        grid.innerHTML = data.assets.map(asset => {
            const thumbUrl = asset.thumbnailUrl || '/api/assets/' + asset.id + '/thumbnail';
            const typeLabel = getAssetTypeLabel(asset.type);
            const escapedName = escapeHtml(asset.name);
            return `
                <div onclick="selectAssetForChat(${asset.id}, '${escapedName.replace(/'/g, "\\'")}', '${asset.type}', '${(thumbUrl || '').replace(/'/g, "\\'")}')" 
                     style="cursor: pointer; border: 2px solid #e0e0e0; border-radius: 8px; overflow: hidden; transition: all 0.3s; background: #fff;"
                     onmouseover="this.style.borderColor='#667eea'; this.style.transform='translateY(-2px)'; this.style.boxShadow='0 4px 12px rgba(0,0,0,0.1)';"
                     onmouseout="this.style.borderColor='#e0e0e0'; this.style.transform='translateY(0)'; this.style.boxShadow='none';">
                    <div style="width: 100%; padding-top: 100%; position: relative; overflow: hidden; background: #f5f5f5;">
                        <img src="${placeholderSvg}" alt="${escapedName}" data-asset-id="${asset.id}" data-selector-thumb="1"
                             style="position: absolute; top: 0; left: 0; width: 100%; height: 100%; object-fit: cover;">
                    </div>
                    <div style="padding: 8px;">
                        <div style="font-size: 12px; font-weight: 600; color: #333; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;" title="${escapedName}">
                            ${escapedName}
                        </div>
                        <div style="font-size: 11px; color: #666; margin-top: 4px;">${typeLabel}</div>
                    </div>
                </div>
            `;
        }).join('');
        
        loading.style.display = 'none';
        grid.style.display = 'grid';
        if (typeof loadChatThumbnailWithAuth === 'function') {
            grid.querySelectorAll('img[data-selector-thumb][data-asset-id]').forEach(function(img) {
                const id = parseInt(img.dataset.assetId, 10);
                if (id) loadChatThumbnailWithAuth(img, id);
            });
        }
    } catch (error) {
        console.error('加载资产失败:', error);
        alert('加载资产失败');
        closeAssetSelector();
    }
}

// 关闭资产选择器
function closeAssetSelector(event) {
    if (event && event.target.id !== 'asset-selector-modal') {
        return;
    }
    const modal = document.getElementById('asset-selector-modal');
    if (modal) {
        modal.style.display = 'none';
    }
}

// 选择资产用于聊天
async function selectAssetForChat(assetId, assetName, assetType, thumbUrl) {
    // 🔧 修复问题12：使用统一的状态管理
    if (typeof ChatState !== 'undefined') {
        ChatState.setSelectedAsset({ id: assetId, name: assetName, type: assetType, thumbUrl });
    } else {
        // 向后兼容
        selectedAssetForChat = { id: assetId, name: assetName, type: assetType, thumbUrl };
        if (typeof window !== 'undefined') {
            window.selectedAssetForChat = selectedAssetForChat;
        }
    }
    
    // 关闭资产选择器
    closeAssetSelector();
    
    // 显示选中的资产预览（在聊天输入框上方）
    const preview = document.getElementById('selected-asset-preview');
    const thumbImg = document.getElementById('selected-asset-thumb');
    const nameDiv = document.getElementById('selected-asset-name');
    const typeDiv = document.getElementById('selected-asset-type');
    
    if (thumbImg && nameDiv && typeDiv) {
        thumbImg.alt = assetName;
        if (typeof loadChatThumbnailWithAuth === 'function') {
            loadChatThumbnailWithAuth(thumbImg, assetId);
        } else {
            thumbImg.src = thumbUrl || '';
        }
        nameDiv.textContent = assetName;
        typeDiv.textContent = getAssetTypeLabel(assetType);
        if (preview) {
            preview.style.display = 'block';
        }
    }
    
    // 自动填充消息内容
    const input = document.getElementById('chat-message-input');
    if (input) {
        input.value = `分享了：${assetName}`;
        input.focus();
    }
    
    // 聊天场景：不打开分享对话框，直接在聊天输入框中准备发送
    // 用户可以编辑消息内容，然后点击发送按钮直接发送给当前聊天的好友
}

// 取消资产选择
function cancelAssetSelection() {
    // 🔧 修复问题12：使用统一的状态管理
    if (typeof ChatState !== 'undefined') {
        ChatState.clearSelectedAsset();
    } else {
        // 向后兼容
        selectedAssetForChat = null;
        if (typeof window !== 'undefined') {
            window.selectedAssetForChat = null;
        }
    }
    
    const preview = document.getElementById('selected-asset-preview');
    const input = document.getElementById('chat-message-input');
    if (preview) {
        preview.style.display = 'none';
    }
    if (input) {
        input.value = '';
        if (typeof autoResizeChatMessageInput === 'function') autoResizeChatMessageInput(input);
    }
}

// 通过API加载聊天缩略图（带Token）
async function loadChatThumbnailWithAuth(imgElement, assetId) {
    if (!imgElement) return;
    
    console.log('[Thumbnail] Starting load for asset:', assetId);
    
    try {
        const response = await apiRequest(`/api/assets/${assetId}/thumbnail`, {
            method: 'GET'
        });
        
        console.log('[Thumbnail] Response status:', response.status, 'for asset:', assetId);
        
        if (response.ok) {
            const contentType = response.headers.get('content-type') || '';
            const blob = await response.blob();
            
            console.log('[Thumbnail] Received blob:', {
                assetId,
                contentType,
                size: blob.size,
                isSVG: contentType.includes('image/svg+xml')
            });
            
            // 如果返回的是 SVG 占位图（image/svg+xml），保持显示占位图，不报错
            if (contentType.includes('image/svg+xml') && blob.size < 1000) {
                // 占位图通常很小且是 SVG 格式（< 1KB），保持当前占位图即可
                console.log('[Thumbnail] Keeping placeholder for asset:', assetId);
                imgElement.onerror = null;
                return;
            }
            
            // 对于真实缩略图（即使 blob.size 较大），都转换为 blob URL 显示
            const url = URL.createObjectURL(blob);
            console.log('[Thumbnail] Created blob URL for asset:', assetId, 'URL:', url.substring(0, 50));
            imgElement.src = url;
            imgElement.onerror = null; // 清除错误处理，避免循环
        } else {
            // 如果请求失败，保持占位符
            console.warn('[Thumbnail] Request failed:', response.status, 'for asset:', assetId);
            imgElement.onerror = null;
        }
    } catch (error) {
        console.warn('[Thumbnail] Load error for asset', assetId + ':', error.message);
        imgElement.onerror = null;
    }
}

// 注意：loadFiles 和 renderFileGrid 函数非常复杂，包含大量业务逻辑
// 这些函数暂时保留在 index.html 中，后续可以逐步迁移
// 这里只提供基础的工具函数

// 导出函数
if (typeof module !== 'undefined' && module.exports) {
    module.exports = {
        showDuplicateFileDialog,
        closeDuplicateFileDialog,
        getAssetTypeLabel,
        openAssetSelector,
        closeAssetSelector,
        selectAssetForChat,
        cancelAssetSelection,
        loadChatThumbnailWithAuth
    };
}

// 暴露函数到全局作用域（供 HTML onclick 事件使用）
// 参考V2.10.18版本：所有需要在HTML中直接调用的函数都应该暴露到window对象
if (typeof window !== 'undefined') {
    window.closeDuplicateFileDialog = closeDuplicateFileDialog;
    window.openAssetSelector = openAssetSelector;
    window.cancelAssetSelection = cancelAssetSelection;
    window.loadChatThumbnailWithAuth = loadChatThumbnailWithAuth;
    
    console.log('[assets.js] Functions exported:', {
        loadChatThumbnailWithAuth: typeof window.loadChatThumbnailWithAuth,
        openAssetSelector: typeof window.openAssetSelector
    });
}