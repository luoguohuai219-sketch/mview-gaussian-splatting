/**
 * 会员自动续费定时任务（每 6 小时）
 */
const Logger = require('../utils/logger');

function start() {
  setInterval(async () => {
    try {
      const { checkUsersForAutoRenew, autoRenewMembership } = require('../models/membership');
      const { createNotification } = require('../models/notification');

      const usersToRenew = await checkUsersForAutoRenew(1);

      for (const user of usersToRenew) {
        try {
          const durationMonths = user.autoRenewDuration === 12 ? 12 : 1;
          const pointsCost = durationMonths === 12 ? user.pointsCostYearly : user.pointsCostMonthly;

          if (user.points >= pointsCost) {
            const result = await autoRenewMembership(user.id);

            if (result.success) {
              Logger.operation('AUTO_RENEW_SUCCESS', user.id, {
                membershipLevel: user.membershipLevel,
                durationMonths,
                pointsCost,
                expiresAt: result.expiresAt
              });
              await createNotification({
                userId: user.id,
                type: 'membership_auto_renewed',
                title: '会员自动续费成功',
                content: `您的会员已自动续费${durationMonths === 12 ? '1年' : '1个月'}，会员有效期至${new Date(result.expiresAt).toLocaleDateString('zh-CN')}。已扣除${pointsCost}积分。`
              });
            } else {
              Logger.warn('Auto renew failed', { userId: user.id, reason: result.message });
              await createNotification({
                userId: user.id,
                type: 'membership_auto_renew_failed',
                title: '会员自动续费失败',
                content: `自动续费失败：${result.message}。请及时充值积分或手动续费。`
              });
            }
          } else {
            const daysRemaining = Math.ceil((new Date(user.expiresAt) - new Date()) / (1000 * 60 * 60 * 24));
            const { getPool } = require('../models/db');
            const pool = getPool();
            await pool.execute('UPDATE users SET last_renewal_notification_at = NOW() WHERE id = ?', [user.id]);
            await createNotification({
              userId: user.id,
              type: 'membership_renew_reminder',
              title: '会员即将到期，积分不足',
              content: `您的会员将在${daysRemaining}天后到期。自动续费需要${pointsCost}积分，当前余额${user.points}积分。请及时充值积分。`
            });
            Logger.info('Auto renew reminder sent', { userId: user.id, daysRemaining, pointsCost, currentPoints: user.points });
          }
        } catch (error) {
          Logger.error('Auto renew error for user', { userId: user.id, error: error.message });
        }
      }

      if (usersToRenew.length === 0) {
        const usersToRemind = await checkUsersForAutoRenew(3);
        for (const user of usersToRemind) {
          try {
            const daysRemaining = Math.ceil((new Date(user.expiresAt) - new Date()) / (1000 * 60 * 60 * 24));
            const durationMonths = user.autoRenewDuration === 12 ? 12 : 1;
            const pointsCost = durationMonths === 12 ? user.pointsCostYearly : user.pointsCostMonthly;
            const { getPool } = require('../models/db');
            const pool = getPool();
            await pool.execute('UPDATE users SET last_renewal_notification_at = NOW() WHERE id = ?', [user.id]);
            await createNotification({
              userId: user.id,
              type: 'membership_renew_reminder',
              title: '会员即将到期提醒',
              content: `您的会员将在${daysRemaining}天后到期。${user.points >= pointsCost ? '积分充足，将自动续费。' : `自动续费需要${pointsCost}积分，当前余额${user.points}积分，请及时充值。`}`
            });
            Logger.info('Renewal reminder sent', { userId: user.id, daysRemaining });
          } catch (error) {
            Logger.error('Renewal reminder error', { userId: user.id, error: error.message });
          }
        }
      }
    } catch (error) {
      Logger.error('会员自动续费定时任务失败', { error: error.message });
    }
  }, 6 * 60 * 60 * 1000);
}

module.exports = { start };
