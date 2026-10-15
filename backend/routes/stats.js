const express = require('express');
const router = express.Router();
const { queryAll, queryOne, localDateStr } = require('../db');

// 获取日统计
router.get('/daily', async (req, res) => {
  try {
    const date = req.query.date || localDateStr();

    const productStats = await queryAll(
      'SELECT * FROM daily_stats WHERE date = ? ORDER BY total_amount DESC',
      [date]
    );

    // 汇总分别独立查询（避免 JOIN 导致营业额按商品数翻倍）
    const orderCountResult = await queryOne(
      "SELECT COUNT(*) as count FROM orders WHERE date(created_at) = ?",
      [date]
    );
    const revenueResult = await queryOne(
      "SELECT COALESCE(SUM(total), 0) as total FROM orders WHERE date(created_at) = ?",
      [date]
    );
    const itemsResult = await queryOne(
      "SELECT COALESCE(SUM(total_quantity), 0) as total FROM daily_stats WHERE date = ?",
      [date]
    );

    const orders = await queryAll(
      "SELECT id, order_no, total, status, payment_method, created_at FROM orders WHERE date(created_at) = ? ORDER BY created_at DESC",
      [date]
    );

    res.json({
      success: true,
      data: {
        date,
        summary: {
          orderCount: orderCountResult ? orderCountResult.count : 0,
          totalRevenue: revenueResult ? revenueResult.total : 0,
          totalItems: itemsResult ? itemsResult.total : 0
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
router.get('/range', async (req, res) => {
  try {
    const { from, to } = req.query;
    if (!from || !to) {
      return res.status(400).json({ success: false, error: '请提供from和to日期参数' });
    }

    // 订单按日汇总（独立查询，避免 JOIN 膨胀）
    const orderDaily = await queryAll(`
      SELECT date(created_at) as date, COUNT(*) as order_count, COALESCE(SUM(total), 0) as total_revenue
      FROM orders
      WHERE date(created_at) BETWEEN ? AND ?
      GROUP BY date(created_at)
      ORDER BY date(created_at) DESC
    `, [from, to]);

    // 件数按日汇总
    const itemsDaily = await queryAll(`
      SELECT date, COALESCE(SUM(total_quantity), 0) as total_items
      FROM daily_stats
      WHERE date BETWEEN ? AND ?
      GROUP BY date
    `, [from, to]);

    // 合并为每日汇总
    const itemsMap = {};
    itemsDaily.forEach(r => { itemsMap[r.date] = r.total_items; });
    const dailySummary = orderDaily.map(r => ({
      date: r.date,
      order_count: r.order_count,
      total_revenue: r.total_revenue,
      total_items: itemsMap[r.date] || 0
    }));

    const productSummary = await queryAll(`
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

    const gtRevenue = await queryOne(
      "SELECT COALESCE(SUM(total), 0) as total FROM orders WHERE date(created_at) BETWEEN ? AND ?",
      [from, to]
    );
    const gtItems = await queryOne(
      "SELECT COALESCE(SUM(total_quantity), 0) as total FROM daily_stats WHERE date BETWEEN ? AND ?",
      [from, to]
    );
    const gtDays = await queryOne(
      "SELECT COUNT(DISTINCT date) as total_days FROM daily_stats WHERE date BETWEEN ? AND ?",
      [from, to]
    );

    res.json({
      success: true,
      data: {
        from,
        to,
        grandTotal: {
          total_days: gtDays ? gtDays.total_days : 0,
          total_revenue: gtRevenue ? gtRevenue.total : 0,
          total_items: gtItems ? gtItems.total : 0
        },
        dailySummary,
        productSummary
      }
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// 获取今日实时统计
router.get('/today', async (req, res) => {
  try {
    const today = localDateStr();

    const orderCountResult = await queryOne(
      "SELECT COUNT(*) as count FROM orders WHERE date(created_at) = ?",
      [today]
    );

    const revenueResult = await queryOne(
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
