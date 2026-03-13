/**
 * 站点配置（key-value），用于首页 AI 创作文案等
 */
const { getPool } = require('./db');

const HOMEPAGE_AI_KEYS = {
  title: 'homepage_ai_title',
  description: 'homepage_ai_description',
  buttonText: 'homepage_ai_button_text'
};

const HOMEPAGE_AI_DEFAULTS = {
  title: 'AI创作',
  description: '上传图片，通过AI生成不同风格和效果的艺术作品',
  buttonText: '开始AI创作'
};

let tableChecked = false;

async function ensureTable() {
  if (tableChecked) return;
  const pool = getPool();
  await pool.execute(`
    CREATE TABLE IF NOT EXISTS site_settings (
      config_key   VARCHAR(64) PRIMARY KEY COMMENT '配置键',
      config_value TEXT COMMENT '配置值',
      updated_at   DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='站点配置'
  `);
  const [rows] = await pool.execute('SELECT 1 FROM site_settings WHERE config_key = ? LIMIT 1', [HOMEPAGE_AI_KEYS.title]);
  if (rows.length === 0) {
    await pool.execute(
      'INSERT INTO site_settings (config_key, config_value) VALUES (?, ?), (?, ?), (?, ?)',
      [HOMEPAGE_AI_KEYS.title, HOMEPAGE_AI_DEFAULTS.title, HOMEPAGE_AI_KEYS.description, HOMEPAGE_AI_DEFAULTS.description, HOMEPAGE_AI_KEYS.buttonText, HOMEPAGE_AI_DEFAULTS.buttonText]
    );
  }
  tableChecked = true;
}

/**
 * 获取单条配置
 * @param {string} key
 * @returns {Promise<string|null>}
 */
async function getSetting(key) {
  const pool = getPool();
  const [rows] = await pool.execute(
    'SELECT config_value FROM site_settings WHERE config_key = ?',
    [key]
  );
  return rows.length > 0 ? (rows[0].config_value || null) : null;
}

/**
 * 设置单条配置
 * @param {string} key
 * @param {string} value
 */
async function setSetting(key, value) {
  const pool = getPool();
  await pool.execute(
    `INSERT INTO site_settings (config_key, config_value) VALUES (?, ?)
     ON DUPLICATE KEY UPDATE config_value = VALUES(config_value)`,
    [key, value == null ? '' : String(value)]
  );
}

/**
 * 获取首页 AI 创作配置（供前端展示）
 * @returns {Promise<{ title: string, description: string, buttonText: string }>}
 */
async function getHomepageAIConfig() {
  await ensureTable();
  const [title, description, buttonText] = await Promise.all([
    getSetting(HOMEPAGE_AI_KEYS.title),
    getSetting(HOMEPAGE_AI_KEYS.description),
    getSetting(HOMEPAGE_AI_KEYS.buttonText)
  ]);
  return {
    title: title != null && title !== '' ? title : HOMEPAGE_AI_DEFAULTS.title,
    description: description != null && description !== '' ? description : HOMEPAGE_AI_DEFAULTS.description,
    buttonText: buttonText != null && buttonText !== '' ? buttonText : HOMEPAGE_AI_DEFAULTS.buttonText
  };
}

/**
 * 设置首页 AI 创作配置（管理后台保存）
 * @param {object} config { title?, description?, buttonText? }
 */
async function setHomepageAIConfig(config) {
  if (!config || typeof config !== 'object') return;
  await ensureTable();
  const tasks = [];
  if (config.title !== undefined) tasks.push(setSetting(HOMEPAGE_AI_KEYS.title, config.title));
  if (config.description !== undefined) tasks.push(setSetting(HOMEPAGE_AI_KEYS.description, config.description));
  if (config.buttonText !== undefined) tasks.push(setSetting(HOMEPAGE_AI_KEYS.buttonText, config.buttonText));
  await Promise.all(tasks);
}

module.exports = {
  getSetting,
  setSetting,
  getHomepageAIConfig,
  setHomepageAIConfig,
  HOMEPAGE_AI_DEFAULTS
};
