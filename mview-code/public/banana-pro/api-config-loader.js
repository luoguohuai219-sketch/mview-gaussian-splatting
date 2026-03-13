/**
 * BananaPro API 配置加载器
 * 在 BananaPro 应用加载前从后端获取 API 配置
 */

(function() {
  'use strict';
  const defaultConfig = {
    configKey: 'grsai',
    apiKeys: [],
    baseUrls: ['https://grsaiapi.com'],
    enabled: true
  };
  async function loadApiConfig() {
    try {
      const response = await fetch('/api/admin/banana-pro/config/grsai');
      if (!response.ok) {
        console.warn('[API Config Loader] 无法从后端加载配置，使用默认配置');
        return defaultConfig;
      }
      const data = await response.json();
      if (data.success && data.config) {
        const config = data.config;
        return {
          configKey: config.configKey || config.config_key || 'grsai',
          apiKey: config.apiKey || (config.api_keys && config.api_keys[0]) || null,
          apiKeys: config.apiKeys || config.api_keys || [],
          baseUrl: config.baseUrl || (config.base_urls && config.base_urls[0]) || null,
          baseUrls: config.baseUrls || config.base_urls || ['https://grsaiapi.com'],
          enabled: config.enabled !== false
        };
      }
      return defaultConfig;
    } catch (error) {
      console.error('[API Config Loader] 加载配置时出错:', error);
      return defaultConfig;
    }
  }
  loadApiConfig().then(config => {
    window.__BANANA_PRO_API_CONFIG__ = config;
    console.log('[API Config Loader] API配置已加载:', config);
    window.dispatchEvent(new CustomEvent('banana-pro-api-config-loaded', { detail: config }));
  }).catch(error => {
    console.error('[API Config Loader] 配置加载失败:', error);
    window.__BANANA_PRO_API_CONFIG__ = defaultConfig;
  });
})();