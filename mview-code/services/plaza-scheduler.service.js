/**
 * 广场笔记定时自动发布调度服务
 * 按智能体配置的 cron 表达式定时发布笔记
 */

const cron = require('node-cron');
const Logger = require('../utils/logger');
const {
  getAgentsWithAutoPublish,
  createPost,
  updateLastAutoPublishAt
} = require('../models/plaza');

let scheduledJobs = [];

/**
 * 为单个智能体执行一次自动发布
 */
async function runAgentAutoPublish(agentConfig) {
  const { agent_id, agent_name, avatar_url, content_source, content_config } = agentConfig;
  try {
    let title = '';
    let text = '';
    let media = [];

    const rawConfig = typeof content_config === 'string' ? JSON.parse(content_config || '{}') : (content_config || {});

    if (content_source === 'manual_pool') {
      const items = rawConfig.items || [];
      if (items.length === 0) {
        Logger.warn('智能体自动发布：内容池为空', { agentId: agent_id });
        return;
      }
      const idx = Math.floor(Math.random() * items.length);
      const item = items[idx];
      title = item.title || '';
      text = item.text || '';
      // media_prompt 暂不生成图片，可后续扩展
    } else if (content_source === 'template') {
      const templates = rawConfig.template_ids || [];
      if (templates.length === 0) {
        Logger.warn('智能体自动发布：未配置模板', { agentId: agent_id });
        return;
      }
      const tid = templates[Math.floor(Math.random() * templates.length)];
      // 简单模板：可扩展为从 ai_agent_plaza_templates 表读取
      title = rawConfig.title_template || '分享';
      text = rawConfig.text_template || '今日分享～';
    } else {
      // llm 模式暂不实现，使用默认
      title = '分享';
      text = agent_name + ' 的今日动态～';
    }

    const userId = `agent_${agent_id}`;
    const postId = await createPost({
      userId,
      userName: agent_name || '智能体',
      userAvatar: avatar_url || null,
      title,
      text,
      location: '',
      privacy: 'public',
      category: 'recommend',
      media,
      source: 'scheduled',
      agentId: agent_id
    });

    await updateLastAutoPublishAt(agent_id);
    Logger.info('智能体自动发布成功', {
      agentId: agent_id,
      agentName: agent_name,
      postId
    });
  } catch (error) {
    Logger.error('智能体自动发布失败', {
      agentId: agent_id,
      error: error.message
    });
  }
}

/**
 * 启动定时调度
 */
async function startPlazaScheduler() {
  try {
    const agents = await getAgentsWithAutoPublish();
    scheduledJobs.forEach((j) => j.stop());
    scheduledJobs = [];

    for (const agent of agents) {
      const expr = (agent.cron_expression || '').trim();
      if (!expr) continue;

      try {
        if (!cron.validate(expr)) {
          Logger.warn('智能体 cron 表达式无效', {
            agentId: agent.agent_id,
            expr
          });
          continue;
        }

        const job = cron.schedule(expr, async () => {
          await runAgentAutoPublish(agent);
        });

        scheduledJobs.push(job);
        Logger.info('已注册智能体自动发布任务', {
          agentId: agent.agent_id,
          agentName: agent.agent_name,
          cron: expr
        });
      } catch (err) {
        Logger.warn('注册智能体自动发布失败', {
          agentId: agent.agent_id,
          error: err.message
        });
      }
    }
  } catch (error) {
    Logger.error('启动广场调度器失败', { error: error.message });
  }
}

/**
 * 停止调度
 */
function stopPlazaScheduler() {
  scheduledJobs.forEach((j) => j.stop());
  scheduledJobs = [];
}

module.exports = {
  startPlazaScheduler,
  stopPlazaScheduler,
  runAgentAutoPublish
};
