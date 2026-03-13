/**
 * 桌面通知模块
 * 实现浏览器桌面通知功能，用于系统消息提醒
 */

// 通知权限状态
let notificationPermission = 'default';
let notificationEnabled = true; // 用户设置，从localStorage读取

// 初始化通知系统
function initDesktopNotifications() {
    // 检查浏览器支持
    if (!('Notification' in window)) {
        console.warn('浏览器不支持桌面通知');
        return false;
    }
    
    // 从localStorage读取用户设置
    const savedSetting = localStorage.getItem('desktop_notifications_enabled');
    if (savedSetting !== null) {
        notificationEnabled = savedSetting === 'true';
    }
    
    // 检查当前权限状态
    notificationPermission = Notification.permission;
    
    // 如果权限是default且用户已登录，可以提示用户开启
    if (notificationPermission === 'default' && notificationEnabled) {
        // 不自动请求，等用户主动开启或收到新消息时再请求
    }
    
    return true;
}

// 请求通知权限
async function requestNotificationPermission() {
    if (!('Notification' in window)) {
        return false;
    }
    
    if (Notification.permission === 'granted') {
        notificationPermission = 'granted';
        return true;
    }
    
    if (Notification.permission === 'denied') {
        notificationPermission = 'denied';
        showToast('通知权限已被拒绝，请在浏览器设置中允许通知', 'warning');
        return false;
    }
    
    try {
        const permission = await Notification.requestPermission();
        notificationPermission = permission;
        
        if (permission === 'granted') {
            showToast('通知权限已开启', 'success');
            return true;
        } else {
            showToast('通知权限被拒绝', 'warning');
            return false;
        }
    } catch (error) {
        console.error('请求通知权限失败:', error);
        return false;
    }
}

// 显示桌面通知
function showDesktopNotification(title, options = {}) {
    // 检查是否启用
    if (!notificationEnabled) {
        return null;
    }
    
    // 检查浏览器支持
    if (!('Notification' in window)) {
        return null;
    }
    
    // 检查权限
    if (Notification.permission !== 'granted') {
        // 如果权限是default，尝试请求权限
        if (Notification.permission === 'default') {
            requestNotificationPermission().then(granted => {
                if (granted) {
                    createNotification(title, options);
                }
            });
        }
        return null;
    }
    
    return createNotification(title, options);
}

// 创建通知
function createNotification(title, options = {}) {
    const defaultOptions = {
        icon: '/favicon.ico', // 默认图标
        badge: '/favicon.ico',
        tag: 'system-notification', // 通知标签，相同tag的通知会替换
        requireInteraction: false, // 不需要用户交互
        silent: false, // 播放声音
        ...options
    };
    
    try {
        const notification = new Notification(title, defaultOptions);
        
        // 点击通知时的处理
        notification.onclick = function(event) {
            event.preventDefault();
            window.focus(); // 聚焦到窗口
            
            // 如果有URL，跳转到相应页面
            if (options.url) {
                window.location.href = options.url;
            } else if (options.onClick) {
                options.onClick();
            }
            
            notification.close();
        };
        
        // 通知关闭时的处理
        notification.onclose = function() {
            if (options.onClose) {
                options.onClose();
            }
        };
        
        // 自动关闭（如果设置了duration）
        if (options.duration && options.duration > 0) {
            setTimeout(() => {
                notification.close();
            }, options.duration);
        }
        
        return notification;
    } catch (error) {
        console.error('创建桌面通知失败:', error);
        return null;
    }
}

// 显示系统消息通知
function showSystemNotification(notification) {
    const typeIcons = {
        'order_completed': '✅',
        'order_shipped': '🚚',
        'order_refund_requested': '📝',
        'order_refund_approved': '✅',
        'order_refund_rejected': '❌',
        'order_shooting_confirmed': '📸',
        'booking_time_updated': '📅',
        'friend_request': '👤',
        'friend_accepted': '✅',
        'friend_removed': '👤',
        'auto_renew_failed': '⚠️',
        'membership_expiring': '⚠️',
        'points_earned': '🎁',
        'share_received': '📤',
        'message_received': '💬',
        'system': '🔔'
    };
    
    const icon = typeIcons[notification.type] || '🔔';
    const title = notification.title || '系统消息';
    const body = notification.content || '';
    
    // 根据通知类型设置不同的行为
    let url = null;
    let onClick = null;
    
    if (notification.type === 'friend_request' || notification.type === 'friend_accepted' || notification.type === 'friend_removed') {
        onClick = () => {
            if (typeof switchPage === 'function') {
                switchPage('friends');
            }
        };
    } else if (notification.type === 'message_received') {
        onClick = () => {
            if (typeof switchPage === 'function') {
                switchPage('friends');
            }
        };
    } else if (notification.type === 'share_received') {
        onClick = () => {
            if (typeof switchPage === 'function') {
                switchPage('friends');
            }
        };
    } else if (notification.type === 'order_completed' || notification.type === 'order_shipped' || 
               notification.type === 'order_refund_requested' || notification.type === 'order_refund_approved' || 
               notification.type === 'order_refund_rejected' || notification.type === 'order_shooting_confirmed' || 
               notification.type === 'booking_time_updated') {
        onClick = () => {
            if (typeof showOrdersPage === 'function') {
                showOrdersPage();
            }
        };
    } else if (notification.type === 'membership_expiring' || notification.type === 'auto_renew_failed') {
        onClick = () => {
            if (typeof switchPage === 'function') {
                switchPage('profile');
            }
        };
    } else if (notification.type === 'points_earned') {
        onClick = () => {
            if (typeof switchPage === 'function') {
                switchPage('profile');
            }
        };
    }
    
    return showDesktopNotification(`${icon} ${title}`, {
        body: body,
        icon: '/favicon.ico',
        tag: `notification-${notification.id}`, // 每个通知使用唯一tag
        onClick: onClick,
        url: url,
        duration: 5000 // 5秒后自动关闭
    });
}

// 显示新消息通知
function showNewMessageNotification(message, senderName) {
    return showDesktopNotification(`💬 新消息`, {
        body: `${senderName}: ${message.content || ''}`,
        icon: '/favicon.ico',
        tag: `message-${message.id}`,
        onClick: () => {
            // 打开聊天界面
            if (typeof openChatWithFriend === 'function' && message.sender_id) {
                openChatWithFriend(message.sender_id, senderName, '', null);
            } else if (typeof switchPage === 'function') {
                switchPage('friends');
            }
        },
        duration: 5000
    });
}

// 设置通知开关
function setNotificationEnabled(enabled) {
    notificationEnabled = enabled;
    localStorage.setItem('desktop_notifications_enabled', String(enabled));
    
    if (enabled && Notification.permission === 'default') {
        // 如果开启通知但还没有权限，请求权限
        requestNotificationPermission();
    }
    
    showToast(enabled ? '桌面通知已开启' : '桌面通知已关闭', 'success');
}

// 获取通知设置
function isNotificationEnabled() {
    return notificationEnabled && Notification.permission === 'granted';
}

// 检查通知权限状态
function getNotificationPermission() {
    if (!('Notification' in window)) {
        return 'unsupported';
    }
    return Notification.permission;
}

// 导出函数
if (typeof module !== 'undefined' && module.exports) {
    module.exports = {
        initDesktopNotifications,
        requestNotificationPermission,
        showDesktopNotification,
        showSystemNotification,
        showNewMessageNotification,
        setNotificationEnabled,
        isNotificationEnabled,
        getNotificationPermission
    };
} else {
    window.initDesktopNotifications = initDesktopNotifications;
    window.requestNotificationPermission = requestNotificationPermission;
    window.showDesktopNotification = showDesktopNotification;
    window.showSystemNotification = showSystemNotification;
    window.showNewMessageNotification = showNewMessageNotification;
    window.setNotificationEnabled = setNotificationEnabled;
    window.isNotificationEnabled = isNotificationEnabled;
    window.getNotificationPermission = getNotificationPermission;
}
