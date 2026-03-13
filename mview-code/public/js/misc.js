/**
 * 其他模块
 * 处理关于、隐私、推荐等功能
 */

// 显示关于模态框
function showAboutModal() {
    const modal = document.getElementById('about-modal');
    if (modal) {
        modal.style.display = 'block';
    }
}

// 关闭关于模态框
function closeAboutModal(event) {
    if (event && event.target.id === 'about-modal') {
        const modal = document.getElementById('about-modal');
        if (modal) modal.style.display = 'none';
    } else if (!event) {
        const modal = document.getElementById('about-modal');
        if (modal) modal.style.display = 'none';
    }
}

// 显示隐私政策模态框
function showPrivacyModal() {
    const modal = document.getElementById('privacy-modal');
    if (modal) {
        modal.style.display = 'block';
    }
}

// 关闭隐私政策模态框
function closePrivacyModal(event) {
    if (event && event.target.id === 'privacy-modal') {
        const modal = document.getElementById('privacy-modal');
        if (modal) modal.style.display = 'none';
    } else if (!event) {
        const modal = document.getElementById('privacy-modal');
        if (modal) modal.style.display = 'none';
    }
}

// 显示推荐注册页面
async function showReferralPage() {
    const userInfo = getUserInfo();
    if (!userInfo) {
        showToast('请先登录', 'warning');
        return;
    }
    
    let modal = document.getElementById('referral-modal');
    if (!modal) {
        modal = document.createElement('div');
        modal.id = 'referral-modal';
        modal.className = 'modal';
        modal.style.display = 'block';
        modal.innerHTML = `
            <div class="modal-content" style="max-width: 500px;">
                <button class="close-modal" onclick="closeReferralModal()">&times;</button>
                <div class="modal-header">
                    <h2>🎁 推荐注册</h2>
                    <p>分享您的推荐码，邀请好友注册获得积分</p>
                </div>
                <div id="referral-content" style="padding: 24px;">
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
    
    await loadReferralInfo();
}

// 关闭推荐注册模态框
function closeReferralModal() {
    const modal = document.getElementById('referral-modal');
    if (modal) {
        modal.style.display = 'none';
    }
}

// 加载推荐信息
async function loadReferralInfo() {
    const contentDiv = document.getElementById('referral-content');
    if (!contentDiv) return;
    
    try {
        const response = await apiRequest('/api/referral/qrcode');
        const data = await response.json();
        
        if (!response.ok || !data.success) {
            throw new Error(data.error || '获取推荐信息失败');
        }
        
        contentDiv.innerHTML = `
            <div style="text-align: center; margin-bottom: 24px;">
                <div style="font-size: 18px; color: #333; margin-bottom: 8px; font-weight: 600;">我的推荐码</div>
                <div style="font-size: 32px; color: #667eea; font-weight: 700; letter-spacing: 4px; margin-bottom: 16px;">${data.referralCode}</div>
                <div style="display: flex; gap: 8px; justify-content: center; margin-bottom: 16px;">
                    <input type="text" id="referral-link-input" value="${escapeHtml(data.referralLink)}" readonly style="flex: 1; padding: 8px; border: 1px solid #ddd; border-radius: 6px; background: #fff;">
                    <button onclick="copyReferralLink()" style="padding: 8px 16px; background: #667eea; color: white; border: none; border-radius: 6px; cursor: pointer;">复制</button>
                </div>
            </div>
            ${data.qrcodeUrl ? `
            <div style="text-align: center; margin-bottom: 24px;">
                <div style="margin-bottom: 8px; font-size: 14px; color: #666;">扫描二维码分享：</div>
                <img src="${data.qrcodeUrl}" alt="推荐二维码" style="max-width: 200px; border: 1px solid #ddd; border-radius: 8px; padding: 8px; background: #fff;">
            </div>
            ` : ''}
            <div style="background: #f8f9fa; padding: 16px; border-radius: 8px; margin-bottom: 24px;">
                <div style="display: flex; justify-content: space-between; margin-bottom: 12px;">
                    <span style="color: #666;">总推荐人数</span>
                    <span style="font-size: 18px; color: #667eea; font-weight: 700;">${data.totalReferrals || 0}</span>
                </div>
                <div style="display: flex; justify-content: space-between;">
                    <span style="color: #666;">总获得积分</span>
                    <span style="font-size: 18px; color: #667eea; font-weight: 700;">${data.totalPoints || 0}</span>
                </div>
            </div>
            <button onclick="showReferralStats()" style="width: 100%; padding: 12px; background: linear-gradient(135deg, #667eea 0%, #764ba2 100%); color: white; border: none; border-radius: 8px; font-size: 15px; font-weight: 600; cursor: pointer;">查看详细统计</button>
        `;
    } catch (error) {
        console.error('Load referral info error:', error);
        if (contentDiv) {
            contentDiv.innerHTML = `<div style="text-align: center; color: #dc3545; padding: 20px;">加载失败：${error.message}</div>`;
        }
    }
}

// 复制推荐链接
function copyReferralLink() {
    const input = document.getElementById('referral-link-input');
    if (!input) return;
    
    try {
        input.select();
        document.execCommand('copy');
        alert('推荐链接已复制到剪贴板！');
    } catch (error) {
        if (navigator.clipboard) {
            navigator.clipboard.writeText(input.value).then(() => {
                alert('推荐链接已复制到剪贴板！');
            }).catch(() => {
                console.error('Copy failed');
            });
        }
    }
}

// 显示推荐统计
async function showReferralStats() {
    try {
        const response = await apiRequest('/api/referral/stats');
        const data = await response.json();
        
        if (!response.ok || !data.success) {
            throw new Error(data.error || '获取统计失败');
        }
        
        const statsHtml = data.recentReferrals && data.recentReferrals.length > 0 ? `
            <div style="margin-top: 16px;">
                <div style="font-size: 16px; color: #333; margin-bottom: 12px; font-weight: 600;">最近推荐</div>
                ${data.recentReferrals.map(r => `
                    <div style="padding: 12px; background: #fff; border-radius: 8px; margin-bottom: 8px; display: flex; justify-content: space-between; align-items: center;">
                        <div>
                            <div style="font-size: 14px; color: #333; font-weight: 500;">${escapeHtml(r.nickname || r.phone || '用户')}</div>
                            <div style="font-size: 12px; color: #999;">${new Date(r.registeredAt).toLocaleString('zh-CN')}</div>
                        </div>
                        <div style="font-size: 16px; color: #28a745; font-weight: 700;">+${r.pointsAwarded}积分</div>
                    </div>
                `).join('')}
            </div>
        ` : '<div style="text-align: center; color: #999; padding: 20px;">暂无推荐记录</div>';
        
        alert(`推荐统计\n\n总推荐人数：${data.totalReferrals || 0}\n总获得积分：${data.totalPoints || 0}`);
    } catch (error) {
        console.error('Show referral stats error:', error);
        alert('获取统计失败：' + error.message);
    }
}

// 导出函数
if (typeof module !== 'undefined' && module.exports) {
    module.exports = {
        showAboutModal,
        closeAboutModal,
        showPrivacyModal,
        closePrivacyModal,
        showReferralPage,
        closeReferralModal,
        loadReferralInfo,
        copyReferralLink,
        showReferralStats
    };
}

// 暴露函数到全局作用域（供 HTML onclick 事件使用）
// 参考V2.10.18版本：所有需要在HTML中直接调用的函数都应该暴露到window对象
if (typeof window !== 'undefined') {
    window.showAboutModal = showAboutModal;
    window.closeAboutModal = closeAboutModal;
    window.showPrivacyModal = showPrivacyModal;
    window.closePrivacyModal = closePrivacyModal;
    window.showReferralPage = showReferralPage;
    window.closeReferralModal = closeReferralModal;
}