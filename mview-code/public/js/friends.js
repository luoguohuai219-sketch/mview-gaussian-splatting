/**
 * 好友模块
 * 处理好友管理、好友请求、群管理等功能
 */

// 全局变量（如果不存在则初始化）
if (typeof currentEditGroupId === 'undefined') {
    var currentEditGroupId = null;
}

// 加载待处理的好友请求
async function loadPendingFriendRequests() {
    const section = document.getElementById('pending-requests-section');
    const list = document.getElementById('pending-requests-list');
    
    if (!section || !list) return;
    
    try {
        const response = await apiRequest('/api/friends/requests/pending');
        
        if (!response.ok) {
            // 如果API不存在（404），隐藏该部分
            if (response.status === 404) {
                section.style.display = 'none';
                return;
            }
            throw new Error('获取待处理请求失败');
        }
        
        const data = await response.json();
        const requests = data.requests || [];
        
        if (requests.length === 0) {
            section.style.display = 'none';
        } else {
            section.style.display = 'block';
            list.innerHTML = requests.map(request => {
                const defaultAvatar = getDefaultAvatarHTML(request.id, request.phone, 24, 'width: 100%; height: 100%; border-radius: 8px; background: linear-gradient(135deg, #667eea 0%, #764ba2 100%); display: flex; align-items: center; justify-content: center;');
                let avatarHtml = defaultAvatar;
                if (request.avatarUrl) {
                    const normalizedAvatarUrl = normalizeAvatarUrl(request.avatarUrl, true);
                    avatarHtml = `<img src="${normalizedAvatarUrl}" alt="${request.nickname}" style="width: 100%; height: 100%; object-fit: cover; border-radius: 8px;" onerror="this.parentElement.innerHTML='${defaultAvatar.replace(/'/g, "\\'")}'; this.onerror=null;">`;
                }
                
                return `
                    <div style="background: #fff; border-radius: 12px; padding: 16px; margin-bottom: 12px; box-shadow: 0 2px 8px rgba(0,0,0,0.05); display: flex; align-items: center; gap: 16px;">
                        <div style="width: 50px; height: 50px; border-radius: 8px; background: linear-gradient(135deg, #667eea 0%, #764ba2 100%); display: flex; align-items: center; justify-content: center; font-size: 24px; color: white; flex-shrink: 0; overflow: hidden;">
                            ${avatarHtml}
                        </div>
                        <div style="flex: 1; min-width: 0;">
                            <h3 style="font-size: 16px; color: #333; margin-bottom: 4px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">${request.nickname || request.phone || '用户'}</h3>
                            <p style="font-size: 14px; color: #999; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">${request.phone || ''}</p>
                        </div>
                        <div style="display: flex; gap: 8px;">
                            <button onclick="acceptFriendRequest(${request.requesterId})" style="padding: 8px 16px; background: #07c160; color: white; border: none; border-radius: 20px; cursor: pointer; font-size: 12px; font-weight: 600;">同意</button>
                            <button onclick="rejectFriendRequest(${request.requesterId})" style="padding: 8px 16px; background: #999; color: white; border: none; border-radius: 20px; cursor: pointer; font-size: 12px; font-weight: 600;">拒绝</button>
                        </div>
                    </div>
                `;
            }).join('');
        }
    } catch (error) {
        console.error('Load pending friend requests error:', error);
        section.style.display = 'none';
    }
}

// 同意好友请求
async function acceptFriendRequest(requesterId) {
    if (!confirm('确定要同意此好友请求吗？')) {
        return;
    }
    
    try {
        const response = await apiRequest(`/api/friends/requests/${requesterId}/accept`, {
            method: 'POST'
        });
        
        const data = await response.json();
        
        if (!response.ok || !data.success) {
            throw new Error(data.error || '同意失败');
        }
        
        if (typeof showToast === 'function') {
            showToast('已同意好友请求', 'success');
        } else {
        alert('已同意好友请求');
        }
        loadPendingFriendRequests(); // 刷新待处理请求列表
        loadFriends(); // 刷新好友列表
        if (typeof updateNewFriendsBadge === 'function') updateNewFriendsBadge(); // 刷新红点
    } catch (error) {
        console.error('Accept friend request error:', error);
        if (typeof showToast === 'function') {
            showToast('同意失败: ' + error.message, 'error');
        } else {
        alert('同意失败: ' + error.message);
        }
    }
}

// 拒绝好友请求
async function rejectFriendRequest(requesterId) {
    if (!confirm('确定要拒绝此好友请求吗？')) {
        return;
    }
    
    try {
        const response = await apiRequest(`/api/friends/requests/${requesterId}/reject`, {
            method: 'POST'
        });
        
        const data = await response.json();
        
        if (!response.ok || !data.success) {
            throw new Error(data.error || '拒绝失败');
        }
        
        if (typeof showToast === 'function') {
            showToast('已拒绝好友请求', 'info');
        } else {
        alert('已拒绝好友请求');
        }
        loadPendingFriendRequests(); // 刷新待处理请求列表
        if (typeof updateNewFriendsBadge === 'function') updateNewFriendsBadge(); // 刷新红点
    } catch (error) {
        console.error('Reject friend request error:', error);
        if (typeof showToast === 'function') {
            showToast('拒绝失败: ' + error.message, 'error');
        } else {
        alert('拒绝失败: ' + error.message);
        }
    }
}

// ====== 混合推荐系统 ======
// 新鲜度追踪：记录用户本次会话已看过的推荐
var _discoverySeenIds = {};
var _discoveryCurrentEntry = '';
var _discoveryAllItems = [];

// 打开发现/推荐模态框（混合推荐，不区分真人和智能体）
async function openContactsDiscovery(entry, title, subtitle, scene) {
    var modal = document.getElementById('contacts-discovery-modal');
    var titleEl = document.getElementById('contacts-discovery-title');
    var subtitleEl = document.getElementById('contacts-discovery-subtitle');
    var loading = document.getElementById('contacts-discovery-loading');
    var content = document.getElementById('contacts-discovery-content');
    var listEl = document.getElementById('contacts-discovery-list');
    var moreBtn = document.getElementById('contacts-discovery-more');
    if (!modal || !titleEl || !loading || !content || !listEl) return;
    titleEl.textContent = title || '发现';
    if (subtitleEl) subtitleEl.textContent = subtitle || '认识新朋友';
    modal.style.display = 'flex';
    loading.style.display = 'block';
    content.style.display = 'none';
    listEl.innerHTML = '';
    if (moreBtn) moreBtn.style.display = 'none';
    _discoveryCurrentEntry = entry;
    if (!_discoverySeenIds[entry]) _discoverySeenIds[entry] = {};

    try {
        // ---- 0. 先拉取已有好友列表（用于过滤推荐） ----
        var existingFriendIds = new Set();   // 真人好友ID集合
        var existingAgentIds = new Set();    // 智能体好友ID集合
        try {
            var [friendsRes, agentFriendsRes] = await Promise.all([
                apiRequest('/api/friends').then(function(r) { return r.ok ? r.json() : { friends: [] }; }).catch(function() { return { friends: [] }; }),
                apiRequest('/api/friends/agents?_t=' + Date.now()).then(function(r) { return r.ok ? r.json() : { friends: [] }; }).catch(function() { return { friends: [] }; })
            ]);
            (friendsRes.friends || []).forEach(function(f) { existingFriendIds.add(f.id); });
            (agentFriendsRes.friends || []).forEach(function(f) {
                if (f.agentId) existingAgentIds.add(f.agentId);
                if (f.agentInfo && f.agentInfo.id) existingAgentIds.add(f.agentInfo.id);
            });
        } catch(e) { /* 获取好友列表失败不影响推荐 */ }

        // ---- 1. 并行拉取真人和智能体数据 ----
        var pendingItems = [];  // 待处理请求（仅new-friends有，始终优先显示）
        var mixItems = [];      // 混合推荐池

        var agentSourceMap = {
            'new-friends': 'personalized',
            'may-know': 'collaborative',
            'want-know': 'newArrivals',
            'nearby': 'trending'
        };
        var agentSource = agentSourceMap[entry] || 'personalized';
        var agentUrl = '/api/agents/recommended?limit=20';
        agentUrl += '&source=' + encodeURIComponent(agentSource);
        if (scene) agentUrl += '&scene=' + encodeURIComponent(scene);

        var humanType = { 'new-friends': 'may-know', 'may-know': 'may-know', 'want-know': 'want-know', 'nearby': 'nearby' }[entry] || 'may-know';
        var humanUrl = '/api/friends/recommended?type=' + encodeURIComponent(humanType) + '&limit=20';

        // 并行请求
        var fetchPromises = [
            apiRequest(agentUrl).then(function(r) { return r.ok ? r.json() : { agents: [] }; }).catch(function() { return { agents: [] }; }),
            apiRequest(humanUrl).then(function(r) { return r.ok ? r.json() : { users: [] }; }).catch(function() { return { users: [] }; })
        ];
        // new-friends 额外拉取待处理请求
        if (entry === 'new-friends') {
            fetchPromises.push(
                apiRequest('/api/friends/requests/pending').then(function(r) { return r.ok ? r.json() : { requests: [] }; }).catch(function() { return { requests: [] }; })
            );
        }
        var results = await Promise.all(fetchPromises);
        var agentsData = (results[0].agents || []).filter(function(a) { return !existingAgentIds.has(a.id); });
        var usersData = (results[1].users || []).filter(function(u) { return !existingFriendIds.has(u.id); });
        var pendingData = (results[2] && results[2].requests) ? results[2].requests : [];

        // ---- 2. 标准化为统一卡片格式 ----
        // 智能体 -> 统一格式
        agentsData.forEach(function(agent) {
            var name = agent.agent_name || agent.agent_key || '朋友';
            var desc = (agent.description || '').substring(0, 35);
            var avatarUrl = agent.avatar_url ? (typeof normalizeAvatarUrl === 'function' ? normalizeAvatarUrl(agent.avatar_url, true) : agent.avatar_url) : '';
            var nameEsc = name.replace(/'/g, "\\'").replace(/"/g, '&quot;');
            mixItems.push({
                uid: 'a_' + agent.id,
                name: name,
                subtitle: desc,
                avatarUrl: avatarUrl,
                avatarFallback: (name || 'A').charAt(0),
                actionHtml: '<button onclick="addAgentAsFriend(' + agent.id + ',\'' + nameEsc + '\');if(typeof loadAgentFriends===\'function\')loadAgentFriends();closeContactsDiscoveryModal();" style="padding:6px 14px;background:#667eea;color:white;border:none;border-radius:16px;cursor:pointer;font-size:13px;">添加</button>'
            });
        });

        // 真人用户 -> 统一格式
        usersData.forEach(function(u) {
            var name = u.nickname || u.phone || '朋友';
            var desc = '';
            if (u.mutualFriendsCount) desc = u.mutualFriendsCount + '位共同好友';
            else if (u.hoursSinceActive !== undefined && u.hoursSinceActive !== null) {
                if (u.hoursSinceActive < 1) desc = '刚刚活跃';
                else if (u.hoursSinceActive < 24) desc = u.hoursSinceActive + '小时前活跃';
                else desc = Math.floor(u.hoursSinceActive / 24) + '天前活跃';
            }
            var avatarUrl = u.avatarUrl ? (typeof normalizeAvatarUrl === 'function' ? normalizeAvatarUrl(u.avatarUrl, true) : u.avatarUrl) : '';
            var phoneEsc = (u.phone || '').replace(/'/g, "\\'");
            mixItems.push({
                uid: 'u_' + u.id,
                name: name,
                subtitle: desc,
                avatarUrl: avatarUrl,
                avatarFallback: (name || '友').charAt(0),
                actionHtml: '<button onclick="(async function(){var phone=\'' + phoneEsc + '\';if(typeof showAddFriendModal===\'function\'){showAddFriendModal();var pi=document.getElementById(\'add-friend-phone-input\');if(pi){pi.value=phone;pi.dispatchEvent(new Event(\'input\'));}}})();" style="padding:6px 14px;background:#667eea;color:white;border:none;border-radius:16px;cursor:pointer;font-size:13px;">添加</button>'
            });
        });

        // 待处理好友请求 -> 特殊格式（始终在最顶部，有同意/拒绝按钮）
        pendingData.forEach(function(r) {
            var name = r.nickname || r.phone || '朋友';
            var avatarUrl = r.avatarUrl ? (typeof normalizeAvatarUrl === 'function' ? normalizeAvatarUrl(r.avatarUrl, true) : r.avatarUrl) : '';
            pendingItems.push({
                uid: 'p_' + r.requesterId,
                name: name,
                subtitle: '请求加你为好友',
                avatarUrl: avatarUrl,
                avatarFallback: (name || '友').charAt(0),
                actionHtml: '<button onclick="(async function(){await acceptFriendRequest(' + r.requesterId + ');if(typeof loadPendingFriendRequests===\'function\')loadPendingFriendRequests();if(typeof loadFriends===\'function\')loadFriends();if(typeof updateNewFriendsBadge===\'function\')updateNewFriendsBadge();closeContactsDiscoveryModal();})();" style="padding:6px 12px;background:#07c160;color:white;border:none;border-radius:16px;cursor:pointer;font-size:12px;margin-right:4px;">同意</button>' +
                    '<button onclick="(async function(){await rejectFriendRequest(' + r.requesterId + ');if(typeof loadPendingFriendRequests===\'function\')loadPendingFriendRequests();if(typeof updateNewFriendsBadge===\'function\')updateNewFriendsBadge();closeContactsDiscoveryModal();})();" style="padding:6px 12px;background:#ccc;color:#666;border:none;border-radius:16px;cursor:pointer;font-size:12px;">忽略</button>'
            });
        });

        // ---- 3. 新鲜度过滤 + 随机打乱 ----
        var seenMap = _discoverySeenIds[entry];
        var unseen = mixItems.filter(function(item) { return !seenMap[item.uid]; });
        var seen = mixItems.filter(function(item) { return seenMap[item.uid]; });

        // 如果没看过的不够了，重置已看列表
        if (unseen.length < 3 && mixItems.length > 0) {
            _discoverySeenIds[entry] = {};
            seenMap = {};
            unseen = mixItems.slice();
            seen = [];
        }

        // Fisher-Yates 随机打乱
        for (var i = unseen.length - 1; i > 0; i--) {
            var j = Math.floor(Math.random() * (i + 1));
            var tmp = unseen[i]; unseen[i] = unseen[j]; unseen[j] = tmp;
        }

        // 取前10个未看过的
        var showItems = unseen.slice(0, 10);
        // 标记为已看过
        showItems.forEach(function(item) { seenMap[item.uid] = true; });

        // 最终列表：待处理请求在前 + 混合推荐
        var finalItems = pendingItems.concat(showItems);
        _discoveryAllItems = mixItems; // 保存完整池子给"换一批"用

        // ---- 4. 渲染统一卡片 ----
        if (finalItems.length === 0) {
            var goAgent = typeof scrollToContactsSection === 'function' ? 'scrollToContactsSection(\'agents\'); closeContactsDiscoveryModal();' : '';
            listEl.innerHTML = '<div style="text-align:center;padding:32px 20px;color:#666;">' +
                '<div style="font-size:15px;margin-bottom:8px;">暂无推荐，稍后再来看看吧</div>' +
                '<div style="font-size:13px;color:#999;margin-bottom:16px;">也可以从下方「智能体好友」或「AI应用」添加智能体</div>' +
                (goAgent ? '<button type="button" onclick="' + goAgent + '" style="padding:10px 20px;background:linear-gradient(135deg,#667eea,#764ba2);color:white;border:none;border-radius:20px;font-size:14px;cursor:pointer;">去看看智能体</button>' : '') +
                '</div>';
        } else {
            listEl.innerHTML = finalItems.map(function(item) {
                var avImg = item.avatarUrl
                    ? '<img src="' + item.avatarUrl.replace(/"/g, '&quot;') + '" style="width:100%;height:100%;object-fit:cover;border-radius:50%;" onerror="this.parentElement.textContent=\'' + item.avatarFallback + '\'">'
                    : item.avatarFallback;
                return '<div style="display:flex;align-items:center;gap:12px;padding:12px;background:#f8f9fa;border-radius:12px;margin-bottom:8px;">' +
                    '<div style="width:46px;height:46px;border-radius:50%;background:linear-gradient(135deg,#667eea,#764ba2);display:flex;align-items:center;justify-content:center;overflow:hidden;flex-shrink:0;color:white;font-size:18px;font-weight:600;">' + avImg + '</div>' +
                    '<div style="flex:1;min-width:0;"><div style="font-size:15px;color:#333;font-weight:500;">' + (item.name || '').replace(/"/g, '&quot;') + '</div>' +
                    (item.subtitle ? '<div style="font-size:12px;color:#999;margin-top:2px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">' + item.subtitle + '</div>' : '') +
                    '</div>' + item.actionHtml + '</div>';
            }).join('');
        }

        // 显示"换一批"按钮
        if (moreBtn && mixItems.length > 5) {
            moreBtn.style.display = 'block';
        }

        loading.style.display = 'none';
        content.style.display = 'block';
    } catch (error) {
        console.error('Open contacts discovery error:', error);
        loading.style.display = 'none';
        content.style.display = 'block';
        listEl.innerHTML = '<div style="text-align:center;padding:20px;color:#999;">加载失败，请稍后重试</div>';
    }
}

// "换一批" - 从已拉取的池子里再随机取一批未看过的
function loadMoreDiscovery() {
    var entry = _discoveryCurrentEntry;
    var listEl = document.getElementById('contacts-discovery-list');
    if (!listEl || !entry || _discoveryAllItems.length === 0) return;

    var seenMap = _discoverySeenIds[entry] || {};
    var unseen = _discoveryAllItems.filter(function(item) { return !seenMap[item.uid]; });

    // 如果全看过了，重置
    if (unseen.length < 3) {
        _discoverySeenIds[entry] = {};
        seenMap = {};
        unseen = _discoveryAllItems.slice();
    }

    // 打乱
    for (var i = unseen.length - 1; i > 0; i--) {
        var j = Math.floor(Math.random() * (i + 1));
        var tmp = unseen[i]; unseen[i] = unseen[j]; unseen[j] = tmp;
    }

    var showItems = unseen.slice(0, 10);
    showItems.forEach(function(item) { seenMap[item.uid] = true; });
    _discoverySeenIds[entry] = seenMap;

    if (showItems.length === 0) {
        listEl.innerHTML = '<div style="text-align:center;padding:40px 20px;color:#999;font-size:14px;">已经全部看过了，稍后再来</div>';
        return;
    }

    listEl.innerHTML = showItems.map(function(item) {
        var avImg = item.avatarUrl
            ? '<img src="' + item.avatarUrl.replace(/"/g, '&quot;') + '" style="width:100%;height:100%;object-fit:cover;border-radius:50%;" onerror="this.parentElement.textContent=\'' + item.avatarFallback + '\'">'
            : item.avatarFallback;
        return '<div style="display:flex;align-items:center;gap:12px;padding:12px;background:#f8f9fa;border-radius:12px;margin-bottom:8px;">' +
            '<div style="width:46px;height:46px;border-radius:50%;background:linear-gradient(135deg,#667eea,#764ba2);display:flex;align-items:center;justify-content:center;overflow:hidden;flex-shrink:0;color:white;font-size:18px;font-weight:600;">' + avImg + '</div>' +
            '<div style="flex:1;min-width:0;"><div style="font-size:15px;color:#333;font-weight:500;">' + (item.name || '').replace(/"/g, '&quot;') + '</div>' +
            (item.subtitle ? '<div style="font-size:12px;color:#999;margin-top:2px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">' + item.subtitle + '</div>' : '') +
            '</div>' + item.actionHtml + '</div>';
    }).join('');

    // 滚动到顶部
    listEl.scrollTop = 0;
}

// 加载智能体好友列表
async function loadAgentFriends() {
    const loading = document.getElementById('agent-friends-loading');
    const empty = document.getElementById('agent-friends-empty');
    const list = document.getElementById('agent-friends-list');
    
    if (!loading || !empty || !list) return;
    
    loading.style.display = 'flex';
    empty.style.display = 'none';
    list.style.display = 'none';
    
    try {
        const response = await apiRequest('/api/friends/agents?_t=' + Date.now());
        
        let data;
        try {
            data = await response.json();
        } catch (jsonError) {
            // 即使API不存在或返回错误，也显示空状态，而不是隐藏整个区域
            console.warn('智能体好友API返回非JSON响应:', response.status);
            loading.style.display = 'none';
            empty.style.display = 'block';
            list.style.display = 'none';
            return;
        }
        
        if (!response.ok || !data.success) {
            // API返回错误，显示空状态而不是隐藏整个区域
            console.warn('智能体好友API返回错误:', data.error || '未知错误');
            loading.style.display = 'none';
            empty.style.display = 'block';
            list.style.display = 'none';
            return;
        }
        
        const agentFriends = data.friends || [];
        
        if (agentFriends.length === 0) {
            loading.style.display = 'none';
            empty.style.display = 'block';
            list.style.display = 'none';
        } else {
            // 按使用的 AI 模型分类，方便查找
            const groupByModel = {};
            agentFriends.forEach(friend => {
                const modelName = friend.llm_provider_name || friend.llm_provider_key || '未设置模型';
                if (!groupByModel[modelName]) groupByModel[modelName] = [];
                groupByModel[modelName].push(friend);
            });
            const modelNames = Object.keys(groupByModel).sort((a, b) => {
                if (a === '未设置模型') return 1;
                if (b === '未设置模型') return -1;
                return a.localeCompare(b, 'zh-CN');
            });

            function renderAgentCard(friend) {
                const defaultAvatarStyle = 'width: 100%; height: 100%; border-radius: 8px; background: linear-gradient(135deg, #667eea 0%, #764ba2 100%); display: flex; align-items: center; justify-content: center;';
                const defaultAvatarText = (friend.nickname || friend.phone || '智能体').charAt(0).toUpperCase();
                let avatarHtml = `<div style="${defaultAvatarStyle}">${defaultAvatarText}</div>`;
                if (friend.avatarUrl) {
                    const normalizedAvatarUrl = normalizeAvatarUrl(friend.avatarUrl, true);
                    avatarHtml = `<img src="${normalizedAvatarUrl}" alt="${(friend.nickname || '智能体').replace(/"/g, '&quot;')}" style="width: 100%; height: 100%; object-fit: cover; border-radius: 8px;" onerror="this.outerHTML='<div style=\\'${defaultAvatarStyle.replace(/'/g, "\\'")}\\'>${defaultAvatarText}</div>';">`;
                }
                const friendName = (friend.nickname || '智能体').replace(/'/g, "\\'");
                const friendAvatar = friend.avatarUrl ? normalizeAvatarUrl(friend.avatarUrl, true) : '';
                return `
                    <div style="background: linear-gradient(135deg, #f0f4ff 0%, #e8ecff 100%); border: 2px solid #667eea; border-radius: 12px; padding: 20px; margin-bottom: 16px; box-shadow: 0 2px 8px rgba(102, 126, 234, 0.2); display: flex; align-items: center; gap: 16px;">
                        <div style="width: 50px; height: 50px; border-radius: 8px; border: 2px solid #667eea; flex-shrink: 0; overflow: hidden;">
                            ${avatarHtml}
                        </div>
                        <div style="flex: 1; min-width: 0;">
                            <div style="display: flex; align-items: center; gap: 8px; margin-bottom: 4px;">
                                <h3 style="font-size: 16px; color: #333; margin: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">${friend.nickname || '智能体'}</h3>
                                <span style="background: #667eea; color: white; padding: 2px 8px; border-radius: 12px; font-size: 11px; font-weight: 600;">🤖 AI</span>
                            </div>
                            <p style="font-size: 14px; color: #666; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; margin: 0;">${friend.agentInfo?.description || 'AI智能体助手'}</p>
                        </div>
                        <div style="display: flex; gap: 8px;">
                            <button onclick="openChatWithFriend(${friend.id}, '${friendName}', '${friendAvatar}', '${(friend.phone || '').replace(/'/g, "\\'")}')" style="padding: 8px 16px; background: #667eea; color: white; border: none; border-radius: 20px; cursor: pointer; font-size: 12px; font-weight: 600;">💬 聊天</button>
                            <button onclick="removeAgentFriend(${friend.agentId || friend.id})" style="padding: 8px 16px; background: #ff6b6b; color: white; border: none; border-radius: 20px; cursor: pointer; font-size: 12px; font-weight: 600;">删除</button>
                        </div>
                    </div>
                `;
            }

            list.innerHTML = modelNames.map(modelName => {
                const friends = groupByModel[modelName];
                // 同一模型组内按名称字母顺序排列
                friends.sort((a, b) => (a.nickname || '智能体').localeCompare(b.nickname || '智能体', 'zh-CN'));
                const cards = friends.map(renderAgentCard).join('');
                return `
                    <div class="agent-friends-by-model" style="margin-bottom: 24px;">
                        <div style="font-size: 13px; font-weight: 600; color: #555; margin-bottom: 10px; padding-bottom: 6px; border-bottom: 1px solid #e5e5e7;">
                            🤖 ${modelName} <span style="color: #999; font-weight: 400;">（${friends.length}）</span>
                        </div>
                        <div>${cards}</div>
                    </div>
                `;
            }).join('');
            
            loading.style.display = 'none';
            list.style.display = 'block';
            empty.style.display = 'none';
        }
    } catch (error) {
        console.error('Load agent friends error:', error);
        loading.style.display = 'none';
        empty.style.display = 'block';
        list.style.display = 'none';
    }
}

// 移除智能体好友（二次确认，降低误删风险）
async function removeAgentFriend(agentId) {
    if (!confirm('确定要删除此智能体好友吗？\n\n⚠️ 删除后需重新添加才能恢复。')) {
        return;
    }
    
    try {
        const response = await apiRequest(`/api/friends/agents/${agentId}`, { method: 'DELETE' });
        const data = await response.json();
        
        if (!response.ok || !data.success) {
            throw new Error(data.error || '删除失败');
        }
        
        alert('删除成功');
        loadAgentFriends(); // 重新加载智能体好友列表
    } catch (error) {
        console.error('Remove agent friend error:', error);
        alert('删除失败: ' + error.message);
    }
}

// 加载亲友列表
async function loadFriends() {
    const friendsLoading = document.getElementById('friends-loading');
    const friendsEmpty = document.getElementById('friends-empty');
    const friendsList = document.getElementById('friends-list');
    
    if (!friendsLoading || !friendsEmpty || !friendsList) return;
    
    friendsLoading.style.display = 'flex';
    friendsEmpty.style.display = 'none';
    friendsList.style.display = 'none';
    
    try {
        // 检查是否是管理员查看模式
        const urlParams = new URLSearchParams(window.location.search);
        const adminViewUserId = urlParams.get('adminViewUserId');
        
        let response;
        if (adminViewUserId) {
            // 管理员查看模式：使用管理员API获取指定用户的好友列表
            console.log(`[Admin/ViewUserData] 请求好友列表API: /api/admin/users/${adminViewUserId}/friends`);
            response = await apiRequest(`/api/admin/users/${adminViewUserId}/friends`);
        } else {
            // 正常模式：使用普通API
            response = await apiRequest('/api/friends');
        }
        
        let data;
        try {
            data = await response.json();
        } catch (jsonError) {
            // 如果响应不是有效的JSON，可能是404或其他错误
            if (response.status === 404) {
                throw new Error('路径 /api/friends 不存在，请检查服务器是否正常运行');
            }
            throw new Error(`服务器错误 (${response.status})`);
        }
        
        if (!response.ok || !data.success) {
            throw new Error(data.error || '获取亲友列表失败');
        }
        
        let friends = data.friends || [];
        
        // 🔧 确保客服助手始终在列表最前面（即使列表为空，也要显示客服助手）
        const hasServiceUser = friends.some(f => f.id === 0 || f.isService);
        if (!hasServiceUser) {
            // 如果没有客服助手，添加到列表最前面
            friends.unshift({
                id: 0,
                phone: 'system-service',
                nickname: '客服助手',
                avatarUrl: null,
                isService: true,
                createdAt: new Date()
            });
        } else {
            // 如果已有客服助手，确保它在最前面
            const serviceIndex = friends.findIndex(f => f.id === 0 || f.isService);
            if (serviceIndex > 0) {
                const serviceUser = friends.splice(serviceIndex, 1)[0];
                friends.unshift(serviceUser);
            }
        }
        
        // 🔧 按字母顺序排列（客服助手保持最前，其余按显示名中文拼音排序）
        const getSortName = (f) => (f.remark || f.nickname || f.phone || '用户').trim();
        const serviceFriends = friends.filter(f => f.id === 0 || f.isService);
        const otherFriends = friends.filter(f => f.id !== 0 && !f.isService);
        otherFriends.sort((a, b) => getSortName(a).localeCompare(getSortName(b), 'zh-CN'));
        friends = [...serviceFriends, ...otherFriends];
        
        // 🔧 无论是否有其他好友，都要显示列表（至少会显示客服助手）
        // 渲染列表
        if (friends.length > 0) {
            // 渲染亲友列表（系统客服助手已经在API返回的列表最前面）
            friendsList.innerHTML = friends.map(friend => {
                // 🔧 系统客服助手特殊样式处理
                const isService = friend.id === 0 || friend.isService;
                
                if (isService) {
                    // 系统客服助手：使用渐变背景和特殊样式
                    const friendName = '客服助手';
                    return `
                        <div style="background: linear-gradient(135deg, #667eea 0%, #764ba2 100%); border-radius: 12px; padding: 20px; margin-bottom: 16px; box-shadow: 0 4px 12px rgba(102, 126, 234, 0.3); display: flex; align-items: center; gap: 16px; cursor: pointer; transition: all 0.3s;" 
                             onmouseover="this.style.transform='translateY(-2px)'; this.style.boxShadow='0 6px 16px rgba(102, 126, 234, 0.4)';"
                             onmouseout="this.style.transform='translateY(0)'; this.style.boxShadow='0 4px 12px rgba(102, 126, 234, 0.3)';"
                             onclick="openChatWithFriend(0, '客服助手', '')">
                            <div style="width: 50px; height: 50px; border-radius: 8px; background: rgba(255,255,255,0.2); display: flex; align-items: center; justify-content: center; font-size: 28px; color: white; flex-shrink: 0; border: 2px solid rgba(255,255,255,0.3);">
                                💬
                            </div>
                            <div style="flex: 1; min-width: 0;">
                                <h3 style="font-size: 16px; color: white; margin-bottom: 4px; font-weight: 600;">客服助手</h3>
                                <p style="font-size: 14px; color: rgba(255,255,255,0.9);">有什么问题随时反馈给我们</p>
                            </div>
                            <div style="display: flex; gap: 8px;">
                                <button onclick="event.stopPropagation(); openChatWithFriend(0, '客服助手', '')" style="padding: 8px 16px; background: rgba(255,255,255,0.2); color: white; border: 1px solid rgba(255,255,255,0.3); border-radius: 20px; cursor: pointer; font-size: 12px; font-weight: 600;">💬 聊天</button>
                            </div>
                        </div>
                    `;
                }
                
                // 普通好友：使用常规样式，支持备注（更好管理联系人）
                const displayName = (friend.remark || friend.nickname || friend.phone || '用户');
                // 处理头像URL（统一规范化）
                let avatarHtml = getDefaultAvatarHTML(friend.id, friend.phone, 24, 'width: 100%; height: 100%; border-radius: 8px; background: linear-gradient(135deg, #667eea 0%, #764ba2 100%); display: flex; align-items: center; justify-content: center;');
                if (friend.avatarUrl) {
                    const normalizedAvatarUrl = normalizeAvatarUrl(friend.avatarUrl, true);
                    const defaultAvatar = getDefaultAvatarHTML(friend.id, friend.phone, 24, 'width: 100%; height: 100%; border-radius: 8px; background: linear-gradient(135deg, #667eea 0%, #764ba2 100%); display: flex; align-items: center; justify-content: center;');
                    avatarHtml = `<img src="${normalizedAvatarUrl}" alt="${displayName}" style="width: 100%; height: 100%; object-fit: cover; border-radius: 8px;" onerror="this.parentElement.innerHTML='${defaultAvatar.replace(/'/g, "\\'")}'; this.onerror=null;">`;
                }
                
                const friendName = displayName.replace(/'/g, "\\'");
                // 规范化头像URL用于传递给聊天函数
                const friendAvatar = friend.avatarUrl ? normalizeAvatarUrl(friend.avatarUrl, true) : '';
                
                return `
                    <div style="background: #fff; border-radius: 12px; padding: 20px; margin-bottom: 16px; box-shadow: 0 2px 8px rgba(0,0,0,0.05); display: flex; align-items: center; gap: 16px;">
                        <div style="width: 50px; height: 50px; border-radius: 8px; background: linear-gradient(135deg, #667eea 0%, #764ba2 100%); display: flex; align-items: center; justify-content: center; font-size: 24px; color: white; flex-shrink: 0; overflow: hidden;">
                            ${avatarHtml}
                        </div>
                        <div style="flex: 1; min-width: 0;">
                            <h3 style="font-size: 16px; color: #333; margin-bottom: 4px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">${displayName}</h3>
                            <p style="font-size: 14px; color: #999; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">${friend.phone || ''}</p>
                        </div>
                        <div style="display: flex; gap: 8px;">
                            ${adminViewUserId || friend.id === 0 ? '' : `<button onclick="showEditRemarkModal(${friend.id}, '${(friend.nickname || friend.phone || '用户').replace(/'/g, "\\'")}', '${(friend.remark || '').replace(/'/g, "\\'")}')" style="padding: 8px 16px; background: #f0f0f0; color: #666; border: none; border-radius: 20px; cursor: pointer; font-size: 12px; font-weight: 600;" title="设置备注">📝 备注</button>`}
                            <button onclick="openChatWithFriend(${friend.id}, '${friendName}', '${friendAvatar}', '${(friend.phone || '').replace(/'/g, "\\'")}')" style="padding: 8px 16px; background: #07c160; color: white; border: none; border-radius: 20px; cursor: pointer; font-size: 12px; font-weight: 600;">💬 聊天</button>
                            ${adminViewUserId || friend.id === 0 ? '' : `<button onclick="removeFriend(${friend.id})" style="padding: 8px 16px; background: #ff6b6b; color: white; border: none; border-radius: 20px; cursor: pointer; font-size: 12px; font-weight: 600;">删除好友</button>`}
                        </div>
                    </div>
                `;
            }).join('');
            
            friendsLoading.style.display = 'none';
            friendsList.style.display = 'block';
            friendsEmpty.style.display = 'none'; // 即使没有其他好友，也显示客服助手，所以不显示空状态
        } else {
            // 理论上不应该到这里（因为我们已经确保了客服助手存在）
            // 但如果确实没有任何数据，显示空状态
            friendsLoading.style.display = 'none';
            friendsEmpty.style.display = 'block';
            friendsList.style.display = 'none';
        }
    } catch (error) {
        console.error('Load friends error:', error);
        friendsLoading.style.display = 'none';
        // 即使出错，也尝试显示客服助手
        const friendsList = document.getElementById('friends-list');
        if (friendsList) {
            friendsList.innerHTML = `
                <div style="background: linear-gradient(135deg, #667eea 0%, #764ba2 100%); border-radius: 12px; padding: 20px; margin-bottom: 16px; box-shadow: 0 4px 12px rgba(102, 126, 234, 0.3); display: flex; align-items: center; gap: 16px; cursor: pointer; transition: all 0.3s;" 
                     onmouseover="this.style.transform='translateY(-2px)'; this.style.boxShadow='0 6px 16px rgba(102, 126, 234, 0.4)';"
                     onmouseout="this.style.transform='translateY(0)'; this.style.boxShadow='0 4px 12px rgba(102, 126, 234, 0.3)';"
                     onclick="openChatWithFriend(0, '客服助手', '')">
                    <div style="width: 50px; height: 50px; border-radius: 8px; background: rgba(255,255,255,0.2); display: flex; align-items: center; justify-content: center; font-size: 28px; color: white; flex-shrink: 0; border: 2px solid rgba(255,255,255,0.3);">
                        💬
                    </div>
                    <div style="flex: 1; min-width: 0;">
                        <h3 style="font-size: 16px; color: white; margin-bottom: 4px; font-weight: 600;">客服助手</h3>
                        <p style="font-size: 14px; color: rgba(255,255,255,0.9);">有什么问题随时反馈给我们</p>
                    </div>
                    <div style="display: flex; gap: 8px;">
                        <button onclick="event.stopPropagation(); openChatWithFriend(0, '客服助手', '')" style="padding: 8px 16px; background: rgba(255,255,255,0.2); color: white; border: 1px solid rgba(255,255,255,0.3); border-radius: 20px; cursor: pointer; font-size: 12px; font-weight: 600;">💬 聊天</button>
                    </div>
                </div>
            `;
            friendsList.style.display = 'block';
        }
        const friendsEmpty = document.getElementById('friends-empty');
        if (friendsEmpty) {
            friendsEmpty.style.display = 'none';
        }
    }
}

// 显示添加亲友模态框
function showAddFriendModal() {
    const userInfo = getUserInfo();
    if (!userInfo) {
        showToast('请先登录', 'warning');
        return;
    }
    document.getElementById('add-friend-modal').style.display = 'block';
    document.getElementById('friend-phone-input').value = '';
    document.getElementById('friend-error').style.display = 'none';
}

// 关闭添加亲友模态框
function closeAddFriendModal(event) {
    if (event && event.target.id === 'add-friend-modal') {
        document.getElementById('add-friend-modal').style.display = 'none';
    } else if (!event) {
        document.getElementById('add-friend-modal').style.display = 'none';
    }
}

// 添加亲友（添加前重复检查，避免重复请求和困惑）
async function handleAddFriend(event) {
    event.preventDefault();
    const phoneInput = document.getElementById('friend-phone-input');
    const phone = phoneInput.value.trim();
    const errorDiv = document.getElementById('friend-error');
    const submitBtn = document.querySelector('#add-friend-form button[type="submit"]');
    
    if (!phone) {
        errorDiv.textContent = '请输入手机号';
        errorDiv.style.display = 'block';
        return;
    }
    
    if (!/^1[3-9]\d{9}$/.test(phone)) {
        errorDiv.textContent = '请输入正确的手机号';
        errorDiv.style.display = 'block';
        return;
    }
    
    // 防止重复点击
    if (submitBtn && submitBtn.disabled) return;
    if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.dataset.originalText = submitBtn.textContent;
        submitBtn.textContent = '添加中...';
    }
    errorDiv.style.display = 'none';
    
    try {
        // 添加前重复检查，避免重复请求和困惑
        try {
            const checkRes = await apiRequest('/api/friends/check?phone=' + encodeURIComponent(phone));
            const checkData = await checkRes.json();
            if (checkData.success && checkData.status !== 'none' && checkData.status !== 'user_not_found') {
                errorDiv.textContent = checkData.message || '该用户已是好友或已有待处理请求';
                errorDiv.style.display = 'block';
                return;
            }
            if (checkData.status === 'user_not_found') {
                errorDiv.textContent = checkData.message || '未找到该手机号对应的用户';
                errorDiv.style.display = 'block';
                return;
            }
            if (checkData.status === 'self') {
                errorDiv.textContent = checkData.message || '不能添加自己为亲友';
                errorDiv.style.display = 'block';
                return;
            }
        } catch (checkErr) {
            console.warn('Add friend check failed, backend will validate', checkErr);
            errorDiv.textContent = '无法验证好友状态，请稍后重试';
            errorDiv.style.display = 'block';
            return;
        }
        
        // 调用真实的API
        const response = await apiRequest('/api/friends', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ phone })
        });
        
        let data;
        try {
            data = await response.json();
        } catch (jsonError) {
            // 如果响应不是有效的JSON，可能是404或其他错误
            if (response.status === 404) {
                throw new Error('路径 /api/friends 不存在，请检查服务器是否正常运行');
            }
            throw new Error(`服务器错误 (${response.status})`);
        }
        
        if (!response.ok || !data.success) {
            throw new Error(data.error || '添加失败');
        }
        
        if (typeof showToast === 'function') {
            showToast(data.message || '好友请求已发送，等待对方验证', 'success');
        } else {
            alert(data.message || '好友请求已发送，等待对方验证');
        }
        closeAddFriendModal();
        loadFriends();
        loadPendingFriendRequests(); // 刷新待处理请求列表
    } catch (error) {
        console.error('Add friend error:', error);
        errorDiv.textContent = error.message || '添加失败';
        errorDiv.style.display = 'block';
    } finally {
        if (submitBtn) {
            submitBtn.disabled = false;
            submitBtn.textContent = submitBtn.dataset.originalText || '添加';
        }
    }
}

// 添加智能体为好友（添加前重复检查，防止重复点击）
async function addAgentAsFriend(agentId, agentName) {
    if (!agentId) {
        alert('智能体ID不能为空');
        return;
    }
    
    try {
        // 添加前重复检查，避免重复请求和困惑
        const checkRes = await apiRequest('/api/friends/check?agent_id=' + encodeURIComponent(agentId));
        const checkData = await checkRes.json();
        if (checkData.success && checkData.status === 'already_friend') {
            if (typeof showToast === 'function') {
                showToast(checkData.message || '该智能体已经是您的好友', 'info');
            } else {
                alert(checkData.message || '该智能体已经是您的好友');
            }
            return;
        }
    } catch (e) {
        console.warn('Friend check failed', e);
        if (typeof showToast === 'function') {
            showToast('无法验证好友状态，请稍后重试', 'warning');
        } else {
            alert('无法验证好友状态，请稍后重试');
        }
        return;
    }
    
    if (!confirm(`确定要将"${agentName || '智能体'}"添加为好友吗？\n\n添加后，您可以在好友列表中与智能体聊天。`)) {
        return;
    }
    
    // 防止重复点击
    if (window._addingAgentFriend) return;
    window._addingAgentFriend = true;
    
    try {
        const response = await apiRequest('/api/friends', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ agent_id: agentId })
        });
        
        let data;
        try {
            data = await response.json();
        } catch (jsonError) {
            if (response.status === 404) {
                throw new Error('路径 /api/friends 不存在，请检查服务器是否正常运行');
            }
            throw new Error(`服务器错误 (${response.status})`);
        }
        
        if (!response.ok || !data.success) {
            throw new Error(data.error || data.message || '添加失败');
        }
        
        if (typeof showToast === 'function') {
            showToast(data.message || '智能体已添加为好友', 'success');
        } else {
            alert(data.message || '智能体已添加为好友');
        }
        loadFriends(); // 刷新好友列表
    } catch (error) {
        console.error('Add agent as friend error:', error);
        alert('添加失败: ' + (error.message || '未知错误'));
    } finally {
        window._addingAgentFriend = false;
    }
}

// 移除亲友（二次确认，降低误删风险）
async function removeFriend(friendId) {
    // 修复问题6：检查是否有活跃分享
    let shareCount = 0;
    try {
        const shareResponse = await apiRequest(`/api/friends/shares/friend/${friendId}/count`);
        if (shareResponse.ok) {
            const shareData = await shareResponse.json();
            shareCount = shareData.count || 0;
        }
    } catch (error) {
        console.warn('Failed to get friend share count:', error);
    }
    
    let message = '确定要删除此好友吗？\n\n⚠️ 删除后需重新添加才能恢复好友关系。';
    if (shareCount > 0) {
        message += `\n\n删除后将取消 ${shareCount} 个相关分享。`;
    }
    message += '\n\n（聊天记录将保留）';
    
    if (!confirm(message)) {
        return;
    }
    
    try {
        // 调用真实的API
        const response = await apiRequest(`/api/friends/${friendId}`, { method: 'DELETE' });
        const data = await response.json();
        
        if (!response.ok || !data.success) {
            throw new Error(data.error || '删除失败');
        }
        
        alert('删除成功');
        loadFriends();
    } catch (error) {
        console.error('Remove friend error:', error);
        alert('删除失败: ' + error.message);
    }
}

// ==================== 群管理功能 ====================

// 加载群列表
async function loadFriendsGroups() {
    const groupsContainer = document.getElementById('friends-groups-list');
    if (!groupsContainer) return;
    
    try {
        const response = await apiRequest('/api/friends/groups');
        
        let data;
        try {
            data = await response.json();
        } catch (jsonError) {
            // 如果响应不是有效的JSON，可能是404或其他错误
            if (response.status === 404) {
                throw new Error('路径 /api/friends/groups 不存在，请检查服务器是否正常运行');
            }
            throw new Error(`服务器错误 (${response.status})`);
        }
        
        if (!response.ok || !data.success) {
            throw new Error(data.error || '获取群列表失败');
        }
        
        const groups = data.groups || [];
        
        // 🔍 调试日志：记录获取到的群聊列表
        console.log('[loadFriendsGroups] 获取到的群聊列表:', {
            count: groups.length,
            groups: groups.map(g => ({ id: g.id, name: g.name, memberCount: g.memberCount, is_creator: g.is_creator }))
        });
        
        if (groups.length === 0) {
            groupsContainer.innerHTML = '<div style="text-align: center; color: #999; padding: 40px; font-size: 14px;">还没有群，点击"新建群"创建第一个群吧</div>';
        } else {
            groupsContainer.innerHTML = groups.map(group => {
                const groupNameEscaped = (group.name || '群').replace(/'/g, "\\'");
                const groupColorEscaped = (group.color || '#667eea').replace(/'/g, "\\'");
                // 群聊头像：使用成员拼图（2x2 或 3x3），参考微信
                const avatars = group.memberAvatarUrls || [];
                const gridSize = avatars.length <= 4 ? 2 : 3;
                const cells = [];
                const placeholder = '<div style="width:100%;height:100%;background:rgba(255,255,255,0.3);display:flex;align-items:center;justify-content:center;font-size:10px;">👤</div>';
                for (var i = 0; i < gridSize * gridSize; i++) {
                    var url = avatars[i];
                    var cellContent = (url && typeof normalizeAvatarUrl === 'function')
                        ? '<img src="' + (normalizeAvatarUrl(url, true) || '').replace(/"/g, '&quot;') + '" alt="" style="width:100%;height:100%;object-fit:cover;" onerror="this.parentElement.innerHTML=\'<div style=&quot;width:100%;height:100%;background:rgba(255,255,255,0.3);display:flex;align-items:center;justify-content:center;font-size:10px;&quot;>👤</div>\'">'
                        : placeholder;
                    cells.push('<div style="overflow:hidden;">' + cellContent + '</div>');
                }
                const groupAvatarHtml = '<div style="width: 50px; height: 50px; border-radius: 8px; background: ' + (group.color || '#667eea') + '; position: relative; flex-shrink: 0; overflow: hidden; border: 1px solid rgba(0,0,0,0.08); box-shadow: 0 2px 8px rgba(0,0,0,0.1);"><div style="position: absolute; top: 0; left: 0; width: 100%; height: 100%; display: grid; grid-template-columns: 1fr 1fr' + (gridSize === 3 ? ' 1fr' : '') + '; grid-template-rows: 1fr 1fr' + (gridSize === 3 ? ' 1fr' : '') + '; gap: 1px;">' + cells.join('') + '</div></div>';
                
                return `
                    <div style="background: #fff; border-radius: 12px; padding: 20px; margin-bottom: 16px; box-shadow: 0 2px 8px rgba(0,0,0,0.05); display: flex; align-items: center; gap: 16px;">
                        ${groupAvatarHtml}
                        <div style="flex: 1; min-width: 0;">
                            <h3 style="font-size: 16px; color: #333; margin-bottom: 4px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">${group.name || '未命名群'}</h3>
                            <p style="font-size: 14px; color: #999; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">${group.memberCount || 0} 个成员</p>
                        </div>
                        <div style="display: flex; gap: 8px;">
                            <button onclick="if (typeof openChatWithGroup === 'function') { openChatWithGroup(${group.id}, '${groupNameEscaped}', '${groupColorEscaped}', ${group.is_creator ? 1 : 0}); } else { alert('聊天功能加载中，请稍候...'); }" style="padding: 8px 16px; background: #07c160; color: white; border: none; border-radius: 20px; cursor: pointer; font-size: 12px; font-weight: 600;">💬 聊天</button>
                            <button onclick="if (typeof showManageGroupModal === 'function') { showManageGroupModal(${group.id}); }" style="padding: 8px 16px; background: #f0f0f0; color: #666; border: none; border-radius: 20px; cursor: pointer; font-size: 12px; font-weight: 600;">管理</button>
                            <button onclick="if (typeof deleteGroupConfirm === 'function') { deleteGroupConfirm(${group.id}); }" style="padding: 8px 16px; background: #ff6b6b; color: white; border: none; border-radius: 20px; cursor: pointer; font-size: 12px; font-weight: 600;">删除</button>
                        </div>
                    </div>
                `;
            }).join('');
        }
    } catch (error) {
        console.error('Load friends groups error:', error);
        if (groupsContainer) {
            groupsContainer.innerHTML = '<div style="text-align: center; color: #dc3545; padding: 20px;">加载失败：' + error.message + '</div>';
        }
    }
}

// 显示创建群模态框
async function showAddGroupModal() {
    const userInfo = getUserInfo();
    if (!userInfo) {
        showToast('请先登录', 'warning');
        return;
    }
    
    currentEditGroupId = null;
    document.getElementById('group-modal-title').innerHTML = `
        <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor" style="width: 24px; height: 24px;">
            <path d="M20 4H4c-1.1 0-1.99.9-1.99 2L2 18c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V6c0-1.1-.9-2-2-2zm0 4l-8 5-8-5V6l8 5 8-5v2z"/>
        </svg>
        <span>新建群</span>
    `;
    document.getElementById('group-name-input').value = '';
    document.getElementById('group-description-input').value = '';
    document.getElementById('group-color-input').value = '#667eea';
    document.getElementById('group-error').style.display = 'none';
    
    // 加载亲友列表用于选择成员
    await loadGroupFriendSelector();
    
    // 初始化颜色预设边框
    updateColorPresets();
    
    document.getElementById('group-modal').style.display = 'block';
}

// 显示编辑群模态框
async function showEditGroupModal(groupId) {
    const userInfo = getUserInfo();
    if (!userInfo) {
        showToast('请先登录', 'warning');
        return;
    }
    
    currentEditGroupId = groupId;
    document.getElementById('group-modal-title').innerHTML = `
        <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor" style="width: 24px; height: 24px;">
            <path d="M20 4H4c-1.1 0-1.99.9-1.99 2L2 18c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V6c0-1.1-.9-2-2-2zm0 4l-8 5-8-5V6l8 5 8-5v2z"/>
        </svg>
        <span>编辑群</span>
    `;
    document.getElementById('group-error').style.display = 'none';
    
    try {
        const response = await apiRequest(`/api/friends/groups/${groupId}`);
        const data = await response.json();
        
        if (!response.ok || !data.success) {
            throw new Error(data.error || '获取分组信息失败');
        }
        
        const group = data.group;
        document.getElementById('group-name-input').value = group.name || '';
        document.getElementById('group-description-input').value = group.description || '';
        document.getElementById('group-color-input').value = group.color || '#667eea';
        
        // 加载亲友列表并标记已选成员
        await loadGroupFriendSelector(group.members || []);
        
        // 初始化颜色预设边框
        updateColorPresets();
        
        document.getElementById('group-modal').style.display = 'block';
    } catch (error) {
        console.error('Load group error:', error);
        alert('加载分组信息失败：' + error.message);
    }
}

// 加载分组成员选择器
async function loadGroupFriendSelector(selectedMembers = []) {
    const selector = document.getElementById('group-friend-selector');
    if (!selector) return;
    
    const selectedIds = new Set(selectedMembers.map(m => m.friend_id || m.id));
    
    try {
        const response = await apiRequest('/api/friends');
        const data = await response.json();
        
        if (!response.ok || !data.success) {
            throw new Error(data.error || '获取亲友列表失败');
        }
        
        const friends = data.friends || [];
        
        if (friends.length === 0) {
            selector.innerHTML = '<div style="text-align: center; color: #999; padding: 20px;">还没有亲友，可以先创建分组，稍后再添加成员</div>';
        } else {
            selector.innerHTML = friends.map(friend => {
                const checked = selectedIds.has(friend.id) ? 'checked' : '';
                const defaultAvatar = getDefaultAvatarHTML(friend.id, friend.phone, 24, 'width: 100%; height: 100%; border-radius: 8px; background: linear-gradient(135deg, #667eea 0%, #764ba2 100%); display: flex; align-items: center; justify-content: center;');
                let avatarHtml = defaultAvatar;
                if (friend.avatarUrl) {
                    const normalizedAvatarUrl = normalizeAvatarUrl(friend.avatarUrl, true);
                    avatarHtml = `<img src="${normalizedAvatarUrl}" alt="${friend.nickname}" style="width: 100%; height: 100%; object-fit: cover; border-radius: 8px;" onerror="this.parentElement.innerHTML='${defaultAvatar.replace(/'/g, "\\'")}'; this.onerror=null;">`;
                }
                
                return `
                    <label style="display: flex; align-items: center; gap: 12px; padding: 10px; background: #fff; border-radius: 8px; margin-bottom: 6px; cursor: pointer; transition: background 0.2s;">
                        <input type="checkbox" value="${friend.id}" class="group-member-checkbox" ${checked} style="width: 18px; height: 18px;">
                        <div style="width: 36px; height: 36px; border-radius: 8px; background: linear-gradient(135deg, #667eea 0%, #764ba2 100%); display: flex; align-items: center; justify-content: center; font-size: 18px; color: white; flex-shrink: 0; overflow: hidden;">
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
    } catch (error) {
        console.error('Load group friend selector error:', error);
        selector.innerHTML = '<div style="text-align: center; color: #dc3545; padding: 20px;">加载失败：' + error.message + '</div>';
    }
}

// 更新颜色预设边框
function updateColorPresets() {
    const colorInput = document.getElementById('group-color-input');
    if (!colorInput) return;
    
    const selectedColor = colorInput.value;
    document.querySelectorAll('.color-preset').forEach(preset => {
        if (preset.dataset.color === selectedColor) {
            preset.style.border = '2px solid #333';
        } else {
            preset.style.border = 'none';
        }
    });
}

// 设置分组颜色
function setGroupColor(color) {
    const colorInput = document.getElementById('group-color-input');
    if (!colorInput) return;
    
    colorInput.value = color;
    updateColorPresets();
}

// 处理分组表单提交
async function handleGroupSubmit(event) {
    event.preventDefault();
    
    const errorDiv = document.getElementById('group-error');
    if (!errorDiv) return;
    
    errorDiv.style.display = 'none';
    
    try {
        const name = document.getElementById('group-name-input').value.trim();
        const description = document.getElementById('group-description-input').value.trim();
        const color = document.getElementById('group-color-input').value;
        
        if (!name) {
            errorDiv.textContent = '群名称不能为空';
            errorDiv.style.display = 'block';
            return;
        }
        
        // 收集选中的成员ID
        const memberCheckboxes = document.querySelectorAll('.group-member-checkbox:checked');
        const friendIds = Array.from(memberCheckboxes).map(cb => Number(cb.value));
        
        if (currentEditGroupId) {
            // 编辑分组
            const response = await apiRequest(`/api/friends/groups/${currentEditGroupId}`, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ name, description, color })
            });
            
            const data = await response.json();
            
            if (!response.ok || !data.success) {
                throw new Error(data.error || '更新分组失败');
            }
            
            // 更新成员（移除所有成员，重新添加选中的）
            const groupResponse = await apiRequest(`/api/friends/groups/${currentEditGroupId}`);
            const groupData = await groupResponse.json();
            if (groupResponse.ok && groupData.success) {
                const currentMembers = groupData.group.members || [];
                const currentMemberIds = currentMembers.map(m => m.friend_id || m.id);
                
                // 找出需要移除和添加的成员
                const toRemove = currentMemberIds.filter(id => !friendIds.includes(id));
                const toAdd = friendIds.filter(id => !currentMemberIds.includes(id));
                
                // 移除成员
                if (toRemove.length > 0) {
                    await apiRequest(`/api/friends/groups/${currentEditGroupId}/members`, {
                        method: 'DELETE',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ friendIds: toRemove })
                    });
                }
                
                // 添加成员
                if (toAdd.length > 0) {
                    await apiRequest(`/api/friends/groups/${currentEditGroupId}/members`, {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ friendIds: toAdd })
                    });
                }
            }
            
            alert('更新分组成功！');
        } else {
            // 创建分组
            const response = await apiRequest('/api/friends/groups', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    name,
                    description: description || null,
                    color,
                    friendIds: friendIds.length > 0 ? friendIds : undefined
                })
            });
            
            const data = await response.json();
            
            if (!response.ok || !data.success) {
                throw new Error(data.error || '创建分组失败');
            }
            
            alert('创建分组成功！');
        }
        
        closeGroupModal();
        loadFriendsGroups();
        loadFriends(); // 刷新亲友列表（以防有变化）
    } catch (error) {
        console.error('Handle group submit error:', error);
        errorDiv.textContent = error.message || '操作失败';
        errorDiv.style.display = 'block';
    }
}

// 关闭分组模态框
function closeGroupModal(event) {
    if (event && event.target.id === 'group-modal') {
        document.getElementById('group-modal').style.display = 'none';
    } else if (!event) {
        document.getElementById('group-modal').style.display = 'none';
    }
    currentEditGroupId = null;
}

// 显示管理群模态框
async function showManageGroupModal(groupId) {
    const userInfo = getUserInfo();
    if (!userInfo) {
        showToast('请先登录', 'warning');
        return;
    }
    
    try {
        const response = await apiRequest(`/api/friends/groups/${groupId}`);
        const data = await response.json();
        
        if (!response.ok || !data.success) {
            throw new Error(data.error || '获取分组信息失败');
        }
        
        const group = data.group;
        const members = group.members || [];
        
        // 渲染成员列表
        const membersContainer = document.getElementById('manage-group-members');
        if (membersContainer) {
            if (members.length === 0) {
                membersContainer.innerHTML = '<div style="text-align: center; color: #999; padding: 20px;">暂无成员</div>';
            } else {
                membersContainer.innerHTML = members.map(member => {
                    const friend = member.friend || member;
                    const defaultAvatar = getDefaultAvatarHTML(friend.id, friend.phone, 24, 'width: 100%; height: 100%; border-radius: 8px; background: linear-gradient(135deg, #667eea 0%, #764ba2 100%); display: flex; align-items: center; justify-content: center;');
                    const avatarHtml = friend.avatarUrl 
                        ? (() => {
                            const normalizedAvatarUrl = normalizeAvatarUrl(friend.avatarUrl, true);
                            return `<img src="${normalizedAvatarUrl}" alt="${friend.nickname}" style="width: 100%; height: 100%; object-fit: cover; border-radius: 8px;" onerror="this.parentElement.innerHTML='${defaultAvatar.replace(/'/g, "\\'")}'; this.onerror=null;">`;
                        })()
                        : defaultAvatar;
                    
                    return `
                        <div style="display: flex; align-items: center; gap: 12px; padding: 12px; background: #fff; border-radius: 8px; margin-bottom: 8px;">
                            <div style="width: 40px; height: 40px; border-radius: 8px; background: linear-gradient(135deg, #667eea 0%, #764ba2 100%); display: flex; align-items: center; justify-content: center; font-size: 18px; color: white; flex-shrink: 0; overflow: hidden;">
                                ${avatarHtml}
                            </div>
                            <div style="flex: 1; min-width: 0;">
                                <div style="font-size: 14px; color: #333; font-weight: 500; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">${friend.nickname || friend.phone || '用户'}</div>
                                <div style="font-size: 12px; color: #999; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">${friend.phone || ''}</div>
                            </div>
                            <button onclick="removeMemberFromGroup(${groupId}, ${friend.id})" style="padding: 6px 12px; background: #fee; color: #dc3545; border: none; border-radius: 6px; font-size: 12px; cursor: pointer;">移除</button>
                        </div>
                    `;
                }).join('');
            }
        }
        
        document.getElementById('manage-group-modal').style.display = 'block';
    } catch (error) {
        console.error('Load manage group modal error:', error);
        alert('加载分组信息失败：' + error.message);
    }
}

// 关闭管理群模态框
function closeManageGroupModal(event) {
    if (event && event.target.id === 'manage-group-modal') {
        document.getElementById('manage-group-modal').style.display = 'none';
    } else if (!event) {
        document.getElementById('manage-group-modal').style.display = 'none';
    }
}

// 从群中移除成员
async function removeMemberFromGroup(groupId, friendId) {
    if (!confirm('确定要从群中移除此成员吗？')) {
        return;
    }
    
    try {
        const response = await apiRequest(`/api/friends/groups/${groupId}/members`, {
            method: 'DELETE',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ friendIds: [friendId] })
        });
        
        const data = await response.json();
        
        if (!response.ok || !data.success) {
            throw new Error(data.error || '移除成员失败');
        }
        
        alert('移除成员成功');
        showManageGroupModal(groupId); // 刷新成员列表
        loadFriendsGroups(); // 刷新群列表
    } catch (error) {
        console.error('Remove member from group error:', error);
        alert('移除成员失败: ' + error.message);
    }
}

// 确认删除群
async function deleteGroupConfirm(groupId) {
    if (!confirm('确定要删除此群吗？删除后将无法恢复。')) {
        return;
    }
    
    try {
        const response = await apiRequest(`/api/friends/groups/${groupId}`, {
            method: 'DELETE'
        });
        
        const data = await response.json();
        
        if (!response.ok || !data.success) {
            throw new Error(data.error || '删除群失败');
        }
        
        alert('删除群成功');
        loadFriendsGroups();
    } catch (error) {
        console.error('Delete group error:', error);
        alert('删除群失败: ' + error.message);
    }
}

// 导出函数
if (typeof module !== 'undefined' && module.exports) {
    module.exports = {
        loadPendingFriendRequests,
        acceptFriendRequest,
        rejectFriendRequest,
        loadFriends,
        showAddFriendModal,
        closeAddFriendModal,
        handleAddFriend,
        addAgentAsFriend,
        removeFriend,
        loadAgentFriends,
        removeAgentFriend,
        loadFriendsGroups,
        showAddGroupModal,
        showEditGroupModal,
        loadGroupFriendSelector,
        updateColorPresets,
        setGroupColor,
        handleGroupSubmit,
        closeGroupModal,
        showManageGroupModal,
        closeManageGroupModal,
        removeMemberFromGroup,
        deleteGroupConfirm
    };
}

// ==================== 亲友双Tab：聊天+通讯录（微信式） ====================
var currentFriendsTab = 'chat'; // 默认显示聊天 tab

function switchFriendsTab(tab) {
    currentFriendsTab = tab;
    var chatPanel = document.getElementById('friends-chat-list-panel');
    var contactsPanel = document.getElementById('friends-contacts-panel');
    var tabChat = document.getElementById('friends-tab-chat');
    var tabContacts = document.getElementById('friends-tab-contacts');
    if (!chatPanel || !contactsPanel || !tabChat || !tabContacts) return;
    tabChat.style.fontSize = '21px';
    tabContacts.style.fontSize = '21px';
    if (tab === 'chat') {
        chatPanel.style.display = 'flex';
        contactsPanel.style.display = 'none';
        tabChat.style.fontWeight = '600';
        tabChat.style.color = '#07c160';
        tabChat.style.borderBottom = '3px solid #07c160';
        tabChat.style.marginBottom = '-2px';
        tabContacts.style.fontWeight = '500';
        tabContacts.style.color = '#999';
        tabContacts.style.borderBottom = 'none';
        tabContacts.style.marginBottom = '0';
    } else {
        chatPanel.style.display = 'none';
        contactsPanel.style.display = 'flex';
        tabContacts.style.fontWeight = '600';
        tabContacts.style.color = '#07c160';
        tabContacts.style.borderBottom = '3px solid #07c160';
        tabContacts.style.marginBottom = '-2px';
        tabChat.style.fontWeight = '500';
        tabChat.style.color = '#999';
        tabChat.style.borderBottom = 'none';
        tabChat.style.marginBottom = '0';
    }
}

// 本地存储：已删除的会话ID列表（参考微信，删除后从列表移除）
function getDeletedSessionKeys() {
    try {
        var s = localStorage.getItem('deleted_chat_sessions');
        return s ? JSON.parse(s) : [];
    } catch (e) { return []; }
}
function addDeletedSessionKey(key) {
    var keys = getDeletedSessionKeys();
    if (keys.indexOf(key) === -1) keys.push(key);
    localStorage.setItem('deleted_chat_sessions', JSON.stringify(keys));
}

function formatChatTime(dateVal) {
    if (!dateVal) return '';
    var d = new Date(dateVal);
    var now = new Date();
    var diff = now - d;
    if (diff < 60000) return '刚刚';
    if (diff < 3600000) return Math.floor(diff / 60000) + '分钟前';
    if (d.toDateString() === now.toDateString()) return d.getHours() + ':' + String(d.getMinutes()).padStart(2, '0');
    if (diff < 86400000 * 2) return '昨天';
    if (diff < 86400000 * 7) return ['周日','周一','周二','周三','周四','周五','周六'][d.getDay()];
    return (d.getMonth() + 1) + '/' + d.getDate();
}

async function loadChatSessionList() {
    var loading = document.getElementById('chat-session-loading');
    var empty = document.getElementById('chat-session-empty');
    var items = document.getElementById('chat-session-list-items');
    if (!loading || !empty || !items) return;
    loading.style.display = 'block';
    empty.style.display = 'none';
    items.style.display = 'none';
    items.innerHTML = '';
    try {
        var response = await apiRequest('/api/messages/recent/chats?limit=100');
        var data = await response.json();
        var chats = (data.success && data.chats) ? data.chats : [];
        var deletedKeys = getDeletedSessionKeys();
        chats = chats.filter(function(c) {
            var key = c.group_id ? ('g_' + c.group_id) : ('f_' + (c.friend_id || c.friendId || 0));
            return deletedKeys.indexOf(key) === -1;
        });
        loading.style.display = 'none';
        if (chats.length === 0) {
            empty.style.display = 'block';
        } else {
            items.style.display = 'block';
            var html = chats.map(function(c) {
                var isGroup = !!c.group_id;
                var friendId = c.friend_id || c.friendId;
                var groupId = c.group_id;
                var name = isGroup ? (c.group_name || '群聊') : (c.nickname || c.phone || '用户');
                var avatarUrl = c.avatar_url || c.avatarUrl || '';
                var lastContent = (c.last_message_content || '').trim() || '暂无消息';
                if (lastContent.length > 30) lastContent = lastContent.substring(0, 30) + '...';
                var timeStr = (c.last_message_time || c.lastMessageTime) ? formatChatTime(c.last_message_time || c.lastMessageTime) : '';
                var unread = parseInt(c.unread_count || c.unreadCount || 0, 10);
                var defaultAvatarStyle = 'width: 100%; height: 100%; border-radius: 8px; background: linear-gradient(135deg, #667eea 0%, #764ba2 100%); display: flex; align-items: center; justify-content: center; font-size: 18px; color: white;';
                var defaultAvatarText = (name || '用').charAt(0).toUpperCase();
                var avatarHtml;
                if (isGroup) {
                    var gc = (c.group_color || '#667eea').replace(/"/g, '&quot;');
                    var avatars = c.memberAvatarUrls || [];
                    var gridSize = avatars.length <= 4 ? 2 : 3;
                    var cells = [];
                    var ph = '<div style="width:100%;height:100%;background:rgba(255,255,255,0.3);display:flex;align-items:center;justify-content:center;font-size:10px;">👤</div>';
                    for (var ci = 0; ci < gridSize * gridSize; ci++) {
                        var url = avatars[ci];
                        var cellContent = (url && typeof normalizeAvatarUrl === 'function')
                            ? '<img src="' + (normalizeAvatarUrl(url, true) || '').replace(/"/g, '&quot;') + '" alt="" style="width:100%;height:100%;object-fit:cover;" onerror="this.parentElement.innerHTML=\'<div style=&quot;width:100%;height:100%;background:rgba(255,255,255,0.3);display:flex;align-items:center;justify-content:center;font-size:10px;&quot;>👤</div>\'">'
                            : ph;
                        cells.push('<div style="overflow:hidden;">' + cellContent + '</div>');
                    }
                    avatarHtml = '<div style="width: 100%; height: 100%; border-radius: 8px; background: ' + gc + '; position: relative; overflow: hidden;"><div style="position: absolute; top: 0; left: 0; width: 100%; height: 100%; display: grid; grid-template-columns: 1fr 1fr' + (gridSize === 3 ? ' 1fr' : '') + '; grid-template-rows: 1fr 1fr' + (gridSize === 3 ? ' 1fr' : '') + '; gap: 1px;">' + cells.join('') + '</div></div>';
                } else {
                    avatarHtml = '<div style="' + defaultAvatarStyle + '">' + defaultAvatarText + '</div>';
                    if (avatarUrl) {
                        avatarHtml = '<img src="' + (avatarUrl || '').replace(/"/g, '&quot;') + '" alt="" style="width: 100%; height: 100%; object-fit: cover; border-radius: 8px;" onerror="this.outerHTML=\'<div style=&quot;' + defaultAvatarStyle.replace(/"/g, '&quot;') + '&quot;>' + defaultAvatarText + '</div>\'">';
                    }
                }
                var unreadBadge = unread > 0 ? '<span style="position: absolute; top: -4px; right: -4px; min-width: 18px; height: 18px; padding: 0 5px; background: #ff3b30; color: white; font-size: 11px; font-weight: 600; border-radius: 9px; display: flex; align-items: center; justify-content: center;">' + (unread > 99 ? '99+' : unread) + '</span>' : '';
                var nameEsc = (name || '').replace(/'/g, "\\'").replace(/"/g, '&quot;');
                var colorEsc = (c.group_color || '#667eea').replace(/'/g, "\\'").replace(/"/g, '&quot;');
                var sessionKey = isGroup ? ('g_' + groupId) : ('f_' + friendId);
                var onClick = isGroup
                    ? 'if(typeof openChatWithGroup===\'function\') openChatWithGroup(' + groupId + ',\'' + nameEsc + '\',\'' + colorEsc + '\',' + (c.is_creator ? 1 : 0) + ')'
                    : 'if(typeof openChatWithFriend===\'function\') openChatWithFriend(parseInt(' + friendId + ',10),\'' + nameEsc + '\',\'' + (avatarUrl || '').replace(/'/g, "\\'") + '\',\'' + (c.phone || '').replace(/'/g, "\\'") + '\')';
                var rowAttrs = isGroup ? ('data-group-id="' + groupId + '"') : ('data-friend-id="' + friendId + '" data-name="' + nameEsc + '" data-avatar="' + (avatarUrl || '').replace(/"/g, '&quot;') + '" data-phone="' + (c.phone || '').replace(/"/g, '&quot;') + '"');
                return '<div class="chat-session-item" ' + rowAttrs + ' style="display: flex; align-items: center; gap: 14px; padding: 14px 16px; border-bottom: 1px solid #f0f0f0; cursor: pointer; transition: background 0.2s;" onmouseover="this.style.background=\'#f8f9fa\'" onmouseout="this.style.background=\'#fff\'" onclick="' + onClick + '">' +
                    '<div style="width: 48px; height: 48px; border-radius: 8px; flex-shrink: 0; overflow: hidden; position: relative;">' + avatarHtml + unreadBadge + '</div>' +
                    '<div style="flex: 1; min-width: 0;">' +
                    '<div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 4px;"><span style="font-size: 16px; font-weight: 500; color: #333; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">' + (name || '群聊') + '</span><span style="font-size: 12px; color: #999;">' + timeStr + '</span></div>' +
                    '<div style="font-size: 14px; color: #999; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">' + lastContent + '</div></div>' +
                    '<button type="button" onclick="event.stopPropagation(); deleteChatSession(\'' + sessionKey + '\', this.closest(\'.chat-session-item\'))" style="flex-shrink: 0; padding: 8px 12px; font-size: 13px; color: #ff3b30; background: transparent; border: none; cursor: pointer; border-radius: 6px; display: none;" onmouseover="this.style.background=\'#fee\'" onmouseout="this.style.background=\'transparent\'" title="删除该聊天">删除</button>' +
                    '</div>';
            }).join('');
            items.innerHTML = html;
            items.querySelectorAll('.chat-session-item').forEach(function(row) {
                row.addEventListener('mouseenter', function() { row.querySelector('button') && (row.querySelector('button').style.display = 'block'); });
                row.addEventListener('mouseleave', function() { row.querySelector('button') && (row.querySelector('button').style.display = 'none'); });
            });
        }
    } catch (e) {
        console.error('loadChatSessionList error', e);
        loading.style.display = 'none';
        empty.style.display = 'block';
        empty.querySelector('p').textContent = '加载失败，请稍后重试';
    }
}

function deleteChatSession(sessionKey, rowEl) {
    if (!confirm('确定删除该聊天？删除后可从通讯录重新发起聊天。')) return;
    addDeletedSessionKey(sessionKey);
    if (rowEl && rowEl.parentNode) rowEl.remove();
    var items = document.getElementById('chat-session-list-items');
    if (items && items.children.length === 0) {
        var empty = document.getElementById('chat-session-empty');
        if (empty) { empty.style.display = 'block'; empty.querySelector('p').textContent = '在通讯录中选择好友或群聊开始聊天'; }
    }
}

// ====== 新的朋友红点提示（参考微信） ======
var _pendingBadgeTimer = null;

/**
 * 检查待处理好友请求数量，更新红点
 * 参考微信：有新的好友请求时，在「新的朋友」入口显示红色数字角标
 */
async function updateNewFriendsBadge() {
    var badge = document.getElementById('contacts-new-friends-badge');
    if (!badge) return;
    try {
        var res = await apiRequest('/api/friends/requests/pending');
        if (!res.ok) { badge.style.display = 'none'; return; }
        var data = await res.json();
        var count = (data.requests || []).length;
        if (count > 0) {
            badge.textContent = count > 99 ? '99+' : count;
            badge.style.display = 'inline-block';
        } else {
            badge.style.display = 'none';
        }
    } catch (e) {
        badge.style.display = 'none';
    }
}

/**
 * 启动红点定时检查（每60秒检查一次）
 */
function startBadgePolling() {
    // 立即检查一次
    updateNewFriendsBadge();
    // 每60秒轮询
    if (_pendingBadgeTimer) clearInterval(_pendingBadgeTimer);
    _pendingBadgeTimer = setInterval(updateNewFriendsBadge, 60000);
}

// 页面加载后启动红点检查
if (typeof window !== 'undefined') {
    // 等 DOM 和用户登录态就绪后启动
    var _badgeStarted = false;
    function tryStartBadge() {
        if (_badgeStarted) return;
        if (document.getElementById('contacts-new-friends-badge')) {
            _badgeStarted = true;
            startBadgePolling();
        }
    }
    // 多次尝试，因为DOM可能还没就绪
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', function() { setTimeout(tryStartBadge, 2000); });
    } else {
        setTimeout(tryStartBadge, 2000);
    }
}

// 暴露函数到全局作用域（供 HTML onclick 事件使用）
// 参考V2.10.18版本：所有需要在HTML中直接调用的函数都应该暴露到window对象
if (typeof window !== 'undefined') {
    window.showAddFriendModal = showAddFriendModal;
    window.closeAddFriendModal = closeAddFriendModal;
    window.closeGroupModal = closeGroupModal;
    window.setGroupColor = setGroupColor;
    window.addAgentAsFriend = addAgentAsFriend;
    window.openContactsDiscovery = openContactsDiscovery;
    window.loadMoreDiscovery = loadMoreDiscovery;
    window.switchFriendsTab = switchFriendsTab;
    window.loadChatSessionList = loadChatSessionList;
    window.deleteChatSession = deleteChatSession;
    window.updateNewFriendsBadge = updateNewFriendsBadge;
}

