// 消息相关路由
const express = require('express');
const path = require('path');
const fs = require('fs');
const router = express.Router();
const { requireAuth } = require('../middleware/auth');
const { createError, ERROR_CODES } = require('../utils/error-handler');
const Logger = require('../utils/logger');
const { findFriendship, listFriendsByUser } = require('../models/friend');
const { listAgentFriendsByUser } = require('../models/agent-friend');
const { getAssetById } = require('../models/asset');
const storageService = require('../services/storage.service');
const minioService = require('../services/minio.service');
const { getAgentById } = require('../models/ai-agents');
const { getAgentIdFromUserId, getAgentIdFromPhone } = require('../models/agent-user');
const { sendMessage, sendGroupMessage, getChatHistory, getGroupChatHistory, markMessagesAsRead, getUnreadMessageCount, getUnreadCount, getRecentChats, getLastGroupMessages, deleteMessage, getMessageById, getGroupMessageById, clearChatHistory, clearGroupChatHistory } = require('../models/message');
const { getGroupById, getGroupMemberIds, listGroupsByUser, getGroupMemberAvatarUrls } = require('../models/friend-group');
const { isSystemServiceUser, ensureSystemServiceUser } = require('../models/user');
const { moderateTextOnly } = require('../middleware/content-moderation');
const { preprocessAgentMessageContent } = require('../middleware/agent-message-preprocess');
const { checkMinorRestrictions, recordUsage } = require('../middleware/minor-protection');

/**
 * 将用户发送的资产图片转为 base64 的 data URL，供智能体 LLM 视觉使用
 * @param {Number} assetId - 资产 ID
 * @param {Number} userId - 消息发送者（资产须属于该用户）
 * @returns {Promise<string|null>} data:image/xxx;base64,... 或 null
 */
async function getAssetImageAsDataUrl(assetId, userId) {
  if (!assetId || !userId) return null;
  try {
    const asset = await getAssetById(assetId);
    if (!asset || Number(asset.userId) !== Number(userId)) return null;
    const ossKey = asset.ossKey || asset.oss_key || null;
    let thumbnailUrl = asset.thumbnailUrl || null;
    const assetName = (asset.name || '').toLowerCase();
    const assetType = asset.type || '';
    const isImageAsset = /\.(jpg|jpeg|png|gif|webp|bmp)$/i.test(assetName) || /^image\//i.test(assetType);
    if (!thumbnailUrl && isImageAsset && ossKey) thumbnailUrl = ossKey;
    if (!thumbnailUrl) return null;
    if (thumbnailUrl.startsWith('http')) return null; // 外部 URL 不转 base64

    let buffer;
    let mimeType = 'image/jpeg';
    if (storageService.isMinioEnabled()) {
      const stream = await minioService.getStream(thumbnailUrl);
      const chunks = [];
      for await (const chunk of stream) chunks.push(chunk);
      buffer = Buffer.concat(chunks);
      try {
        const stat = await minioService.statObject(thumbnailUrl);
        if (stat && stat.metaData && stat.metaData['content-type']) mimeType = stat.metaData['content-type'];
      } catch (_) {}
    } else {
      const filePath = path.join(__dirname, '..', thumbnailUrl.replace(/^\//, ''));
      if (!fs.existsSync(filePath)) {
        if (isImageAsset && ossKey) {
          const mainPath = path.join(__dirname, '..', (ossKey.startsWith('/') ? ossKey.slice(1) : ossKey));
          if (fs.existsSync(mainPath)) {
            buffer = fs.readFileSync(mainPath);
            const ext = path.extname(asset.name || '').toLowerCase();
            if (ext === '.png') mimeType = 'image/png';
            else if (ext === '.webp') mimeType = 'image/webp';
            else if (ext === '.gif') mimeType = 'image/gif';
          }
        }
      } else {
        buffer = fs.readFileSync(filePath);
        const ext = path.extname(thumbnailUrl).toLowerCase();
        if (ext === '.png') mimeType = 'image/png';
        else if (ext === '.webp') mimeType = 'image/webp';
        else if (ext === '.gif') mimeType = 'image/gif';
      }
      if (!buffer) return null;
    }
    if (!buffer || buffer.length === 0) return null;
    return `data:${mimeType};base64,${buffer.toString('base64')}`;
  } catch (err) {
    Logger.warn('getAssetImageAsDataUrl failed', { assetId, userId, error: err.message });
    return null;
  }
}

// 发送消息
router.post('/', requireAuth, checkMinorRestrictions, preprocessAgentMessageContent, moderateTextOnly, recordUsage, async (req, res) => {
  let userId, receiverId;
  try {
    userId = req.user?.id;
    if (userId === undefined || userId === null) {
      return res.status(401).json(createError(ERROR_CODES.UNAUTHORIZED, '用户未登录'));
    }

    const { receiverId: receiverIdParam, content, messageType = 1, assetId = null, shareId = null, feedbackType = null, deviceInfo = null } = req.body;
    receiverId = Number(receiverIdParam);

    // 🔧 允许 receiverId 为 0（系统客服助手）和负数（智能体虚拟用户），所以不能使用 !receiverId 或 receiverId < 0 判断
    if (isNaN(receiverId)) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '接收者ID无效'));
    }

    if (!content || !content.trim()) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '消息内容不能为空'));
    }

    if (content.length > 1000) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '消息内容不能超过1000字'));
    }

    // 🔧 特殊处理：允许向系统客服助手发送消息（无需好友关系）
    const isToService = isSystemServiceUser(receiverId);
    const { isAgentUser } = require('../models/agent-user');
    const isToAgent = isAgentUser(receiverId);
    
    // 如果不是发给系统客服或智能体，则验证好友关系
    if (!isToService && !isToAgent) {
      const friendship = await findFriendship(userId, receiverId, false, false);
      if (!friendship || friendship.status !== 1) {
        return res.status(403).json(createError(ERROR_CODES.FORBIDDEN, '只能给好友发送消息'));
      }
    } else if (isToAgent) {
      // 智能体虚拟用户：验证好友关系（智能体只需要单向关系）
      const friendship = await findFriendship(userId, receiverId, false, false);
      if (!friendship || friendship.status !== 1) {
        return res.status(403).json(createError(ERROR_CODES.FORBIDDEN, '只能给好友发送消息'));
      }
      
      // 检查智能体是否设置了指定聊天人
      const { getAgentIdFromUserId } = require('../models/agent-user');
      const agentId = getAgentIdFromUserId(receiverId);
      if (agentId) {
        const { getAgentById } = require('../models/ai-agents');
        const agent = await getAgentById(agentId);
        if (agent && agent.enabled) {
          // 检查是否有指定聊天人限制
          const { getPool } = require('../models/db');
          const pool = getPool();
          const [chatUsers] = await pool.execute(
            'SELECT COUNT(*) as count FROM ai_agent_chat_users WHERE agent_id = ? AND status = 1',
            [agentId]
          );
          
          // 如果有指定聊天人，检查当前用户是否在列表中
          if (chatUsers[0].count > 0) {
            const [userAllowed] = await pool.execute(
              'SELECT COUNT(*) as count FROM ai_agent_chat_users WHERE agent_id = ? AND user_id = ? AND status = 1',
              [agentId, userId]
            );
            
            if (userAllowed[0].count === 0) {
              return res.status(403).json(createError(ERROR_CODES.FORBIDDEN, '该智能体仅限指定用户使用'));
            }
          }
        }
      }
    } else {
      // 确保系统客服用户存在
      await ensureSystemServiceUser();
      
      // 🔧 如果是反馈消息，验证反馈类型
      if (feedbackType && !['bug', 'feature', 'question', 'other'].includes(feedbackType)) {
        return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '反馈类型无效，必须是：bug, feature, question, other'));
      }
    }

    // 如果分享资产，验证资产所有权
    if (assetId) {
      const asset = await getAssetById(assetId);
      if (!asset || asset.userId !== userId) {
        return res.status(403).json(createError(ERROR_CODES.FORBIDDEN, '只能分享自己的资产'));
      }
    }

    // 🔒 严格隔离：私聊消息必须明确 groupId 为 null
    // 🔧 如果是反馈消息，传递反馈类型和设备信息
    const messageId = await sendMessage(userId, receiverId, content.trim(), messageType, null, assetId, shareId, null, feedbackType, deviceInfo);

    Logger.operation('MESSAGE_SEND', userId, { receiverId, messageId, messageType, assetId });

    // WebSocket 实时推送：向接收方推送新消息（接收方在线时无需轮询即可收到）
    try {
      const io = req.app.get('io');
      if (io && receiverId !== 0) {
        const messageRow = await getMessageById(messageId);
        if (messageRow) {
          io.to(`user:${receiverId}`).emit('new_message', {
            type: 'private',
            peerId: userId,
            message: messageRow
          });
        }
      }
    } catch (pushErr) {
      Logger.warn('WebSocket push failed (private)', { receiverId, messageId, error: pushErr.message });
    }

    // 🔧 智能体自动回复：如果接收者是智能体，异步触发智能体回复
    if (isToAgent) {
      // 异步处理智能体回复，不阻塞用户消息发送响应
      setImmediate(async () => {
        try {
          const { getAgentIdFromUserId } = require('../models/agent-user');
          const { getAgentById } = require('../models/ai-agents');
          const { getChatHistory } = require('../models/message');
          const { getAllEnabledLLMProviders } = require('../models/llm-config');
          
          Logger.info('开始处理智能体自动回复', { receiverId, userId, messageId });
          
          const agentId = getAgentIdFromUserId(receiverId);
          if (!agentId) {
            Logger.warn('无法获取智能体ID', { receiverId });
            return;
          }
          
          Logger.info('智能体ID已获取', { agentId, receiverId });

          const agent = await getAgentById(agentId);
          if (!agent) {
            Logger.warn('智能体不存在', { agentId });
            return;
          }
          if (!agent.enabled) {
            Logger.warn('智能体未启用', { agentId, agentName: agent.agent_name });
            return;
          }
          
          Logger.info('智能体配置已加载', { agentId, agentName: agent.agent_name, hasPrompt: !!agent.system_prompt });

          // 获取用户-智能体长期记忆（语义检索：L0 核心必注 + L1 语义 top-8）
          let systemContent = agent.system_prompt || '';
          try {
            const { getRelevantMemories, formatMemoriesForPrompt } = require('../models/agent-user-memories');
            const memories = await getRelevantMemories(userId, agentId, content);
            const memoriesText = formatMemoriesForPrompt(memories);
            if (memoriesText) {
              systemContent += (systemContent ? '\n\n---\n' : '') + memoriesText;
            }
          } catch (memErr) {
            Logger.warn('加载用户记忆失败，忽略', { userId, agentId, error: memErr?.message });
          }

          // 注入基础人设类型 + 性格描述（6 种基型 + 小变化，与编辑页一致）
          const { getPersonalityGuardFragment } = require('../services/agent-prompt-builder');
          const personalityFragment = getPersonalityGuardFragment(agent);
          if (personalityFragment) {
            systemContent += (systemContent ? '\n\n' : '') + personalityFragment;
          }

          // 注入智能体所在地当前时间与天气，便于结合时间/天气正确回复（如晚上用户说吃早饭时可温和提醒）
          try {
            const { getAgentTimeAndWeatherContext } = require('../services/agent-context.service');
            const { timeBlock } = await getAgentTimeAndWeatherContext(agentId);
            if (timeBlock) {
              systemContent += (systemContent ? '\n\n' : '') + timeBlock;
            }
          } catch (ctxErr) {
            Logger.warn('注入智能体时间/天气上下文失败，忽略', { agentId, error: ctxErr?.message });
          }

          // 礼物消息：由系统明确告诉大模型「对方送了你什么礼物」，让 LLM 根据角色性格针对性回复
          const giftMatch = content.trim().match(/^送你一个【(.+)】\s*$/);
          if (giftMatch) {
            const giftName = giftMatch[1].trim();
            systemContent += (systemContent ? '\n\n' : '') +
              '[系统] 对方送了你一个礼物：「' + giftName + '」。请根据你的人设与性格，针对这份礼物回复一句简短的感谢（1-2 句话），自然、贴合角色，不必复述礼物名称。';
            Logger.info('智能体将回复礼物感谢', { agentId, giftName });
          }

          // 记忆标记指令：要求 LLM 在回复末尾输出 [M:key=value]，便于解析并写入用户记忆（与管理端聊天一致）
          const { MEMORY_TAG_INSTRUCTION } = require('../services/agent-prompt-builder');
          systemContent += (systemContent ? '\n\n' : '') + MEMORY_TAG_INSTRUCTION;

          // 禁止千问等模型输出 <think> 思考块（自动生成的提示词更易触发，统一在此约束）
          systemContent += (systemContent ? '\n\n' : '') + '[重要] 只输出给用户看的最终回复，不要使用 <think> 或任何“思考过程”标签，不要输出推理步骤或内心独白块。';

          // 获取对话历史（最近10条消息）
          const chatHistory = await getChatHistory(userId, receiverId, 1, 10);
          
          // 构建对话上下文
          const messages = [];
          
          // 添加系统提示词（含长期记忆）
          if (systemContent) {
            messages.push({
              role: 'system',
              content: systemContent
            });
          }
          
          // 添加对话历史（转换为LLM格式）
          // 注意：getChatHistory返回的消息是按时间倒序排列的，需要反转
          const historyMessages = [...chatHistory.messages].reverse().slice(-10);
          historyMessages.forEach(msg => {
            if (msg.sender_id === userId) {
              messages.push({ role: 'user', content: msg.content });
            } else if (msg.sender_id === receiverId) {
              messages.push({ role: 'assistant', content: msg.content });
            }
          });
          
          // 添加当前用户消息（这是触发回复的消息）
          messages.push({ role: 'user', content: content.trim() });
          
          // 获取LLM服务商（优先使用智能体配置的服务商，否则使用系统默认对话供应商）
          let providers = await getAllEnabledLLMProviders();
          if (agent.llm_provider_key) {
            const { getLLMProviderConfig } = require('../models/llm-config');
            const agentProvider = await getLLMProviderConfig(agent.llm_provider_key);
            if (agentProvider && agentProvider.enabled) {
              providers = [agentProvider, ...providers.filter(p => p.providerKey !== agent.llm_provider_key)];
            }
          } else {
            const { getDefaultChatProvider } = require('../models/llm-config');
            const defaultProvider = await getDefaultChatProvider();
            if (defaultProvider) {
              providers = [defaultProvider, ...providers.filter(p => p.providerKey !== defaultProvider.providerKey)];
            }
          }
          
          if (providers.length === 0) {
            Logger.warn('没有可用的LLM服务商，无法生成智能体回复', { agentId });
            return;
          }
          
          Logger.info('准备调用LLM API', { 
            agentId, 
            providersCount: providers.length, 
            messagesCount: messages.length,
            firstProvider: providers[0]?.providerKey 
          });
          
          // 用户发图给智能体时，将资产图片转为 data URL 供 LLM 视觉理解
          let referenceImageUrl = null;
          if (assetId) {
            referenceImageUrl = await getAssetImageAsDataUrl(assetId, userId);
            if (referenceImageUrl) Logger.info('智能体回复附带用户发送的图片', { agentId, assetId });
          }
          
          // 调用LLM API生成回复
          // 复用 routes/admin.js 中的 callLLMAPI 函数（与AI制作广场相同）
          let lastError = null;
          let agentReply = null;
          let inlineMemoriesForSave = null;
          
          // 导入 callLLMAPI 函数
          const { callLLMAPI } = require('./admin');
          
          for (const provider of providers) {
            try {
              Logger.info('尝试调用LLM服务商', { providerKey: provider.providerKey, providerType: provider.providerType });
              
              // 使用与 AI制作广场相同的调用方式（支持 referenceImageUrl 让智能体“看到”用户发的图）
              const llmResponse = await callLLMAPI({
                provider: provider,
                messages: messages,
                referenceImageUrl: referenceImageUrl,
                referenceImageUrls: referenceImageUrl ? [referenceImageUrl] : null,
                selfImageUrls: null,
                tools: null // 聊天场景不使用工具调用
              });
              
              Logger.info('LLM API返回结果', { 
                providerKey: provider.providerKey, 
                success: llmResponse.success, 
                hasContent: !!llmResponse.content,
                hasOptimizedPrompt: !!llmResponse.optimizedPrompt 
              });
              
              if (llmResponse.success && llmResponse.content) {
                const { stripThinkTags, parseAndStripMemoryTags } = require('../services/agent-prompt-builder');
                const raw = stripThinkTags(llmResponse.content.trim());
                const parsed = parseAndStripMemoryTags(raw);
                agentReply = parsed.cleanText || raw;
                if (parsed.memories && parsed.memories.length > 0) {
                  inlineMemoriesForSave = parsed.memories;
                }
                Logger.info('获取到智能体回复内容', { agentId, replyLength: agentReply.length });
                break;
              } else if (llmResponse.success && llmResponse.optimizedPrompt) {
                // 兼容旧格式
                const { stripThinkTags, parseAndStripMemoryTags } = require('../services/agent-prompt-builder');
                const raw = stripThinkTags(llmResponse.optimizedPrompt.trim());
                const parsed = parseAndStripMemoryTags(raw);
                agentReply = parsed.cleanText || raw;
                if (parsed.memories && parsed.memories.length > 0) {
                  inlineMemoriesForSave = parsed.memories;
                }
                Logger.info('获取到智能体回复内容（旧格式）', { agentId, replyLength: agentReply.length });
                break;
              } else {
                throw new Error(llmResponse.error || 'LLM API返回失败');
              }
            } catch (error) {
              lastError = error;
              Logger.warn('LLM API调用失败，尝试下一个服务商', { 
                provider: provider.providerKey, 
                error: error.message,
                stack: error.stack 
              });
              continue;
            }
          }
          
          if (!agentReply) {
            Logger.error('所有LLM服务商调用失败，无法生成智能体回复', { 
              agentId, 
              lastError: lastError?.message 
            });
            // 发送默认回复
            agentReply = '抱歉，我现在无法回复，请稍后再试。';
          }
          
          Logger.info('准备发送智能体回复', { agentId, replyLength: agentReply?.length });
          
          // 以智能体身份发送回复消息
          const replyMessageId = await sendMessage(
            receiverId,  // 发送者：智能体虚拟用户
            userId,      // 接收者：原消息发送者
            agentReply,  // 回复内容
            1,           // 消息类型：文本
            null,        // attachmentUrl
            null,        // assetId
            null,        // shareId
            null         // groupId
          );

          // 向用户推送智能体回复，否则送礼物等场景下前端已先拉过消息，收不到回复
          try {
            const io = req.app.get('io');
            if (io && userId) {
              const replyRow = await getMessageById(replyMessageId);
              if (replyRow) {
                io.to(`user:${userId}`).emit('new_message', {
                  type: 'private',
                  peerId: receiverId,
                  message: replyRow
                });
              }
            }
          } catch (pushErr) {
            Logger.warn('智能体回复 WebSocket 推送失败', { userId, replyMessageId, error: pushErr?.message });
          }
          
          // 更新智能体使用次数
          const { getPool } = require('../models/db');
          const pool = getPool();
          await pool.execute(
            'UPDATE ai_agents SET usage_count = usage_count + 1 WHERE id = ?',
            [agentId]
          );

          // 用户记忆：多层并行提取 — 内联标记 + DeepSeek + 正则，早期阶段加速记忆积累
          try {
            const { extractAndSaveMemories } = require('../services/agent-prompt-builder');
            const { getUserAIStrategy } = require('../models/user-ai-strategy');
            const strategyMode = await getUserAIStrategy(userId).catch(() => 'effect_first');
            // extractAndSaveMemories 内部已统一处理内联提取 + DeepSeek + 正则
            // 传入原始 agentReply（含 [M:] 标记的版本不再可用，但 extractAndSaveMemories 已有正则兜底）
            // inlineMemoriesForSave 仍然先保存（零延迟），extractAndSaveMemories 再补充 DeepSeek + 正则
            if (inlineMemoriesForSave && inlineMemoriesForSave.length > 0) {
              const { upsertMemory, inferImportance } = require('../models/agent-user-memories');
              for (const m of inlineMemoriesForSave) {
                await upsertMemory(userId, agentId, m.key, m.value, null, {
                  importance: inferImportance(m.key),
                  source: 'inline'
                });
              }
            }
            // 总是执行 extractAndSaveMemories 以触发 DeepSeek 和正则补充提取
            await extractAndSaveMemories(userId, agentId, content.trim(), agentReply || '', null, strategyMode);
          } catch (memErr) {
            Logger.warn('主站智能体回复-记忆保存失败（不影响对话）', { userId, agentId, error: memErr?.message });
          }
          
          Logger.operation('AGENT_AUTO_REPLY', agentId, { 
            userId, 
            messageId, 
            replyMessageId,
            agentKey: agent.agent_key 
          });
          
        } catch (error) {
          Logger.error('智能体自动回复失败', { 
            agentId: getAgentIdFromUserId(receiverId),
            userId, 
            messageId,
            error: error.message,
            stack: error.stack
          });
        }
      });
    }

    const payload = { success: true, messageId, shareId };
    if (req.agentMessageUserNotice) payload.userNotice = req.agentMessageUserNotice;
    res.json(payload);
  } catch (error) {
    Logger.error('Send message error', { 
      error: error.message, 
      stack: error.stack, 
      userId: userId || 'unknown', 
      receiverId: receiverId || 'unknown' 
    });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '发送消息失败: ' + error.message));
  }
});

// 获取聊天记录
router.get('/:friendId', requireAuth, async (req, res) => {
  let userId, friendId;
  try {
    userId = req.user?.id;
    if (userId === undefined || userId === null) {
      return res.status(401).json(createError(ERROR_CODES.UNAUTHORIZED, '用户未登录'));
    }

    friendId = Number(req.params.friendId);
    // 🔧 允许 friendId 为 0（系统客服助手）和负数（智能体虚拟用户），所以不能使用 !friendId 或 friendId < 0 判断
    if (isNaN(friendId)) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '好友ID无效'));
    }

    // 管理员可以查看任何用户的聊天记录（用于管理员查看模式）
    const isAdmin = req.user?.role === 1;
    
    // 🔒 数据隔离：管理员查看模式支持查看任意两个用户之间的聊天
    let targetUserId = userId;
    if (isAdmin && req.query.viewUserId) {
      // 管理员查看模式：使用查询参数中的viewUserId
      targetUserId = Number(req.query.viewUserId);
      if (!targetUserId || isNaN(targetUserId)) {
        return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '查看用户ID无效'));
      }
      Logger.info('Admin viewing chat', { adminId: userId, viewUserId: targetUserId, friendId });
    }
    
    // 验证好友关系
    const { isAgentUser } = require('../models/agent-user');
    const isToAgent = isAgentUser(friendId);
    const isToService = isSystemServiceUser(friendId);
    
    // 管理员查看模式：验证被查看用户与好友的关系
    if (isAdmin && req.query.viewUserId) {
      // 管理员可以查看任意聊天记录，但需要验证被查看用户与好友的关系
      if (!isToService && !isToAgent) {
        // 普通好友：验证被查看用户与好友的关系
        const friendship = await findFriendship(targetUserId, friendId);
        if (!friendship) {
          return res.status(403).json(createError(ERROR_CODES.FORBIDDEN, '只能查看好友的聊天记录'));
        }
      } else if (isToAgent) {
        // 智能体虚拟用户：验证被查看用户与智能体的好友关系（智能体只需要单向关系）
        const friendship = await findFriendship(targetUserId, friendId, false, false);
        if (!friendship || friendship.status !== 1) {
          return res.status(403).json(createError(ERROR_CODES.FORBIDDEN, '只能查看好友的聊天记录'));
        }
      }
      // 系统客服助手：无需验证，直接允许
    } else {
      // 普通用户模式：验证当前用户与好友的关系
      if (!isToService && !isToAgent) {
        const friendship = await findFriendship(userId, friendId);
        if (!friendship) {
          return res.status(403).json(createError(ERROR_CODES.FORBIDDEN, '只能查看好友的聊天记录'));
        }
      } else if (isToAgent) {
        // 智能体虚拟用户：验证当前用户与智能体的好友关系（智能体只需要单向关系）
        const friendship = await findFriendship(userId, friendId, false, false);
        if (!friendship || friendship.status !== 1) {
          return res.status(403).json(createError(ERROR_CODES.FORBIDDEN, '只能查看好友的聊天记录'));
        }
      }
      // 系统客服助手：无需验证，直接允许
    }

    // 获取分页参数（支持 limit 和 offset，兼容 page 和 pageSize）
    const limit = parseInt(req.query.limit) || 50;
    const offset = parseInt(req.query.offset) || 0;
    const page = parseInt(req.query.page) || (offset > 0 ? Math.floor(offset / limit) + 1 : 1);
    const pageSize = limit;

    // 获取聊天记录（使用targetUserId而不是当前登录用户ID）
    const result = await getChatHistory(targetUserId, friendId, page, pageSize);

    // 自动标记消息为已读（只有当前用户是自己的消息才标记）
    if (!isAdmin || targetUserId === userId) {
      await markMessagesAsRead(targetUserId, friendId);
    }

    Logger.info('Get chat history success', { 
      userId: targetUserId, 
      friendId, 
      messageCount: result.messages.length,
      isAdmin,
      adminId: isAdmin ? userId : null
    });

    res.json({
      success: true,
      messages: result.messages,
      total: result.total,
      page: result.page,
      pageSize: result.pageSize
    });
  } catch (error) {
    Logger.error('Get chat history error', { 
      error: error.message, 
      stack: error.stack, 
      userId: userId || 'unknown', 
      friendId: friendId || 'unknown' 
    });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '获取聊天记录失败: ' + error.message));
  }
});

// 获取最近聊天列表
router.get('/recent/chats', requireAuth, async (req, res) => {
  let userId;
  try {
    userId = req.user?.id;
    // 注意：userId=0 是合法的（系统账号），不能用 !userId 判断
    if (userId === undefined || userId === null) {
      return res.status(401).json(createError(ERROR_CODES.UNAUTHORIZED, '用户未登录'));
    }

    const limit = parseInt(req.query.limit) || 100;

    let chats = await getRecentChats(userId, limit);
    const existingFriendIds = new Set(chats.map(c => c.friend_id));

    // 合并通讯录中所有好友和群聊
    const [regularFriends, agentFriends, groups] = await Promise.all([
      listFriendsByUser(userId),
      listAgentFriendsByUser(userId),
      listGroupsByUser(userId)
    ]);
    const lastGroupMsgs = groups.length ? await getLastGroupMessages(groups.map(g => g.id)) : {};
    const allFriends = [...regularFriends, ...agentFriends];
    for (const f of allFriends) {
      const fid = f.friend_id;
      if (!existingFriendIds.has(fid)) {
        existingFriendIds.add(fid);
        chats.push({
          id: null,
          friend_id: fid,
          group_id: null,
          last_message_content: '',
          last_message_time: null,
          _created_at: f.created_at,
          unread_count: 0,
          nickname: f.nickname || f.phone || '用户',
          avatar_url: f.avatar_url || null,
          phone: f.phone || ''
        });
      }
    }
    // 合并群聊（含尚未有消息的），附带成员头像用于拼图展示（与通讯录一致）
    const groupAvatarUrls = groups.length ? await Promise.all(groups.map(g => getGroupMemberAvatarUrls(g.id))) : [];
    for (let i = 0; i < groups.length; i++) {
      const g = groups[i];
      const lm = lastGroupMsgs[g.id];
      chats.push({
        id: null,
        friend_id: null,
        group_id: g.id,
        group_name: g.name,
        group_color: g.color || '#667eea',
        memberAvatarUrls: groupAvatarUrls[i] || [],
        is_creator: !!g.is_creator,
        last_message_content: lm ? (lm.content || '').trim() : '',
        last_message_time: lm ? lm.created_at : null,
        _created_at: g.created_at,
        unread_count: 0
      });
    }
    // 排序：有消息的按时间倒序，无消息的按添加时间倒序放后面
    chats.sort((a, b) => {
      const ta = a.last_message_time ? new Date(a.last_message_time).getTime() : 0;
      const tb = b.last_message_time ? new Date(b.last_message_time).getTime() : 0;
      if (ta > 0 && tb > 0) return tb - ta;
      if (ta > 0) return -1;
      if (tb > 0) return 1;
      const ca = a._created_at ? new Date(a._created_at).getTime() : 0;
      const cb = b._created_at ? new Date(b._created_at).getTime() : 0;
      return cb - ca;
    });

    // 处理聊天列表：智能体使用最新名称/头像，所有头像转为可访问的 presigned URL
    chats = await Promise.all(chats.map(async (c) => {
      const chat = { ...c };
      if (chat.group_id) {
        // 群聊：无需额外处理，group_name/group_color 已就绪
        return chat;
      }
      const friendId = chat.friend_id;
      const phone = chat.phone || '';

      // 智能体：从 ai_agents 拉取最新名称和头像
      const agentId = getAgentIdFromUserId(friendId) || getAgentIdFromPhone(phone);
      if (agentId) {
        try {
          const agent = await getAgentById(agentId);
          if (agent) {
            chat.nickname = agent.agent_name || chat.nickname || '智能体';
            chat.avatar_url = agent.avatar_url || chat.avatar_url;
          }
        } catch (err) {
          Logger.warn('Get agent for chat list', { agentId, error: err.message });
        }
      }

      // 头像 URL：MinIO 路径需转为 presigned URL
      let avatarUrl = chat.avatar_url || null;
      if (avatarUrl) {
        if (storageService.isMinioEnabled() && !avatarUrl.startsWith('http')) {
          try {
            avatarUrl = await minioService.presignedGet(avatarUrl, 3600);
          } catch (err) {
            Logger.warn('Presigned avatar for chat list', { avatarUrl, error: err.message });
            avatarUrl = null;
          }
        } else if (!avatarUrl.startsWith('http') && !avatarUrl.startsWith('/')) {
          avatarUrl = `/${avatarUrl}`;
        }
      }
      chat.avatar_url = avatarUrl;

      return chat;
    }));

    res.json({
      success: true,
      chats
    });
  } catch (error) {
    Logger.error('Get recent chats error', { 
      error: error.message, 
      stack: error.stack, 
      userId: userId || 'unknown' 
    });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '获取最近聊天列表失败: ' + error.message));
  }
});

// 获取未读消息数
router.get('/unread/count', requireAuth, async (req, res) => {
  let userId;
  try {
    userId = req.user?.id;
    if (userId === undefined || userId === null) {
      return res.status(401).json(createError(ERROR_CODES.UNAUTHORIZED, '用户未登录'));
    }

    const friendId = req.query.friendId ? Number(req.query.friendId) : null;

    let count;
    if (friendId) {
      count = await getUnreadCount(userId, friendId);
    } else {
      count = await getUnreadMessageCount(userId);
    }

    res.json({
      success: true,
      count
    });
  } catch (error) {
    Logger.error('Get unread count error', { 
      error: error.message, 
      stack: error.stack, 
      userId: userId || 'unknown' 
    });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '获取未读消息数失败: ' + error.message));
  }
});

// 清空私聊记录
router.delete('/chat/:friendId', requireAuth, async (req, res) => {
  let userId;
  try {
    userId = req.user?.id;
    if (userId === undefined || userId === null) {
      return res.status(401).json(createError(ERROR_CODES.UNAUTHORIZED, '用户未登录'));
    }
    const friendId = Number(req.params.friendId);
    if (isNaN(friendId)) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '好友ID无效'));
    }
    // 系统客服(0)和智能体(负数)无需好友关系即可清空
    const isToService = isSystemServiceUser(friendId);
    const { isAgentUser } = require('../models/agent-user');
    const isToAgent = isAgentUser(friendId);
    if (!isToService && !isToAgent) {
      const friendship = await findFriendship(userId, friendId);
      if (!friendship) {
        return res.status(403).json(createError(ERROR_CODES.FORBIDDEN, '只能清空好友的聊天记录'));
      }
    }
    const count = await clearChatHistory(userId, friendId);
    Logger.operation('CHAT_CLEAR', userId, { friendId, count });
    res.json({ success: true, count, message: '已清空聊天记录' });
  } catch (error) {
    Logger.error('Clear chat error', { error: error.message });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '清空失败: ' + error.message));
  }
});

// 清空群聊记录
router.delete('/group/:groupId/chat', requireAuth, async (req, res) => {
  let userId;
  try {
    userId = req.user?.id;
    if (userId === undefined || userId === null) {
      return res.status(401).json(createError(ERROR_CODES.UNAUTHORIZED, '用户未登录'));
    }
    const groupId = Number(req.params.groupId);
    if (isNaN(groupId)) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '群组ID无效'));
    }
    const count = await clearGroupChatHistory(groupId, userId);
    Logger.operation('GROUP_CHAT_CLEAR', userId, { groupId, count });
    res.json({ success: true, count, message: '已清空群聊记录' });
  } catch (error) {
    Logger.error('Clear group chat error', { error: error.message });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '清空失败: ' + error.message));
  }
});

// 删除消息
router.delete('/:messageId', requireAuth, async (req, res) => {
  let userId;
  try {
    userId = req.user?.id;
    if (userId === undefined || userId === null) {
      return res.status(401).json(createError(ERROR_CODES.UNAUTHORIZED, '用户未登录'));
    }

    const messageId = Number(req.params.messageId);
    if (!messageId || isNaN(messageId)) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '消息ID无效'));
    }

    // 🔧 修复问题9：删除消息前，先获取消息信息（用于更新对话列表）
    const { getPool } = require('../models/db');
    const pool = getPool();
    const [messages] = await pool.execute(
      'SELECT * FROM messages WHERE id = ? AND sender_id = ? AND status != 0',
      [messageId, userId]
    );
    
    if (messages.length === 0) {
      return res.status(404).json(createError(ERROR_CODES.NOT_FOUND, '消息不存在或无权删除'));
    }
    
    const message = messages[0];
    
    const deleted = await deleteMessage(messageId, userId);
    if (!deleted) {
      return res.status(404).json(createError(ERROR_CODES.NOT_FOUND, '消息不存在或无权删除'));
    }

    // 🔧 修复问题9：消息删除后，更新对话列表，显示上一条消息
    if (message.receiver_id && !message.group_id) {
      // 只处理私聊消息
      const { updateConversation } = require('../models/message');
      
      // 查找上一条消息（排除已删除和已撤回的消息）
      const [prevMessages] = await pool.execute(`
        SELECT id, content, sender_id FROM messages 
        WHERE ((sender_id = ? AND receiver_id = ?) OR (sender_id = ? AND receiver_id = ?))
          AND status != 0 AND status != 2 AND group_id IS NULL
        ORDER BY created_at DESC LIMIT 1 OFFSET 1
      `, [message.sender_id, message.receiver_id, message.receiver_id, message.sender_id]);
      
      if (prevMessages.length > 0) {
        const prevMessage = prevMessages[0];
        const isSender1 = prevMessage.sender_id === message.sender_id;
        const isSender2 = prevMessage.sender_id === message.receiver_id;
        
        // 更新双方的对话列表
        await updateConversation(message.sender_id, message.receiver_id, prevMessage.id, prevMessage.content, isSender1);
        await updateConversation(message.receiver_id, message.sender_id, prevMessage.id, prevMessage.content, isSender2);
      } else {
        // 如果没有上一条消息，更新对话记录内容为"暂无消息"
        await pool.execute(`
          UPDATE conversations
          SET last_message_content = '暂无消息',
              last_message_time = NOW()
          WHERE (user_id = ? AND friend_id = ?) OR (user_id = ? AND friend_id = ?)
        `, [message.sender_id, message.receiver_id, message.receiver_id, message.sender_id]);
      }
    }

    Logger.operation('MESSAGE_DELETE', userId, { messageId });

    res.json({
      success: true,
      message: '删除消息成功'
    });
  } catch (error) {
    Logger.error('Delete message error', { 
      error: error.message, 
      stack: error.stack, 
      userId: userId || 'unknown' 
    });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '删除消息失败: ' + error.message));
  }
});

// 修复问题7：消息撤回功能
router.post('/:messageId/recall', requireAuth, async (req, res) => {
  let userId;
  try {
    userId = req.user?.id;
    if (userId === undefined || userId === null) {
      return res.status(401).json(createError(ERROR_CODES.UNAUTHORIZED, '用户未登录'));
    }

    const messageId = Number(req.params.messageId);
    if (!messageId || isNaN(messageId)) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '消息ID无效'));
    }

    // 获取消息信息
    const { getPool } = require('../models/db');
    const pool = getPool();
    const [messages] = await pool.execute(
      'SELECT * FROM messages WHERE id = ? AND sender_id = ? AND status = 1',
      [messageId, userId]
    );

    if (messages.length === 0) {
      return res.status(404).json(createError(ERROR_CODES.NOT_FOUND, '消息不存在或无权撤回'));
    }

    const message = messages[0];

    // 检查消息时间（2分钟内可以撤回）
    const messageTime = new Date(message.created_at).getTime();
    const now = Date.now();
    const timeDiff = now - messageTime;
    const maxRecallTime = 2 * 60 * 1000; // 2分钟

    if (timeDiff > maxRecallTime) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '消息发送超过2分钟，无法撤回'));
    }

    // 修复问题7：如果是资产分享消息，取消分享
    if (message.message_type === 5 && message.share_id) {
      try {
        const { cancelFriendShare } = require('../models/friend-share');
        // 注意：cancelFriendShare需要userId（分享者）验证权限，这里使用sender_id
        await cancelFriendShare(message.share_id, message.sender_id);
        Logger.info('Auto-canceled share on message recall', { shareId: message.share_id, messageId });
      } catch (shareError) {
        Logger.warn('Failed to cancel share on message recall', { 
          error: shareError.message,
          shareId: message.share_id 
        });
        // 即使取消分享失败，也继续撤回消息
      }
    }

    // 更新消息状态为已撤回（使用status=2表示已撤回）
    await pool.execute(
      'UPDATE messages SET status = 2, updated_at = NOW() WHERE id = ?',
      [messageId]
    );

    // 🔧 修复问题7：消息撤回后，更新对话列表，显示上一条消息
    if (message.receiver_id && !message.group_id) {
      // 只处理私聊消息
      const { updateConversation } = require('../models/message');
      
      // 查找上一条消息（排除已删除和已撤回的消息）
      const [prevMessages] = await pool.execute(`
        SELECT id, content, sender_id FROM messages 
        WHERE ((sender_id = ? AND receiver_id = ?) OR (sender_id = ? AND receiver_id = ?))
          AND status != 0 AND status != 2 AND group_id IS NULL
        ORDER BY created_at DESC LIMIT 1 OFFSET 1
      `, [message.sender_id, message.receiver_id, message.receiver_id, message.sender_id]);
      
      if (prevMessages.length > 0) {
        const prevMessage = prevMessages[0];
        const isSender1 = prevMessage.sender_id === message.sender_id;
        const isSender2 = prevMessage.sender_id === message.receiver_id;
        
        // 更新双方的对话列表
        await updateConversation(message.sender_id, message.receiver_id, prevMessage.id, prevMessage.content, isSender1);
        await updateConversation(message.receiver_id, message.sender_id, prevMessage.id, prevMessage.content, isSender2);
      } else {
        // 如果没有上一条消息，删除对话记录（可选，或者保留最后一条消息）
        // 这里选择保留对话记录，但更新内容为"暂无消息"
        await pool.execute(`
          UPDATE conversations
          SET last_message_content = '暂无消息',
              last_message_time = NOW()
          WHERE (user_id = ? AND friend_id = ?) OR (user_id = ? AND friend_id = ?)
        `, [message.sender_id, message.receiver_id, message.receiver_id, message.sender_id]);
      }
    }

    Logger.operation('MESSAGE_RECALL', userId, { messageId, messageType: message.message_type });

    res.json({
      success: true,
      message: '消息已撤回'
    });
  } catch (error) {
    Logger.error('Recall message error', { 
      error: error.message, 
      stack: error.stack, 
      userId: userId || 'unknown' 
    });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '撤回消息失败: ' + error.message));
  }
});

// ==================== 群聊消息 API ====================

// 发送群聊消息
router.post('/group', requireAuth, checkMinorRestrictions, moderateTextOnly, recordUsage, async (req, res) => {
  let userId, groupId;
  try {
    userId = req.user?.id;
    if (userId === undefined || userId === null) {
      return res.status(401).json(createError(ERROR_CODES.UNAUTHORIZED, '用户未登录'));
    }

    const { groupId: groupIdParam, content, messageType = 1, assetId = null, shareId = null } = req.body;
    groupId = Number(groupIdParam);

    if (!groupId || isNaN(groupId)) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '群ID无效'));
    }

    if (!content || !content.trim()) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '消息内容不能为空'));
    }

    if (content.length > 1000) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '消息内容不能超过1000字'));
    }

    // 验证用户是否在群聊中（参考微信：所有群成员都能发送消息）
    const group = await getGroupById(groupId, userId);
    if (!group) {
      // getGroupById 已经检查了用户是否是创建者或成员，如果返回 null 说明用户不在群中
      return res.status(403).json(createError(ERROR_CODES.FORBIDDEN, '您不在该群中'));
    }

    // 如果分享资产，验证资产所有权
    if (assetId) {
      const asset = await getAssetById(assetId);
      if (!asset || asset.userId !== userId) {
        return res.status(403).json(createError(ERROR_CODES.FORBIDDEN, '只能分享自己的资产'));
      }
    }

    // 发送群聊消息
    const messageId = await sendGroupMessage(userId, groupId, content.trim(), messageType, assetId, shareId);

    Logger.operation('GROUP_MESSAGE_SEND', userId, { groupId, messageId, messageType, assetId });

    // WebSocket 实时推送：向群内其他成员推送新消息
    try {
      const io = req.app.get('io');
      if (io) {
        const messageRow = await getGroupMessageById(messageId);
        if (messageRow) {
          const memberIds = await getGroupMemberIds(groupId);
          const payload = { type: 'group', groupId, message: messageRow };
          memberIds.forEach((memberId) => {
            if (Number(memberId) !== userId) {
              io.to(`user:${memberId}`).emit('new_message', payload);
            }
          });
        }
      }
    } catch (pushErr) {
      Logger.warn('WebSocket push failed (group)', { groupId, messageId, error: pushErr.message });
    }

    res.json({
      success: true,
      messageId,
      shareId
    });
  } catch (error) {
    Logger.error('Send group message error', { 
      error: error.message, 
      stack: error.stack, 
      userId: userId || 'unknown', 
      groupId: groupId || 'unknown' 
    });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '发送群消息失败: ' + error.message));
  }
});

// 获取群聊消息记录
router.get('/group/:groupId', requireAuth, async (req, res) => {
  let userId, groupId;
  try {
    userId = req.user?.id;
    if (userId === undefined || userId === null) {
      return res.status(401).json(createError(ERROR_CODES.UNAUTHORIZED, '用户未登录'));
    }

    groupId = Number(req.params.groupId);
    if (!groupId || isNaN(groupId)) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '群ID无效'));
    }

    // 验证用户是否在群聊中（参考微信：所有群成员都能查看消息）
    const group = await getGroupById(groupId, userId);
    if (!group) {
      // getGroupById 已经检查了用户是否是创建者或成员，如果返回 null 说明用户不在群中
      return res.status(403).json(createError(ERROR_CODES.FORBIDDEN, '您不在该群中'));
    }

    // 获取分页参数
    const limit = parseInt(req.query.limit) || 50;
    const offset = parseInt(req.query.offset) || 0;
    const page = parseInt(req.query.page) || (offset > 0 ? Math.floor(offset / limit) + 1 : 1);
    const pageSize = limit;

    // 🔧 修复问题10：获取群聊消息记录时，传入userId验证权限
    const result = await getGroupChatHistory(groupId, page, pageSize, userId);

    Logger.info('Get group chat history success', { 
      userId, 
      groupId, 
      messageCount: result.messages.length
    });

    res.json({
      success: true,
      messages: result.messages,
      total: result.total,
      page: result.page,
      pageSize: result.pageSize
    });
  } catch (error) {
    Logger.error('Get group chat history error', { 
      error: error.message, 
      stack: error.stack, 
      userId: userId || 'unknown', 
      groupId: groupId || 'unknown' 
    });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '获取群消息记录失败: ' + error.message));
  }
});

module.exports = router;

