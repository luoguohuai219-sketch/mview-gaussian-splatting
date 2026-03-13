/**
 * 聊天模块
 * 处理聊天消息发送、接收、渲染等功能
 */

// 辅助函数：转义HTML（如果不存在）
if (typeof escapeHtml === 'undefined') {
    function escapeHtml(text) {
        const div = document.createElement('div');
        div.textContent = text;
        return div.innerHTML;
    }
}

// 🔧 修复问题12：统一前端状态管理
// 使用单一数据源管理聊天状态
const ChatState = {
    currentChatFriendId: null,
    currentChatFriendInfo: null,
    currentChatGroupId: null,
    currentChatGroupInfo: null,
    selectedAssetForChat: null,
    chatRefreshInterval: null,
    isGroupChat: false,
    
    // 更新状态的方法
    setFriendChat(friendId, friendInfo) {
        this.currentChatFriendId = friendId;
        this.currentChatFriendInfo = friendInfo;
        this.currentChatGroupId = null;
        this.currentChatGroupInfo = null;
        this.isGroupChat = false;
        this.updateWindowState();
    },
    
    setGroupChat(groupId, groupInfo) {
        this.currentChatGroupId = groupId;
        this.currentChatGroupInfo = groupInfo;
        this.currentChatFriendId = null;
        this.currentChatFriendInfo = null;
        this.isGroupChat = true;
        this.updateWindowState();
    },
    
    clearChat() {
        this.currentChatFriendId = null;
        this.currentChatFriendInfo = null;
        this.currentChatGroupId = null;
        this.currentChatGroupInfo = null;
        this.isGroupChat = false;
        this.updateWindowState();
    },
    
    updateWindowState() {
        // 同步到 window 对象，供其他代码使用
        if (typeof window !== 'undefined') {
            window.currentChatFriendId = this.currentChatFriendId;
            window.currentChatFriendInfo = this.currentChatFriendInfo;
            window.currentChatGroupId = this.currentChatGroupId;
            window.currentChatGroupInfo = this.currentChatGroupInfo;
            window.isGroupChat = this.isGroupChat;
            window.selectedAssetForChat = this.selectedAssetForChat;
        }
    },
    
    setSelectedAsset(asset) {
        this.selectedAssetForChat = asset;
        this.updateWindowState();
    },
    
    clearSelectedAsset() {
        this.selectedAssetForChat = null;
        this.updateWindowState();
    },
    
    setRefreshInterval(interval) {
        if (this.chatRefreshInterval) {
            clearInterval(this.chatRefreshInterval);
        }
        this.chatRefreshInterval = interval;
    },
    
    clearRefreshInterval() {
        if (this.chatRefreshInterval) {
            clearInterval(this.chatRefreshInterval);
            this.chatRefreshInterval = null;
        }
    }
};

// 向后兼容：暴露到全局作用域
if (typeof window !== 'undefined') {
    window.ChatState = ChatState;
    // 初始化 window 对象的状态
    ChatState.updateWindowState();
}

// 向后兼容：使用 defineProperty 确保同步（支持多次加载）
// 辅助函数：安全地定义属性（支持重新定义）
function defineChatProperty(name, getter, setter) {
    // 如果属性已存在，先尝试删除
    if (window.hasOwnProperty(name)) {
        try {
            // 尝试删除旧属性
            const descriptor = Object.getOwnPropertyDescriptor(window, name);
            if (descriptor && !descriptor.configurable) {
                // 如果不可配置，尝试重新配置为可配置
                Object.defineProperty(window, name, {
                    configurable: true,
                    get: getter,
                    set: setter
                });
                return;
            } else {
                delete window[name];
            }
        } catch (e) {
            // 如果删除失败，尝试直接重新定义（如果可配置）
            try {
                Object.defineProperty(window, name, {
                    configurable: true,
                    enumerable: true,
                    get: getter,
                    set: setter
                });
                return;
            } catch (e2) {
                console.warn(`[chat.js] 无法重新定义属性 ${name}，使用现有属性:`, e2);
                return;
            }
        }
    }
    
    // 定义新属性（允许重新配置）
    try {
        Object.defineProperty(window, name, {
            configurable: true,  // ✅ 允许重新配置（支持多次加载）
            enumerable: true,
            get: getter,
            set: setter
        });
    } catch (e) {
        console.warn(`[chat.js] 定义属性 ${name} 失败:`, e);
    }
}

// 使用安全函数定义属性
defineChatProperty('currentChatFriendId', 
    () => ChatState.currentChatFriendId,
    (val) => { ChatState.currentChatFriendId = val; }
);

defineChatProperty('currentChatGroupId',
    () => ChatState.currentChatGroupId,
    (val) => { ChatState.currentChatGroupId = val; }
);

defineChatProperty('isGroupChat',
    () => ChatState.isGroupChat,
    (val) => { ChatState.isGroupChat = val; }
);

// 向后兼容：保留其他全局变量的直接赋值（不使用 defineProperty）
// 这些变量由 ChatState.updateWindowState() 管理，不需要 defineProperty
if (typeof window !== 'undefined') {
    window.currentChatFriendInfo = ChatState.currentChatFriendInfo;
    window.currentChatGroupInfo = ChatState.currentChatGroupInfo;
    window.selectedAssetForChat = ChatState.selectedAssetForChat;
    window.chatRefreshInterval = ChatState.chatRefreshInterval;
}

// 打开与好友的聊天界面
async function openChatWithFriend(friendId, friendName, friendAvatar, friendPhone = null) {
    const userInfo = getUserInfo();
    if (!userInfo) {
        alert('请先登录');
        return;
    }

    // 🔧 修复问题12：使用统一的状态管理
    ChatState.setFriendChat(friendId, {
        id: friendId,
        nickname: friendName || '好友',
        avatar: friendAvatar || ''
    });
    
    console.log('打开聊天，好友信息:', currentChatFriendInfo);
    
    // 更新聊天界面头部
    document.getElementById('chat-friend-name-text').textContent = friendName || '好友';
    var aiBadge = document.getElementById('chat-ai-badge');
    if (aiBadge) aiBadge.style.display = (friendId === 0 || friendId < 0) ? 'inline-block' : 'none';
    const detailsAvatar = document.getElementById('chat-details-avatar');
    
    // 同步到聊天详情面板头像（头部已去掉头像图标）
    if (detailsAvatar) {
    // 🔧 系统客服助手特殊处理（ID=0）
    if (friendId === 0) {
        detailsAvatar.innerHTML = '<div style="width: 100%; height: 100%; background: linear-gradient(135deg, #667eea 0%, #764ba2 100%); border-radius: 12px; display: flex; align-items: center; justify-content: center; font-size: 28px; color: white;">💬</div>';
        // 显示反馈类型选择器
        const feedbackSelector = document.getElementById('feedback-type-selector');
        if (feedbackSelector) {
            feedbackSelector.style.display = 'block';
        }
    } else {
        // 隐藏反馈类型选择器
        const feedbackSelector = document.getElementById('feedback-type-selector');
        if (feedbackSelector) {
            feedbackSelector.style.display = 'none';
        }
        // 清除已选择的反馈类型
        if (typeof window.selectedFeedbackType !== 'undefined') {
            window.selectedFeedbackType = null;
            // 清除所有按钮的active状态
            document.querySelectorAll('.feedback-type-btn').forEach(btn => {
                btn.classList.remove('active');
                const type = btn.dataset.type;
                const colors = {
                    bug: { bg: '#fff', color: '#dc3545', border: '#dc3545' },
                    feature: { bg: '#fff', color: '#4caf50', border: '#4caf50' },
                    question: { bg: '#fff', color: '#ff9800', border: '#ff9800' },
                    other: { bg: '#fff', color: '#9e9e9e', border: '#9e9e9e' }
                };
                const style = colors[type] || colors.other;
                btn.style.background = style.bg;
                btn.style.color = style.color;
                btn.style.borderColor = style.border;
            });
        }
        if (friendAvatar) {
            // 规范化头像URL确保一致性
            const normalizedAvatarUrl = normalizeAvatarUrl(friendAvatar, true);
            const defaultAvatar = getDefaultAvatarHTML(friendId, friendPhone, 24, 'width: 100%; height: 100%; border-radius: 12px; background: linear-gradient(135deg, #667eea 0%, #764ba2 100%); display: flex; align-items: center; justify-content: center;');
            detailsAvatar.innerHTML = `<img src="${normalizedAvatarUrl}" alt="${friendName}" style="width: 100%; height: 100%; object-fit: cover; border-radius: 12px;" onerror="this.parentElement.innerHTML='${defaultAvatar.replace(/'/g, "\\'")}'; this.onerror=null;">`;
        } else {
            const defaultAvatar = getDefaultAvatarHTML(friendId, friendPhone, 24, 'width: 100%; height: 100%; border-radius: 12px; background: linear-gradient(135deg, #667eea 0%, #764ba2 100%); display: flex; align-items: center; justify-content: center;');
            detailsAvatar.innerHTML = defaultAvatar;
        }
    }
    }
    
    // 显示聊天模态框（与广场笔记一致最大化显示）
    document.getElementById('chat-modal').style.display = 'flex';
    
    // 加载聊天记录（第一次打开，滚动到底部）
    await loadChatMessages(friendId, false, true);
    
    // 始终启动 5 秒轮询兜底，与 index.html 一致，保证消息能实时/定期更新
    ChatState.setRefreshInterval(setInterval(() => {
        if (ChatState.currentChatFriendId === friendId) {
            loadChatMessages(friendId, true, false); // 静默刷新，不滚动
        }
    }, 5000));
    
    // 聚焦输入框
    document.getElementById('chat-message-input').focus();
}

// 打开群聊界面（isCreator 可选，用于群详情中显示「解散该群」或「退出群聊」）
async function openChatWithGroup(groupId, groupName, groupColor, isCreator) {
    const userInfo = getUserInfo();
    if (!userInfo) {
        alert('请先登录');
        return;
    }

    // 🔧 修复问题12：使用统一的状态管理
    ChatState.setGroupChat(groupId, {
        id: groupId,
        name: groupName || '群',
        color: groupColor || '#667eea',
        isCreator: !!isCreator
    });
    
    console.log('打开群，群信息:', currentChatGroupInfo);
    
    // 更新聊天界面头部
    document.getElementById('chat-friend-name-text').textContent = groupName || '群';
    var aiBadge = document.getElementById('chat-ai-badge');
    if (aiBadge) aiBadge.style.display = 'none';
    const detailsAvatar = document.getElementById('chat-details-avatar');
    // 群聊头像：同步到聊天详情面板（头部已去掉头像图标）
    if (detailsAvatar) {
        detailsAvatar.innerHTML = `
        <div style="width: 100%; height: 100%; background: ${groupColor || '#667eea'}; border-radius: 8px; position: relative; overflow: hidden; border: 1px solid rgba(0,0,0,0.08);">
            <div style="position: absolute; top: 0; left: 0; width: 100%; height: 100%; display: grid; grid-template-columns: 1fr 1fr; grid-template-rows: 1fr 1fr; gap: 1px; background: ${groupColor || '#667eea'};">
                <div style="background: rgba(255,255,255,0.25); display: flex; align-items: center; justify-content: center; font-size: 10px;">👤</div>
                <div style="background: rgba(255,255,255,0.25); display: flex; align-items: center; justify-content: center; font-size: 10px;">👤</div>
                <div style="background: rgba(255,255,255,0.25); display: flex; align-items: center; justify-content: center; font-size: 10px;">👤</div>
                <div style="background: rgba(255,255,255,0.25); display: flex; align-items: center; justify-content: center; font-size: 10px;">👤</div>
            </div>
        </div>
    `;
    }
    
    // 显示聊天模态框（与广场笔记一致最大化显示），并记录当前聊天目标
    var chatModal = document.getElementById('chat-modal');
    if (chatModal) {
        chatModal.dataset.currentGroupId = String(groupId);
        chatModal.dataset.currentFriendId = '';
        chatModal.style.display = 'flex';
    }
    
    // 加载群聊消息记录（第一次打开，滚动到底部）
    loadGroupChatMessages(groupId, false, true);
    
    // 始终启动 5 秒轮询兜底，保证群消息能更新
    ChatState.setRefreshInterval(setInterval(() => {
        if (ChatState.currentChatGroupId === groupId && ChatState.isGroupChat) {
            loadGroupChatMessages(groupId, true, false);
        }
    }, 5000));
    
    // 聚焦输入框
    document.getElementById('chat-message-input').focus();
}

// 上次渲染的群聊消息签名（静默刷新时无变化不重绘，防止闪烁）
let lastGroupChatMessagesSignature = '';

// 加载群聊消息记录
async function loadGroupChatMessages(groupId, silent = false, scrollToBottom = true) {
    const messagesContainer = document.getElementById('chat-messages-container');
    
    if (!silent) {
        messagesContainer.innerHTML = '<div style="text-align: center; color: #999; padding: 20px;">加载消息中...</div>';
    }
    
    try {
        let apiUrl = `/api/messages/group/${groupId}?limit=50&offset=0`;
        
        const response = await apiRequest(apiUrl);
        const data = await response.json();
        
        if (!response.ok || !data.success) {
            throw new Error(data.error || '加载消息失败');
        }
        
        const messages = data.messages || [];
        const n = messages.length;
        const lastMsg = messages[n - 1];
        const signature = 'g-' + groupId + '-' + n + '-' + (lastMsg ? (lastMsg.id + '-' + (lastMsg.updated_at || lastMsg.created_at || '')) : '');
        if (silent && signature === lastGroupChatMessagesSignature) {
            return;
        }
        lastGroupChatMessagesSignature = signature;
        
        renderGroupChatMessages(messages);
        
        // 只在需要时滚动到底部（第一次打开或发送新消息后）
        if (scrollToBottom) {
            setTimeout(() => {
                messagesContainer.scrollTop = messagesContainer.scrollHeight;
            }, 100);
        }
    } catch (error) {
        console.error('Load group chat messages error:', error);
        if (!silent) {
            messagesContainer.innerHTML = `<div style="text-align: center; color: #dc3545; padding: 20px;">加载失败: ${error.message}</div>`;
        }
    }
}

// 渲染群聊消息（显示发送者名称，功能与私聊对齐）
function renderGroupChatMessages(messages) {
    // 如果 index.html 中有完整版本的 renderGroupChatMessages，优先使用它
    if (typeof window.renderGroupChatMessages === 'function' && window.renderGroupChatMessages !== renderGroupChatMessages) {
        return window.renderGroupChatMessages(messages);
    }
    
    // 否则使用当前版本（简化版，完整版在 index.html 中）
    const messagesContainer = document.getElementById('chat-messages-container');
    const userInfo = getUserInfo();
    const currentUserId = userInfo ? userInfo.id : null;
    
    if (messages.length === 0) {
        messagesContainer.innerHTML = '<div style="text-align: center; color: #999; padding: 40px;">还没有消息，开始聊天吧！</div>';
        return;
    }
    
    messagesContainer.innerHTML = messages.map(msg => {
        const isSent = msg.sender_id === currentUserId;
        const time = new Date(msg.created_at).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' });
        const senderName = msg.sender_nickname || msg.sender_phone || '用户';
        const isAssetMessage = msg.message_type === 5 && msg.asset_id;
        
        let messageContent = '';
        if (isAssetMessage) {
            // 资产分享消息 - 显示缩略图（与私聊对齐），支持「分享了：」与「分享了:」
            let assetDisplayName = (msg.content || '').replace(/^分享了[：:]\s*/, '').replace(/\.(mview|ply|obj|jpg|jpeg|png|gif|webp|mp4|webm|mov)$/i, '');
            const senderId = msg.sender_id;
            const shareId = msg.share_id || msg.shareId || null;
            const shareStatus = msg.share_status !== undefined ? msg.share_status : null;
            const isRecalled = shareStatus === 2;
            
            if (isRecalled) {
                messageContent = `
                    <div style="font-size: 13px; color: ${isSent ? 'rgba(255,255,255,0.5)' : '#999'}; text-align: center; padding: 8px 12px;">
                        ${isSent ? '你' : senderName}撤回了一条消息
                    </div>
                `;
            } else {
                const thumbUrl = `/api/assets/${msg.asset_id}/thumbnail?_t=${Date.now()}`;
                const onclickHandler = `viewChatSharedAsset(${msg.asset_id}, '${escapeHtml(assetDisplayName)}', '${thumbUrl}', ${senderId}${shareId ? ', ' + shareId : ''})`;
                const placeholderSvg = 'data:image/svg+xml;base64,PHN2ZyB3aWR0aD0iMjAwIiBoZWlnaHQ9IjIwMCIgeG1sbnM9Imh0dHA6Ly93d3cudzMub3JnLzIwMDAvc3ZnIj48cmVjdCB3aWR0aD0iMjAwIiBoZWlnaHQ9IjIwMCIgZmlsbD0iI2U4ZTVmZiIvPjx0ZXh0IHg9IjUwJSIgeT0iNDUlIiBmb250LXNpemU9IjE0IiBmaWxsPSIjNjY3ZWVhIiB0ZXh0LWFuY2hvcj0ibWlkZGxlIiBkb21pbmFudC1iYXNlbGluZT0ibWlkZGxlIj7nu4/loLTniYc8L3RleHQ+PC9zdmc+';
                // 不用 img src 直连 API（无 Auth 会返回占位图），先占位，渲染后由 loadChatThumbnailsWithAuth 用带 Token 的请求加载
                const recallButton = isSent ? `
                    <div onclick="event.stopPropagation(); ${shareId ? `recallChatShare(${shareId}, this)` : `findAndRecallShare(${msg.asset_id}, ${senderId}, this)`}" 
                         style="position: absolute; top: 6px; right: 6px; background: ${shareId ? 'rgba(0,0,0,0.65)' : 'rgba(255,152,0,0.65)'}; color: white; padding: 6px 12px; border-radius: 6px; font-size: 13px; font-weight: 600; cursor: pointer; z-index: 10; box-shadow: 0 2px 4px rgba(0,0,0,0.2);"
                         onmouseover="this.style.background='${shareId ? 'rgba(244,67,54,0.85)' : 'rgba(255,152,0,0.85)'}'; this.style.transform='scale(1.05)';"
                         onmouseout="this.style.background='${shareId ? 'rgba(0,0,0,0.65)' : 'rgba(255,152,0,0.65)'}'; this.style.transform='scale(1)';"
                         title="撤回此分享${shareId ? '' : '（需要查找分享记录）'}">
                        撤回
                    </div>
                ` : '';
                messageContent = `
                    <div style="font-size: 13px; line-height: 1.5; margin-bottom: 8px; color: ${isSent ? 'rgba(255,255,255,0.9)' : '#666'};">${escapeHtml(assetDisplayName)}</div>
                    <div onclick="${onclickHandler}" style="cursor: pointer; border-radius: 8px; overflow: hidden; background: ${isSent ? 'rgba(255,255,255,0.15)' : '#f8f9fa'}; transition: all 0.2s; position: relative;"
                         onmouseover="this.style.transform='scale(1.02)'; this.style.boxShadow='0 2px 8px rgba(0,0,0,0.15)';"
                         onmouseout="this.style.transform='scale(1)'; this.style.boxShadow='none';">
                        ${recallButton}
                        <img src="${placeholderSvg}" alt="${escapeHtml(assetDisplayName)}" style="width: 200px; height: 200px; object-fit: cover; display: block;" data-asset-id="${msg.asset_id}" data-chat-thumb-asset="1">
                        <div style="position: absolute; bottom: 4px; right: 4px; background: rgba(0,0,0,0.5); color: white; padding: 2px 6px; border-radius: 4px; font-size: 10px;">点击查看</div>
                    </div>
                `;
            }
        } else {
            // 兜底：内容像「分享了: 文件名」但无 asset_id（历史消息）→ 显示占位卡片，后续用「收到的分享」匹配真实缩略图
            const shareTextMatchC = (msg.content || '').match(/^分享了[：:]\s*(.+)$/);
            if (shareTextMatchC) {
                const rawFileNameC = shareTextMatchC[1].trim();
                const fileNameC = escapeHtml(rawFileNameC);
                const fileNameAttrC = rawFileNameC.replace(/"/g, '&quot;').replace(/</g, '&lt;');
                const fileNameJsEscC = (rawFileNameC || '').replace(/\\/g, '\\\\').replace(/'/g, "\\'");
                const placeholderSvgC = 'data:image/svg+xml;base64,PHN2ZyB3aWR0aD0iMjAwIiBoZWlnaHQ9IjIwMCIgeG1sbnM9Imh0dHA6Ly93d3cudzMub3JnLzIwMDAvc3ZnIj48cmVjdCB3aWR0aD0iMjAwIiBoZWlnaHQ9IjIwMCIgZmlsbD0iI2U4ZTVmZiIvPjx0ZXh0IHg9IjUwJSIgeT0iNDAlIiBmb250LXNpemU9IjE0IiBmaWxsPSIjNjY3ZWVhIiB0ZXh0LWFuY2hvcj0ibWlkZGxlIiBkb21pbmFudC1iYXNlbGluZT0ibWlkZGxlIj7wn5O2PC90ZXh0Pjx0ZXh0IHg9IjUwJSIgeT0iNTUlIiBmb250LXNpemU9IjEyIiBmaWxsPSIjOTk5IiB0ZXh0LWFuY2hvcj0ibWlkZGxlIiBkb21pbmFudC1iYXNlbGluZT0ibWlkZGxlIj7nu4/loLTniYc8L3RleHQ+PC9zdmc+';
                const recallBtnHistoryC = isSent ? `<div onclick="event.stopPropagation(); if (typeof findAndRecallShareByFileName === 'function') findAndRecallShareByFileName('${fileNameJsEscC}', ${msg.sender_id}, this)" style="position: absolute; top: 6px; right: 6px; background: rgba(0,0,0,0.65); color: white; padding: 6px 12px; border-radius: 6px; font-size: 13px; font-weight: 600; cursor: pointer; z-index: 10;">撤回</div>` : '';
                messageContent = `<div style="font-size: 13px; line-height: 1.5; margin-bottom: 8px; color: ${isSent ? 'rgba(255,255,255,0.9)' : '#666'};">${fileNameC}</div><div style="border-radius: 8px; overflow: hidden; background: ${isSent ? 'rgba(255,255,255,0.15)' : '#f8f9fa'}; position: relative;">${recallBtnHistoryC}<img src="${placeholderSvgC}" alt="暂无缩略图" data-history-share-filename="${fileNameAttrC}" style="width: 200px; height: 200px; object-fit: cover; display: block;" crossorigin="use-credentials"><div style="position: absolute; bottom: 4px; right: 4px; background: rgba(0,0,0,0.5); color: white; padding: 2px 6px; border-radius: 4px; font-size: 10px;">历史分享</div></div>`;
            } else {
                messageContent = `<div style="font-size: 14px; line-height: 1.5; white-space: pre-wrap;">${escapeHtml(msg.content)}</div>`;
            }
        }
        
        // 发送者头像（群聊中显示发送者头像）
        const senderAvatar = msg.sender_avatar || null;
        const avatarHtml = !isSent ? `
            <div style="width: 36px; height: 36px; border-radius: 50%; overflow: hidden; background: #e0e0e0; flex-shrink: 0; margin-right: 8px;">
                ${senderAvatar ? 
                    `<img src="${senderAvatar}" alt="${escapeHtml(senderName)}" style="width: 100%; height: 100%; object-fit: cover;" onerror="this.parentElement.innerHTML='👤'; this.onerror=null;">` : 
                    '<div style="width: 100%; height: 100%; display: flex; align-items: center; justify-content: center; font-size: 20px;">👤</div>'
                }
            </div>
        ` : '';
        
        return `
            <div style="display: flex; justify-content: ${isSent ? 'flex-end' : 'flex-start'}; margin-bottom: 12px; align-items: flex-end;">
                ${avatarHtml}
                <div style="max-width: 70%;">
                    ${!isSent ? `<div style="font-size: 12px; color: #999; margin-bottom: 4px; padding-left: 4px;">${escapeHtml(senderName)}</div>` : ''}
                    <div style="background: ${isSent ? 'linear-gradient(135deg, #667eea 0%, #764ba2 100%)' : '#fff'}; color: ${isSent ? '#fff' : '#333'}; padding: 10px 14px; border-radius: ${isSent ? '18px 18px 4px 18px' : '18px 18px 18px 4px'}; box-shadow: 0 1px 3px rgba(0,0,0,0.12); word-wrap: break-word;">
                        ${messageContent}
                        <div style="font-size: 11px; color: ${isSent ? 'rgba(255,255,255,0.7)' : '#999'}; margin-top: 4px; text-align: right;">${time}</div>
                    </div>
                </div>
            </div>
        `;
    }).join('');
    if (typeof window.fillHistoryShareThumbnails === 'function') {
        window.fillHistoryShareThumbnails(messagesContainer);
    }
    loadChatThumbnailsInContainer(messagesContainer);
}

function loadChatThumbnailsInContainer(container) {
    if (!container) return;
    const imgs = container.querySelectorAll('img[data-chat-thumb-asset][data-asset-id]');
    console.log('[Thumbnail] Loading thumbnails in container, found', imgs.length, 'images');
    imgs.forEach(function(img) {
        const assetId = parseInt(img.dataset.assetId, 10);
        console.log('[Thumbnail] Processing image with asset ID:', assetId, 'loadChatThumbnailWithAuth available:', typeof loadChatThumbnailWithAuth);
        if (assetId && typeof loadChatThumbnailWithAuth === 'function') {
            loadChatThumbnailWithAuth(img, assetId);
        }
    });
}

// 关闭聊天模态框
function closeChatModal(event) {
    if (event && event.target.id === 'chat-modal') {
        document.getElementById('chat-modal').style.display = 'none';
    } else if (!event) {
        document.getElementById('chat-modal').style.display = 'none';
    }
    
    // 关闭表情选择器
    const emojiPicker = document.getElementById('emoji-picker');
    if (emojiPicker) {
        emojiPicker.style.display = 'none';
    }
    
    // 关闭聊天详情面板
    if (typeof closeChatDetailsPanel === 'function') closeChatDetailsPanel();
    
    // 刷新会话列表（确保主动发起的对话立即出现在列表中，参考微信）
    if (typeof loadChatSessionList === 'function') loadChatSessionList();
    
    // 🔧 修复问题12：使用统一的状态管理
    ChatState.clearRefreshInterval();
    ChatState.clearChat();
}

// 切换表情选择器显示/隐藏
function toggleEmojiPicker() {
    const emojiPicker = document.getElementById('emoji-picker');
    if (!emojiPicker) return;
    
    if (emojiPicker.style.display === 'none' || !emojiPicker.style.display) {
        emojiPicker.style.display = 'block';
    } else {
        emojiPicker.style.display = 'none';
    }
}

// 插入表情到输入框
function insertEmoji(emoji) {
    const messageInput = document.getElementById('chat-message-input');
    if (!messageInput) return;
    
    const start = messageInput.selectionStart || 0;
    const end = messageInput.selectionEnd || 0;
    const text = messageInput.value;
    
    // 在光标位置插入表情
    const newText = text.substring(0, start) + emoji + text.substring(end);
    messageInput.value = newText;
    
    // 设置光标位置到插入表情之后
    const newPosition = start + emoji.length;
    messageInput.setSelectionRange(newPosition, newPosition);
    
    // 聚焦输入框
    messageInput.focus();
    
    // 更新 textarea 高度（若为 textarea）
    if (typeof autoResizeChatMessageInput === 'function') autoResizeChatMessageInput(messageInput);
    
    // 关闭表情选择器
    toggleEmojiPicker();
}

// 初始化表情选择器点击外部关闭
function initEmojiPickerClickOutside() {
    document.addEventListener('click', function(event) {
        const emojiPicker = document.getElementById('emoji-picker');
        const emojiButton = document.getElementById('emoji-button');
        
        if (emojiPicker && emojiButton) {
            if (!emojiPicker.contains(event.target) && !emojiButton.contains(event.target)) {
                emojiPicker.style.display = 'none';
            }
        }
    });
}

// 加载聊天记录（优先使用 index.html 中的完整版本）
async function loadChatMessages(friendId, silent = false, scrollToBottom = true) {
    // 如果 index.html 中有完整版本的 loadChatMessages，优先使用它
    // 检查是否是完整版本（包含资产分享处理）
    if (typeof window.loadChatMessages === 'function') {
        const funcStr = window.loadChatMessages.toString();
        // 如果是完整版本（包含资产分享处理），直接使用它
        if (funcStr.includes('isAssetMessage') || funcStr.includes('message_type === 5') || funcStr.includes('资产分享消息')) {
            return window.loadChatMessages(friendId, silent, scrollToBottom);
        }
    }
    
    // 否则使用当前版本
    const messagesContainer = document.getElementById('chat-messages-container');
    
    if (!silent) {
        messagesContainer.innerHTML = '<div style="text-align: center; color: #999; padding: 20px;">加载消息中...</div>';
    }
    
    try {
        // 🔒 数据隔离：管理员查看模式使用viewUserId参数
        const urlParams = new URLSearchParams(window.location.search);
        const adminViewUserId = urlParams.get('adminViewUserId');
        let apiUrl = `/api/messages/${friendId}?limit=50&offset=0`;
        if (adminViewUserId) {
            // 管理员查看模式：添加viewUserId参数
            apiUrl += `&viewUserId=${adminViewUserId}`;
            console.log(`[Admin/ViewChat] 加载用户 ${adminViewUserId} 与好友 ${friendId} 的聊天记录`);
        }
        
        const response = await apiRequest(apiUrl);
        const data = await response.json();
        
        if (!response.ok || !data.success) {
            throw new Error(data.error || '加载消息失败');
        }
        
        const messages = data.messages || [];
        
        // 🔧 检测新消息并显示桌面通知（仅在静默刷新时，且不在当前聊天窗口）
        if (silent && typeof showNewMessageNotification === 'function' && typeof isNotificationEnabled === 'function' && isNotificationEnabled()) {
            const userInfo = getUserInfo();
            if (userInfo && messages.length > 0) {
                // 获取最后一条消息的时间戳（从localStorage）
                const lastMessageKey = `last_message_time_${friendId}`;
                const lastMessageTime = localStorage.getItem(lastMessageKey);
                const currentLastMessage = messages[messages.length - 1];
                
                // 如果是新消息（时间戳更新）
                if (currentLastMessage && currentLastMessage.created_at) {
                    const messageTime = new Date(currentLastMessage.created_at).getTime();
                    const lastTime = lastMessageTime ? parseInt(lastMessageTime) : 0;
                    
                    if (messageTime > lastTime && currentLastMessage.sender_id !== userInfo.id) {
                        // 显示桌面通知
                        const senderName = currentLastMessage.sender_nickname || currentLastMessage.sender_phone || '好友';
                        showNewMessageNotification(currentLastMessage, senderName);
                        
                        // 更新最后消息时间
                        localStorage.setItem(lastMessageKey, String(messageTime));
                    }
                }
            }
        }
        
        renderChatMessages(messages);
        
        // 只在需要时滚动到底部（第一次打开或发送新消息后）
        if (scrollToBottom) {
            setTimeout(() => {
                messagesContainer.scrollTop = messagesContainer.scrollHeight;
            }, 100);
        }
    } catch (error) {
        console.error('Load chat messages error:', error);
        if (!silent) {
            messagesContainer.innerHTML = `<div style="text-align: center; color: #dc3545; padding: 20px;">加载失败: ${error.message}</div>`;
        }
    }
}

// 渲染聊天消息（优先使用 index.html 中的完整版本）
function renderChatMessages(messages) {
    // 如果 index.html 中有完整版本的 renderChatMessages，优先使用它
    if (typeof window.renderChatMessages === 'function' && window.renderChatMessages !== renderChatMessages) {
        return window.renderChatMessages(messages);
    }
    
    // 否则使用简化版本（向后兼容）
    const messagesContainer = document.getElementById('chat-messages-container');
    const userInfo = getUserInfo();
    const currentUserId = userInfo ? userInfo.id : null;
    
    // 🔒 数据隔离：管理员查看模式下使用被查看用户的ID判断消息方向
    const urlParams = new URLSearchParams(window.location.search);
    const adminViewUserId = urlParams.get('adminViewUserId');
    const viewUserId = adminViewUserId ? Number(adminViewUserId) : currentUserId;
    
    if (messages.length === 0) {
        messagesContainer.innerHTML = '<div style="text-align: center; color: #999; padding: 40px;">还没有消息，开始聊天吧！</div>';
        return;
    }
    
    // 简化版本：只处理普通文本消息，资产分享消息需要完整版本
    messagesContainer.innerHTML = messages.map(msg => {
        const isSent = msg.sender_id === viewUserId;
        const time = new Date(msg.created_at).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' });
        const isAssetMessage = msg.message_type === 5 && msg.asset_id;
        
        // 如果是资产分享消息，显示缩略图与撤回（与完整版对齐）
        if (isAssetMessage) {
            const shareStatus = msg.share_status !== undefined ? msg.share_status : null;
            const isRecalled = shareStatus === 2;
            const senderId = msg.sender_id;
            const shareId = msg.share_id || msg.shareId || null;
            const assetDisplayName = (msg.content || '').replace(/^分享了[：:]\s*/, '').replace(/\.(mview|ply|obj|jpg|jpeg|png|gif|webp|mp4|webm|mov)$/i, '');
            if (isRecalled) {
                return `
                    <div style="display: flex; justify-content: ${isSent ? 'flex-end' : 'flex-start'}; margin-bottom: 12px;">
                        <div style="max-width: 70%; background: ${isSent ? '#667eea' : '#f0f0f0'}; color: ${isSent ? 'rgba(255,255,255,0.5)' : '#999'}; padding: 10px 14px; border-radius: 12px; text-align: center;">${isSent ? '你' : (currentChatFriendInfo && currentChatFriendInfo.nickname) || '对方'}撤回了一条消息</div>
                    </div>
                `;
            }
            const thumbUrl = `/api/assets/${msg.asset_id}/thumbnail?_t=${Date.now()}`;
            const onclickHandler = `viewChatSharedAsset(${msg.asset_id}, '${(assetDisplayName || '').replace(/'/g, "\\'")}', '${thumbUrl}', ${senderId}${shareId ? ', ' + shareId : ''})`;
            const recallBtn = isSent ? `<div onclick="event.stopPropagation(); ${shareId ? `recallChatShare(${shareId}, this)` : `findAndRecallShare(${msg.asset_id}, ${senderId}, this)`}" style="position: absolute; top: 6px; right: 6px; background: rgba(0,0,0,0.65); color: white; padding: 6px 12px; border-radius: 6px; font-size: 13px; font-weight: 600; cursor: pointer; z-index: 10;">撤回</div>` : '';
            return `
                <div style="display: flex; justify-content: ${isSent ? 'flex-end' : 'flex-start'}; margin-bottom: 12px;">
                    <div style="max-width: 75%; background: ${isSent ? 'linear-gradient(135deg, #667eea 0%, #764ba2 100%)' : '#fff'}; color: ${isSent ? '#fff' : '#333'}; padding: 11px 15px; border-radius: 20px; word-wrap: break-word; position: relative;">
                        <div style="font-size: 13px; line-height: 1.5; margin-bottom: 8px;">${escapeHtml(assetDisplayName)}</div>
                        <div onclick="${onclickHandler}" style="cursor: pointer; border-radius: 8px; overflow: hidden; background: ${isSent ? 'rgba(255,255,255,0.15)' : '#f8f9fa'}; position: relative;">
                            ${recallBtn}
                            <img src="${thumbUrl}" alt="${escapeHtml(assetDisplayName)}" style="width: 200px; height: 200px; object-fit: cover; display: block;" data-asset-id="${msg.asset_id}" onerror="if (typeof loadChatThumbnailWithAuth === 'function') loadChatThumbnailWithAuth(this, ${msg.asset_id});" crossorigin="use-credentials">
                            <div style="position: absolute; bottom: 4px; right: 4px; background: rgba(0,0,0,0.5); color: white; padding: 2px 6px; border-radius: 4px; font-size: 10px;">点击查看</div>
                        </div>
                        <div style="font-size: 11px; color: ${isSent ? 'rgba(255,255,255,0.75)' : '#999'}; margin-top: 6px; text-align: right;">${time}</div>
                    </div>
                </div>
            `;
        }
        
        return `
            <div style="display: flex; justify-content: ${isSent ? 'flex-end' : 'flex-start'}; margin-bottom: 12px;">
                <div style="max-width: 70%; background: ${isSent ? '#667eea' : '#f0f0f0'}; color: ${isSent ? '#fff' : '#333'}; padding: 10px 14px; border-radius: 12px; word-wrap: break-word;">
                    <div style="font-size: 14px; line-height: 1.5;">${escapeHtml(msg.content)}</div>
                    <div style="font-size: 11px; color: ${isSent ? 'rgba(255,255,255,0.7)' : '#999'}; margin-top: 4px;">${time}</div>
                </div>
            </div>
        `;
    }).join('');
}

/**
 * 内容审核未通过时展示原因、建议与「使用改写内容」（DeepSeek 优化）
 * @param {Object} data - 接口返回的 body（含 code, error, deepseek?, canGetExplanation?）
 * @param {string} content - 用户发送的原文
 * @param {HTMLTextAreaElement} messageInput - 输入框，用于回填改写内容
 */
function handleChatModerationFailure(data, content, messageInput) {
    const form = document.getElementById('chat-form');
    if (!form || !messageInput) return;
    const existing = document.getElementById('chat-moderation-tip');
    if (existing) existing.remove();

    const tip = document.createElement('div');
    tip.id = 'chat-moderation-tip';
    tip.style.cssText = 'margin-bottom:10px;padding:12px;background:#fff8e6;border:1px solid #ffc107;border-radius:8px;font-size:13px;color:#333;';
    tip.innerHTML = '<div style="margin-bottom:8px;">' + (typeof escapeHtml === 'function' ? escapeHtml(data.error || '内容需要修改') : (data.error || '内容需要修改')) + '</div>';

    const showReasonAndRevise = function (reason, suggestion, revisedText) {
        var wrap = tip.querySelector('[data-moderation-content]');
        if (wrap) wrap.remove();
        wrap = document.createElement('div');
        wrap.setAttribute('data-moderation-content', '1');
        if (reason) wrap.innerHTML += '<div style="margin-bottom:4px;color:#666;"><strong>原因：</strong>' + (typeof escapeHtml === 'function' ? escapeHtml(reason) : reason) + '</div>';
        if (suggestion) wrap.innerHTML += '<div style="margin-bottom:8px;color:#666;"><strong>建议：</strong>' + (typeof escapeHtml === 'function' ? escapeHtml(suggestion) : suggestion) + '</div>';
        tip.appendChild(wrap);
        if (revisedText) {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.textContent = '使用改写内容';
            btn.style.cssText = 'margin-right:8px;padding:6px 12px;background:#667eea;color:#fff;border:none;border-radius:6px;cursor:pointer;font-size:13px;';
            btn.onclick = function () {
                messageInput.value = revisedText;
                if (typeof autoResizeChatMessageInput === 'function') autoResizeChatMessageInput(messageInput);
                tip.remove();
            };
            tip.appendChild(btn);
        }
        var closeBtn = tip.querySelector('button[data-moderation-close]');
        if (!closeBtn) {
            closeBtn = document.createElement('button');
            closeBtn.type = 'button';
            closeBtn.textContent = '关闭';
            closeBtn.setAttribute('data-moderation-close', '1');
            closeBtn.style.cssText = 'padding:6px 12px;background:#e0e0e0;color:#333;border:none;border-radius:6px;cursor:pointer;font-size:13px;';
            closeBtn.onclick = function () { tip.remove(); };
            tip.appendChild(closeBtn);
        }
    };

    if (data.deepseek && (data.deepseek.reason || data.deepseek.suggestion || data.deepseek.revisedText)) {
        showReasonAndRevise(data.deepseek.reason, data.deepseek.suggestion, data.deepseek.revisedText);
    } else if (data.canGetExplanation && content) {
        const fetchBtn = document.createElement('button');
        fetchBtn.type = 'button';
        fetchBtn.textContent = '获取原因与修改建议';
        fetchBtn.style.cssText = 'margin-right:8px;padding:6px 12px;background:#667eea;color:#fff;border:none;border-radius:6px;cursor:pointer;font-size:13px;';
        fetchBtn.onclick = async function () {
            fetchBtn.disabled = true;
            fetchBtn.textContent = '获取中...';
            try {
                const token = typeof getToken === 'function' ? getToken() : (localStorage.getItem('token') || '');
                const res = await fetch('/api/moderation/explain-revise', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + token },
                    body: JSON.stringify({ text: content })
                });
                const json = await res.json();
                if (json.success && (json.reason || json.suggestion || json.revisedText)) {
                    showReasonAndRevise(json.reason, json.suggestion, json.revisedText);
                } else {
                    if (typeof showToast === 'function') showToast(json.error || '获取失败', 'error');
                    else alert(json.error || '获取失败');
                }
            } catch (e) {
                if (typeof showToast === 'function') showToast('网络错误', 'error');
                else alert('网络错误');
            }
            fetchBtn.disabled = false;
            fetchBtn.textContent = '获取原因与修改建议';
        };
        tip.appendChild(fetchBtn);
        const closeBtn = document.createElement('button');
        closeBtn.type = 'button';
        closeBtn.textContent = '关闭';
        closeBtn.style.cssText = 'padding:6px 12px;background:#e0e0e0;color:#333;border:none;border-radius:6px;cursor:pointer;font-size:13px;';
        closeBtn.onclick = function () { tip.remove(); };
        tip.appendChild(closeBtn);
    } else {
        const closeBtn = document.createElement('button');
        closeBtn.type = 'button';
        closeBtn.textContent = '关闭';
        closeBtn.style.cssText = 'padding:6px 12px;background:#e0e0e0;color:#333;border:none;border-radius:6px;cursor:pointer;font-size:13px;';
        closeBtn.onclick = function () { tip.remove(); };
        tip.appendChild(closeBtn);
    }

    form.insertBefore(tip, form.firstChild);
    if (typeof showToast === 'function') {
        showToast(data.error || '内容需要修改', 'warning');
    } else {
        alert(data.error || '内容需要修改');
    }
}

// 发送聊天消息
async function sendChatMessage(event) {
    event.preventDefault();
    
    // 🔒 数据隔离：管理员查看模式下不能发送消息
    const urlParams = new URLSearchParams(window.location.search);
    const adminViewUserId = urlParams.get('adminViewUserId');
    if (adminViewUserId) {
        alert('管理员查看模式下不能发送消息');
        return;
    }
    
    const userInfo = getUserInfo();
    if (!userInfo) {
        alert('请先登录');
        return;
    }
    
    // 🔧 修复问题12：使用统一的状态管理
    if (ChatState.isGroupChat && ChatState.currentChatGroupId) {
        // 群聊模式
        const messageInput = document.getElementById('chat-message-input');
        const content = messageInput.value.trim();
        
        if (!content) {
            return;
        }
        
        if (content.length > 1000) {
            if (typeof showToast === 'function') {
                showToast('消息内容不能超过1000字', 'warning');
            } else {
            alert('消息内容不能超过1000字');
            }
            return;
        }
        
        // 禁用输入框和按钮
        messageInput.disabled = true;
        const sendButton = event.target.querySelector('button[type="submit"]') || document.querySelector('#chat-form button[type="submit"]');
        if (!sendButton) {
            console.error('找不到发送按钮');
            messageInput.disabled = false;
            return;
        }
        const originalButtonText = sendButton.textContent;
        sendButton.disabled = true;
        sendButton.textContent = '发送中...';
        
        try {
            let shareId = null;
            
                    // 🔧 修复问题11：如果选中了资产，先创建好友分享记录（群聊中需要分享给所有成员）
                    // 如果分享失败，不发送消息，确保数据一致性
                    if (ChatState.selectedAssetForChat) {
                        try {
                            // 获取群成员列表
                            const groupResponse = await apiRequest(`/api/friends/groups/${ChatState.currentChatGroupId}`);
                            const groupData = await groupResponse.json();
                            if (groupData.success && groupData.group && groupData.group.members) {
                                const memberIds = groupData.group.members.map(m => m.friend_id || m.id);
                                if (memberIds.length > 0) {
                                    const shareResponse = await apiRequest('/api/friends/shares', {
                                        method: 'POST',
                                        headers: { 'Content-Type': 'application/json' },
                                        body: JSON.stringify({
                                            friendIds: memberIds,
                                            assetId: ChatState.selectedAssetForChat.id,
                                            message: content
                                        })
                                    });
                                    
                                    const shareData = await shareResponse.json();
                                    if (shareData.success && shareData.shareIds && shareData.shareIds.length > 0) {
                                        shareId = shareData.shareIds[0]; // 使用第一个分享ID
                                    } else {
                                        // 分享创建失败，不发送消息
                                        throw new Error('创建分享记录失败，无法发送消息');
                                    }
                                } else {
                                    throw new Error('群聊中没有成员，无法分享资产');
                                }
                            } else {
                                throw new Error('无法获取群成员列表');
                            }
                        } catch (shareError) {
                            console.error('创建分享记录失败:', shareError);
                            if (typeof showToast === 'function') {
                                showToast('创建分享记录失败: ' + (shareError.message || '未知错误') + '，消息未发送', 'error');
                            } else {
                            alert('创建分享记录失败: ' + (shareError.message || '未知错误') + '，消息未发送');
                            }
                            throw shareError; // 抛出错误，阻止消息发送
                        }
                    }
            
                    const messageData = {
                        groupId: ChatState.currentChatGroupId,
                        content: content,
                        messageType: ChatState.selectedAssetForChat ? 5 : 1,
                        assetId: ChatState.selectedAssetForChat ? ChatState.selectedAssetForChat.id : null,
                        shareId: shareId
                    };
            
            const response = await apiRequest('/api/messages/group', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(messageData)
            });
            
            const data = await response.json();
            
            if (!response.ok || !data.success) {
                if (response.status === 400 && data.code === 'CONTENT_MODERATION_FAILED') {
                    handleChatModerationFailure(data, content, messageInput);
                    return;
                }
                throw new Error(data.error || '发送失败');
            }
            
            // 清空输入框和选中的资产
            messageInput.value = '';
            if (typeof autoResizeChatMessageInput === 'function') autoResizeChatMessageInput(messageInput);
            if (typeof cancelAssetSelection === 'function') {
                cancelAssetSelection();
            }
            
            // 重新加载消息列表（滚动到底部）
            await loadGroupChatMessages(ChatState.currentChatGroupId, false, true);
            
        } catch (error) {
            console.error('Send group message error:', error);
            if (typeof showToast === 'function') {
                showToast('发送失败: ' + error.message, 'error');
            } else {
            alert('发送失败: ' + error.message);
            }
        } finally {
            // 恢复输入框和按钮
            messageInput.disabled = false;
            sendButton.disabled = false;
            sendButton.textContent = originalButtonText;
        }
        return;
    }
    
    // 私聊模式
    // 🔧 允许 friendId 为 0（系统客服助手），所以不能使用 !currentChatFriendId 判断
    if (ChatState.currentChatFriendId === null || ChatState.currentChatFriendId === undefined) {
        if (typeof showToast === 'function') {
            showToast('请先选择好友或群', 'warning');
        } else {
        alert('请先选择好友或群');
        }
        return;
    }
    
    const messageInput = document.getElementById('chat-message-input');
    const content = messageInput.value.trim();
    
    if (!content) {
        return;
    }
    
    if (content.length > 1000) {
            if (typeof showToast === 'function') {
                showToast('消息内容不能超过1000字', 'warning');
            } else {
        alert('消息内容不能超过1000字');
            }
        return;
    }
    
    // 禁用输入框和按钮
    messageInput.disabled = true;
    const sendButton = event.target.querySelector('button[type="submit"]') || document.querySelector('#chat-form button[type="submit"]');
    if (!sendButton) {
        console.error('找不到发送按钮');
        messageInput.disabled = false;
        return;
    }
    const originalButtonText = sendButton.textContent;
    sendButton.disabled = true;
    sendButton.textContent = '发送中...';
    
    try {
        let shareId = null;
        
        // 仅普通好友需要先创建好友分享记录；智能体(receiverId<0)和系统客服(0)直接发消息带 assetId，不调用 /api/friends/shares
        const isToAgentOrService = (ChatState.currentChatFriendId === 0 || ChatState.currentChatFriendId < 0);
        if (ChatState.selectedAssetForChat && !isToAgentOrService) {
            try {
                const shareResponse = await apiRequest('/api/friends/shares', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        friendIds: [ChatState.currentChatFriendId],
                        assetId: ChatState.selectedAssetForChat.id,
                        message: content
                    })
                });
                
                const shareData = await shareResponse.json();
                
                if (shareData.success && shareData.shareIds && shareData.shareIds.length > 0) {
                    shareId = shareData.shareIds[0];
                }
            } catch (shareError) {
                console.error('创建分享记录失败:', shareError);
            }
        }
        
        // 🔧 如果是发送给客服助手（ID=0），收集反馈类型和设备信息
        let feedbackType = null;
        let deviceInfo = null;
        const isToService = ChatState.currentChatFriendId === 0;
        
        if (isToService) {
            // 获取选择的反馈类型
            feedbackType = window.selectedFeedbackType || null;
            
            // 收集设备信息
            if (typeof collectDeviceInfo === 'function') {
                deviceInfo = collectDeviceInfo();
            } else {
                // 如果函数不存在，手动收集基本信息
                try {
                    deviceInfo = {
                        userAgent: navigator.userAgent || '',
                        platform: navigator.platform || '',
                        screen: `${screen.width || 0}x${screen.height || 0}`,
                        language: navigator.language || '',
                        timestamp: new Date().toISOString()
                    };
                } catch (e) {
                    console.error('收集设备信息失败:', e);
                }
            }
        }
        
        const messageData = {
            receiverId: ChatState.currentChatFriendId,
            content: content,
            messageType: ChatState.selectedAssetForChat ? 5 : 1,
            assetId: ChatState.selectedAssetForChat ? ChatState.selectedAssetForChat.id : null,
            shareId: shareId,
            feedbackType: feedbackType,
            deviceInfo: deviceInfo
        };
        
        const response = await apiRequest('/api/messages', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(messageData)
        });
        
        const data = await response.json();
        
        if (!response.ok || !data.success) {
            if (response.status === 400 && data.code === 'CONTENT_MODERATION_FAILED') {
                handleChatModerationFailure(data, content, messageInput);
                return;
            }
            throw new Error(data.error || '发送失败');
        }
        
        // 清空输入框和选中的资产
        messageInput.value = '';
        if (typeof autoResizeChatMessageInput === 'function') autoResizeChatMessageInput(messageInput);
        ChatState.clearSelectedAsset();
        if (typeof cancelAssetSelection === 'function') {
            cancelAssetSelection();
        }
        
        // 重新加载消息列表（滚动到底部）
        await loadChatMessages(ChatState.currentChatFriendId, false, true);
        
    } catch (error) {
        console.error('Send message error:', error);
        if (typeof showToast === 'function') {
            showToast('发送失败: ' + error.message, 'error');
        } else {
        alert('发送失败: ' + error.message);
        }
    } finally {
        // 恢复输入框和按钮
        messageInput.disabled = false;
        sendButton.disabled = false;
        sendButton.textContent = originalButtonText;
    }
}

// 导出函数
if (typeof module !== 'undefined' && module.exports) {
    module.exports = {
        openChatWithFriend,
        openChatWithGroup,
        closeChatModal,
        toggleEmojiPicker,
        insertEmoji,
        initEmojiPickerClickOutside,
        loadChatMessages,
        loadGroupChatMessages,
        renderChatMessages,
        renderGroupChatMessages,
        sendChatMessage
    };
}

// 暴露函数到全局作用域（供 HTML onclick 事件使用）
// 参考V2.10.18版本：所有需要在HTML中直接调用的函数都应该暴露到window对象
if (typeof window !== 'undefined') {
    // 注意：openChatWithFriend 优先使用 index.html 中的完整版本
    if (typeof window.openChatWithFriend !== 'function') {
        window.openChatWithFriend = openChatWithFriend;
    }
    window.openChatWithGroup = openChatWithGroup;
    window.handleChatModerationFailure = handleChatModerationFailure;
    window.closeChatModal = closeChatModal;
    window.loadChatThumbnailsInContainer = loadChatThumbnailsInContainer;
    window.toggleEmojiPicker = toggleEmojiPicker;
    window.insertEmoji = insertEmoji;
    window.sendChatMessage = sendChatMessage; // 暴露发送消息函数，支持群聊和私聊
    
    // 注意：loadChatMessages 和 renderChatMessages 优先使用 index.html 中的完整版本
    // 如果 index.html 中有完整版本，会在函数内部自动使用
    // 这里不覆盖 window.loadChatMessages，保留 index.html 中的完整版本
    
    // openAssetSelector 和 cancelAssetSelection 在 assets.js 中定义
    
    // 确保关键函数立即可用
    console.log('[chat.js] Functions exported:', {
        loadChatThumbnailsInContainer: typeof window.loadChatThumbnailsInContainer,
        openChatWithFriend: typeof window.openChatWithFriend,
        loadChatThumbnailWithAuth: typeof window.loadChatThumbnailWithAuth
    });
}

