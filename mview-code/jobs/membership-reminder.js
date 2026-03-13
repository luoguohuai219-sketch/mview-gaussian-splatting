/**
 * 会员到期提醒定时任务（每天凌晨 2 点）
 */
const Logger = require('../utils/logger');

function start() {
  const checkMembershipExpiring = async () => {
    try {
      const { getPool } = require('../models/db');
      const { createNotification } = require('../models/notification');
      const pool = getPool();
      const now = new Date();
      const daysToCheck = [7, 3, 1];

      for (const days of daysToCheck) {
        const targetDate = new Date(now);
        targetDate.setDate(now.getDate() + days);
        targetDate.setHours(0, 0, 0, 0);
        const nextDay = new Date(targetDate);
        nextDay.setDate(targetDate.getDate() + 1);

        const [users] = await pool.execute(`
          SELECT id, phone, nickname, membership_level, membership_expires_at
          FROM users
          WHERE membership_level > 1
            AND membership_expires_at IS NOT NULL
            AND membership_expires_at >= ?
            AND membership_expires_at < ?
            AND (last_renewal_notification_at IS NULL OR last_renewal_notification_at < DATE_SUB(membership_expires_at, INTERVAL ? DAY))
        `, [targetDate, nextDay, days]);

        for (const user of users) {
          try {
            await createNotification({
              userId: user.id,
              type: 'membership_expiring',
              title: '会员即将到期',
              content: `您的会员将在 ${days} 天后到期，请及时续费以免影响使用。`,
              linkType: 'membership',
              linkId: null
            });
            await pool.execute(
              'UPDATE users SET last_renewal_notification_at = NOW() WHERE id = ?',
              [user.id]
            );
          } catch (notifError) {
            Logger.warn('Failed to send membership expiring notification', {
              userId: user.id,
              days,
              error: notifError.message
            });
          }
        }
      }
    } catch (error) {
      Logger.error('会员到期提醒定时任务失败', { error: error.message });
    }
  };

  const now = new Date();
  const nextRun = new Date(now);
  nextRun.setHours(2, 0, 0, 0);
  if (nextRun <= now) {
    nextRun.setDate(nextRun.getDate() + 1);
  }
  const msUntilNextRun = nextRun.getTime() - now.getTime();

  setTimeout(() => {
    checkMembershipExpiring();
    setInterval(checkMembershipExpiring, 24 * 60 * 60 * 1000);
  }, msUntilNextRun);

  Logger.info('会员到期提醒定时任务已启动', { interval: '每天凌晨2点' });
}

module.exports = { start };
