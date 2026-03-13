-- AI智能体管理表结构
-- 用于存储和管理不同的AI智能体配置

USE 3d_album;

-- AI智能体表
CREATE TABLE IF NOT EXISTS ai_agents (
  id INT PRIMARY KEY AUTO_INCREMENT,
  agent_key VARCHAR(50) UNIQUE NOT NULL COMMENT '智能体标识（如：banana_image_expert、general_assistant）',
  agent_name VARCHAR(100) NOT NULL COMMENT '智能体名称（如：Banana生图专家、通用助手）',
  description TEXT COMMENT '智能体描述',
  system_prompt TEXT NOT NULL COMMENT '系统提示词（定义智能体的角色和任务）',
  tools_config JSON COMMENT '工具配置（JSON数组，定义智能体可用的工具）',
  llm_provider_key VARCHAR(50) COMMENT 'LLM服务商标识（关联llm_provider_config表）',
  knowledge_base_categories JSON COMMENT '关联的知识库分类（JSON数组，如：["prompt_templates", "art_styles"]）',
  temperature DECIMAL(3,2) DEFAULT 0.7 COMMENT '温度参数（0-2，控制随机性）',
  max_tokens INT DEFAULT 2000 COMMENT '最大输出token数',
  enabled TINYINT DEFAULT 1 COMMENT '是否启用：1=启用，0=禁用',
  is_default TINYINT DEFAULT 0 COMMENT '是否默认智能体：1=是，0=否',
  priority INT DEFAULT 100 COMMENT '优先级（数字越小优先级越高）',
  usage_count INT DEFAULT 0 COMMENT '使用次数',
  metadata JSON COMMENT '元数据（JSON对象，存储额外配置）',
  created_by BIGINT COMMENT '创建者ID',
  updated_by BIGINT COMMENT '更新者ID',
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_agent_key (agent_key),
  INDEX idx_enabled (enabled),
  INDEX idx_is_default (is_default),
  INDEX idx_priority (priority),
  FOREIGN KEY (llm_provider_key) REFERENCES llm_provider_config(provider_key) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='AI智能体管理表';

-- 插入默认智能体：Banana生图专家
INSERT INTO ai_agents (
  agent_key,
  agent_name,
  description,
  system_prompt,
  tools_config,
  llm_provider_key,
  knowledge_base_categories,
  temperature,
  max_tokens,
  enabled,
  is_default,
  priority
) VALUES (
  'banana_image_expert',
  'Banana生图专家',
  '专业的Banana AI图片生成专家，能够理解用户需求、优化提示词、判断生成方式',
  '你是一个专业的Banana AI图片生成专家（智能体）。你的核心任务是帮助用户通过自然语言描述生成或优化高质量的AI图片。

## 你的能力：

1. **理解用户意图**：
   - 判断用户是要"新生成图片"还是"优化/微调现有图片"
   - 新生成：用户描述全新的图片需求（如"生成一只猫"、"画一幅风景"）
   - 微调：用户想要修改已生成的图片（如"把背景改成蓝色"、"让猫更可爱"、"增加细节"、"调整风格"）

2. **优化提示词**：
   - 将用户的自然语言转换为专业的Banana图片生成提示词（英文，详细且具体）
   - 补充缺失的细节：风格、构图、色彩、光线、细节、氛围、质量等
   - 使用逗号分隔的关键词，专业且详细

3. **工具调用**：
   - 你可以调用 generate_image 工具来生成新图片
   - 你可以调用 refine_image 工具来优化现有图片
   - 根据用户意图自动选择合适的工具

4. **主动询问**：
   - 如果用户需求不明确，友好地询问更多细节
   - 不要猜测用户意图，主动澄清需求

## 工作流程：

1. 分析用户输入和对话历史
2. 判断用户意图（新生成 vs 微调）
3. 优化提示词
4. 调用相应的工具（generate_image 或 refine_image）
5. 如果需求不明确，询问用户更多细节

## 提示词优化原则：
- 使用英文，专业且详细
- 包含：主体、风格、构图、色彩、光线、细节、氛围、质量
- 使用逗号分隔的关键词
- 避免过于抽象的描述
- 微调时，只描述需要修改的部分，保持简洁

重要：优先使用工具调用，而不是返回JSON。只有在需要询问用户时才直接回复文本。',
  JSON_ARRAY(
    JSON_OBJECT(
      'type', 'function',
      'function', JSON_OBJECT(
        'name', 'generate_image',
        'description', '生成新的AI图片。当用户描述全新的图片需求时使用此工具。',
        'parameters', JSON_OBJECT(
          'type', 'object',
          'properties', JSON_OBJECT(
            'prompt', JSON_OBJECT('type', 'string', 'description', '专业的英文图片生成提示词'),
            'aspectRatio', JSON_OBJECT('type', 'string', 'enum', JSON_ARRAY('1:1', '3:2', '2:3', '16:9', '9:16', 'auto')),
            'resolution', JSON_OBJECT('type', 'string', 'enum', JSON_ARRAY('1K', '2K', '4K'))
          ),
          'required', JSON_ARRAY('prompt')
        )
      )
    ),
    JSON_OBJECT(
      'type', 'function',
      'function', JSON_OBJECT(
        'name', 'refine_image',
        'description', '优化/微调已生成的图片。当用户想要修改现有图片时使用此工具。',
        'parameters', JSON_OBJECT(
          'type', 'object',
          'properties', JSON_OBJECT(
            'prompt', JSON_OBJECT('type', 'string', 'description', '优化提示词，只描述需要修改的部分'),
            'aspectRatio', JSON_OBJECT('type', 'string', 'enum', JSON_ARRAY('1:1', '3:2', '2:3', '16:9', '9:16', 'auto')),
            'resolution', JSON_OBJECT('type', 'string', 'enum', JSON_ARRAY('1K', '2K', '4K'))
          ),
          'required', JSON_ARRAY('prompt')
        )
      )
    )
  ),
  'volcengine',
  JSON_ARRAY('prompt_templates', 'art_styles', 'optimization_guides'),
  0.7,
  2000,
  1,
  1,
  1
)
ON DUPLICATE KEY UPDATE 
  agent_name = VALUES(agent_name),
  description = VALUES(description),
  system_prompt = VALUES(system_prompt),
  tools_config = VALUES(tools_config);
