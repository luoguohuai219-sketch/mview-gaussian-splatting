/**
 * 订单模块
 * 处理订单管理、订单查看、订单删除等功能
 */

// 订单管理状态
if (typeof currentOrderStatus === 'undefined') {
    var currentOrderStatus = 'inProgress';
}
if (typeof currentOrderType === 'undefined') {
    var currentOrderType = null;
}
if (typeof currentOrderPage === 'undefined') {
    var currentOrderPage = 1;
}
if (typeof currentOrderKeyword === 'undefined') {
    var currentOrderKeyword = '';
}

// 显示订单页面
async function showOrdersPage() {
    const userInfo = getUserInfo();
    if (!userInfo) {
        showToast('请先登录', 'warning');
        return;
    }
    
    let modal = document.getElementById('orders-modal');
    if (!modal) {
        modal = document.createElement('div');
        modal.id = 'orders-modal';
        modal.className = 'modal';
        modal.style.display = 'block';
        modal.innerHTML = `
            <div class="modal-content modal-fixed-header" style="max-width: 800px; background: #f5f5f5;">
                <div class="modal-fixed-header-top">
                    <h2 style="font-size: 24px; font-weight: 700; color: #2b2f6b; margin: 0;">📋 订单管理</h2>
                    <button class="close-modal" onclick="closeOrdersModal()">&times;</button>
                </div>
                <div class="modal-fixed-header-body" style="padding: 24px;">
                    <div id="orders-list" style="display: flex; flex-direction: column; gap: 12px;">
                        <div style="text-align: center; padding: 40px;">
                            <div class="loading">
                                <div class="spinner"></div>
                                <div>加载中...</div>
                            </div>
                        </div>
                    </div>
                    <div id="orders-pagination" style="display: none; text-align: center; margin-top: 24px; padding: 16px;"></div>
                </div>
            </div>
        `;
        document.body.appendChild(modal);
    } else {
        modal.style.display = 'block';
    }
    
    await loadOrders();
}

// 关闭订单模态框
function closeOrdersModal() {
    const modal = document.getElementById('orders-modal');
    if (modal) {
        modal.style.display = 'none';
    }
}

// 加载订单列表（简化版，完整版在 index.html 中）
async function loadOrders() {
    const ordersList = document.getElementById('orders-list');
    if (!ordersList) return;
    
    try {
        const response = await apiRequest(`/api/orders?page=${currentOrderPage}&pageSize=10`);
        const data = await response.json();
        
        if (!response.ok || !data.success) {
            throw new Error(data.error || '获取订单列表失败');
        }
        
        const orders = data.orders || [];
        
        if (orders.length === 0) {
            ordersList.innerHTML = `
                <div style="text-align: center; padding: 60px 20px; background: white; border-radius: 12px;">
                    <div style="font-size: 48px; margin-bottom: 16px;">📭</div>
                    <div style="font-size: 16px; color: #999;">暂无订单</div>
                </div>
            `;
        } else {
            ordersList.innerHTML = orders.map(order => {
                const statusText = {
                    0: '待支付',
                    1: '已支付',
                    2: '已完成',
                    3: '已取消',
                    4: '已退款'
                }[order.status] || '未知';
                
                return `
                    <div style="background: white; border-radius: 12px; padding: 16px; box-shadow: 0 2px 8px rgba(0,0,0,0.05);">
                        <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 12px;">
                            <div>
                                <div style="font-size: 16px; font-weight: 600; color: #333;">订单号：${order.orderNo}</div>
                                <div style="font-size: 12px; color: #999; margin-top: 4px;">${new Date(order.createdAt).toLocaleString('zh-CN')}</div>
                            </div>
                            <span style="padding: 4px 12px; background: #f0f0f0; color: #666; border-radius: 12px; font-size: 12px;">${statusText}</span>
                        </div>
                        <div style="font-size: 14px; color: #666; margin-bottom: 12px;">${order.itemName || '商品'}</div>
                        <div style="display: flex; justify-content: space-between; align-items: center;">
                            <div style="font-size: 18px; font-weight: 700; color: #667eea;">¥${order.amount}</div>
                            <div style="display: flex; gap: 8px;">
                                <button onclick="showOrderDetail('${order.orderNo}')" style="padding: 6px 12px; background: #667eea; color: white; border: none; border-radius: 6px; cursor: pointer; font-size: 12px;">查看详情</button>
                                ${order.status === 0 ? `<button onclick="deleteOrder('${order.orderNo}')" style="padding: 6px 12px; background: #fee; color: #dc3545; border: none; border-radius: 6px; cursor: pointer; font-size: 12px;">删除</button>` : ''}
                            </div>
                        </div>
                    </div>
                `;
            }).join('');
        }
    } catch (error) {
        console.error('Load orders error:', error);
        if (ordersList) {
            ordersList.innerHTML = `<div style="text-align: center; color: #dc3545; padding: 40px;">加载失败：${error.message}</div>`;
        }
    }
}

// 切换订单页码
function changeOrderPage(page) {
    currentOrderPage = page;
    loadOrders();
}

// 关闭订单详情模态框
function closeOrderDetailModal() {
    const modal = document.getElementById('order-detail-modal');
    if (modal) {
        modal.style.display = 'none';
    }
}

// 删除订单
async function deleteOrder(orderNo) {
    if (!confirm('确定要删除这个订单吗？删除后将无法恢复。')) {
        return;
    }
    
    try {
        const response = await apiRequest(`/api/orders/${orderNo}`, {
            method: 'DELETE'
        });
        
        const data = await response.json();
        
        if (!response.ok || !data.success) {
            throw new Error(data.error || '删除订单失败');
        }
        
        alert('订单删除成功');
        await loadOrders();
    } catch (error) {
        console.error('Delete order error:', error);
        alert('删除订单失败: ' + error.message);
    }
}

// 导出函数
if (typeof module !== 'undefined' && module.exports) {
    module.exports = {
        showOrdersPage,
        closeOrdersModal,
        loadOrders,
        changeOrderPage,
        closeOrderDetailModal,
        deleteOrder
    };
}

// 暴露函数到全局作用域（供 HTML onclick 事件使用）
// 参考V2.10.18版本：所有需要在HTML中直接调用的函数都应该暴露到window对象
if (typeof window !== 'undefined') {
    window.showOrdersPage = showOrdersPage;
    window.closeOrdersModal = closeOrdersModal;
}