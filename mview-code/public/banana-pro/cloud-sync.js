/**
 * BananaPro 云端同步服务（全局）
 */
(function() {
  'use strict';
  async function saveTemplateToCloud(templateData) {
    if (templateData.type !== 'template') {
      console.log('[CloudSync] 不是预设类型，跳过云端保存');
      return null;
    }
    const token = localStorage.getItem('auth_token') || localStorage.getItem('token');
    if (!token) {
      console.log('[CloudSync] 用户未登录，跳过云端保存');
      return null;
    }
    try {
      const cloudData = {
        name: templateData.name || '未命名预设',
        description: templateData.description || '',
        type: 'template',
        category: templateData.category || '',
        tags: templateData.tags || [],
        data: templateData.data || templateData,
        thumbnail_url: templateData.thumbnail_url || null,
        thumbnail_base64: templateData.thumbnail_base64 || null,
        is_public: templateData.is_public || false
      };
      if (templateData.cloudTemplateId) {
        const response = await fetch(`/api/admin/banana-pro/templates/${templateData.cloudTemplateId}`, {
          method: 'PUT',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${token}`
          },
          body: JSON.stringify(cloudData)
        });
        if (response.ok) {
          const result = await response.json();
          console.log('[CloudSync] 预设已更新到云端:', result);
          return result.data || result;
        }
      } else {
        const response = await fetch('/api/admin/banana-pro/templates', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${token}`
          },
          body: JSON.stringify(cloudData)
        });
        if (response.ok) {
          const result = await response.json();
          console.log('[CloudSync] 预设已保存到云端:', result);
          return result.data || result;
        }
      }
      return null;
    } catch (error) {
      console.error('[CloudSync] 保存预设到云端失败:', error);
      return null;
    }
  }
  async function loadTemplatesFromCloud(options = {}) {
    try {
      const params = new URLSearchParams();
      if (options.type) params.append('type', options.type);
      if (options.category) params.append('category', options.category);
      if (options.isSystem !== undefined) params.append('isSystem', options.isSystem);
      if (options.isPublic !== undefined) params.append('isPublic', options.isPublic);
      const token = localStorage.getItem('auth_token') || localStorage.getItem('token');
      const headers = { 'Content-Type': 'application/json' };
      if (token) headers['Authorization'] = `Bearer ${token}`;
      const response = await fetch(`/api/admin/banana-pro/templates?${params.toString()}`, {
        method: 'GET',
        headers: headers
      });
      if (response.ok) {
        const result = await response.json();
        return result.data || result.list || [];
      }
      return [];
    } catch (error) {
      console.error('[CloudSync] 从云端加载预设列表失败:', error);
      return [];
    }
  }
  async function loadTemplateFromCloud(templateId) {
    try {
      const token = localStorage.getItem('auth_token') || localStorage.getItem('token');
      const headers = { 'Content-Type': 'application/json' };
      if (token) headers['Authorization'] = `Bearer ${token}`;
      const response = await fetch(`/api/admin/banana-pro/templates/${templateId}`, {
        method: 'GET',
        headers: headers
      });
      if (response.ok) {
        const result = await response.json();
        return result.data || result;
      }
      return null;
    } catch (error) {
      console.error('[CloudSync] 从云端加载预设失败:', error);
      return null;
    }
  }
  async function loadTemplateByShareCode(shareCode) {
    try {
      const response = await fetch(`/api/admin/banana-pro/templates/share/${shareCode}`, {
        method: 'GET',
        headers: { 'Content-Type': 'application/json' }
      });
      if (response.ok) {
        const result = await response.json();
        return result.data || result;
      }
      return null;
    } catch (error) {
      console.error('[CloudSync] 通过分享码加载预设失败:', error);
      return null;
    }
  }
  window.BananaProCloudSync = {
    saveTemplateToCloud,
    loadTemplatesFromCloud,
    loadTemplateFromCloud,
    loadTemplateByShareCode
  };
  console.log('[CloudSync] 云端同步服务已加载');
})();