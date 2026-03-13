/**
 * 未成年人保护服务
 * 实现防沉迷系统、时间限制、使用时长限制等功能
 */

const { getPool } = require('../models/db');
const Logger = require('../utils/logger');

class MinorProtectionService {
  /**
   * 检查用户是否为未成年人
   * @param {Number} userId - 用户ID
   * @returns {Promise<Object>} { isMinor: boolean, age?: number, ageVerified?: number }
   */
  async checkIfMinor(userId) {
    const pool = getPool();
    try {
      const [rows] = await pool.execute(
        `SELECT birth_date, age_verified, is_minor_mode 
         FROM users 
         WHERE id = ?`,
        [userId]
      );

      if (!rows || rows.length === 0) {
        return { isMinor: false };
      }

      const user = rows[0];
      
      // 如果已明确标记为未成年人模式
      if (user.is_minor_mode === 1) {
        return { isMinor: true, ageVerified: user.age_verified };
      }

      // 如果年龄已验证
      if (user.age_verified === 2) {
        // 2 = 未成年人
        return { isMinor: true, ageVerified: 2 };
      } else if (user.age_verified === 1) {
        // 1 = 成年人
        return { isMinor: false, ageVerified: 1 };
      }

      // 如果未验证，根据出生日期计算年龄
      if (user.birth_date) {
        const age = this.calculateAge(user.birth_date);
        const isMinor = age < 18;
        
        // 自动更新年龄验证状态
        if (isMinor) {
          await pool.execute(
            `UPDATE users SET age_verified = 2, is_minor_mode = 1 WHERE id = ?`,
            [userId]
          );
        } else {
          await pool.execute(
            `UPDATE users SET age_verified = 1 WHERE id = ?`,
            [userId]
          );
        }
        
        return { isMinor, age, ageVerified: isMinor ? 2 : 1 };
      }

      // 默认视为成年人（未提供出生日期）
      return { isMinor: false };
    } catch (error) {
      Logger.error('Check if minor error', { userId, error: error.message });
      // 出错时默认视为成年人，避免影响正常使用
      return { isMinor: false };
    }
  }

  /**
   * 计算年龄
   * @param {Date|String} birthDate - 出生日期
   * @returns {Number} 年龄
   */
  calculateAge(birthDate) {
    const birth = new Date(birthDate);
    const today = new Date();
    let age = today.getFullYear() - birth.getFullYear();
    const monthDiff = today.getMonth() - birth.getMonth();
    
    if (monthDiff < 0 || (monthDiff === 0 && today.getDate() < birth.getDate())) {
      age--;
    }
    
    return age;
  }

  /**
   * 检查是否在禁止使用时间段（22:00-8:00）
   * @param {Number} userId - 用户ID
   * @returns {Promise<Object>} { isRestricted: boolean, reason?: string }
   */
  async checkTimeRestriction(userId) {
    try {
      const minorInfo = await this.checkIfMinor(userId);
      if (!minorInfo.isMinor) {
        return { isRestricted: false };
      }

      const now = new Date();
      const hour = now.getHours();
      
      // 22:00-23:59 或 00:00-07:59 禁止使用
      if (hour >= 22 || hour < 8) {
        return {
          isRestricted: true,
          reason: '根据《未成年人保护法》，未成年人每日22:00至次日8:00禁止使用网络服务',
          restrictedUntil: this.getNextAllowedTime(now)
        };
      }

      return { isRestricted: false };
    } catch (error) {
      Logger.error('Check time restriction error', { userId, error: error.message });
      return { isRestricted: false };
    }
  }

  /**
   * 获取下一个允许使用的时间
   * @param {Date} now - 当前时间
   * @returns {Date} 下一个允许使用的时间
   */
  getNextAllowedTime(now) {
    const next = new Date(now);
    const hour = now.getHours();
    
    if (hour >= 22) {
      // 如果在22:00之后，允许使用时间为次日8:00
      next.setDate(next.getDate() + 1);
      next.setHours(8, 0, 0, 0);
    } else if (hour < 8) {
      // 如果在8:00之前，允许使用时间为今日8:00
      next.setHours(8, 0, 0, 0);
    }
    
    return next;
  }

  /**
   * 检查每日使用时长限制（1.5小时 = 90分钟）
   * @param {Number} userId - 用户ID
   * @returns {Promise<Object>} { isExceeded: boolean, usedMinutes?: number, limitMinutes?: number, remainingMinutes?: number }
   */
  async checkDailyUsageLimit(userId) {
    try {
      const minorInfo = await this.checkIfMinor(userId);
      if (!minorInfo.isMinor) {
        return { isExceeded: false };
      }

      const pool = getPool();
      const today = new Date().toISOString().split('T')[0]; // YYYY-MM-DD
      
      // 获取今日使用时长
      const [rows] = await pool.execute(
        `SELECT usage_minutes, usage_date 
         FROM minor_usage_logs 
         WHERE user_id = ? AND usage_date = ?`,
        [userId, today]
      );

      let usedMinutes = 0;
      if (rows && rows.length > 0) {
        usedMinutes = rows[0].usage_minutes || 0;
      } else {
        // 如果今日没有记录，检查 users 表中的 daily_usage_minutes
        const [userRows] = await pool.execute(
          `SELECT daily_usage_minutes, last_usage_date 
           FROM users 
           WHERE id = ?`,
          [userId]
        );
        
        if (userRows && userRows.length > 0) {
          const user = userRows[0];
          if (user.last_usage_date === today) {
            usedMinutes = user.daily_usage_minutes || 0;
          }
        }
      }

      const limitMinutes = 90; // 1.5小时 = 90分钟
      const remainingMinutes = Math.max(0, limitMinutes - usedMinutes);
      const isExceeded = usedMinutes >= limitMinutes;

      return {
        isExceeded,
        usedMinutes,
        limitMinutes,
        remainingMinutes
      };
    } catch (error) {
      Logger.error('Check daily usage limit error', { userId, error: error.message });
      return { isExceeded: false };
    }
  }

  /**
   * 记录使用时长
   * @param {Number} userId - 用户ID
   * @param {Number} minutes - 使用时长（分钟）
   */
  async recordUsage(userId, minutes = 1) {
    try {
      const minorInfo = await this.checkIfMinor(userId);
      if (!minorInfo.isMinor) {
        return; // 非未成年人不需要记录
      }

      const pool = getPool();
      const today = new Date().toISOString().split('T')[0]; // YYYY-MM-DD
      
      // 更新或插入使用日志
      await pool.execute(
        `INSERT INTO minor_usage_logs (user_id, usage_date, usage_minutes, login_time)
         VALUES (?, ?, ?, NOW())
         ON DUPLICATE KEY UPDATE 
           usage_minutes = usage_minutes + ?,
           logout_time = NOW()`,
        [userId, today, minutes, minutes]
      );

      // 更新 users 表中的使用时长
      await pool.execute(
        `UPDATE users 
         SET daily_usage_minutes = COALESCE(daily_usage_minutes, 0) + ?,
             last_usage_date = ?
         WHERE id = ?`,
        [minutes, today, userId]
      );

      Logger.info('Minor usage recorded', { userId, minutes, date: today });
    } catch (error) {
      Logger.error('Record usage error', { userId, minutes, error: error.message });
    }
  }

  /**
   * 检查监护人同意状态
   * @param {Number} userId - 用户ID
   * @returns {Promise<Object>} { hasConsent: boolean, consentAt?: Date }
   */
  async checkGuardianConsent(userId) {
    try {
      const minorInfo = await this.checkIfMinor(userId);
      if (!minorInfo.isMinor) {
        return { hasConsent: true }; // 成年人不需要监护人同意
      }

      const pool = getPool();
      const [rows] = await pool.execute(
        `SELECT guardian_consent, guardian_consent_at 
         FROM users 
         WHERE id = ?`,
        [userId]
      );

      if (!rows || rows.length === 0) {
        return { hasConsent: false };
      }

      const user = rows[0];
      return {
        hasConsent: user.guardian_consent === 1,
        consentAt: user.guardian_consent_at
      };
    } catch (error) {
      Logger.error('Check guardian consent error', { userId, error: error.message });
      return { hasConsent: false };
    }
  }

  /**
   * 综合检查：检查所有限制条件
   * @param {Number} userId - 用户ID
   * @returns {Promise<Object>} { allowed: boolean, reason?: string, restrictions?: Object }
   */
  async checkAllRestrictions(userId) {
    try {
      // 检查是否为未成年人
      const minorInfo = await this.checkIfMinor(userId);
      if (!minorInfo.isMinor) {
        return { allowed: true };
      }

      // 检查时间限制
      const timeCheck = await this.checkTimeRestriction(userId);
      if (timeCheck.isRestricted) {
        return {
          allowed: false,
          reason: timeCheck.reason,
          restrictedUntil: timeCheck.restrictedUntil,
          restrictionType: 'time'
        };
      }

      // 检查使用时长限制
      const usageCheck = await this.checkDailyUsageLimit(userId);
      if (usageCheck.isExceeded) {
        return {
          allowed: false,
          reason: `今日使用时长已达上限（${usageCheck.limitMinutes}分钟），请明日再试`,
          restrictionType: 'usage',
          usedMinutes: usageCheck.usedMinutes,
          limitMinutes: usageCheck.limitMinutes
        };
      }

      // 检查监护人同意
      const consentCheck = await this.checkGuardianConsent(userId);
      if (!consentCheck.hasConsent) {
        return {
          allowed: false,
          reason: '需要监护人同意后才能使用，请联系监护人完成授权',
          restrictionType: 'consent'
        };
      }

      return {
        allowed: true,
        restrictions: {
          remainingMinutes: usageCheck.remainingMinutes,
          limitMinutes: usageCheck.limitMinutes
        }
      };
    } catch (error) {
      Logger.error('Check all restrictions error', { userId, error: error.message });
      // 出错时允许通过，避免影响正常使用
      return { allowed: true };
    }
  }
}

// 导出单例
module.exports = new MinorProtectionService();
