/**
 * 管理后台前端错误管理模块
 * 用于管理员查看和管理前端错误
 */

// 错误管理状态
const ErrorState = {
    currentPage: 1,
    pageSize: 20,
    currentFilters: {
        type: 'all', // all, javascript_error, promise_rejection, api_error, network_error
        resolved: 'all', // all, true, false
        userId: null,
        search: null
    },
    selectedErrorIds: new Set(),
    
    setFilter(key, value) {
        this.currentFilters[key] = value;
        this.currentPage = 1; // 重置到第一页
    },
    
    clearFilters() {
        this.currentFilters = {
            type: 'all',
            resolved: 'all',
            userId: null,
            search: null
        };
        this.currentPage = 1;
    }
};

// 错误类型标签
const errorTypeLabels = {
    javascript_error: { label: 'JavaScript错误', icon: '🔴', color: '#dc3545' },
    promise_rejection: { label: 'Promise拒绝', icon: '🟠', color: '#ff9800' },
    api_error: { label: 'API错误', icon: '🟡', color: '#ffc107' },
    network_error: { label: '网络错误', icon: '🔵', color: '#2196f3' },
    unknown: { label: '未知错误', icon: '⚪', color: '#9e9e9e' }
};

// 加载错误列表
async function loadErrorList() {
    const container = document.getElementById('error-list-container');
    const loading = document.getElementById('error-loading');
    const empty = document.getElementById('error-empty');
    
    if (!container) {
        console.warn('错误列表容器不存在');
        return;
    }
    
    // 如果loading或empty元素不存在，创建它们
    if (!loading) {
        const loadingDiv = document.createElement('div');
        loadingDiv.id = 'error-loading';
        loadingDiv.style.cssText = 'display: none; text-align: center; padding: 40px; color: #999;';
        loadingDiv.innerHTML = '<div>加载中...</div>';
        container.parentNode.insertBefore(loadingDiv, container);
    }
    if (!empty) {
        const emptyDiv = document.createElement('div');
        emptyDiv.id = 'error-empty';
        emptyDiv.style.cssText = 'display: none; text-align: center; padding: 40px; color: #999;';
        emptyDiv.innerHTML = '<div style="font-size: 48px; margin-bottom: 16px;">✅</div><div>暂无错误</div>';
        container.parentNode.insertBefore(emptyDiv, container);
    }
    
    const loadingEl = document.getElementById('error-loading');
    const emptyEl = document.getElementById('error-empty');
    
    if (!loadingEl || !emptyEl) return;
    
    loadingEl.style.display = 'block';
    emptyEl.style.display = 'none';
    container.innerHTML = '';
    
    try {
        const params = new URLSearchParams({
            page: ErrorState.currentPage,
            pageSize: ErrorState.pageSize
        });
        
        if (ErrorState.currentFilters.type !== 'all') {
            params.append('type', ErrorState.currentFilters.type);
        }
        if (ErrorState.currentFilters.resolved !== 'all') {
            params.append('resolved', ErrorState.currentFilters.resolved);
        }
        if (ErrorState.currentFilters.userId) {
            params.append('userId', ErrorState.currentFilters.userId);
        }
        if (ErrorState.currentFilters.search) {
            params.append('search', ErrorState.currentFilters.search);
        }
        
        const response = await apiRequest(`/api/admin/errors?${params.toString()}`);
        const data = await response.json();
        
        if (!response.ok || !data.success) {
            throw new Error(data.error || '获取错误列表失败');
        }
        
        const errors = data.errors || [];
        const pagination = {
            total: data.total,
            page: data.page,
            pageSize: data.pageSize,
            totalPages: data.totalPages
        };
        
        if (errors.length === 0) {
            loadingEl.style.display = 'none';
            emptyEl.style.display = 'block';
        } else {
            renderErrorList(errors);
            renderPagination(pagination);
            loadingEl.style.display = 'none';
        }
    } catch (error) {
        console.error('Load error list error:', error);
        const loadingEl = document.getElementById('error-loading');
        if (loadingEl) loadingEl.style.display = 'none';
        container.innerHTML = `<div style="padding: 20px; text-align: center; color: #f44336;">加载失败: ${error.message}</div>`;
    }
}

// 渲染错误列表
function renderErrorList(errors) {
    const container = document.getElementById('error-list-container');
    if (!container) return;
    
    container.innerHTML = errors.map(error => {
        const typeInfo = errorTypeLabels[error.type] || errorTypeLabels.unknown;
        const resolvedBadge = error.resolved 
            ? '<span style="background: #4caf50; color: white; padding: 2px 8px; border-radius: 12px; font-size: 12px;">已解决</span>'
            : '<span style="background: #f44336; color: white; padding: 2px 8px; border-radius: 12px; font-size: 12px;">未解决</span>';
        
        const messagePreview = error.message ? 
            (error.message.length > 100 ? error.message.substring(0, 100) + '...' : error.message) : 
            '无错误消息';
        
        const timeAgo = formatTimeAgo(error.last_seen_at || error.created_at);
        
        return `
            <div class="error-item" data-error-id="${error.id}" style="
                border: 1px solid #e0e0e0;
                border-radius: 8px;
                padding: 16px;
                margin-bottom: 12px;
                background: white;
                cursor: pointer;
                transition: all 0.2s;
                position: relative;
            " onmouseover="this.style.boxShadow='0 2px 8px rgba(0,0,0,0.1)'" 
               onmouseout="this.style.boxShadow='none'"
               onclick="if(event.target.closest('.delete-error-btn')) { event.stopPropagation(); deleteErrorRecord(${error.id}); } else { showErrorDetail(${error.id}); }">
                <div style="display: flex; justify-content: space-between; align-items: start; margin-bottom: 8px;">
                    <div style="display: flex; align-items: center; gap: 8px;">
                        <span style="font-size: 20px;">${typeInfo.icon}</span>
                        <span style="font-weight: 600; color: ${typeInfo.color};">${typeInfo.label}</span>
                        ${resolvedBadge}
                        ${error.occurrence_count > 1 ? `<span style="background: #ff9800; color: white; padding: 2px 8px; border-radius: 12px; font-size: 12px;">发生 ${error.occurrence_count} 次</span>` : ''}
                    </div>
                    <div style="display: flex; align-items: center; gap: 8px;">
                        ${error.resolved ? `
                            <button class="delete-error-btn" onclick="event.stopPropagation(); deleteErrorRecord(${error.id})" style="
                                background: #f44336;
                                color: white;
                                border: none;
                                padding: 4px 12px;
                                border-radius: 4px;
                                cursor: pointer;
                                font-size: 12px;
                                z-index: 10;
                                position: relative;
                            " title="删除此错误">删除</button>
                        ` : ''}
                        <span style="color: #9e9e9e; font-size: 12px;">${timeAgo}</span>
                    </div>
                </div>
                <div style="color: #424242; margin-bottom: 8px; font-size: 14px;">
                    ${escapeHtml(messagePreview)}
                </div>
                <div style="display: flex; gap: 16px; font-size: 12px; color: #757575;">
                    ${error.filename ? `<span>📄 ${escapeHtml(error.filename)}${error.lineno ? `:${error.lineno}` : ''}</span>` : ''}
                    ${error.user_id ? `<span>👤 用户ID: ${error.user_id}</span>` : ''}
                    ${error.api_url ? `<span>🌐 ${error.api_method || 'GET'} ${escapeHtml(error.api_url.substring(0, 50))}</span>` : ''}
                </div>
            </div>
        `;
    }).join('');
}

// 显示错误详情
async function showErrorDetail(errorId) {
    try {
        const response = await apiRequest(`/api/admin/errors/${errorId}`);
        const data = await response.json();
        
        if (!response.ok || !data.success) {
            throw new Error(data.error || '获取错误详情失败');
        }
        
        const error = data.error;
        const typeInfo = errorTypeLabels[error.type] || errorTypeLabels.unknown;
        
        // 创建详情模态框
        const modal = document.createElement('div');
        modal.className = 'error-detail-modal';
        modal.style.cssText = `
            position: fixed;
            top: 0;
            left: 0;
            right: 0;
            bottom: 0;
            background: rgba(0,0,0,0.5);
            z-index: 10000;
            display: flex;
            align-items: center;
            justify-content: center;
            padding: 20px;
        `;
        
        // 创建关闭函数
        const closeModal = () => {
            modal.remove();
        };
        
        modal.innerHTML = `
            <div style="
                background: white;
                border-radius: 12px;
                max-width: 800px;
                width: 100%;
                max-height: 90vh;
                overflow-y: auto;
                box-shadow: 0 4px 20px rgba(0,0,0,0.3);
            " onclick="event.stopPropagation()">
                <div style="padding: 20px; border-bottom: 1px solid #e0e0e0; display: flex; justify-content: space-between; align-items: center;">
                    <h2 style="margin: 0; display: flex; align-items: center; gap: 8px;">
                        <span style="font-size: 24px;">${typeInfo.icon}</span>
                        <span>错误详情</span>
                    </h2>
                    <button class="close-error-modal-btn" style="
                        background: none;
                        border: none;
                        font-size: 24px;
                        cursor: pointer;
                        color: #757575;
                        padding: 0;
                        width: 32px;
                        height: 32px;
                        display: flex;
                        align-items: center;
                        justify-content: center;
                        border-radius: 4px;
                        transition: background 0.2s;
                    " onmouseover="this.style.background='#f5f5f5'" onmouseout="this.style.background='none'" title="关闭">×</button>
                </div>
                <div style="padding: 20px;">
                    <div style="margin-bottom: 16px;">
                        <strong>错误类型：</strong>
                        <span style="color: ${typeInfo.color};">${typeInfo.label}</span>
                        ${error.resolved ? '<span style="background: #4caf50; color: white; padding: 4px 12px; border-radius: 16px; font-size: 12px; margin-left: 8px;">已解决</span>' : ''}
                    </div>
                    <div style="margin-bottom: 16px;">
                        <strong>错误消息：</strong>
                        <div style="background: #f5f5f5; padding: 12px; border-radius: 4px; margin-top: 4px; font-family: monospace; white-space: pre-wrap; word-break: break-all;">
                            ${escapeHtml(error.message || '无错误消息')}
                        </div>
                    </div>
                    ${error.stack ? `
                        <div style="margin-bottom: 16px;">
                            <strong>错误堆栈：</strong>
                            <div style="background: #f5f5f5; padding: 12px; border-radius: 4px; margin-top: 4px; font-family: monospace; font-size: 12px; white-space: pre-wrap; word-break: break-all; max-height: 300px; overflow-y: auto;">
                                ${escapeHtml(error.stack)}
                            </div>
                        </div>
                    ` : ''}
                    <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 16px; margin-bottom: 16px;">
                        <div>
                            <strong>文件名：</strong>
                            <div style="color: #757575;">${escapeHtml(error.filename || '未知')}</div>
                        </div>
                        <div>
                            <strong>位置：</strong>
                            <div style="color: #757575;">${error.lineno ? `行 ${error.lineno}${error.colno ? `, 列 ${error.colno}` : ''}` : '未知'}</div>
                        </div>
                        <div>
                            <strong>URL：</strong>
                            <div style="color: #757575; word-break: break-all;">${escapeHtml(error.url || '未知')}</div>
                        </div>
                        <div>
                            <strong>用户ID：</strong>
                            <div style="color: #757575;">${error.user_id || '未登录'}</div>
                        </div>
                        <div>
                            <strong>会话ID：</strong>
                            <div style="color: #757575; font-family: monospace; font-size: 12px;">${error.session_id || '未知'}</div>
                        </div>
                        <div>
                            <strong>发生次数：</strong>
                            <div style="color: #757575;">${error.occurrence_count || 1}</div>
                        </div>
                        <div>
                            <strong>首次出现：</strong>
                            <div style="color: #757575;">${formatDateTime(error.first_seen_at || error.created_at)}</div>
                        </div>
                        <div>
                            <strong>最后出现：</strong>
                            <div style="color: #757575;">${formatDateTime(error.last_seen_at || error.created_at)}</div>
                        </div>
                    </div>
                    ${error.api_url ? `
                        <div style="margin-bottom: 16px; padding: 12px; background: #e3f2fd; border-radius: 4px;">
                            <strong>API信息：</strong>
                            <div style="margin-top: 4px;">
                                <div><strong>方法：</strong> ${error.api_method || 'GET'}</div>
                                <div><strong>URL：</strong> ${escapeHtml(error.api_url)}</div>
                                <div><strong>状态码：</strong> ${error.api_status || '未知'}</div>
                                ${error.api_error ? `<div><strong>错误：</strong> ${escapeHtml(error.api_error)}</div>` : ''}
                                ${error.api_code ? `<div><strong>错误代码：</strong> ${escapeHtml(error.api_code)}</div>` : ''}
                            </div>
                        </div>
                    ` : ''}
                    ${error.device_info ? `
                        <div style="margin-bottom: 16px; padding: 12px; background: #f5f5f5; border-radius: 4px;">
                            <strong>设备信息：</strong>
                            <div style="margin-top: 4px; font-family: monospace; font-size: 12px; white-space: pre-wrap;">
                                ${escapeHtml(JSON.stringify(error.device_info, null, 2))}
                            </div>
                        </div>
                    ` : ''}
                    ${error.user_agent ? `
                        <div style="margin-bottom: 16px;">
                            <strong>用户代理：</strong>
                            <div style="color: #757575; font-size: 12px; word-break: break-all;">${escapeHtml(error.user_agent)}</div>
                        </div>
                    ` : ''}
                    ${error.notes ? `
                        <div style="margin-bottom: 16px; padding: 12px; background: #fff3cd; border-radius: 4px;">
                            <strong>备注：</strong>
                            <div style="margin-top: 4px;">${escapeHtml(error.notes)}</div>
                        </div>
                    ` : ''}
                    <div style="margin-top: 20px; display: flex; gap: 8px;">
                        ${!error.resolved ? `
                            <button onclick="resolveError(${error.id})" style="
                                background: #4caf50;
                                color: white;
                                border: none;
                                padding: 10px 20px;
                                border-radius: 4px;
                                cursor: pointer;
                                font-size: 14px;
                            ">标记为已解决</button>
                        ` : ''}
                        ${error.resolved ? `
                            <button onclick="deleteErrorRecord(${error.id})" style="
                                background: #f44336;
                                color: white;
                                border: none;
                                padding: 10px 20px;
                                border-radius: 4px;
                                cursor: pointer;
                                font-size: 14px;
                            ">删除错误</button>
                        ` : ''}
                    </div>
                </div>
            </div>
        `;
        
        document.body.appendChild(modal);
        
        // 绑定关闭按钮事件
        const closeBtn = modal.querySelector('.close-error-modal-btn');
        if (closeBtn) {
            closeBtn.onclick = (e) => {
                e.stopPropagation();
                modal.remove();
            };
        }
        
        // 点击背景关闭
        modal.onclick = (e) => {
            if (e.target === modal) {
                modal.remove();
            }
        };
        
        // ESC键关闭
        const handleEscKey = (e) => {
            if (e.key === 'Escape' && document.body.contains(modal)) {
                modal.remove();
                document.removeEventListener('keydown', handleEscKey);
            }
        };
        document.addEventListener('keydown', handleEscKey);
    } catch (error) {
        console.error('Show error detail error:', error);
        if (typeof showToast === 'function') {
            showToast('获取错误详情失败: ' + error.message, 'error');
        } else {
            alert('获取错误详情失败: ' + error.message);
        }
    }
}

// 标记错误为已解决
async function resolveError(errorId) {
    if (!confirm('确定要将此错误标记为已解决吗？')) {
        return;
    }
    
    try {
        const response = await apiRequest(`/api/admin/errors/${errorId}/resolve`, {
            method: 'PUT',
            body: JSON.stringify({})
        });
        const data = await response.json();
        
        if (!response.ok || !data.success) {
            throw new Error(data.error || '标记失败');
        }
        
        if (typeof showToast === 'function') {
            showToast('错误已标记为已解决', 'success');
        }
        
        // 重新加载列表
        loadErrorList();
        
        // 关闭详情模态框
        const modal = document.querySelector('[style*="position: fixed"]');
        if (modal) {
            modal.remove();
        }
    } catch (error) {
        console.error('Resolve error error:', error);
        if (typeof showToast === 'function') {
            showToast('标记失败: ' + error.message, 'error');
        } else {
            alert('标记失败: ' + error.message);
        }
    }
}

// 删除错误记录（仅限已解决的错误）
async function deleteErrorRecord(errorId) {
    if (!confirm('确定要删除此错误吗？此操作不可恢复。')) {
        return;
    }
    
    try {
        const response = await apiRequest(`/api/admin/errors/${errorId}`, {
            method: 'DELETE'
        });
        const data = await response.json();
        
        if (!response.ok || !data.success) {
            throw new Error(data.error || '删除失败');
        }
        
        if (typeof showToast === 'function') {
            showToast('错误已删除', 'success');
        } else {
            alert('错误已删除');
        }
        
        // 重新加载列表
        loadErrorList();
        
        // 关闭详情模态框
        const modal = document.querySelector('[style*="position: fixed"]');
        if (modal) {
            modal.remove();
        }
    } catch (error) {
        console.error('Delete error error:', error);
        if (typeof showToast === 'function') {
            showToast('删除失败: ' + error.message, 'error');
        } else {
            alert('删除失败: ' + error.message);
        }
    }
}

// 渲染分页
function renderPagination(pagination) {
    const container = document.getElementById('error-pagination');
    if (!container || !pagination) return;
    
    const { total, page, totalPages } = pagination;
    
    if (totalPages <= 1) {
        container.innerHTML = '';
        return;
    }
    
    let html = `<div style="display: flex; justify-content: space-between; align-items: center; margin-top: 20px;">`;
    html += `<div style="color: #757575;">共 ${total} 条错误</div>`;
    html += `<div style="display: flex; gap: 8px;">`;
    
    // 上一页
    if (page > 1) {
        html += `<button onclick="ErrorState.currentPage = ${page - 1}; loadErrorList();" style="
            padding: 8px 16px;
            border: 1px solid #e0e0e0;
            background: white;
            border-radius: 4px;
            cursor: pointer;
        ">上一页</button>`;
    }
    
    // 页码
    for (let i = Math.max(1, page - 2); i <= Math.min(totalPages, page + 2); i++) {
        html += `<button onclick="ErrorState.currentPage = ${i}; loadErrorList();" style="
            padding: 8px 16px;
            border: 1px solid #e0e0e0;
            background: ${i === page ? '#2196f3' : 'white'};
            color: ${i === page ? 'white' : '#424242'};
            border-radius: 4px;
            cursor: pointer;
        ">${i}</button>`;
    }
    
    // 下一页
    if (page < totalPages) {
        html += `<button onclick="ErrorState.currentPage = ${page + 1}; loadErrorList();" style="
            padding: 8px 16px;
            border: 1px solid #e0e0e0;
            background: white;
            border-radius: 4px;
            cursor: pointer;
        ">下一页</button>`;
    }
    
    html += `</div></div>`;
    container.innerHTML = html;
}

// 工具函数
function escapeHtml(text) {
    if (!text) return '';
    const div = document.createElement('div');
    div.textContent = text;
    return div.innerHTML;
}

function formatDateTime(dateString) {
    if (!dateString) return '未知';
    const date = new Date(dateString);
    return date.toLocaleString('zh-CN', {
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit'
    });
}

function formatTimeAgo(dateString) {
    if (!dateString) return '未知';
    const date = new Date(dateString);
    const now = new Date();
    const diff = now - date;
    const seconds = Math.floor(diff / 1000);
    const minutes = Math.floor(seconds / 60);
    const hours = Math.floor(minutes / 60);
    const days = Math.floor(hours / 24);
    
    if (days > 0) return `${days}天前`;
    if (hours > 0) return `${hours}小时前`;
    if (minutes > 0) return `${minutes}分钟前`;
    return '刚刚';
}

// 应用筛选
function applyErrorFilters() {
    const typeSelect = document.getElementById('filter-error-type');
    const resolvedSelect = document.getElementById('filter-error-resolved');
    const searchInput = document.getElementById('filter-error-search');
    
    if (typeSelect) {
        ErrorState.setFilter('type', typeSelect.value);
    }
    if (resolvedSelect) {
        ErrorState.setFilter('resolved', resolvedSelect.value);
    }
    if (searchInput) {
        ErrorState.setFilter('search', searchInput.value.trim() || null);
    }
    
    loadErrorList();
}

// 显示错误管理页面
function showErrorManagementPage() {
    const modal = document.getElementById('error-management-modal');
    if (!modal) {
        console.error('错误管理模态框不存在');
        return;
    }
    
    // 检查管理员权限
    const userInfo = getUserInfo();
    if (!userInfo || userInfo.role !== 1) {
        if (typeof showToast === 'function') {
            showToast('您没有权限访问管理后台', 'error');
        } else {
            alert('您没有权限访问管理后台');
        }
        return;
    }
    
    modal.style.display = 'block';
    ErrorState.currentPage = 1;
    ErrorState.selectedErrorIds.clear();
    loadErrorList();
}

// 导出函数供HTML使用
if (typeof window !== 'undefined') {
    window.loadErrorList = loadErrorList;
    window.showErrorDetail = showErrorDetail;
    window.resolveError = resolveError;
    window.deleteErrorRecord = deleteErrorRecord;
    window.ErrorState = ErrorState;
    window.applyErrorFilters = applyErrorFilters;
    window.showErrorManagementPage = showErrorManagementPage;
}
