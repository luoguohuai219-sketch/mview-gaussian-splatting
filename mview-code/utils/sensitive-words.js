/**
 * 敏感词库（降级方案）
 * 注意：敏感词库需要定期更新，建议从权威渠道获取
 * 参考：国家网信办发布的敏感词清单
 * 
 * 此文件仅作为内容审核的降级方案，主要审核应使用第三方API（如腾讯云内容安全）
 */

// 政治敏感词（示例，实际需要完整清单）
const politicalWords = [
  // 注意：这里仅作为示例，实际使用时需要完整的敏感词清单
  // 建议从权威渠道获取或使用第三方敏感词库
];

// 色情词汇（示例）
const pornWords = [
  // 注意：这里仅作为示例，实际使用时需要完整的敏感词清单
];

// 暴力词汇（示例）
const violenceWords = [
  // 注意：这里仅作为示例，实际使用时需要完整的敏感词清单
];

// 其他违法内容（示例）
const illegalWords = [
  // 注意：这里仅作为示例，实际使用时需要完整的敏感词清单
];

// 合并所有敏感词
const sensitiveWords = [
  ...politicalWords,
  ...pornWords,
  ...violenceWords,
  ...illegalWords
];

module.exports = sensitiveWords;
