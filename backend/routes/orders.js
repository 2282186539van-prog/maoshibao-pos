const express = require('express');
const router = express.Router();
const { queryAll, queryOne, execute, transaction, lastInsertId, localDateStr, localDateTimeStr } = require('../db');
const events = require('../events');

// 服务端生成订单号（按北京时间；UNIQUE 索引兜底防撞号）
function genOrderNo() {
  return 'MSB' + localDateTimeStr().split(/[- :]/).join('') + String(Math.floor(Math.random() * 1000)).padStart(3, '0');
}

// 订单写入事务：插入订单 + 明细 + 扣库存 + 更新日统计
async function createOrderTx(orderNo, items, total, status, paymentMethod) {
  return transaction(async () => {
    await execute(
      'INSERT INTO orders (order_no, total, status, payment_method, created_at) VALUES (?, ?, ?, ?, ?)',
      [orderNo, total, status || 'completed', paymentMethod || 'cash', localDateTimeStr()]
    );
    const orderId = lastInsertId();

    for (const item of items) {
      await execute(
        'INSERT INTO order_items (order_id, product_id, product_name, quantity, price, total) VALUES (?, ?, ?, ?, ?, ?)',
        [orderId, item.productId, item.name, item.quantity, item.price, item.total]
      );
      // 扣减库存（CASE WHEN 写法兼容 SQLite/MySQL/libSQL）
      await execute(
        'UPDATE products SET stock = CASE WHEN stock - ? < 0 THEN 0 ELSE stock - ? END, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
        [item.quantity, item.quantity, item.productId]
      );
    }

    // 日统计按北京时间归档
    const today = localDateStr();
    for (const item of items) {
      const existing = await queryOne(
        'SELECT id FROM daily_stats WHERE date = ? AND product_id = ?',
        [today, item.productId]
      );
      if (existing) {
        await execute(
          'UPDATE daily_stats SET total_quantity = total_quantity + ?, total_amount = total_amount + ? WHERE id = ?',
          [item.quantity, item.total, existing.id]
        );
      } else {
        await execute(
          'INSERT INTO daily_stats (date, product_id, product_name, total_quantity, total_amount) VALUES (?, ?, ?, ?, ?)',
          [today, item.productId, item.name, item.quantity, item.total]
        );
      }
    }
    return orderId;
  });
}

// 创建订单
router.post('/', async (req, res) => {
  try {
    const { orderNo: reqNo, items, total, status, paymentMethod } = req.body;

    if (!items || !Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ success: false, error: '订单必须包含商品' });
    }

    // 优先使用前端传入的单号（本地兜底订单补传场景），否则服务端生成
    let orderId = null;
    let finalOrderNo = reqNo || genOrderNo();
    for (let attempt = 0; attempt < 3 && orderId === null; attempt++) {
      const no = attempt === 0 ? finalOrderNo : genOrderNo();
      try {
        orderId = await createOrderTx(no, items, total, status, paymentMethod);
        finalOrderNo = no;
      } catch (e) {
        if (!/UNIQUE/i.test(String(e.message || ''))) throw e;
      }
    }
    if (orderId === null) return res.status(409).json({ success: false, error: '订单号冲突，请重试' });

    events.broadcast('orders_changed');
    res.json({ success: true, data: { id: orderId, orderNo: finalOrderNo } });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// 获取订单列表
router.get('/', async (req, res) => {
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

    const countResult = await queryOne(
      `SELECT COUNT(*) as total FROM orders ${whereClause}`,
      params
    );
    const total = countResult ? countResult.total : 0;

    const pageNum = parseInt(page) || 1;
    const size = parseInt(pageSize) || 50;
    const offset = (pageNum - 1) * size;

    const orders = await queryAll(
      `SELECT * FROM orders ${whereClause} ORDER BY created_at DESC LIMIT ? OFFSET ?`,
      [...params, size, offset]
    );

    const ordersWithItems = [];
    for (const o of orders) {
      const items = await queryAll('SELECT * FROM order_items WHERE order_id = ?', [o.id]);
      ordersWithItems.push({ ...o, items });
    }

    res.json({ success: true, data: ordersWithItems, total, page: pageNum, pageSize: size });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// 获取今日订单数量（实时轮询兜底用）
router.get('/today/count', async (req, res) => {
  try {
    const today = localDateStr();
    const result = await queryOne(
      "SELECT COUNT(*) as count FROM orders WHERE date(created_at) = ?",
      [today]
    );
    res.json({ success: true, data: { count: result ? result.count : 0 } });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// 获取单个订单
router.get('/:id', async (req, res) => {
  try {
    const order = await queryOne('SELECT * FROM orders WHERE id = ?', [req.params.id]);
    if (!order) return res.status(404).json({ success: false, error: '订单不存在' });
    const items = await queryAll('SELECT * FROM order_items WHERE order_id = ?', [order.id]);
    res.json({ success: true, data: { ...order, items } });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// 删除订单
router.delete('/:id', async (req, res) => {
  try {
    const order = await queryOne('SELECT * FROM orders WHERE id = ?', [req.params.id]);
    if (!order) return res.status(404).json({ success: false, error: '订单不存在' });

    await transaction(async () => {
      const items = await queryAll('SELECT * FROM order_items WHERE order_id = ?', [req.params.id]);
      // 恢复库存
      for (const item of items) {
        await execute('UPDATE products SET stock = stock + ? WHERE id = ?', [item.quantity, item.product_id]);
      }
      // 回滚日统计（按订单创建日期）
      const orderDate = String(order.created_at || '').substring(0, 10);
      for (const item of items) {
        const ds = await queryOne('SELECT id FROM daily_stats WHERE date = ? AND product_id = ?', [orderDate, item.product_id]);
        if (ds) {
          await execute(
            'UPDATE daily_stats SET total_quantity = CASE WHEN total_quantity - ? < 0 THEN 0 ELSE total_quantity - ? END, total_amount = CASE WHEN total_amount - ? < 0 THEN 0 ELSE total_amount - ? END WHERE id = ?',
            [item.quantity, item.quantity, item.total, item.total, ds.id]
          );
        }
      }
      await execute('DELETE FROM order_items WHERE order_id = ?', [req.params.id]);
      await execute('DELETE FROM orders WHERE id = ?', [req.params.id]);
    });

    events.broadcast('orders_changed');
    res.json({ success: true, message: '订单已删除，库存已恢复' });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

module.exports = router;
