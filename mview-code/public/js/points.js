/**
 * 积分和会员模块
 * 处理积分充值、会员管理、任务中心、签到等功能
 */

// 显示积分充值模态框
async function showPointsRechargeModal() {
    const modal = document.getElementById('points-recharge-modal');
    if (!modal) {
        console.error('积分充值模态框不存在');
        return;
    }
    
    modal.style.display = 'block';
    
    // 获取当前积分余额
    try {
        const pointsResponse = await apiRequest('/api/points/balance');
        const pointsData = await pointsResponse.json();
        if (pointsData.success) {
            const balance = pointsData.balance || 0;
            const currentPointsEl = document.getElementById('recharge-current-points');
            if (currentPointsEl) {
                currentPointsEl.textContent = balance.toLocaleString();
            }
        }
    } catch (error) {
        console.error('Failed to get points balance:', error);
    }
    
    // 加载充值套餐
    await loadRechargePackages();
}

// 关闭积分充值模态框
function closePointsRechargeModal(event) {
    const modal = document.getElementById('points-recharge-modal');
    if (!modal) return;
    
    if (event && event.target.id === 'points-recharge-modal') {
        modal.style.display = 'none';
    } else if (!event) {
        modal.style.display = 'none';
    }
}

// 加载充值套餐
async function loadRechargePackages() {
    try {
        const response = await apiRequest('/api/points/recharge/packages');
        const data = await response.json();
        
        if (!data.success || !data.packages) {
            throw new Error('获取充值套餐失败');
        }
        
        const packagesContainer = document.getElementById('recharge-packages');
        if (!packagesContainer) return;
        
        packagesContainer.innerHTML = '';
        
        data.packages.forEach(pkg => {
            const totalPoints = pkg.points + pkg.bonus;
            const packageDiv = document.createElement('div');
            packageDiv.style.cssText = 'background: white; border: 2px solid #e0e0e0; border-radius: 12px; padding: 16px; cursor: pointer; transition: all 0.3s;';
            packageDiv.onmouseover = function() {
                this.style.borderColor = '#667eea';
                this.style.transform = 'translateY(-2px)';
                this.style.boxShadow = '0 4px 12px rgba(102, 126, 234, 0.2)';
            };
            packageDiv.onmouseout = function() {
                this.style.borderColor = '#e0e0e0';
                this.style.transform = 'translateY(0)';
                this.style.boxShadow = 'none';
            };
            packageDiv.onclick = () => rechargePoints(pkg);
            
            packageDiv.innerHTML = `
                <div style="text-align: center;">
                    <div style="font-size: 20px; font-weight: 700; color: #667eea; margin-bottom: 8px;">¥${pkg.amount}</div>
                    <div style="font-size: 14px; color: #666; margin-bottom: 4px;">${pkg.points.toLocaleString()}积分</div>
                    ${pkg.bonus > 0 ? `
                        <div style="font-size: 12px; color: #07c160; font-weight: 600; margin-bottom: 4px;">+${pkg.bonus.toLocaleString()}赠送</div>
                        <div style="font-size: 11px; color: #999;">共${totalPoints.toLocaleString()}积分</div>
                    ` : ''}
                </div>
            `;
            
            packagesContainer.appendChild(packageDiv);
        });
    } catch (error) {
        console.error('Failed to load recharge packages:', error);
        const errorDiv = document.getElementById('recharge-error');
        if (errorDiv) {
            errorDiv.textContent = '加载充值套餐失败: ' + error.message;
            errorDiv.style.display = 'block';
        }
    }
}

// 充值积分
async function rechargePoints(pkg) {
    if (!confirm(`确认充值 ¥${pkg.amount}，获得 ${(pkg.points + pkg.bonus).toLocaleString()} 积分？`)) {
        return;
    }
    
    const errorDiv = document.getElementById('recharge-error');
    if (errorDiv) errorDiv.style.display = 'none';
    
    try {
        const response = await apiRequest('/api/points/recharge', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                packageId: pkg.id
            })
        });
        
        const data = await response.json();
        
        if (!response.ok || !data.success) {
            throw new Error(data.error || '充值失败');
        }
        
        // 充值成功
        if (data.order && data.order.autoPaid) {
            alert('充值成功！积分已到账。');
            await showPointsRechargeModal();
            if (typeof updateProfilePage === 'function') {
                updateProfilePage();
            }
        } else {
            alert('订单已创建，请前往订单管理完成支付。');
            closePointsRechargeModal();
            if (typeof showOrdersPage === 'function') {
                showOrdersPage();
            }
        }
    } catch (error) {
        console.error('Recharge points error:', error);
        if (errorDiv) {
            errorDiv.textContent = '充值失败: ' + error.message;
            errorDiv.style.display = 'block';
        }
    }
}

// 显示会员中心页面
async function showMembershipPage() {
    const userInfo = getUserInfo();
    if (!userInfo) {
        showToast('请先登录', 'warning');
        return;
    }
    
    let modal = document.getElementById('membership-modal');
    if (!modal) {
        modal = document.createElement('div');
        modal.id = 'membership-modal';
        modal.className = 'modal';
        modal.style.display = 'block';
        modal.innerHTML = `
            <div class="modal-content" style="max-width: 1200px; max-height: 95vh; overflow-y: auto; background: #f5f5f5;">
                <button class="close-modal" onclick="closeMembershipModal()">&times;</button>
                <div id="membership-content" style="padding: 40px 24px;">
                    <div style="text-align: center; margin-bottom: 24px;">
                        <div class="loading">
                            <div class="spinner"></div>
                            <div>加载中...</div>
                        </div>
                    </div>
                </div>
            </div>
        `;
        document.body.appendChild(modal);
    } else {
        modal.style.display = 'block';
    }
    
    await loadMembershipInfo();
}

// 关闭会员中心模态框
function closeMembershipModal() {
    const modal = document.getElementById('membership-modal');
    if (modal) {
        modal.style.display = 'none';
    }
}

// 切换支付方式（年付/月付）
function switchPaymentDuration(duration) {
    window.currentPaymentDuration = duration;
    if (typeof loadMembershipInfo === 'function') {
        loadMembershipInfo();
    }
}

// 初始化支付方式（默认年付）
if (typeof window.currentPaymentDuration === 'undefined') {
    window.currentPaymentDuration = 12;
}

// 加载会员信息（简化版，完整版在 index.html 中）
async function loadMembershipInfo() {
    const contentDiv = document.getElementById('membership-content');
    if (!contentDiv) return;
    
    try {
        const [myResponse, levelsResponse, pointsResponse] = await Promise.all([
            apiRequest('/api/membership/my'),
            apiRequest('/api/membership/levels'),
            apiRequest('/api/points/balance').catch(() => ({ json: () => ({ success: false, balance: 0 }) }))
        ]);
        
        const myData = await myResponse.json();
        const levelsData = await levelsResponse.json();
        const pointsData = await pointsResponse.json();
        
        if (!myResponse.ok || !myData.success) {
            throw new Error(myData.error || '获取会员信息失败');
        }
        
        if (!levelsResponse.ok || !levelsData.success) {
            throw new Error(levelsData.error || '获取会员等级失败');
        }
        
        const membership = myData.membership;
        const levels = levelsData.levels;
        const pointsBalance = pointsData.success ? (pointsData.balance || 0) : 0;
        
        // 简化版：只显示基本信息
        contentDiv.innerHTML = `
            <div style="text-align: center; margin-bottom: 24px;">
                <h1 style="font-size: 28px; font-weight: 700; color: #333;">会员中心</h1>
                <p style="font-size: 14px; color: #666;">当前等级：Lv.${membership.level}</p>
                <p style="font-size: 14px; color: #666;">当前积分：${pointsBalance.toLocaleString()}</p>
            </div>
            <div style="text-align: center; color: #999;">
                <p>完整会员信息加载中...</p>
                <p style="font-size: 12px; margin-top: 12px;">提示：完整功能请查看 index.html 中的 loadMembershipInfo 函数</p>
            </div>
        `;
    } catch (error) {
        console.error('Load membership info error:', error);
        if (contentDiv) {
            contentDiv.innerHTML = `<div style="text-align: center; color: #dc3545; padding: 40px;">加载失败：${error.message}</div>`;
        }
    }
}

// 切换自动续费
async function toggleAutoRenew(enabled) {
    try {
        const response = await apiRequest('/api/membership/auto-renew', {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ enabled })
        });
        
        const data = await response.json();
        
        if (!response.ok || !data.success) {
            throw new Error(data.error || '设置失败');
        }
        
        showToast(enabled ? '已开启自动续费' : '已关闭自动续费', 'success');
        await loadMembershipInfo();
    } catch (error) {
        console.error('Toggle auto renew error:', error);
        showToast('设置失败: ' + error.message, 'error');
    }
}

// 设置自动续费时长
async function setAutoRenewDuration(duration) {
    try {
        const response = await apiRequest('/api/membership/auto-renew/duration', {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ duration })
        });
        
        const data = await response.json();
        
        if (!response.ok || !data.success) {
            throw new Error(data.error || '设置失败');
        }
        
        showToast('自动续费时长已更新', 'success');
        await loadMembershipInfo();
    } catch (error) {
        console.error('Set auto renew duration error:', error);
        showToast('设置失败: ' + error.message, 'error');
    }
}

// 显示积分中心
async function showPointsCenter() {
    const modal = document.getElementById('points-center-modal');
    if (!modal) return;
    
    modal.style.display = 'block';
    await loadPointsCenter();
}

// 关闭积分中心模态框
function closePointsCenterModal(event) {
    const modal = document.getElementById('points-center-modal');
    if (!modal) return;
    
    if (event && event.target.id === 'points-center-modal') {
        modal.style.display = 'none';
    } else if (!event) {
        modal.style.display = 'none';
    }
}

// 加载积分中心数据（简化版）
async function loadPointsCenter() {
    // 简化版实现，完整版在 index.html 中
    const contentDiv = document.getElementById('points-center-content');
    if (!contentDiv) return;
    
    try {
        const response = await apiRequest('/api/points/balance');
        const data = await response.json();
        
        if (data.success) {
            const balance = data.balance || 0;
            contentDiv.innerHTML = `
                <div style="text-align: center; padding: 40px;">
                    <h2 style="font-size: 24px; color: #333; margin-bottom: 16px;">积分中心</h2>
                    <div style="font-size: 48px; font-weight: 700; color: #667eea; margin-bottom: 24px;">${balance.toLocaleString()}</div>
                    <p style="color: #999;">完整功能请查看 index.html</p>
                </div>
            `;
        }
    } catch (error) {
        console.error('Load points center error:', error);
    }
}

// 显示积分任务中心
async function showPointsTasksCenter() {
    const modal = document.getElementById('points-tasks-center-modal');
    if (!modal) return;
    
    modal.style.display = 'block';
    await loadPointsTasksCenter();
}

// 关闭积分任务中心模态框
function closePointsTasksCenterModal(event) {
    const modal = document.getElementById('points-tasks-center-modal');
    if (!modal) return;
    
    if (event && event.target.id === 'points-tasks-center-modal') {
        modal.style.display = 'none';
    } else if (!event) {
        modal.style.display = 'none';
    }
}

// 加载积分任务中心数据（简化版）
async function loadPointsTasksCenter() {
    // 简化版实现，完整版在 index.html 中
    const contentDiv = document.getElementById('points-tasks-center-content');
    if (!contentDiv) return;
    
    contentDiv.innerHTML = `
        <div style="text-align: center; padding: 40px;">
            <h2 style="font-size: 24px; color: #333; margin-bottom: 16px;">积分任务中心</h2>
            <p style="color: #999;">完整功能请查看 index.html</p>
        </div>
    `;
}

// 显示任务中心
async function showTasksCenter() {
    const modal = document.getElementById('tasks-center-modal');
    if (!modal) return;
    
    modal.style.display = 'block';
    await loadTasksCenter();
}

// 关闭任务中心模态框
function closeTasksCenterModal(event) {
    const modal = document.getElementById('tasks-center-modal');
    if (!modal) return;
    
    if (event && event.target.id === 'tasks-center-modal') {
        modal.style.display = 'none';
    } else if (!event) {
        modal.style.display = 'none';
    }
}

// 加载任务中心数据（简化版）
async function loadTasksCenter() {
    // 简化版实现，完整版在 index.html 中
    const contentDiv = document.getElementById('tasks-center-content');
    if (!contentDiv) return;
    
    contentDiv.innerHTML = `
        <div style="text-align: center; padding: 40px;">
            <h2 style="font-size: 24px; color: #333; margin-bottom: 16px;">任务中心</h2>
            <p style="color: #999;">完整功能请查看 index.html</p>
        </div>
    `;
}

// 显示签到页面
async function showCheckinPage() {
    const modal = document.getElementById('checkin-modal');
    if (!modal) return;
    
    modal.style.display = 'block';
    await loadCheckinPage();
}

// 关闭签到模态框
function closeCheckinModal(event) {
    const modal = document.getElementById('checkin-modal');
    if (!modal) return;
    
    if (event && event.target.id === 'checkin-modal') {
        modal.style.display = 'none';
    } else if (!event) {
        modal.style.display = 'none';
    }
}

// 加载签到页面数据（简化版）
async function loadCheckinPage() {
    // 简化版实现，完整版在 index.html 中
    const contentDiv = document.getElementById('checkin-content');
    if (!contentDiv) return;
    
    contentDiv.innerHTML = `
        <div style="text-align: center; padding: 40px;">
            <h2 style="font-size: 24px; color: #333; margin-bottom: 16px;">每日签到</h2>
            <p style="color: #999;">完整功能请查看 index.html</p>
        </div>
    `;
}

// 显示支付对话框（简化版，完整版在 index.html 中）
function showPaymentDialog(level, durationMonths, originalPrice, pointsBalance, maxDeductionPoints, upgradeInfo = null) {
    // 简化版实现，完整版在 index.html 中
    alert(`支付对话框功能请查看 index.html 中的完整实现\n等级: ${level}, 时长: ${durationMonths}个月`);
}

// 关闭支付对话框
function closePaymentDialog() {
    const modal = document.getElementById('payment-dialog');
    if (modal) {
        modal.style.display = 'none';
    }
}

// 导出函数
if (typeof module !== 'undefined' && module.exports) {
    module.exports = {
        showPointsRechargeModal,
        closePointsRechargeModal,
        loadRechargePackages,
        rechargePoints,
        showMembershipPage,
        closeMembershipModal,
        switchPaymentDuration,
        loadMembershipInfo,
        toggleAutoRenew,
        setAutoRenewDuration,
        showPointsCenter,
        closePointsCenterModal,
        loadPointsCenter,
        showPointsTasksCenter,
        closePointsTasksCenterModal,
        loadPointsTasksCenter,
        showTasksCenter,
        closeTasksCenterModal,
        loadTasksCenter,
        showCheckinPage,
        closeCheckinModal,
        loadCheckinPage,
        showPaymentDialog,
        closePaymentDialog
    };
}

// 暴露函数到全局作用域（供 HTML onclick 事件使用）
// 参考V2.10.18版本：所有需要在HTML中直接调用的函数都应该暴露到window对象
if (typeof window !== 'undefined') {
    window.rechargePoints = rechargePoints;
    window.showPointsRechargeModal = showPointsRechargeModal;
    window.showMembershipPage = showMembershipPage;
    window.showPointsCenter = showPointsCenter;
    window.showCheckinPage = showCheckinPage;
    window.switchPaymentDuration = switchPaymentDuration;
}