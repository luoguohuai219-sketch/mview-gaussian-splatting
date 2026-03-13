/**
 * 管理后台反馈管理模块
 * 用于管理员查看和管理用户反馈
 */

// 反馈管理状态
const FeedbackState = {
    currentPage: 1,
    pageSize: 20,
    currentFilters: {
        status: 'all', // all, unread, read
        feedbackType: 'all', // all, bug, feature, question, other
        feedbackStatus: 'all', // all, pending, processing, resolved, closed
        userId: null
    },
    selectedMessageIds: new Set(),
    
    setFilter(key, value) {
        this.currentFilters[key] = value;
        this.currentPage = 1; // 重置到第一页
    },
    
    clearFilters() {
        this.currentFilters = {
            status: 'all',
            feedbackType: 'all',
            feedbackStatus: 'all',
            userId: null
        };
        this.currentPage = 1;
    }
};

// 加载反馈列表
async function loadFeedbackList() {
    const container = document.getElementById('feedback-list-container');
    const loading = document.getElementById('feedback-loading');
    const empty = document.getElementById('feedback-empty');
    
    if (!container || !loading || !empty) return;
    
    loading.style.display = 'block';
    empty.style.display = 'none';
    container.innerHTML = '';
    
    try {
        const params = new URLSearchParams({
            page: FeedbackState.currentPage,
            pageSize: FeedbackState.pageSize
        });
        
        if (FeedbackState.currentFilters.status !== 'all') {
            params.append('status', FeedbackState.currentFilters.status);
        }
        if (FeedbackState.currentFilters.feedbackType !== 'all') {
            params.append('feedbackType', FeedbackState.currentFilters.feedbackType);
        }
        if (FeedbackState.currentFilters.feedbackStatus !== 'all') {
            params.append('feedbackStatus', FeedbackState.currentFilters.feedbackStatus);
        }
        if (FeedbackState.currentFilters.userId) {
            params.append('userId', FeedbackState.currentFilters.userId);
        }
        
        const response = await apiRequest(`/api/admin/feedback?${params.toString()}`);
        const data = await response.json();
        
        if (!response.ok || !data.success) {
            throw new Error(data.error || '获取反馈列表失败');
        }
        
        const feedback = data.feedback || [];
        const pagination = data.pagination || {};
        
        if (feedback.length === 0) {
            loading.style.display = 'none';
            empty.style.display = 'block';
        } else {
            renderFeedbackList(feedback);
            renderPagination(pagination);
            loading.style.display = 'none';
        }
    } catch (error) {
        console.error('Load feedback list error:', error);
        loading.style.display = 'none';
        container.innerHTML = `<div style="padding: 20px; text-align: center; color: #f44336;">加载失败: ${error.message}</div>`;
    }
}

// 渲染反馈列表
function renderFeedbackList(feedback) {
    const container = document.getElementById('feedback-list-container');
    if (!container) return;
    
    const feedbackTypeLabels = {
        bug: { label: '🐛 Bug报告', color: '#dc3545' },
        feature: { label: '💡 功能建议', color: '#4caf50' },
        question: { label: '❓ 使用问题', color: '#ff9800' },
        other: { label: '📝 其他', color: '#9e9e9e' }
    };
    
    const feedbackStatusLabels = {
        pending: { label: '待处理', color: '#ff9800' },
        processing: { label: '处理中', color: '#2196f3' },
        resolved: { label: '已解决', color: '#4caf50' },
        closed: { label: '已关闭', color: '#9e9e9e' }
    };
    
    container.innerHTML = feedback.map(item => {
        const typeInfo = feedbackTypeLabels[item.feedback_type] || { label: '未分类', color: '#9e9e9e' };
        const statusInfo = feedbackStatusLabels[item.feedback_status] || { label: '待处理', color: '#ff9800' };
        const isRead = item.is_read === 1;
        const isSelected = FeedbackState.selectedMessageIds.has(item.id);
        
        // 解析设备信息
        let deviceInfoHtml = '';
        if (item.device_info) {
            try {
                const deviceInfo = typeof item.device_info === 'string' ? JSON.parse(item.device_info) : item.device_info;
                deviceInfoHtml = `
                    <div style="margin-top: 8px; padding: 8px; background: #f5f5f5; border-radius: 6px; font-size: 11px; color: #666;">
                        <div><strong>设备信息:</strong></div>
                        ${deviceInfo.browser ? `<div>浏览器: ${deviceInfo.browser}</div>` : ''}
                        ${deviceInfo.os ? `<div>操作系统: ${deviceInfo.os}</div>` : ''}
                        ${deviceInfo.screen ? `<div>屏幕: ${deviceInfo.screen}</div>` : ''}
                        ${deviceInfo.platform ? `<div>平台: ${deviceInfo.platform}</div>` : ''}
                    </div>
                `;
            } catch (e) {
                console.error('解析设备信息失败:', e);
            }
        }
        
        return `
            <div class="feedback-item" data-id="${item.id}" style="background: ${isSelected ? '#e3f2fd' : '#fff'}; border: 2px solid ${isSelected ? '#2196f3' : '#e0e0e0'}; border-radius: 12px; padding: 16px; margin-bottom: 12px; cursor: pointer; transition: all 0.2s;" 
                 onclick="toggleFeedbackSelection(${item.id})"
                 onmouseover="this.style.borderColor='#667eea'; this.style.boxShadow='0 2px 8px rgba(102,126,234,0.15)'"
                 onmouseout="if(!${isSelected}) { this.style.borderColor='#e0e0e0'; this.style.boxShadow='none'; }">
                <div style="display: flex; align-items: flex-start; gap: 12px;">
                    <input type="checkbox" ${isSelected ? 'checked' : ''} onclick="event.stopPropagation(); toggleFeedbackSelection(${item.id})" style="margin-top: 4px; cursor: pointer;">
                    <div style="flex: 1; min-width: 0;">
                        <div style="display: flex; align-items: center; gap: 8px; margin-bottom: 8px; flex-wrap: wrap;">
                            <span style="padding: 4px 10px; background: ${typeInfo.color}; color: white; border-radius: 12px; font-size: 11px; font-weight: 600;">${typeInfo.label}</span>
                            <span style="padding: 4px 10px; background: ${statusInfo.color}; color: white; border-radius: 12px; font-size: 11px; font-weight: 600;">${statusInfo.label}</span>
                            ${!isRead ? '<span style="padding: 4px 10px; background: #f44336; color: white; border-radius: 12px; font-size: 11px; font-weight: 600;">未读</span>' : ''}
                        </div>
                        <div style="font-size: 14px; color: #333; line-height: 1.6; margin-bottom: 8px; white-space: pre-wrap; word-break: break-word;">${escapeHtml(item.content || '')}</div>
                        ${deviceInfoHtml}
                        <div style="display: flex; align-items: center; gap: 12px; margin-top: 10px; font-size: 12px; color: #999;">
                            <span>👤 ${item.nickname || item.phone || '未知用户'}</span>
                            <span>📅 ${new Date(item.created_at).toLocaleString('zh-CN')}</span>
                        </div>
                    </div>
                    <div style="display: flex; flex-direction: column; gap: 6px; flex-shrink: 0;">
                        <button onclick="event.stopPropagation(); replyToFeedback(${item.id}, ${item.sender_id})" style="padding: 6px 12px; background: #667eea; color: white; border: none; border-radius: 6px; cursor: pointer; font-size: 12px; font-weight: 500;">回复</button>
                        <button onclick="event.stopPropagation(); updateFeedbackStatus(${item.id})" style="padding: 6px 12px; background: #4caf50; color: white; border: none; border-radius: 6px; cursor: pointer; font-size: 12px; font-weight: 500;">状态</button>
                    </div>
                </div>
            </div>
        `;
    }).join('');
}

// 渲染分页
function renderPagination(pagination) {
    const container = document.getElementById('feedback-pagination');
    if (!container || !pagination) return;
    
    const { page, totalPages, total } = pagination;
    
    let html = `<div style="display: flex; align-items: center; justify-content: space-between; margin-top: 20px; padding: 16px; background: #f8f9fa; border-radius: 8px;">`;
    html += `<div style="color: #666; font-size: 14px;">共 ${total} 条反馈</div>`;
    html += `<div style="display: flex; gap: 8px; align-items: center;">`;
    
    if (page > 1) {
        html += `<button onclick="FeedbackState.currentPage = ${page - 1}; loadFeedbackList();" style="padding: 6px 12px; background: #fff; border: 1px solid #ddd; border-radius: 6px; cursor: pointer;">上一页</button>`;
    }
    
    html += `<span style="padding: 6px 12px; color: #333;">第 ${page} / ${totalPages} 页</span>`;
    
    if (page < totalPages) {
        html += `<button onclick="FeedbackState.currentPage = ${page + 1}; loadFeedbackList();" style="padding: 6px 12px; background: #fff; border: 1px solid #ddd; border-radius: 6px; cursor: pointer;">下一页</button>`;
    }
    
    html += `</div></div>`;
    container.innerHTML = html;
}

// 切换反馈选择
function toggleFeedbackSelection(messageId) {
    if (FeedbackState.selectedMessageIds.has(messageId)) {
        FeedbackState.selectedMessageIds.delete(messageId);
    } else {
        FeedbackState.selectedMessageIds.add(messageId);
    }
    loadFeedbackList(); // 重新渲染以更新选中状态
}

// 批量标记已读
async function batchMarkAsRead() {
    const messageIds = Array.from(FeedbackState.selectedMessageIds);
    if (messageIds.length === 0) {
        alert('请先选择要标记的反馈');
        return;
    }
    
    try {
        const response = await apiRequest('/api/admin/feedback/batch-read', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ messageIds })
        });
        
        const data = await response.json();
        if (!response.ok || !data.success) {
            throw new Error(data.error || '批量标记失败');
        }
        
        FeedbackState.selectedMessageIds.clear();
        showToast(data.message || '标记成功', 'success');
        loadFeedbackList();
    } catch (error) {
        console.error('Batch mark as read error:', error);
        showToast('批量标记失败: ' + error.message, 'error');
    }
}

// 回复反馈
async function replyToFeedback(messageId, userId) {
    const content = prompt('请输入回复内容:');
    if (!content || !content.trim()) {
        return;
    }
    
    try {
        const response = await apiRequest(`/api/admin/feedback/${messageId}/reply`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ content: content.trim() })
        });
        
        const data = await response.json();
        if (!response.ok || !data.success) {
            throw new Error(data.error || '回复失败');
        }
        
        showToast('回复成功', 'success');
        loadFeedbackList();
    } catch (error) {
        console.error('Reply feedback error:', error);
        showToast('回复失败: ' + error.message, 'error');
    }
}

// 更新反馈状态
async function updateFeedbackStatus(messageId) {
    const status = prompt('请输入新状态 (pending/processing/resolved/closed):');
    if (!status || !['pending', 'processing', 'resolved', 'closed'].includes(status)) {
        alert('状态无效，必须是: pending, processing, resolved, closed');
        return;
    }
    
    try {
        const response = await apiRequest(`/api/admin/feedback/${messageId}/status`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ feedbackStatus: status })
        });
        
        const data = await response.json();
        if (!response.ok || !data.success) {
            throw new Error(data.error || '更新状态失败');
        }
        
        showToast('状态更新成功', 'success');
        loadFeedbackList();
    } catch (error) {
        console.error('Update feedback status error:', error);
        showToast('更新状态失败: ' + error.message, 'error');
    }
}

// 应用筛选
function applyFilters() {
    const statusSelect = document.getElementById('filter-status');
    const typeSelect = document.getElementById('filter-feedback-type');
    const statusSelect2 = document.getElementById('filter-feedback-status');
    
    if (statusSelect) FeedbackState.setFilter('status', statusSelect.value);
    if (typeSelect) FeedbackState.setFilter('feedbackType', typeSelect.value);
    if (statusSelect2) FeedbackState.setFilter('feedbackStatus', statusSelect2.value);
    
    loadFeedbackList();
}

// 显示反馈管理页面
function showFeedbackManagementPage() {
    const modal = document.getElementById('feedback-management-modal');
    if (!modal) {
        console.error('反馈管理模态框不存在');
        return;
    }
    
    // 检查管理员权限
    const userInfo = getUserInfo();
    if (!userInfo || userInfo.role !== 1) {
        showToast('您没有权限访问管理后台', 'error');
        return;
    }
    
    modal.style.display = 'block';
    FeedbackState.currentPage = 1;
    FeedbackState.selectedMessageIds.clear();
    loadFeedbackList();
}

// 关闭反馈管理页面
function closeFeedbackManagementModal(event) {
    if (event && event.target.id === 'feedback-management-modal') {
        document.getElementById('feedback-management-modal').style.display = 'none';
    } else if (!event) {
        document.getElementById('feedback-management-modal').style.display = 'none';
    }
}

// 导出函数
if (typeof module !== 'undefined' && module.exports) {
    module.exports = {
        loadFeedbackList,
        FeedbackState,
        toggleFeedbackSelection,
        batchMarkAsRead,
        replyToFeedback,
        updateFeedbackStatus,
        applyFilters,
        showFeedbackManagementPage,
        closeFeedbackManagementModal
    };
} else {
    window.loadFeedbackList = loadFeedbackList;
    window.FeedbackState = FeedbackState;
    window.toggleFeedbackSelection = toggleFeedbackSelection;
    window.batchMarkAsRead = batchMarkAsRead;
    window.replyToFeedback = replyToFeedback;
    window.updateFeedbackStatus = updateFeedbackStatus;
    window.applyFilters = applyFilters;
    window.showFeedbackManagementPage = showFeedbackManagementPage;
    window.closeFeedbackManagementModal = closeFeedbackManagementModal;
}
