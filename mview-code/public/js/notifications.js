/**
 * 通知模块
 * 处理系统消息、通知管理等功能
 */

// 显示通知页面
async function showNotificationsPage() {
    const userInfo = getUserInfo();
    if (!userInfo) {
        showToast('请先登录', 'warning');
        return;
    }
    
    let modal = document.getElementById('notifications-modal');
    if (!modal) {
        modal = document.createElement('div');
        modal.id = 'notifications-modal';
        modal.className = 'modal';
        document.body.appendChild(modal);
    }
    
    modal.style.display = 'block';
    modal.innerHTML = `
        <div class="modal-content notifications-panel" style="max-width: 600px; max-height: 90vh; display: flex; flex-direction: column; background: #f5f5f5;">
            <div class="notifications-panel-header" style="flex-shrink: 0; display: flex; justify-content: space-between; align-items: center; padding: 16px 24px; background: #f5f5f5; border-bottom: 1px solid #eee;">
                <h2 style="font-size: 20px; font-weight: 700; color: #2b2f6b; margin: 0;">🔔 系统消息</h2>
                <div style="display: flex; align-items: center; gap: 12px;">
                    <button onclick="markAllNotificationsRead()" 
                            style="padding: 6px 12px; background: #667eea; color: white; border: none; border-radius: 8px; cursor: pointer; font-size: 12px;">
                        全部已读
                    </button>
                    <button class="close-modal" onclick="closeNotificationsModal()" style="position: static;">&times;</button>
                </div>
            </div>
            <div id="notifications-list-wrap" style="flex: 1; min-height: 0; overflow-y: auto; padding: 16px 24px;">
                <div id="notifications-list"></div>
            </div>
        </div>
    `;
    
    await loadNotifications();
}

// 关闭通知模态框
function closeNotificationsModal() {
    const modal = document.getElementById('notifications-modal');
    if (modal) {
        modal.style.display = 'none';
    }
}

// 加载通知列表
async function loadNotifications() {
    const notificationsList = document.getElementById('notifications-list');
    if (!notificationsList) return;
    
    try {
        notificationsList.innerHTML = `
            <div style="text-align: center; padding: 40px;">
                <div class="loading">
                    <div class="spinner"></div>
                    <div>加载中...</div>
                </div>
            </div>
        `;
        
        const response = await apiRequest('/api/notifications?page=1&pageSize=50');
        const data = await response.json();
        
        if (!response.ok || !data.success) {
            throw new Error(data.error || '获取消息列表失败');
        }
        
        const { notifications } = data;
        
        if (notifications.length === 0) {
            notificationsList.innerHTML = `
                <div style="text-align: center; padding: 60px 20px; background: white; border-radius: 12px;">
                    <div style="font-size: 48px; margin-bottom: 16px;">📭</div>
                    <div style="font-size: 16px; color: #999;">暂无消息</div>
                </div>
            `;
            return;
        }
        
        notificationsList.innerHTML = notifications.map(notif => {
            const typeIcons = {
                'order_completed': '✅',
                'order_shipped': '🚚',
                'points_earned': '🎁',
                'membership_expiring': '⚠️',
                'friend_removed': '👋'  // 好友移除通知
            };
            const icon = typeIcons[notif.type] || '📢';
            
            const formatDate = (dateStr) => {
                const date = new Date(dateStr);
                const now = new Date();
                const diff = now - date;
                const minutes = Math.floor(diff / 60000);
                const hours = Math.floor(diff / 3600000);
                const days = Math.floor(diff / 86400000);
                
                if (minutes < 1) return '刚刚';
                if (minutes < 60) return `${minutes}分钟前`;
                if (hours < 24) return `${hours}小时前`;
                if (days < 7) return `${days}天前`;
                return date.toLocaleDateString('zh-CN');
            };
            
            return `
                <div style="background: white; border-radius: 12px; padding: 16px; margin-bottom: 12px; box-shadow: 0 2px 8px rgba(0,0,0,0.05); ${!notif.isRead ? 'border-left: 4px solid #667eea;' : ''}">
                    <div style="display: flex; gap: 12px;">
                        <div style="font-size: 32px; flex-shrink: 0;">${icon}</div>
                        <div style="flex: 1; min-width: 0;">
                            <div style="font-size: 16px; color: #333; margin-bottom: 4px; font-weight: ${!notif.isRead ? '600' : '500'};">
                                ${escapeHtml(notif.title || '系统消息')}
                            </div>
                            <div style="font-size: 14px; color: #666; margin-bottom: 8px; line-height: 1.5;">
                                ${escapeHtml(notif.content || '')}
                            </div>
                            <div style="font-size: 12px; color: #999;">${formatDate(notif.createdAt)}</div>
                        </div>
                    </div>
                </div>
            `;
        }).join('');
        
    } catch (error) {
        console.error('Load notifications error:', error);
        notificationsList.innerHTML = `
            <div style="text-align: center; color: #dc3545; padding: 40px;">
                加载失败：${error.message}
            </div>
        `;
    }
}

// 标记所有通知为已读
async function markAllNotificationsRead() {
    try {
        const response = await apiRequest('/api/notifications/read-all', {
            method: 'POST'
        });
        
        const data = await response.json();
        
        if (!response.ok || !data.success) {
            throw new Error(data.error || '标记失败');
        }
        
        showToast('已标记全部为已读', 'success');
        await loadNotifications();
    } catch (error) {
        console.error('Mark all notifications read error:', error);
        showToast('标记失败: ' + error.message, 'error');
    }
}

// 导出函数
if (typeof module !== 'undefined' && module.exports) {
    module.exports = {
        showNotificationsPage,
        closeNotificationsModal,
        loadNotifications,
        markAllNotificationsRead
    };
}

// 暴露函数到全局作用域（供 HTML onclick 事件使用）
// 参考V2.10.18版本：所有需要在HTML中直接调用的函数都应该暴露到window对象
if (typeof window !== 'undefined') {
    window.showNotificationsPage = showNotificationsPage;
    window.closeNotificationsModal = closeNotificationsModal;
}