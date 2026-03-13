/**
 * 管理后台：地理位置管理（省份、城市、网点、手机号归属地）
 */
const express = require('express');
const router = express.Router();
const { requireAuth, requireAdmin } = require('../../middleware/auth');
const { createError, ERROR_CODES } = require('../../utils/error-handler');
const Logger = require('../../utils/logger');
const { getPool } = require('../../models/db');
const {
  getProvinceList,
  getCitiesByProvince,
  getCityList,
  getOutletList,
  getOutletById,
  createOutlet,
  updateOutlet,
  suggestOutletCode,
  getOutletDistribution,
  getOutletStatistics,
  getCityStatistics,
  filterUserQueryByAdminLevel
} = require('../../models/location');

router.get('/provinces', requireAuth, requireAdmin, async (req, res) => {
  try {
    const provinces = await getProvinceList();
    res.json({ success: true, provinces });
  } catch (error) {
    Logger.error('Admin get provinces error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '获取省份列表失败'));
  }
});

router.get('/cities/by-province', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { province } = req.query;
    if (!province) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '缺少省份参数'));
    }
    const cities = await getCitiesByProvince(province);
    res.json({ success: true, cities });
  } catch (error) {
    Logger.error('Admin get cities by province error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '获取城市列表失败'));
  }
});

router.get('/cities', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { page, pageSize, search, status } = req.query;
    const result = await getCityList({
      page: parseInt(page) || 1,
      pageSize: parseInt(pageSize) || 20,
      search: search || '',
      status: status !== undefined ? parseInt(status) : null
    });
    res.json({ success: true, ...result });
  } catch (error) {
    Logger.error('Admin get cities error', { error: error.message, stack: error.stack });
    res.json({ success: true, cities: [], total: 0, page: 1, pageSize: 20, totalPages: 0 });
  }
});

router.get('/cities/:id/statistics', requireAuth, requireAdmin, async (req, res) => {
  try {
    const cityId = parseInt(req.params.id);
    if (isNaN(cityId)) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '无效的城市ID'));
    }
    const filteredOptions = filterUserQueryByAdminLevel(req.user, { cityId });
    if (filteredOptions === null) {
      return res.status(403).json(createError(ERROR_CODES.FORBIDDEN, '无权限访问'));
    }
    if (filteredOptions.cityId && filteredOptions.cityId !== cityId) {
      return res.status(403).json(createError(ERROR_CODES.FORBIDDEN, '无权限查看该城市的统计信息'));
    }
    const stats = await getCityStatistics(cityId);
    if (!stats) {
      return res.status(404).json(createError(ERROR_CODES.NOT_FOUND, '城市统计信息不存在'));
    }
    Logger.operation('ADMIN_GET_CITY_STATISTICS', req.user.id, { cityId });
    res.json({ success: true, statistics: stats });
  } catch (error) {
    Logger.error('Admin get city statistics error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '获取城市统计信息失败'));
  }
});

router.get('/cities/:id', requireAuth, requireAdmin, async (req, res) => {
  try {
    const cityId = parseInt(req.params.id);
    if (isNaN(cityId)) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '城市ID无效'));
    }
    const pool = getPool();
    const [rows] = await pool.execute(
      'SELECT id, code, name, province, region, status FROM cities WHERE id = ?',
      [cityId]
    );
    if (rows.length === 0) {
      return res.status(404).json(createError(ERROR_CODES.NOT_FOUND, '城市不存在'));
    }
    res.json({ success: true, city: rows[0] });
  } catch (error) {
    Logger.error('Admin get city by ID error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '获取城市信息失败'));
  }
});

router.get('/outlets/distribution', requireAuth, requireAdmin, async (req, res) => {
  try {
    const outlets = await getOutletDistribution();
    res.json({ success: true, outlets });
  } catch (error) {
    Logger.error('Admin get outlets distribution error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '获取网点分布失败'));
  }
});

router.get('/outlets/suggest-code', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { cityId } = req.query;
    if (!cityId) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '缺少城市ID'));
    }
    const code = await suggestOutletCode(parseInt(cityId));
    res.json({ success: true, code });
  } catch (error) {
    Logger.error('Admin suggest outlet code error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '生成网点代码失败'));
  }
});

router.get('/outlets/:id/statistics', requireAuth, requireAdmin, async (req, res) => {
  try {
    const outletId = parseInt(req.params.id);
    if (isNaN(outletId)) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '无效的网点ID'));
    }
    const filteredOptions = filterUserQueryByAdminLevel(req.user, { outletId });
    if (filteredOptions === null) {
      return res.status(403).json(createError(ERROR_CODES.FORBIDDEN, '无权限访问'));
    }
    if (filteredOptions.outletId && filteredOptions.outletId !== outletId) {
      return res.status(403).json(createError(ERROR_CODES.FORBIDDEN, '无权限查看该网点的统计信息'));
    }
    const stats = await getOutletStatistics(outletId);
    if (!stats) {
      return res.status(404).json(createError(ERROR_CODES.NOT_FOUND, '网点统计信息不存在'));
    }
    Logger.operation('ADMIN_GET_OUTLET_STATISTICS', req.user.id, { outletId });
    res.json({ success: true, statistics: stats });
  } catch (error) {
    Logger.error('Admin get outlet statistics error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '获取网点统计信息失败'));
  }
});

router.get('/outlets/:id', requireAuth, requireAdmin, async (req, res) => {
  try {
    const outletId = parseInt(req.params.id);
    if (isNaN(outletId)) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '无效的网点ID'));
    }
    const outlet = await getOutletById(outletId);
    if (!outlet) {
      return res.status(404).json(createError(ERROR_CODES.NOT_FOUND, '网点不存在'));
    }
    res.json({ success: true, outlet });
  } catch (error) {
    Logger.error('Admin get outlet error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '获取网点信息失败'));
  }
});

router.get('/outlets', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { page, pageSize, search, cityId, province, status } = req.query;
    const result = await getOutletList({
      page: parseInt(page) || 1,
      pageSize: parseInt(pageSize) || 20,
      search: search || '',
      cityId: cityId ? parseInt(cityId) : null,
      province: province || null,
      status: status !== undefined ? parseInt(status) : null
    });
    res.json({ success: true, ...result });
  } catch (error) {
    Logger.error('Admin get outlets error', { error: error.message, stack: error.stack });
    res.json({ success: true, outlets: [], total: 0, page: 1, pageSize: 20, totalPages: 0 });
  }
});

router.post('/outlets', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { cityId, code, name, address, phone, status } = req.body;
    const pool = getPool();
    if (code) {
      const [codeRows] = await pool.execute(
        'SELECT id, name FROM outlets WHERE code = ? AND status != -1',
        [code]
      );
      if (codeRows.length > 0) {
        return res.status(400).json(createError(
          ERROR_CODES.INVALID_REQUEST,
          `网点代码"${code}"已被使用（网点：${codeRows[0].name}），请使用其他代码`
        ));
      }
    }
    if (name) {
      const [nameRows] = await pool.execute(
        'SELECT id, code FROM outlets WHERE name = ? AND status != -1',
        [name]
      );
      if (nameRows.length > 0) {
        return res.status(400).json(createError(
          ERROR_CODES.INVALID_REQUEST,
          `网点名称"${name}"已被使用（代码：${nameRows[0].code}），请使用其他名称`
        ));
      }
    }
    const outletId = await createOutlet({
      cityId: parseInt(cityId),
      code,
      name,
      address,
      phone,
      status: status !== undefined ? parseInt(status) : 1,
      adminUserId: req.user.id
    });
    res.json({ success: true, outletId, message: '网点创建成功' });
  } catch (error) {
    Logger.error('Admin create outlet error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '创建网点失败'));
  }
});

router.put('/outlets/:id', requireAuth, requireAdmin, async (req, res) => {
  try {
    const outletId = parseInt(req.params.id);
    if (isNaN(outletId)) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '无效的网点ID'));
    }
    const { cityId, code, name, address, phone, status } = req.body;
    const updates = {};
    if (cityId !== undefined) updates.city_id = parseInt(cityId);
    if (code !== undefined) updates.code = code;
    if (name !== undefined) updates.name = name;
    if (address !== undefined) updates.address = address;
    if (phone !== undefined) updates.phone = phone;
    if (status !== undefined) updates.status = parseInt(status);
    const pool = getPool();
    if (code) {
      const [codeRows] = await pool.execute(
        'SELECT id, name FROM outlets WHERE code = ? AND id != ? AND status != -1',
        [code, outletId]
      );
      if (codeRows.length > 0) {
        return res.status(400).json(createError(
          ERROR_CODES.INVALID_REQUEST,
          `网点代码"${code}"已被使用（网点：${codeRows[0].name}），请使用其他代码`
        ));
      }
    }
    if (name) {
      const [nameRows] = await pool.execute(
        'SELECT id, code FROM outlets WHERE name = ? AND id != ? AND status != -1',
        [name, outletId]
      );
      if (nameRows.length > 0) {
        return res.status(400).json(createError(
          ERROR_CODES.INVALID_REQUEST,
          `网点名称"${name}"已被使用（代码：${nameRows[0].code}），请使用其他名称`
        ));
      }
    }
    const success = await updateOutlet(outletId, updates);
    if (!success) {
      return res.status(404).json(createError(ERROR_CODES.NOT_FOUND, '网点不存在'));
    }
    res.json({ success: true, message: '网点更新成功' });
  } catch (error) {
    Logger.error('Admin update outlet error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '更新网点失败'));
  }
});

router.get('/fix-outlet-city-mismatch', requireAuth, requireAdmin, async (req, res) => {
  try {
    const pool = getPool();
    const [duplicateCities] = await pool.execute(`
      SELECT name, province, GROUP_CONCAT(id ORDER BY id) as all_ids, MIN(id) as correct_id
      FROM cities
      WHERE status = 1
      GROUP BY name, province
      HAVING COUNT(*) > 1
    `);
    const outletProblems = [];
    for (const dupCity of duplicateCities) {
      const allIds = dupCity.all_ids.split(',').map(id => parseInt(id));
      const correctId = dupCity.correct_id;
      const wrongIds = allIds.filter(id => id !== correctId);
      if (wrongIds.length > 0) {
        const [wrongOutlets] = await pool.execute(
          `SELECT id, code, name, city_id FROM outlets WHERE city_id IN (${wrongIds.join(',')}) AND status != -1`
        );
        if (wrongOutlets.length > 0) {
          outletProblems.push({
            cityName: dupCity.name,
            province: dupCity.province,
            correctId,
            wrongIds,
            affectedOutlets: wrongOutlets
          });
        }
      }
    }
    res.json({
      success: true,
      duplicateCities: duplicateCities.map(c => ({
        name: c.name,
        province: c.province,
        allIds: c.all_ids,
        correctId: c.correct_id
      })),
      outletProblems,
      totalAffectedOutlets: outletProblems.reduce((sum, p) => sum + p.affectedOutlets.length, 0)
    });
  } catch (error) {
    Logger.error('Fix outlet city mismatch error', { error: error.message });
    res.status(500).json({ success: false, error: error.message });
  }
});

router.post('/fix-outlet-city-mismatch', requireAuth, requireAdmin, async (req, res) => {
  try {
    const pool = getPool();
    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      const [duplicateCities] = await connection.execute(`
        SELECT name, province, GROUP_CONCAT(id ORDER BY id) as all_ids, MIN(id) as correct_id
        FROM cities
        WHERE status = 1
        GROUP BY name, province
        HAVING COUNT(*) > 1
      `);
      const updates = [];
      for (const dupCity of duplicateCities) {
        const allIds = dupCity.all_ids.split(',').map(id => parseInt(id));
        const correctId = dupCity.correct_id;
        const wrongIds = allIds.filter(id => id !== correctId);
        if (wrongIds.length > 0) {
          const [result] = await connection.execute(
            `UPDATE outlets SET city_id = ? WHERE city_id IN (${wrongIds.join(',')}) AND status != -1`,
            [correctId]
          );
          if (result.affectedRows > 0) {
            updates.push({
              cityName: dupCity.name,
              province: dupCity.province,
              correctId,
              wrongIds,
              updatedOutlets: result.affectedRows
            });
          }
        }
      }
      await connection.commit();
      res.json({
        success: true,
        message: '网点城市ID修复完成',
        updates,
        totalUpdated: updates.reduce((sum, u) => sum + u.updatedOutlets, 0)
      });
    } catch (err) {
      await connection.rollback();
      throw err;
    } finally {
      connection.release();
    }
  } catch (error) {
    Logger.error('Execute fix outlet city mismatch error', { error: error.message });
    res.status(500).json({ success: false, error: error.message });
  }
});

router.get('/outlets/generate-code', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { cityId } = req.query;
    if (!cityId) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '缺少城市ID'));
    }
    const pool = getPool();
    const [cities] = await pool.execute(
      'SELECT id, code, name, province FROM cities WHERE id = ? AND status = 1',
      [cityId]
    );
    if (cities.length === 0) {
      return res.status(404).json(createError(ERROR_CODES.INVALID_REQUEST, '城市不存在'));
    }
    const city = cities[0];
    const directControlledProvinces = ['北京', '上海', '天津', '重庆', '香港', '澳门', '香港特别行政区', '澳门特别行政区'];
    const isDirectControlled = directControlledProvinces.includes(city.province);
    let codePrefix;
    if (isDirectControlled) {
      codePrefix = city.code.toUpperCase();
    } else {
      const [provinces] = await pool.execute(
        'SELECT code FROM cities WHERE name = province AND province = ? LIMIT 1',
        [city.province]
      );
      if (provinces.length > 0) {
        const provinceCode = provinces[0].code;
        let cityCode = city.code.toUpperCase();
        if (cityCode.startsWith(provinceCode.toUpperCase())) {
          cityCode = cityCode.substring(provinceCode.length);
        }
        if (/[\u4e00-\u9fa5]/.test(cityCode)) {
          const cityNameMap = {
            '杭州': 'HZ', '宁波': 'NB', '温州': 'WZ', '嘉兴': 'JX', '湖州': 'HU',
            '绍兴': 'SX', '金华': 'JH', '衢州': 'QZ', '舟山': 'ZS', '台州': 'TZ', '丽水': 'LS',
            '南京': 'NJ', '苏州': 'SZ', '无锡': 'WX', '常州': 'CZ', '南通': 'NT',
            '广州': 'GZ', '深圳': 'SZ', '珠海': 'ZH', '东莞': 'DG', '佛山': 'FS',
            '成都': 'CD', '绵阳': 'MY', '西安': 'XA', '武汉': 'WH'
          };
          cityCode = cityNameMap[city.name] || city.name.substring(0, 2).toUpperCase();
        }
        codePrefix = provinceCode.toUpperCase() + cityCode;
      } else {
        codePrefix = city.code.toUpperCase();
      }
    }
    const pattern = `${codePrefix}%`;
    const [existingCodes] = await pool.execute(
      'SELECT code FROM outlets WHERE code LIKE ? AND status != -1 ORDER BY code DESC',
      [pattern]
    );
    let nextNumber = 1;
    if (existingCodes.length > 0) {
      const numbers = existingCodes
        .map(row => {
          const match = row.code.match(/(\d+)$/);
          return match ? parseInt(match[1]) : 0;
        })
        .filter(n => n > 0);
      if (numbers.length > 0) {
        nextNumber = Math.max(...numbers) + 1;
      }
    }
    const newCode = `${codePrefix}${String(nextNumber).padStart(3, '0')}`;
    res.json({
      success: true,
      code: newCode,
      prefix: codePrefix,
      number: nextNumber,
      cityName: city.name,
      province: city.province
    });
  } catch (error) {
    Logger.error('Generate outlet code error', { error: error.message });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '生成网点代码失败'));
  }
});

router.get('/phone-location', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { phone } = req.query;
    if (!phone) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '缺少手机号参数'));
    }
    const phonePrefix = phone.substring(0, 7);
    const pool = getPool();
    const [rows] = await pool.execute(
      'SELECT id, name FROM cities WHERE FIND_IN_SET(?, phone_prefixes) > 0 LIMIT 1',
      [phonePrefix]
    );
    if (rows.length > 0) {
      res.json({ success: true, city: rows[0] });
    } else {
      res.json({ success: true, city: null });
    }
  } catch (error) {
    Logger.error('Admin phone location error', { error: error.message, stack: error.stack });
    res.json({ success: true, city: null });
  }
});

module.exports = router;
