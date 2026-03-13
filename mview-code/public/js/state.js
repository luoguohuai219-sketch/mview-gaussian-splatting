/**
 * 状态管理模块 - 第四阶段：状态管理和优化
 * 统一管理应用全局状态
 */

// 应用状态对象
const AppState = {
    // 用户相关状态
    user: {
        info: null,              // 当前用户信息
        isAuthenticated: false,  // 是否已登录
        token: null,             // JWT token
        refreshToken: null       // 刷新 token
    },

    // 文件相关状态
    files: {
        all: [],                 // 所有文件列表（allCloudFiles）
        current: null,           // 当前选中的文件（currentFile, currentViewedFile）
        folders: [],             // 文件夹列表（allFolders）
        currentFolder: null,     // 当前文件夹
        friendShareFiles: [],   // 好友分享文件列表
        searchKeyword: '',       // 搜索关键词
        typeFilter: null,        // 类型筛选
        dateFilter: null,        // 日期筛选
        customDateRange: {       // 自定义日期范围
            from: null,
            to: null
        },
        viewMode: 'list',        // 视图模式: 'list' | 'grid'
        gridSize: 'medium'       // 网格大小: 'small' | 'medium' | 'large'
    },

    // 聊天相关状态
    chat: {
        currentFriendId: null,   // 当前聊天好友 ID
        currentFriendInfo: null, // 当前聊天好友信息
        messages: [],            // 聊天消息列表
        refreshInterval: null,   // 消息刷新定时器
        returnAfterViewing: false // 查看资产后是否返回聊天
    },

    // 好友相关状态
    friends: {
        list: [],                // 好友列表
        groups: [],              // 好友分组列表
        pendingRequests: [],     // 待处理的好友请求
        currentEditGroupId: null // 当前编辑的分组 ID
    },

    // 分享相关状态
    shares: {
        myShares: [],            // 我的分享列表
        selectedAsset: null     // 选中的用于分享的资产
    },

    // UI 状态
    ui: {
        currentPage: 'home',     // 当前页面: 'home' | 'friends' | 'profile'
        sidebarCollapsed: false, // 侧边栏是否收起
        viewerFullscreen: false, // 查看器是否全屏
        viewerControlsHidden: false, // 查看器控制栏是否隐藏
        modals: {                // 模态框状态
            login: false,
            profile: false,
            share: false,
            chat: false,
            addFriend: false,
            group: false,
            orders: false,
            notifications: false,
            addresses: false,
            points: false,
            membership: false,
            referral: false,
            about: false,
            privacy: false
        }
    },

    // 监听器列表
    listeners: {},

    /**
     * 初始化状态
     */
    init() {
        // 从 localStorage 恢复用户状态
        const savedToken = localStorage.getItem('token');
        const savedRefreshToken = localStorage.getItem('refreshToken');
        const savedUserInfo = localStorage.getItem('userInfo');

        if (savedToken) {
            this.user.token = savedToken;
            this.user.isAuthenticated = true;
        }

        if (savedRefreshToken) {
            this.user.refreshToken = savedRefreshToken;
        }

        if (savedUserInfo) {
            try {
                this.user.info = JSON.parse(savedUserInfo);
            } catch (e) {
                console.error('Failed to parse user info:', e);
            }
        }

        // 从 localStorage 恢复 UI 状态
        const savedSidebarState = localStorage.getItem('sidebarCollapsed');
        if (savedSidebarState !== null) {
            this.ui.sidebarCollapsed = savedSidebarState === 'true';
        }

        const savedViewMode = localStorage.getItem('viewMode');
        if (savedViewMode) {
            this.files.viewMode = savedViewMode;
        }

        const savedGridSize = localStorage.getItem('gridSize');
        if (savedGridSize) {
            this.files.gridSize = savedGridSize;
        }
    },

    /**
     * 设置用户信息
     */
    setUser(userInfo) {
        this.user.info = userInfo;
        this.user.isAuthenticated = !!userInfo;
        if (userInfo) {
            localStorage.setItem('userInfo', JSON.stringify(userInfo));
        } else {
            localStorage.removeItem('userInfo');
        }
        this.notify('user', this.user);
    },

    /**
     * 设置 token
     */
    setToken(token, refreshToken = null) {
        this.user.token = token;
        if (refreshToken) {
            this.user.refreshToken = refreshToken;
        }
        if (token) {
            localStorage.setItem('token', token);
            if (refreshToken) {
                localStorage.setItem('refreshToken', refreshToken);
            }
        } else {
            localStorage.removeItem('token');
            localStorage.removeItem('refreshToken');
        }
        this.notify('token', { token, refreshToken });
    },

    /**
     * 清除用户状态
     */
    clearUser() {
        this.user.info = null;
        this.user.isAuthenticated = false;
        this.user.token = null;
        this.user.refreshToken = null;
        localStorage.removeItem('token');
        localStorage.removeItem('refreshToken');
        localStorage.removeItem('userInfo');
        this.notify('user', this.user);
    },

    /**
     * 设置文件列表
     */
    setFiles(files) {
        this.files.all = files || [];
        this.notify('files', this.files);
    },

    /**
     * 重置文件相关状态
     */
    resetFiles() {
        this.files.all = [];
        this.files.folders = [];
        this.files.currentFolder = null;
        this.files.friendShareFiles = [];
        this.files.current = null;
        this.files.searchKeyword = '';
        this.files.typeFilter = null;
        this.files.dateFilter = null;
        this.files.customDateRange = { from: null, to: null };
        this.notify('files', this.files);
    },

    /**
     * 设置当前文件
     */
    setCurrentFile(file) {
        this.files.current = file;
        this.notify('currentFile', file);
    },

    /**
     * 设置当前聊天好友
     */
    setCurrentChatFriend(friendId, friendInfo = null) {
        this.chat.currentFriendId = friendId;
        this.chat.currentFriendInfo = friendInfo;
        this.notify('chat', this.chat);
    },

    /**
     * 设置好友列表
     */
    setFriends(friends) {
        this.friends.list = friends || [];
        this.notify('friends', this.friends);
    },

    /**
     * 设置 UI 状态
     */
    setUIState(key, value) {
        if (key.includes('.')) {
            // 支持嵌套路径，如 'modals.login'
            const keys = key.split('.');
            let obj = this.ui;
            for (let i = 0; i < keys.length - 1; i++) {
                if (!obj[keys[i]]) {
                    obj[keys[i]] = {};
                }
                obj = obj[keys[i]];
            }
            obj[keys[keys.length - 1]] = value;
        } else {
            this.ui[key] = value;
        }

        // 持久化某些 UI 状态
        if (key === 'sidebarCollapsed') {
            localStorage.setItem('sidebarCollapsed', value);
        } else if (key === 'viewMode') {
            localStorage.setItem('viewMode', value);
        } else if (key === 'gridSize') {
            localStorage.setItem('gridSize', value);
        }

        this.notify('ui', this.ui);
    },

    /**
     * 注册状态监听器
     */
    on(event, callback) {
        if (!this.listeners[event]) {
            this.listeners[event] = [];
        }
        this.listeners[event].push(callback);
    },

    /**
     * 移除状态监听器
     */
    off(event, callback) {
        if (!this.listeners[event]) return;
        const index = this.listeners[event].indexOf(callback);
        if (index > -1) {
            this.listeners[event].splice(index, 1);
        }
    },

    /**
     * 通知监听器
     */
    notify(event, data) {
        if (!this.listeners[event]) return;
        this.listeners[event].forEach(callback => {
            try {
                callback(data);
            } catch (e) {
                console.error('State listener error:', e);
            }
        });
    },

    /**
     * 获取状态快照（用于调试）
     */
    getSnapshot() {
        return {
            user: { ...this.user },
            files: { ...this.files, all: [...this.files.all] },
            chat: { ...this.chat },
            friends: { ...this.friends, list: [...this.friends.list] },
            shares: { ...this.shares },
            ui: { ...this.ui }
        };
    }
};

// 初始化状态
AppState.init();

// 暴露到全局
window.AppState = AppState;

