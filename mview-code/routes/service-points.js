// 服务网点相关路由
const express = require('express');
const router = express.Router();
const { getPool } = require('../models/db');
const Logger = require('../utils/logger');
const { createError, ERROR_CODES } = require('../utils/error-handler');
const { requireAuth, optionalAuth } = require('../middleware/auth');

// 获取用户默认网点（用于预约）
router.get('/my-default', requireAuth, async (req, res) => {
  try {
    const userId = req.user.id;
    const pool = getPool();
    
    // 获取用户的网点信息（只返回启用状态的网点）
    const [users] = await pool.execute(
      `SELECT u.outlet_id, o.id as outlet_id_db, o.name, o.address, o.phone, o.city_id, o.status, c.name as city_name, c.province
       FROM users u
       LEFT JOIN outlets o ON o.id = u.outlet_id AND o.status = 1
       LEFT JOIN cities c ON c.id = o.city_id
       WHERE u.id = ?`,
      [userId]
    );
    
    if (users.length === 0 || !users[0].outlet_id || !users[0].outlet_id_db) {
      return res.json({
        success: true,
        hasDefault: false,
        servicePoint: null
      });
    }
    
    const user = users[0];
    
    // 检查网点状态
    if (user.status !== 1) {
      return res.json({
        success: true,
        hasDefault: false,
        servicePoint: null
      });
    }
    
    res.json({
      success: true,
      hasDefault: true,
      servicePoint: {
        id: user.outlet_id_db,
        name: user.name,
        address: user.address || '',
        phone: user.phone || '',
        province: user.province || '',
        cityId: user.city_id,
        cityName: user.city_name || ''
      }
    });
  } catch (error) {
    Logger.error('Get user default service point error', { 
      error: error.message, 
      stack: error.stack,
      userId: req.user?.id 
    });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '获取默认网点失败: ' + error.message));
  }
});

// 获取可预约时间（网点预约时间查询）
router.get('/:outletId/available-times', optionalAuth, async (req, res) => {
  try {
    const { outletId } = req.params;
    const { date } = req.query; // 可选，不传则返回未来5天的可预约时间
    
    const pool = getPool();
    
    // 验证网点存在并获取可预约时间设置
    const [outlets] = await pool.execute('SELECT id, name, work_hours FROM outlets WHERE id = ? AND status = 1', [outletId]);
    if (outlets.length === 0) {
      return res.status(404).json(createError(ERROR_CODES.NOT_FOUND, '网点不存在或已停用'));
    }
    
    const outlet = outlets[0];
    let workHoursConfig = null;
    
    // 解析网点的可预约时间设置
    if (outlet.work_hours) {
      try {
        workHoursConfig = typeof outlet.work_hours === 'string' 
          ? JSON.parse(outlet.work_hours) 
          : outlet.work_hours;
      } catch (e) {
        Logger.warn('Failed to parse work_hours', { outletId, error: e.message });
      }
    }
    
    // 生成未来5天的可预约时间（每小时一个时间段）
    const availableTimes = [];
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const daysToShow = 5;
    
    // 根据网点设置或默认值生成工作时间段
    let workHours = [];
    if (workHoursConfig && workHoursConfig.timeSlots && Array.isArray(workHoursConfig.timeSlots)) {
      // 使用网点设置的时间段
      workHours = workHoursConfig.timeSlots.map(slot => ({
        start: slot.start,
        end: slot.end,
        display: `${slot.start}-${slot.end}`
      }));
    } else {
      // 默认时间段：9:00-18:00，每小时一个时间段，但排除12:00-13:00休息时间
      for (let hour = 9; hour < 18; hour++) {
        // 跳过12:00-13:00的休息时间
        if (hour === 12) {
          continue;
        }
        const startHour = String(hour).padStart(2, '0');
        const endHour = String(hour + 1).padStart(2, '0');
        workHours.push({
          start: `${startHour}:00`,
          end: `${endHour}:00`,
          display: `${startHour}:00-${endHour}:00`
        });
      }
    }
    
    // 获取最大预约数
    const maxBookingsPerSlot = workHoursConfig?.maxBookingsPerSlot || 2;
    
    for (let i = 1; i <= daysToShow; i++) {
      const checkDate = new Date(today);
      checkDate.setDate(today.getDate() + i);
      const dateStr = checkDate.toISOString().split('T')[0];
      
      // 如果指定了日期，只返回该日期的
      if (date && dateStr !== date) {
        continue;
      }
      
      // 检查是否是固定休息日
      if (workHoursConfig?.weeklyRestDays && Array.isArray(workHoursConfig.weeklyRestDays)) {
        const weekday = checkDate.getDay();
        if (workHoursConfig.weeklyRestDays.includes(weekday)) {
          continue; // 跳过固定休息日
        }
      }
      
      // 确定该日期使用的时间段
      let dayWorkHours = workHours;
      if (workHoursConfig?.specificDaySchedules && workHoursConfig.specificDaySchedules[dateStr]) {
        // 使用特殊日期的时间段
        const specialSchedule = workHoursConfig.specificDaySchedules[dateStr];
        if (specialSchedule.timeSlots && Array.isArray(specialSchedule.timeSlots)) {
          dayWorkHours = specialSchedule.timeSlots.map(slot => ({
            start: slot.start,
            end: slot.end,
            display: `${slot.start}-${slot.end}`
          }));
        }
      }
      
      const dayTimes = [];
      for (const slot of dayWorkHours) {
        // 检查该时间段是否已有预约（查询该网点该日期的订单）
        const [bookings] = await pool.execute(
          `SELECT COUNT(*) as count FROM orders 
           WHERE product_type = 'service_point_shooting' 
           AND product_id = ? 
           AND status IN (0, 1, 7) 
           AND remark LIKE ?`,
          [outletId, `%"bookingDate":"${dateStr}"%"bookingTime":"${slot.display}"%`]
        );
        
        const bookingCount = bookings[0].count || 0;
        const isAvailable = bookingCount < maxBookingsPerSlot;
        
        dayTimes.push({
          time: slot.display,
          start: slot.start,
          end: slot.end,
          available: isAvailable,
          bookedCount: bookingCount,
          maxBookings: maxBookingsPerSlot
        });
      }
      
      // 格式化日期显示
      const weekdayMap = ['日', '一', '二', '三', '四', '五', '六'];
      const weekday = weekdayMap[checkDate.getDay()];
      const month = String(checkDate.getMonth() + 1).padStart(2, '0');
      const day = String(checkDate.getDate()).padStart(2, '0');
      
      availableTimes.push({
        date: dateStr,
        dateText: `${month}-${day} 周${weekday}`,
        times: dayTimes
      });
    }
    
    res.json({
      success: true,
      outletId: parseInt(outletId),
      outletName: outlets[0].name,
      availableTimes: date ? availableTimes[0] : availableTimes
    });
  } catch (error) {
    Logger.error('Get available times error', { error: error.message });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '获取可预约时间失败'));
  }
});

// 按城市获取网点列表（公开接口，用于用户预约）
router.get('/by-city', optionalAuth, async (req, res) => {
  try {
    const { cityId } = req.query;
    
    if (!cityId) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '请指定城市ID'));
    }
    
    const { getOutletList } = require('../models/location');
    
    // 只返回启用状态的网点，不需要分页
    const result = await getOutletList({
      page: 1,
      pageSize: 1000,
      search: '',
      cityId: parseInt(cityId),
      status: 1 // 只返回启用的网点
    });
    
    // 返回网点列表
    res.json({
      success: true,
      outlets: result.outlets || []
    });
  } catch (error) {
    Logger.error('Get outlets by city error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '获取网点列表失败'));
  }
});

// 获取网点详情（公开接口，用于用户预约）
router.get('/:outletId', optionalAuth, async (req, res) => {
  try {
    const outletId = parseInt(req.params.outletId);
    if (isNaN(outletId)) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '无效的网点ID'));
    }
    
    const { getOutletById } = require('../models/location');
    const outlet = await getOutletById(outletId);
    
    if (!outlet) {
      return res.status(404).json(createError(ERROR_CODES.NOT_FOUND, '网点不存在'));
    }
    
    // 只返回启用状态的网点
    if (outlet.status !== 1) {
      return res.status(404).json(createError(ERROR_CODES.NOT_FOUND, '网点已停用'));
    }
    
    res.json({ success: true, outlet });
  } catch (error) {
    Logger.error('Get service point error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '获取网点信息失败'));
  }
});

// 获取网点列表（公开接口，用于用户预约）
router.get('/', optionalAuth, async (req, res) => {
  try {
    const { province } = req.query;
    
    if (!province) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '请指定省份'));
    }
    
    const { getOutletList } = require('../models/location');
    
    // 只返回启用状态的网点，不需要分页
    const result = await getOutletList({
      page: 1,
      pageSize: 1000,
      search: '',
      province: province,
      status: 1 // 只返回启用的网点
    });
    
    // 返回网点列表
    res.json({
      success: true,
      servicePoints: result.outlets || []
    });
  } catch (error) {
    Logger.error('Get service points error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '获取网点列表失败'));
  }
});

module.exports = router;

