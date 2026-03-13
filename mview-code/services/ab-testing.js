/**
 * A/B测试框架
 * 
 * 功能：
 * 1. 创建和管理A/B测试
 * 2. 用户分流（随机分配或基于用户特征）
 * 3. 事件追踪和结果分析
 * 4. 自动判断获胜组
 */

const { getPool } = require('../models/db');
const Logger = require('../utils/logger');

/**
 * 创建A/B测试
 */
async function createABTest(testData) {
  const pool = getPool();
  const {
    testName,
    testType, // 'prompt_version', 'model', 'parameter', etc.
    description,
    agentId = null,
    variantAConfig,
    variantBConfig,
    trafficSplit = 50.0, // A组流量占比
    userSegment = null,
    primaryMetric = 'user_satisfaction',
    secondaryMetrics = [],
    createdBy
  } = testData;

  try {
    // 确保表存在
    await pool.execute(`
      CREATE TABLE IF NOT EXISTS ab_tests (
        id INT PRIMARY KEY AUTO_INCREMENT,
        test_name VARCHAR(200) NOT NULL,
        test_type VARCHAR(50) NOT NULL,
        description TEXT,
        agent_id INT NULL,
        variant_a_config JSON NOT NULL,
        variant_b_config JSON NOT NULL,
        traffic_split DECIMAL(5,2) DEFAULT 50.00,
        user_segment VARCHAR(50) NULL,
        status ENUM('draft', 'running', 'paused', 'completed', 'archived') DEFAULT 'draft',
        start_date DATETIME NULL,
        end_date DATETIME NULL,
        primary_metric VARCHAR(100) DEFAULT 'user_satisfaction',
        secondary_metrics JSON NULL,
        variant_a_results JSON NULL,
        variant_b_results JSON NULL,
        winner VARCHAR(1) NULL,
        confidence_level DECIMAL(5,2) NULL,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        created_by INT,
        INDEX idx_agent (agent_id),
        INDEX idx_status (status),
        INDEX idx_created (created_at)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
    `);

    const [result] = await pool.execute(
      `INSERT INTO ab_tests 
       (test_name, test_type, description, agent_id, variant_a_config, variant_b_config,
        traffic_split, user_segment, primary_metric, secondary_metrics, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        testName,
        testType,
        description || null,
        agentId,
        JSON.stringify(variantAConfig),
        JSON.stringify(variantBConfig),
        trafficSplit,
        userSegment || null,
        primaryMetric,
        JSON.stringify(secondaryMetrics),
        createdBy
      ]
    );

    Logger.info('A/B测试已创建', { testId: result.insertId, testName });
    return result.insertId;
  } catch (error) {
    Logger.error('创建A/B测试失败', { error: error.message, testData });
    throw error;
  }
}

/**
 * 为用户分配测试组（A或B）
 */
async function assignUserToVariant(testId, userId) {
  const pool = getPool();
  
  try {
    // 确保表存在
    await pool.execute(`
      CREATE TABLE IF NOT EXISTS ab_test_assignments (
        id INT PRIMARY KEY AUTO_INCREMENT,
        test_id INT NOT NULL,
        user_id INT NOT NULL,
        variant VARCHAR(1) NOT NULL,
        assigned_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        UNIQUE KEY unique_test_user (test_id, user_id),
        INDEX idx_test (test_id),
        INDEX idx_user (user_id)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
    `);

    // 检查是否已分配
    const [existing] = await pool.execute(
      'SELECT variant FROM ab_test_assignments WHERE test_id = ? AND user_id = ?',
      [testId, userId]
    );

    if (existing.length > 0) {
      return existing[0].variant; // 返回已分配的组
    }

    // 获取测试配置
    const [tests] = await pool.execute(
      'SELECT traffic_split, status FROM ab_tests WHERE id = ?',
      [testId]
    );

    if (tests.length === 0) {
      throw new Error('测试不存在');
    }

    const test = tests[0];
    if (test.status !== 'running') {
      throw new Error('测试未运行中');
    }

    // 根据流量分配决定组
    const split = parseFloat(test.traffic_split) || 50.0;
    const variant = Math.random() * 100 < split ? 'A' : 'B';

    // 保存分配
    await pool.execute(
      'INSERT INTO ab_test_assignments (test_id, user_id, variant) VALUES (?, ?, ?)',
      [testId, userId, variant]
    );

    return variant;
  } catch (error) {
    Logger.error('分配测试组失败', { error: error.message, testId, userId });
    throw error;
  }
}

/**
 * 记录测试事件
 */
async function recordTestEvent(testId, userId, eventType, eventValue = null, metadata = null) {
  const pool = getPool();
  
  try {
    // 确保表存在
    await pool.execute(`
      CREATE TABLE IF NOT EXISTS ab_test_events (
        id INT PRIMARY KEY AUTO_INCREMENT,
        test_id INT NOT NULL,
        user_id INT NOT NULL,
        variant VARCHAR(1) NOT NULL,
        event_type VARCHAR(50) NOT NULL,
        event_value DECIMAL(10,2) NULL,
        metadata JSON NULL,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        INDEX idx_test_user (test_id, user_id),
        INDEX idx_test_variant (test_id, variant),
        INDEX idx_event_type (event_type),
        INDEX idx_created (created_at)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
    `);

    // 获取用户分配的组
    const [assignments] = await pool.execute(
      'SELECT variant FROM ab_test_assignments WHERE test_id = ? AND user_id = ?',
      [testId, userId]
    );

    if (assignments.length === 0) {
      // 如果未分配，先分配
      const variant = await assignUserToVariant(testId, userId);
      await pool.execute(
        `INSERT INTO ab_test_events (test_id, user_id, variant, event_type, event_value, metadata)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [testId, userId, variant, eventType, eventValue, metadata ? JSON.stringify(metadata) : null]
      );
    } else {
      const variant = assignments[0].variant;
      await pool.execute(
        `INSERT INTO ab_test_events (test_id, user_id, variant, event_type, event_value, metadata)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [testId, userId, variant, eventType, eventValue, metadata ? JSON.stringify(metadata) : null]
      );
    }
  } catch (error) {
    Logger.error('记录测试事件失败', { error: error.message, testId, userId, eventType });
    // 不抛出错误，避免影响主流程
  }
}

/**
 * 分析测试结果
 */
async function analyzeTestResults(testId) {
  const pool = getPool();
  
  try {
    // 获取测试配置
    const [tests] = await pool.execute(
      'SELECT primary_metric, secondary_metrics FROM ab_tests WHERE id = ?',
      [testId]
    );

    if (tests.length === 0) {
      throw new Error('测试不存在');
    }

    const test = tests[0];
    const primaryMetric = test.primary_metric || 'user_satisfaction';

    // 计算A组和B组的主要指标
    let metricQuery = '';
    if (primaryMetric === 'user_satisfaction') {
      // 好评率 = 正面反馈 / 总反馈
      metricQuery = `
        SELECT 
          variant,
          COUNT(CASE WHEN event_type = 'positive_feedback' THEN 1 END) as positive_count,
          COUNT(CASE WHEN event_type = 'negative_feedback' THEN 1 END) as negative_count,
          COUNT(CASE WHEN event_type IN ('positive_feedback', 'negative_feedback') THEN 1 END) as total_feedback,
          CASE 
            WHEN COUNT(CASE WHEN event_type IN ('positive_feedback', 'negative_feedback') THEN 1 END) > 0
            THEN COUNT(CASE WHEN event_type = 'positive_feedback' THEN 1 END) * 100.0 / 
                 COUNT(CASE WHEN event_type IN ('positive_feedback', 'negative_feedback') THEN 1 END)
            ELSE 0
          END as satisfaction_rate
        FROM ab_test_events
        WHERE test_id = ?
        GROUP BY variant
      `;
    } else if (primaryMetric === 'message_count') {
      // 消息数量
      metricQuery = `
        SELECT 
          variant,
          COUNT(*) as message_count,
          COUNT(DISTINCT user_id) as unique_users
        FROM ab_test_events
        WHERE test_id = ? AND event_type = 'message_sent'
        GROUP BY variant
      `;
    } else {
      // 通用：事件值平均值
      metricQuery = `
        SELECT 
          variant,
          AVG(event_value) as avg_value,
          COUNT(*) as event_count
        FROM ab_test_events
        WHERE test_id = ? AND event_type = ?
        GROUP BY variant
      `;
    }

    const [results] = await pool.execute(metricQuery, [testId]);

    const variantA = results.find(r => r.variant === 'A');
    const variantB = results.find(r => r.variant === 'B');

    // 计算置信度（简化版：基于样本量）
    let confidence = 0;
    let winner = null;

    if (variantA && variantB) {
      const aValue = variantA.satisfaction_rate || variantA.avg_value || variantA.message_count || 0;
      const bValue = variantB.satisfaction_rate || variantB.avg_value || variantB.message_count || 0;
      const aCount = variantA.total_feedback || variantA.event_count || 0;
      const bCount = variantB.total_feedback || variantB.event_count || 0;

      // 简单的置信度计算（需要至少50个样本）
      if (aCount >= 50 && bCount >= 50) {
        const diff = Math.abs(aValue - bValue);
        const threshold = 5; // 5%差异阈值
        
        if (diff > threshold) {
          winner = aValue > bValue ? 'A' : 'B';
          confidence = Math.min(95, 50 + (diff / threshold) * 10); // 简化计算
        }
      }
    }

    // 更新测试结果
    await pool.execute(
      `UPDATE ab_tests 
       SET variant_a_results = ?,
           variant_b_results = ?,
           winner = ?,
           confidence_level = ?
       WHERE id = ?`,
      [
        JSON.stringify(variantA || {}),
        JSON.stringify(variantB || {}),
        winner,
        confidence,
        testId
      ]
    );

    return {
      variantA: variantA || {},
      variantB: variantB || {},
      winner,
      confidence
    };
  } catch (error) {
    Logger.error('分析测试结果失败', { error: error.message, testId });
    throw error;
  }
}

/**
 * 启动测试
 */
async function startTest(testId) {
  const pool = getPool();
  
  await pool.execute(
    'UPDATE ab_tests SET status = "running", start_date = NOW() WHERE id = ?',
    [testId]
  );
  
  Logger.info('A/B测试已启动', { testId });
}

/**
 * 停止测试并分析结果
 */
async function stopTest(testId) {
  const pool = getPool();
  
  // 分析结果
  await analyzeTestResults(testId);
  
  // 更新状态
  await pool.execute(
    'UPDATE ab_tests SET status = "completed", end_date = NOW() WHERE id = ?',
    [testId]
  );
  
  Logger.info('A/B测试已停止', { testId });
}

/**
 * 获取测试列表
 */
async function getTests(options = {}) {
  const pool = getPool();
  const { agentId = null, status = null, limit = 50 } = options;
  
  try {
    let sql = 'SELECT * FROM ab_tests WHERE 1=1';
    const params = [];

    if (agentId) {
      sql += ' AND agent_id = ?';
      params.push(agentId);
    }
    if (status) {
      sql += ' AND status = ?';
      params.push(status);
    }

    sql += ' ORDER BY created_at DESC LIMIT ?';
    params.push(limit);

    const [rows] = await pool.execute(sql, params);
    
    return rows.map(row => ({
      ...row,
      variantAConfig: row.variant_a_config ? JSON.parse(row.variant_a_config) : null,
      variantBConfig: row.variant_b_config ? JSON.parse(row.variant_b_config) : null,
      secondaryMetrics: row.secondary_metrics ? JSON.parse(row.secondary_metrics) : [],
      variantAResults: row.variant_a_results ? JSON.parse(row.variant_a_results) : null,
      variantBResults: row.variant_b_results ? JSON.parse(row.variant_b_results) : null
    }));
  } catch (error) {
    if (error.code === 'ER_NO_SUCH_TABLE') {
      return [];
    }
    Logger.error('获取测试列表失败', { error: error.message });
    return [];
  }
}

module.exports = {
  createABTest,
  assignUserToVariant,
  recordTestEvent,
  analyzeTestResults,
  startTest,
  stopTest,
  getTests
};
