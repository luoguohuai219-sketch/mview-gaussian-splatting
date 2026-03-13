/**
 * 地址模块
 * 处理地址管理、地址添加、地址删除等功能
 */

// 全局变量
if (typeof editingAddressId === 'undefined') {
    var editingAddressId = null;
}
/** 从「我的资料」进入添加地址时为 true；关闭/保存后回到我的资料并置为 false */
if (typeof window._addAddressReturnToProfile === 'undefined') {
    window._addAddressReturnToProfile = false;
}

// 加载地址列表
async function loadAddresses() {
    try {
        // TODO: 实现地址API后替换
        // const response = await apiRequest('/api/addresses');
        // const data = await response.json();
        // const addresses = data.addresses || [];
        
        const addresses = []; // 模拟数据
        
        const addressList = document.getElementById('address-list');
        const addressEmpty = document.getElementById('address-empty');
        
        if (!addressList || !addressEmpty) return;
        
        if (addresses.length === 0) {
            addressList.innerHTML = '';
            addressEmpty.style.display = 'block';
        } else {
            addressEmpty.style.display = 'none';
            addressList.innerHTML = addresses.map(addr => `
                <div style="background: #f8f9fa; border-radius: 8px; padding: 16px; margin-bottom: 12px; border: 1px solid #e8eaf6;">
                    <div style="display: flex; justify-content: space-between; align-items: flex-start; margin-bottom: 8px;">
                        <div>
                            <div style="font-weight: 600; color: #333; margin-bottom: 4px;">${addr.name || ''} ${addr.phone || ''}</div>
                            <div style="font-size: 14px; color: #666;">${addr.region || ''} ${addr.detail || ''}</div>
                        </div>
                        ${addr.isDefault ? '<span style="padding: 2px 8px; background: #667eea; color: white; border-radius: 4px; font-size: 12px;">默认</span>' : ''}
                    </div>
                    <div style="display: flex; gap: 8px; margin-top: 12px;">
                        <button onclick="editAddress('${addr.id}')" style="flex: 1; padding: 6px; background: #667eea; color: white; border: none; border-radius: 6px; cursor: pointer; font-size: 12px;">编辑</button>
                        <button onclick="deleteAddress('${addr.id}')" style="flex: 1; padding: 6px; background: #dc3545; color: white; border: none; border-radius: 6px; cursor: pointer; font-size: 12px;">删除</button>
                    </div>
                </div>
            `).join('');
        }
    } catch (error) {
        console.error('Load addresses error:', error);
        const errorDiv = document.getElementById('address-error');
        if (errorDiv) {
            errorDiv.textContent = '加载地址失败';
            errorDiv.style.display = 'block';
        }
    }
}

// 显示地址模态框
function showAddressModal() {
    const modal = document.getElementById('address-modal');
    if (modal) {
        modal.style.display = 'block';
        loadAddresses();
    }
}

/**
 * 从「我的资料」点击「管理收货地址」：直接进入添加地址表单，
 * 先用常驻地区/详细地址预填，再尝试地图定位；关闭或保存后回到我的资料。
 */
function openAddAddressFromProfile() {
    if (typeof closeProfileModal === 'function') closeProfileModal();
    window._addAddressReturnToProfile = true;
    showAddAddressModal(null);
    preFillAddressFromProfile();
    setTimeout(function() { tryGeolocationForAddAddress(); }, 150);
}

/**
 * 用「我的资料」中的常驻地区、详细地址预填添加地址表单（参考淘宝：资料即默认收货信息）
 * 同时预填收货人（昵称）、手机号（当前账号）
 */
function preFillAddressFromProfile() {
    var nameInput = document.getElementById('address-name');
    var phoneInput = document.getElementById('address-phone');
    var regionInput = document.getElementById('address-region');
    var detailInput = document.getElementById('address-detail');
    if (!regionInput || !detailInput) return;
    var user = typeof getUserInfo === 'function' ? getUserInfo() : null;
    var uid = user ? (user.id != null ? user.id : user.userId) : 0;
    if (user) {
        if (nameInput && (user.nickname || user.username)) nameInput.value = (user.nickname || user.username || '').trim();
        if (phoneInput && user.phone) phoneInput.value = (user.phone || '').trim();
    }
    var region = (localStorage.getItem('profile_region_' + uid) || '').trim();
    var detail = (localStorage.getItem('profile_region_detail_' + uid) || '').trim();
    if (region) regionInput.value = region;
    if (detail) detailInput.value = detail;
}

/**
 * 添加地址表单打开后，尝试浏览器定位 + 逆地理解析并预填「所在地区」「详细地址」
 */
function tryGeolocationForAddAddress() {
    var regionInput = document.getElementById('address-region');
    var detailInput = document.getElementById('address-detail');
    if (!regionInput || !detailInput) return;
    if (!navigator.geolocation) {
        if (typeof showToast === 'function') showToast('当前浏览器不支持定位，请手动填写', 'info');
        return;
    }
    if (typeof showToast === 'function') showToast('正在获取位置...', 'info');
    navigator.geolocation.getCurrentPosition(
        function(pos) {
            var lat = pos.coords.latitude;
            var lon = pos.coords.longitude;
            fetch('https://nominatim.openstreetmap.org/reverse?lat=' + lat + '&lon=' + lon + '&format=json', {
                headers: { 'Accept-Language': 'zh-CN,zh;q=0.9', 'User-Agent': 'MviewAddress/1.0' }
            })
            .then(function(r) { return r.json(); })
            .then(function(data) {
                var addr = (data && data.address) ? data.address : {};
                var displayName = (data && data.display_name) ? data.display_name : '';
                var state = addr.state || addr.province || '';
                var city = addr.city || addr.town || addr.village || '';
                var county = addr.county || addr.state_district || '';
                var region = [state, city, county].filter(Boolean).join(' ').trim() || displayName;
                if (regionInput) regionInput.value = region;
                if (detailInput) detailInput.value = displayName || (lat.toFixed(4) + ', ' + lon.toFixed(4));
                if (typeof showToast === 'function') showToast('已自动填入地址', 'success');
            })
            .catch(function() {
                if (detailInput) detailInput.value = lat.toFixed(4) + ', ' + lon.toFixed(4);
                if (typeof showToast === 'function') showToast('已填入坐标，可手动修改', 'info');
            });
        },
        function(err) {
            var msg = err.code === 1 ? '已拒绝定位' : (err.code === 2 ? '无法获取位置' : '定位超时');
            if (typeof showToast === 'function') showToast(msg + '，请手动填写', 'info');
        },
        { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 }
    );
}

// 关闭地址模态框
function closeAddressModal(event) {
    if (event && event.target.id === 'address-modal') {
        const modal = document.getElementById('address-modal');
        if (modal) modal.style.display = 'none';
    } else if (!event) {
        const modal = document.getElementById('address-modal');
        if (modal) modal.style.display = 'none';
    }
}

// 显示添加地址模态框
function showAddAddressModal(addressId = null) {
    editingAddressId = addressId;
    const modal = document.getElementById('add-address-modal');
    const title = document.getElementById('add-address-title');
    const form = document.getElementById('address-form');
    
    if (!modal || !title || !form) return;
    
    if (addressId) {
        title.textContent = '📍 编辑地址';
        // TODO: 加载地址数据
    } else {
        title.textContent = '📍 添加地址';
        form.reset();
        const addressIdInput = document.getElementById('address-id');
        if (addressIdInput) addressIdInput.value = '';
    }
    
    modal.style.display = 'block';
    const addressModal = document.getElementById('address-modal');
    if (addressModal) addressModal.style.display = 'none';
}

// 关闭添加地址模态框
function closeAddAddressModal(event) {
    if (event && event.target.id === 'add-address-modal') {
        const modal = document.getElementById('add-address-modal');
        if (modal) modal.style.display = 'none';
    } else if (!event) {
        const modal = document.getElementById('add-address-modal');
        if (modal) modal.style.display = 'none';
    }
    var returnToProfile = window._addAddressReturnToProfile;
    editingAddressId = null;
    if (returnToProfile) {
        window._addAddressReturnToProfile = false;
        if (typeof showProfileModal === 'function') showProfileModal();
    }
}

// 处理地址提交
async function handleAddressSubmit(event) {
    event.preventDefault();
    
    const nameInput = document.getElementById('address-name');
    const phoneInput = document.getElementById('address-phone');
    const regionInput = document.getElementById('address-region');
    const detailInput = document.getElementById('address-detail');
    const defaultInput = document.getElementById('address-default');
    const errorDiv = document.getElementById('address-form-error');
    
    if (!nameInput || !phoneInput || !regionInput || !detailInput || !errorDiv) return;
    
    const addressData = {
        name: nameInput.value.trim(),
        phone: phoneInput.value.trim(),
        region: regionInput.value.trim(),
        detail: detailInput.value.trim(),
        isDefault: defaultInput ? defaultInput.checked : false
    };
    
    if (!addressData.name || !addressData.phone || !addressData.region || !addressData.detail) {
        errorDiv.textContent = '请填写完整信息';
        errorDiv.style.display = 'block';
        return;
    }
    
    try {
        // TODO: 实现地址API后替换
        // const url = editingAddressId ? `/api/addresses/${editingAddressId}` : '/api/addresses';
        // const method = editingAddressId ? 'PUT' : 'POST';
        // const response = await apiRequest(url, {
        //     method,
        //     body: JSON.stringify(addressData)
        // });
        
        showToast('地址保存成功', 'success');
        var returnToProfile = window._addAddressReturnToProfile;
        if (returnToProfile) window._addAddressReturnToProfile = false;
        closeAddAddressModal();
        if (returnToProfile) {
            if (typeof showProfileModal === 'function') showProfileModal();
        } else {
            showAddressModal();
        }

        // 刷新"我的资料"中的地址预览
        if (typeof refreshProfileAddressPreview === 'function') {
            refreshProfileAddressPreview();
        }
    } catch (error) {
        console.error('Save address error:', error);
        errorDiv.textContent = '保存地址失败: ' + error.message;
        errorDiv.style.display = 'block';
    }
}

// 编辑地址
function editAddress(addressId) {
    showAddAddressModal(addressId);
}

// 删除地址
async function deleteAddress(addressId) {
    if (!confirm('确定要删除这个地址吗？')) {
        return;
    }
    
    try {
        // TODO: 实现地址删除API后替换
        // const response = await apiRequest(`/api/addresses/${addressId}`, {
        //     method: 'DELETE'
        // });
        
        showToast('地址删除成功', 'success');
        loadAddresses();
        
        // 刷新"我的资料"中的地址预览
        if (typeof refreshProfileAddressPreview === 'function') {
            refreshProfileAddressPreview();
        }
    } catch (error) {
        console.error('Delete address error:', error);
        alert('删除地址失败: ' + error.message);
    }
}

// 导出函数
if (typeof module !== 'undefined' && module.exports) {
    module.exports = {
        loadAddresses,
        showAddressModal,
        closeAddressModal,
        showAddAddressModal,
        closeAddAddressModal,
        openAddAddressFromProfile,
        preFillAddressFromProfile,
        tryGeolocationForAddAddress,
        handleAddressSubmit,
        editAddress,
        deleteAddress
    };
}

// 暴露函数到全局作用域（供 HTML onclick 事件使用）
// 参考V2.10.18版本：所有需要在HTML中直接调用的函数都应该暴露到window对象
if (typeof window !== 'undefined') {
    window.showAddressModal = showAddressModal;
    window.closeAddressModal = closeAddressModal;
    window.showAddAddressModal = showAddAddressModal;
    window.closeAddAddressModal = closeAddAddressModal;
    window.openAddAddressFromProfile = openAddAddressFromProfile;
    window.preFillAddressFromProfile = preFillAddressFromProfile;
}