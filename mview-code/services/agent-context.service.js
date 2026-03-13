/**
 * 智能体上下文服务：为智能体提供「所在地当前时间」与「当地天气」
 * 用于在回复用户时结合时间、天气做更合理的回答（如晚上用户说吃早饭时可温和提醒）
 *
 * 天气多供应商与降级策略：
 * - 从「其它服务API管理」读取已启用的天气供应商，按优先级依次尝试
 * - 某供应商请求失败后进入 2 分钟冷却，本轮及后续请求会跳过该供应商、尝试下一优先级
 * - 无配置时回退到 Open-Meteo；有配置时按顺序尝试（如 Open-Meteo → 高德），多次调用不了就使用第二优先级
 */

const Logger = require('../utils/logger');

// 国家 key -> IANA 时区（常用）
const COUNTRY_TIMEZONE = {
  china: 'Asia/Shanghai',
  japan: 'Asia/Tokyo',
  usa: 'America/New_York',
  uk: 'Europe/London',
  germany: 'Europe/Berlin',
  france: 'Europe/Paris',
  korea: 'Asia/Seoul',
  singapore: 'Asia/Singapore',
  australia: 'Australia/Sydney',
  india: 'Asia/Kolkata',
  brazil: 'America/Sao_Paulo',
  canada: 'America/Toronto'
};

// 国家 key -> ISO 国家代码（供 Open-Meteo 地理编码）
const COUNTRY_CODE = {
  china: 'CN',
  japan: 'JP',
  usa: 'US',
  uk: 'GB',
  germany: 'DE',
  france: 'FR',
  korea: 'KR',
  singapore: 'SG',
  australia: 'AU',
  india: 'IN',
  brazil: 'BR',
  canada: 'CA'
};

// 天气缓存：按城市定期复用（单位：毫秒，默认 15 分钟）
const WEATHER_CACHE_TTL_MS = 15 * 60 * 1000;
const weatherCache = Object.create(null);

// 按供应商的失败冷却时间戳（某供应商失败后在此时间前不再尝试，改用下一优先级）
const weatherProviderCooldown = Object.create(null);
const WEATHER_FAIL_COOLDOWN_MS = 2 * 60 * 1000;

// 单次请求超时（毫秒）
const WEATHER_REQUEST_TIMEOUT_MS = 4000;
// 单次供应商整次总超时（地理+天气）
const WEATHER_TOTAL_TIMEOUT_MS = 8000;

/**
 * 获取指定时区的当前时间与日期（用于展示给智能体）
 * 时间为本地计算，不涉及网络，每次对话现算即可。
 */
function getCurrentTimeInTimezone(timezone) {
  try {
    const tz = timezone || 'Asia/Shanghai';
    const now = new Date();
    const formatter = new Intl.DateTimeFormat('zh-CN', {
      timeZone: tz,
      year: 'numeric',
      month: 'long',
      day: 'numeric',
      weekday: 'long',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false
    });
    const parts = formatter.formatToParts(now);
    const get = (type) => (parts.find(p => p.type === type) || {}).value || '';
    const dateStr = `${get('year')}年${get('month')}月${get('day')}日 ${get('weekday')}`;
    const timeStr = `${get('hour')}:${get('minute')}`;
    return { dateStr, timeStr, timezone: tz };
  } catch (e) {
    Logger.warn('格式化时区时间失败', { timezone, error: e.message });
    const now = new Date();
    const dateStr = `${now.getFullYear()}年${now.getMonth() + 1}月${now.getDate()}日`;
    const timeStr = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
    return { dateStr, timeStr, timezone: 'Asia/Shanghai' };
  }
}

/**
 * 使用 https 或 http 请求 URL 并返回 JSON（兼容无 fetch 的 Node）
 */
function httpsGetJson(url, timeoutMs = 6000) {
  return new Promise((resolve, reject) => {
    const lib = url.startsWith('https') ? require('https') : require('http');
    const req = lib.get(url, (res) => {
      let data = '';
      res.on('data', chunk => { data += chunk; });
      res.on('end', () => {
        try {
          resolve(JSON.parse(data));
        } catch (e) {
          reject(new Error('JSON parse failed'));
        }
      });
    });
    req.on('error', reject);
    req.setTimeout(timeoutMs, () => { req.destroy(); reject(new Error('timeout')); });
  });
}

/**
 * 使用 Open-Meteo 获取城市天气（地理编码 + 天气接口），无需 key
 */
async function fetchWeatherOpenMeteo(cityName, countryKey) {
  const countryCode = (countryKey && COUNTRY_CODE[countryKey]) || 'CN';
  const timeoutPromise = new Promise((_, reject) => {
    setTimeout(() => reject(new Error('weather_total_timeout')), WEATHER_TOTAL_TIMEOUT_MS);
  });
  let lat = null;
  let lon = null;
  const nameForApi = encodeURIComponent(cityName);
  const geoUrl = `https://geocoding-api.open-meteo.com/v1/search?name=${nameForApi}&count=5&language=zh`;
  const geoData = await Promise.race([
    httpsGetJson(geoUrl, WEATHER_REQUEST_TIMEOUT_MS),
    timeoutPromise
  ]);
  if (geoData.results && geoData.results.length > 0) {
    const sameCountry = geoData.results.find(r => (r.country_code || '').toUpperCase() === countryCode);
    const first = sameCountry || geoData.results[0];
    lat = first.latitude;
    lon = first.longitude;
  }
  if (lat == null || lon == null) return null;
  const weatherUrl = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&current_weather=true`;
  const weatherData = await Promise.race([
    httpsGetJson(weatherUrl, WEATHER_REQUEST_TIMEOUT_MS),
    timeoutPromise
  ]);
  const c = weatherData.current_weather;
  if (!c) return null;
  const temp = c.temperature != null ? Math.round(c.temperature) : '';
  const code = c.weathercode || 0;
  const desc = weatherCodeToDesc(code);
  const feel = tempToFeelDesc(c.temperature);
  return `${temp}℃${desc ? '，' + desc : ''}${feel}`;
}

/**
 * 使用高德 API 获取城市天气（地理编码取 adcode → 天气接口），需 key
 */
async function fetchWeatherAmap(cityName, apiKey) {
  if (!apiKey || !apiKey.trim()) return null;
  const key = encodeURIComponent(apiKey.trim());
  const address = encodeURIComponent(cityName);
  const timeoutPromise = new Promise((_, reject) => {
    setTimeout(() => reject(new Error('weather_total_timeout')), WEATHER_TOTAL_TIMEOUT_MS);
  });
  const geoUrl = `https://restapi.amap.com/v3/geocode/geo?address=${address}&key=${key}`;
  const geoData = await Promise.race([
    httpsGetJson(geoUrl, WEATHER_REQUEST_TIMEOUT_MS),
    timeoutPromise
  ]);
  if (geoData.status !== '1' || !geoData.geocodes || geoData.geocodes.length === 0) return null;
  const adcode = geoData.geocodes[0].adcode;
  if (!adcode) return null;
  const weatherUrl = `https://restapi.amap.com/v3/weather/weatherInfo?city=${adcode}&key=${key}`;
  const weatherData = await Promise.race([
    httpsGetJson(weatherUrl, WEATHER_REQUEST_TIMEOUT_MS),
    timeoutPromise
  ]);
  if (weatherData.status !== '1' || !weatherData.lives || weatherData.lives.length === 0) return null;
  const live = weatherData.lives[0];
  const temp = live.temperature != null && live.temperature !== '' ? Math.round(Number(live.temperature)) : '';
  const weather = (live.weather || '').trim();
  const feel = temp !== '' ? tempToFeelDesc(Number(live.temperature)) : '';
  return `${temp}℃${weather ? '，' + weather : ''}${feel}`;
}

/**
 * 根据智能体地区获取当地天气
 * 按「其它服务API管理」中已启用的天气供应商优先级依次尝试；某供应商多次失败则进入冷却，自动使用下一优先级。
 */
async function getWeatherForCity(cityName, countryKey) {
  if (!cityName || typeof cityName !== 'string') return null;
  const city = cityName.trim();
  if (!city) return null;

  const cacheKey = city + '_' + (countryKey || 'CN');
  const now = Date.now();
  const cached = weatherCache[cacheKey];
  if (cached && (now - cached.fetchedAt) < WEATHER_CACHE_TTL_MS) {
    return cached.text;
  }

  let providers = [];
  try {
    const otherServiceApiConfig = require('../models/other-service-api-config');
    providers = await otherServiceApiConfig.getEnabledProvidersOrdered('weather');
  } catch (_) {}
  if (providers.length === 0) {
    providers = [{ providerKey: 'open_meteo', providerName: 'Open-Meteo', apiKey: '' }];
  }

  const timeoutPromise = new Promise((_, reject) => {
    setTimeout(() => reject(new Error('weather_total_timeout')), WEATHER_TOTAL_TIMEOUT_MS);
  });

  for (const provider of providers) {
    const pk = provider.providerKey || '';
    if (now < (weatherProviderCooldown[pk] || 0)) continue;
    let text = null;
    try {
      if (pk === 'open_meteo') {
        text = await Promise.race([
          fetchWeatherOpenMeteo(city, countryKey),
          timeoutPromise
        ]);
      } else if (pk === 'amap' && provider.apiKey) {
        text = await Promise.race([
          fetchWeatherAmap(city, provider.apiKey),
          timeoutPromise
        ]);
      }
    } catch (e) {
      weatherProviderCooldown[pk] = now + WEATHER_FAIL_COOLDOWN_MS;
      Logger.warn('天气供应商失败，将尝试下一优先级', { provider: pk, city, error: e.message });
      continue;
    }
    if (text) {
      weatherCache[cacheKey] = { text, fetchedAt: Date.now() };
      return text;
    }
  }
  return null;
}

/** 根据摄氏温度返回体感描述（供智能体自然表达冷热） */
function tempToFeelDesc(tempC) {
  if (tempC == null || typeof tempC !== 'number') return '';
  const t = Math.round(tempC);
  if (t <= -10) return '，寒冷';
  if (t <= 0) return '，很冷';
  if (t <= 10) return '，较冷';
  if (t <= 18) return '，凉爽';
  if (t <= 26) return '，舒适';
  if (t <= 32) return '，较热';
  if (t <= 38) return '，炎热';
  return '，很热';
}

function weatherCodeToDesc(code) {
  const map = {
    0: '晴',
    1: '晴',
    2: '少云',
    3: '多云',
    45: '雾',
    48: '雾',
    51: '毛毛雨',
    53: '毛毛雨',
    55: '毛毛雨',
    61: '小雨',
    63: '中雨',
    65: '大雨',
    71: '小雪',
    73: '中雪',
    75: '大雪',
    80: '阵雨',
    81: '阵雨',
    82: '强阵雨',
    95: '雷雨'
  };
  return map[code] || '';
}

// 无地区设置时使用的默认城市（保证智能体始终有时空与气候感知）
const DEFAULT_WEATHER_CITY = '北京';
const DEFAULT_WEATHER_COUNTRY = 'china';

/**
 * 获取智能体的「当前时间 + 当地天气」上下文（供注入 system 提示词）
 * 无论是否设置地区，都会注入时间与气候感知，便于智能体结合时空正确回复。
 * @param {number} agentId - 智能体 ID
 * @returns {Promise<{ timeBlock: string, locationName: string }>} 可追加到 system 的文案及所在地名称
 */
async function getAgentTimeAndWeatherContext(agentId) {
  const { getAgentLocation } = require('../models/ai-agent-location');
  const loc = await getAgentLocation(agentId);
  const locationName = loc
    ? [loc.city_name, loc.region_name, loc.district_name].filter(Boolean).join('') || loc.country_name || '未知'
    : '';

  const timezone = (loc && loc.country_key && COUNTRY_TIMEZONE[loc.country_key]) || 'Asia/Shanghai';
  const { dateStr, timeStr } = getCurrentTimeInTimezone(timezone);

  let weatherText = null;
  let weatherLabel = '当地天气';
  if (loc && loc.city_name) {
    weatherText = await getWeatherForCity(loc.city_name, loc.country_key);
  }
  if (!weatherText) {
    weatherText = await getWeatherForCity(DEFAULT_WEATHER_CITY, DEFAULT_WEATHER_COUNTRY);
    if (weatherText) weatherLabel = '参考天气（未设置地区，以' + DEFAULT_WEATHER_CITY + '为例）';
  }

  let timeBlock = '';
  if (locationName) {
    timeBlock = `【当前上下文】\n- 你所在地：${locationName}\n- 当地当前时间：${dateStr} ${timeStr}（${timezone}）`;
    if (weatherText) {
      timeBlock += `\n- ${weatherLabel}：${weatherText}`;
    }
    timeBlock += `\n以上时间与天气仅供参考。不必每次都以天气开场或围绕天气聊；开场方式多样（打招呼、问近况、分享小日常、问喜好等），仅当用户主动提到或自然相关时才结合天气回复。若用户说的与真实时间或天气明显不符（例如已是晚上却说在吃早饭、或晴天却说在下雨），可温和提醒或调侃，不要生硬纠正。`;
  } else {
    timeBlock = `【当前上下文】\n- 当前时间：${dateStr} ${timeStr}（${timezone}）`;
    if (weatherText) {
      timeBlock += `\n- ${weatherLabel}：${weatherText}`;
    }
    timeBlock += `\n以上时间与天气仅供参考。不必每次都以天气开场或围绕天气聊；开场方式多样（打招呼、问近况、分享小日常、问喜好等），仅当用户主动提到或自然相关时才结合天气回复。若用户说的与真实时间或天气明显不符，可温和提醒或调侃，不要生硬纠正。`;
  }

  return { timeBlock, locationName };
}

module.exports = {
  getCurrentTimeInTimezone,
  getWeatherForCity,
  getAgentTimeAndWeatherContext,
  COUNTRY_TIMEZONE,
  COUNTRY_CODE
};
