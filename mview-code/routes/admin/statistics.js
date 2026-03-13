/**
 * 管理后台：系统统计、用户排行榜
 */
const express = require('express');
const router = express.Router();
const { requireAuth, requireAdmin } = require('../../middleware/auth');
const { createError, ERROR_CODES } = require('../../utils/error-handler');
const Logger = require('../../utils/logger');
const { getPool } = require('../../models/db');
const { getSystemStatistics } = require('../../models/admin');
const { filterUserQueryByAdminLevel } = require('../../models/location');

router.get('/statistics', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { province, cityId, outletId } = req.query;
    const queryOptions = { province, cityId, outletId };
    const filteredOptions = filterUserQueryByAdminLevel(req.user, queryOptions);
    if (filteredOptions === null) {
      return res.status(403).json(createError(ERROR_CODES.FORBIDDEN, '无权限访问'));
    }
    const stats = await getSystemStatistics(filteredOptions);
    Logger.operation('ADMIN_GET_STATISTICS', req.user.id, filteredOptions);
    res.json({ success: true, statistics: stats });
  } catch (error) {
    Logger.error('Admin get statistics error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '获取统计数据失败'));
  }
});

router.get('/leaderboard', requireAuth, requireAdmin, async (req, res) => {
  const { metric = 'online_time', period = 'all', limit = 20, province, cityId, outletId } = req.query;
  let query = '';
  const params = [];
  try {
    const pool = getPool();
    if (metric === 'file_count') {
      let dateFilter = '';
      if (period === 'day') dateFilter = 'AND DATE(a.created_at) = CURDATE()';
      else if (period === 'week') dateFilter = 'AND YEARWEEK(a.created_at, 1) = YEARWEEK(CURDATE(), 1)';
      else if (period === 'month') dateFilter = "AND DATE_FORMAT(a.created_at, '%Y-%m') = DATE_FORMAT(CURDATE(), '%Y-%m')";
      query = `
        SELECT u.id, u.phone, u.nickname, u.membership_level, ml.name as membership_name, o.name as outlet_name, COUNT(a.id) as value
        FROM users u
        LEFT JOIN membership_levels ml ON ml.level = u.membership_level
        LEFT JOIN outlets o ON o.id = u.outlet_id
        LEFT JOIN assets a ON a.user_id = u.id ${dateFilter}
        WHERE u.role = 0
      `;
    } else if (metric === 'storage_used') {
      let dateFilter = '';
      if (period === 'day') dateFilter = 'AND DATE(a.created_at) = CURDATE()';
      else if (period === 'week') dateFilter = 'AND YEARWEEK(a.created_at, 1) = YEARWEEK(CURDATE(), 1)';
      else if (period === 'month') dateFilter = "AND DATE_FORMAT(a.created_at, '%Y-%m') = DATE_FORMAT(CURDATE(), '%Y-%m')";
      query = `
        SELECT u.id, u.phone, u.nickname, u.membership_level, ml.name as membership_name, o.name as outlet_name, COALESCE(SUM(a.size), 0) as value
        FROM users u
        LEFT JOIN membership_levels ml ON ml.level = u.membership_level
        LEFT JOIN outlets o ON o.id = u.outlet_id
        LEFT JOIN assets a ON a.user_id = u.id ${dateFilter}
        WHERE u.role = 0
      `;
    } else {
      let valueColumn = '';
      if (metric === 'online_time') {
        if (period === 'day') valueColumn = 'us.today_online_time';
        else if (period === 'week') valueColumn = 'us.week_online_time';
        else if (period === 'month') valueColumn = 'us.month_online_time';
        else valueColumn = 'us.total_online_time';
      } else if (metric === 'share_count') {
        if (period === 'day') valueColumn = 'us.today_share_count';
        else if (period === 'week') valueColumn = 'us.week_share_count';
        else if (period === 'month') valueColumn = 'us.month_share_count';
        else valueColumn = 'us.total_share_count';
      } else if (metric === 'consumption') {
        if (period === 'day') valueColumn = 'us.today_consumption';
        else if (period === 'week') valueColumn = 'us.week_consumption';
        else if (period === 'month') valueColumn = 'us.month_consumption';
        else valueColumn = 'us.total_consumption';
      } else {
        return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '无效的指标类型'));
      }
      query = `
        SELECT u.id, u.phone, u.nickname, u.membership_level, ml.name as membership_name, o.name as outlet_name, COALESCE(${valueColumn}, 0) as value
        FROM users u
        LEFT JOIN membership_levels ml ON ml.level = u.membership_level
        LEFT JOIN outlets o ON o.id = u.outlet_id
        LEFT JOIN user_stats us ON us.user_id = u.id
        WHERE u.role = 0
      `;
    }
    if (outletId) {
      query += ' AND u.outlet_id = ?';
      params.push(parseInt(outletId));
    } else if (cityId) {
      query += ' AND u.city_id = ?';
      params.push(parseInt(cityId));
    } else if (province) {
      query += ' AND u.province = ?';
      params.push(province);
    }
    if (metric === 'file_count' || metric === 'storage_used') {
      query += ' GROUP BY u.id HAVING value > 0';
    }
    const limitNum = parseInt(limit) || 20;
    query += ` ORDER BY value DESC LIMIT ${limitNum}`;
    const [leaderboard] = await pool.execute(query, params);
    Logger.operation('ADMIN_GET_LEADERBOARD', req.user.id, { metric, period, limit, province, cityId, outletId });
    res.json({ success: true, leaderboard });
  } catch (error) {
    Logger.error('Get leaderboard error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '获取排行榜失败: ' + error.message));
  }
});

module.exports = router;
