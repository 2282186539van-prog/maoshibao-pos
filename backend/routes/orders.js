const express = require('express');
const router = express.Router();
const { queryAll, queryOne, execute, transaction, lastInsertId } = require('../db');

// 创建订单
router.post('/', (req, res) => {
  try {
    const { orderNo, items, total, status, paymentMethod } = req.body;

    if (!items || !Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ success: false, error: '订单必须包含商品' });
    }

    let orderId;
    transaction(() => {
      // 插入订单
      execute(
        'INSERT INTO orders (order_no, total, status, payment_method) VALUES (?, ?, ?, ?)',
        [orderNo, total, status || 'completed', paymentMethod || 'cash']
      );
      orderId = lastInsertId();

      // 插入订单明细并减库存
      for (const item of items) {
        execute(
          'INSERT INTO order_items (order_id, product_id, product_name, quantity, price, total) VALUES (?, ?, ?, ?, ?, ?)',
          [orderId, item.productId, item.name, item.quantity, item.price, item.total]
        );

        // 扣减库存（确保不超卖）
        execute(
          'UPDATE products SET stock = MAX(0, stock - ?), updated_at = CURRENT_TIMESTAMP WHERE id = ?',
          [item.quantity, item.productId]
        );
      }

      // 更新日统计
      const today = new Date().toISOString().split('T')[0];
      for (const item of items) {
        // UPSERT: 先查是否存在
        const existing = queryOne(
          'SELECT id FROM daily_stats WHERE date = ? AND product_id = ?',
          [today, item.productId]
        );
        if (existing) {
          execute(
            'UPDATE daily_stats SET total_quantity = total_quantity + ?, total_amount = total_amount + ? WHERE id = ?',
            [item.quantity, item.total, existing.id]
          );
        } else {
          execute(
            'INSERT INTO daily_stats (date, product_id, product_name, total_quantity, total_amount) VALUES (?, ?, ?, ?, ?)',
            [today, item.productId, item.name, item.quantity, item.total]
          );
        }
      }
    });

    res.json({ success: true, data: { id: orderId, orderNo } });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// 获取订单列表
router.get('/', (req, res) => {
  try {
    const { date, startDate, endDate, page, pageSize } = req.query;
    let whereClause = 'WHERE 1=1';
    const params = [];

    if (date) {
      whereClause += ' AND date(created_at) = ?';
      params.push(date);
    }
    if (startDate && endDate) {
      whereClause += ' AND date(created_at) BETWEEN ? AND ?';
      params.push(startDate, endDate);
    }

    // 获取总数
    const countResult = queryOne(
      `SELECT COUNT(*) as total FROM orders ${whereClause}`,
      params
    );
    const total = countResult ? countResult.total : 0;

    // 分页
    const pageNum = parseInt(page) || 1;
    const size = parseInt(pageSize) || 50;
    const offset = (pageNum - 1) * size;

    const orders = queryAll(
      `SELECT * FROM orders ${whereClause} ORDER BY created_at DESC LIMIT ? OFFSET ?`,
      [...params, size, offset]
    );

    // 为每个订单附加明细
    const ordersWithItems = orders.map(o => {
      const items = queryAll('SELECT * FROM order_items WHERE order_id = ?', [o.id]);
      return { ...o, items };
    });

    res.json({ success: true, data: ordersWithItems, total, page: pageNum, pageSize: size });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// 获取今日订单数量
router.get('/today/count', (req, res) => {
  try {
    const today = new Date().toISOString().split('T')[0];
    const result = queryOne(
      "SELECT COUNT(*) as count FROM orders WHERE date(created_at) = ?",
      [today]
    );
    res.json({ success: true, data: { count: result ? result.count : 0 } });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// 获取单个订单
router.get('/:id', (req, res) => {
  try {
    const order = queryOne('SELECT * FROM orders WHERE id = ?', [req.params.id]);
    if (!order) return res.status(404).json({ success: false, error: '订单不存在' });
    const items = queryAll('SELECT * FROM order_items WHERE order_id = ?', [order.id]);
    res.json({ success: true, data: { ...order, items } });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// 删除订单
router.delete('/:id', (req, res) => {
  try {
    const order = queryOne('SELECT * FROM orders WHERE id = ?', [req.params.id]);
    if (!order) return res.status(404).json({ success: false, error: '订单不存在' });

    transaction(() => {
      // 恢复库存
      const items = queryAll('SELECT * FROM order_items WHERE order_id = ?', [req.params.id]);
      for (const item of items) {
        execute('UPDATE products SET stock = stock + ? WHERE id = ?', [item.quantity, item.product_id]);
      }
      execute('DELETE FROM order_items WHERE order_id = ?', [req.params.id]);
      execute('DELETE FROM orders WHERE id = ?', [req.params.id]);
    });

    res.json({ success: true, message: '订单已删除，库存已恢复' });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

module.exports = router;
