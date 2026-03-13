/**
 * 智能体消息敏感词替换配置
 * 发给智能体的消息会先做本地替换，再经 DeepSeek 二次调整，确认无误后发给通义千问等。
 * 试聊始终执行两步过滤；正式聊天需 ENABLE_TWO_STEP_FILTER_FOR_AGENT=true
 *
 * 格式：每项为字符串（替换为 ***）或 { word: string, replacement?: string }
 * 可自行增删，添加后本地会先替换，再交给 DeepSeek 做语义级审核。
 */
const replaceWords = [
  // 示例（可按业务需求取消注释或添加）：
  // '做爱',
  // '约炮',
  // { word: '某词', replacement: '***' },
];

module.exports = replaceWords;
