const express = require('express');
const router = express.Router();
const { queryAll, queryOne } = require('../db');

// 获取日统计
router.get('/daily', (req, res) => {
  try {
    const date = req.query.date || new Date().toISOString().split('T')[0];

    // 获取每个商品的日统计
    const productStats = queryAll(
      'SELECT * FROM daily_stats WHERE date = ? ORDER BY total_amount DESC',
      [date]
    );

    // 获取当日汇总
    const summary = queryOne(`
      SELECT
        COUNT(DISTINCT o.id) as order_count,
        COALESCE(SUM(o.total), 0) as total_revenue,
        COALESCE(SUM(ds.total_quantity), 0) as total_items
      FROM daily_stats ds
      LEFT JOIN orders o ON date(o.created_at) = ds.date
      WHERE ds.date = ?
    `, [date]);

    // 获取当日订单列表
    const orders = queryAll(
      "SELECT id, order_no, total, status, payment_method, created_at FROM orders WHERE date(created_at) = ? ORDER BY created_at DESC",
      [date]
    );

    res.json({
      success: true,
      data: {
        date,
        summary: {
          orderCount: summary ? summary.order_count : 0,
          totalRevenue: summary ? summary.total_revenue : 0,
          totalItems: summary ? summary.total_items : 0
        },
        productStats,
        orders
      }
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// 获取日期范围统计
router.get('/range', (req, res) => {
  try {
    const { from, to } = req.query;
    if (!from || !to) {
      return res.status(400).json({ success: false, error: '请提供from和to日期参数' });
    }

    // 每日汇总
    const dailySummary = queryAll(`
      SELECT
        date,
        COUNT(DISTINCT o.id) as order_count,
        COALESCE(SUM(o.total), 0) as total_revenue,
        COALESCE(SUM(ds.total_quantity), 0) as total_items
      FROM daily_stats ds
      LEFT JOIN orders o ON date(o.created_at) = ds.date
      WHERE ds.date BETWEEN ? AND ?
      GROUP BY ds.date
      ORDER BY ds.date DESC
    `, [from, to]);

    // 按商品汇总
    const productSummary = queryAll(`
      SELECT
        product_id,
        product_name,
        SUM(total_quantity) as total_quantity,
        SUM(total_amount) as total_amount
      FROM daily_stats
      WHERE date BETWEEN ? AND ?
      GROUP BY product_id
      ORDER BY total_amount DESC
    `, [from, to]);

    // 总计
    const grandTotal = queryOne(`
      SELECT
        COUNT(DISTINCT ds.date) as total_days,
        COALESCE(SUM(ds.total_amount), 0) as total_revenue,
        COALESCE(SUM(ds.total_quantity), 0) as total_items
      FROM daily_stats ds
      WHERE ds.date BETWEEN ? AND ?
    `, [from, to]);

    res.json({
      success: true,
      data: {
        from,
        to,
        grandTotal: grandTotal || { total_days: 0, total_revenue: 0, total_items: 0 },
        dailySummary,
        productSummary
      }
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// 获取今日实时统计
router.get('/today', (req, res) => {
  try {
    const today = new Date().toISOString().split('T')[0];

    const orderCountResult = queryOne(
      "SELECT COUNT(*) as count FROM orders WHERE date(created_at) = ?",
      [today]
    );

    const revenueResult = queryOne(
      "SELECT COALESCE(SUM(total), 0) as total FROM orders WHERE date(created_at) = ?",
      [today]
    );

    res.json({
      success: true,
      data: {
        date: today,
        orderCount: orderCountResult ? orderCountResult.count : 0,
        totalRevenue: revenueResult ? revenueResult.total : 0
      }
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

module.exports = router;
