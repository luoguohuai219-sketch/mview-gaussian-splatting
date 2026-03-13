-- 初始化BananaPro系统预设数据
-- 这些预设对所有用户可见

USE 3d_album;

-- 确保表存在（如果还没有执行add_banana_pro_templates_table.sql）
-- 这里只插入数据，不创建表

-- 示例系统预设1：人物肖像场景
INSERT INTO banana_pro_templates (
  name, description, type, category, tags, data,
  is_system, is_public, share_enabled, share_code,
  usage_count, like_count, view_count
) VALUES (
  '人物肖像基础场景',
  '用于生成人物肖像的基础场景模板，包含常用参数设置',
  'scene',
  '人物',
  JSON_ARRAY('人物', '肖像', '基础'),
  JSON_OBJECT(
    'promptTemplate', 'a portrait of a person, high quality, detailed',
    'negativePrompt', 'blurry, low quality, distorted',
    'aspectRatio', 'auto',
    'resolution', '1K',
    'outputFormat', 'jpg',
    'steps', '30',
    'guidanceScale', '7.5',
    'generationNodes', JSON_ARRAY(),
    'uploadedImages', JSON_ARRAY(),
    'uploadedImagesData', JSON_ARRAY()
  ),
  1, -- is_system
  1, -- is_public
  1, -- share_enabled
  'SYS001', -- share_code
  0, -- usage_count
  0, -- like_count
  0  -- view_count
) ON DUPLICATE KEY UPDATE name = VALUES(name);

-- 示例系统预设2：风景场景
INSERT INTO banana_pro_templates (
  name, description, type, category, tags, data,
  is_system, is_public, share_enabled, share_code,
  usage_count, like_count, view_count
) VALUES (
  '风景场景模板',
  '用于生成风景图片的场景模板，适合自然风光',
  'scene',
  '风景',
  JSON_ARRAY('风景', '自然', '风光'),
  JSON_OBJECT(
    'promptTemplate', 'a beautiful landscape, nature, scenic view, high quality',
    'negativePrompt', 'people, buildings, low quality',
    'aspectRatio', '16:9',
    'resolution', '2K',
    'outputFormat', 'jpg',
    'steps', '40',
    'guidanceScale', '8.0',
    'generationNodes', JSON_ARRAY(),
    'uploadedImages', JSON_ARRAY(),
    'uploadedImagesData', JSON_ARRAY()
  ),
  1, -- is_system
  1, -- is_public
  1, -- share_enabled
  'SYS002', -- share_code
  0, -- usage_count
  0, -- like_count
  0  -- view_count
) ON DUPLICATE KEY UPDATE name = VALUES(name);

-- 示例系统预设3：产品展示场景
INSERT INTO banana_pro_templates (
  name, description, type, category, tags, data,
  is_system, is_public, share_enabled, share_code,
  usage_count, like_count, view_count
) VALUES (
  '产品展示场景',
  '用于产品图片生成的场景模板，适合电商和产品展示',
  'scene',
  '产品',
  JSON_ARRAY('产品', '电商', '展示'),
  JSON_OBJECT(
    'promptTemplate', 'product photography, white background, professional lighting, high quality',
    'negativePrompt', 'cluttered background, poor lighting, low quality',
    'aspectRatio', '1:1',
    'resolution', '1K',
    'outputFormat', 'jpg',
    'steps', '35',
    'guidanceScale', '7.0',
    'generationNodes', JSON_ARRAY(),
    'uploadedImages', JSON_ARRAY(),
    'uploadedImagesData', JSON_ARRAY()
  ),
  1, -- is_system
  1, -- is_public
  1, -- share_enabled
  'SYS003', -- share_code
  0, -- usage_count
  0, -- like_count
  0  -- view_count
) ON DUPLICATE KEY UPDATE name = VALUES(name);

-- 验证插入结果
SELECT 
  id,
  name,
  type,
  category,
  is_system,
  is_public,
  share_code,
  created_at
FROM banana_pro_templates 
WHERE is_system = 1
ORDER BY created_at DESC;
