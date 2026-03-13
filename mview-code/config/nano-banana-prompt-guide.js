/**
 * Nano Banana 官方提示词指南配置
 * 数据来源：https://nanobanana.io/zh/prompt-guide
 * 可通过 scripts/refresh-prompt-guide.js 从官方页面刷新
 */

module.exports = {
  sourceUrl: 'https://nanobanana.io/zh/prompt-guide',
  sourceName: 'Nano Banana 官方提示词指南',
  lastUpdated: '2026-02-09',

  // 官方完整结构（8 要素，来自 nanobanana.io）
  officialStructure: {
    zh: [
      { key: 'subject', label: '主体', desc: '是谁/是什么（数量、年龄、材质、形状等）' },
      { key: 'action', label: '动作与关系', desc: '正在做什么，以及如何与其他人/物体互动' },
      { key: 'setting', label: '场景', desc: '地点、时间、天气和环境（室内/室外、城市/自然等）' },
      { key: 'style', label: '风格与媒介', desc: '照片/插画/3D/水彩/像素，写实程度，艺术指导方向' },
      { key: 'composition', label: '构图与相机', desc: '特写/中景/广角，角度，镜头（如35mm），景深，主体位置' },
      { key: 'lighting', label: '光影与色彩', desc: '柔光/硬光，逆光，霓虹，冷暖对比，电影调色等' },
      { key: 'quality', label: '质量与细节', desc: '清晰度，纹理，干净的背景' },
      { key: 'negative', label: '约束条件（可选）', desc: '你不想要的内容（如：无文字/无水印/无多余肢体）' }
    ],
    template: '主体 + 动作/关系 + 场景（地点/时间/天气）+ 风格/媒介 + 构图/相机 + 光影/色彩 + 关键细节 + 约束条件（避免什么）'
  },

  // 用于 LLM 的简化 5 要素（便于生成，与官方 8 要素对应）
  // 主体 | 构图(构图+相机) | 动作 | 位置(场景) | 风格(风格+光影+质量)
  getBananaStructureForLLM() {
    return `Banana/Nano Banana 官方推荐结构（来源: ${this.sourceUrl}）:
1. 主体 (Subject): 是谁/是什么，包括数量、年龄、材质、形状、外观、表情、服装、配件
2. 动作与关系 (Action): 正在做什么，与其他人/物体的互动
3. 场景 (Setting): 地点、时间、天气、环境（室内/室外、城市/自然等）
4. 风格与媒介 (Style): 照片/插画/3D/水彩，写实程度，艺术方向
5. 构图与相机 (Composition): 特写/中景/广角，角度，镜头（如35mm），景深，主体位置
6. 光影与色彩 (Lighting): 柔光/硬光，逆光，冷暖对比，电影调色
7. 质量与细节 (Quality): 清晰度，纹理，背景处理
8. 约束条件（可选）: 不想要的内容（无文字、无水印等）

官方模板: ${this.officialStructure.template}`;
  }
};
