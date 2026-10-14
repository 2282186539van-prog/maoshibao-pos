const express = require('express');
const router = express.Router();
const { queryAll, queryOne, execute, transaction, saveToDisk } = require('../db');
const events = require('../events');

// 获取所有商品
router.get('/', async (req, res) => {
  try {
    const { category, subCategory, search } = req.query;
    let sql = 'SELECT * FROM products WHERE 1=1';
    const params = [];
    if (category) { sql += ' AND category = ?'; params.push(category); }
    if (subCategory) { sql += ' AND sub_category = ?'; params.push(subCategory); }
    if (search) { sql += ' AND name LIKE ?'; params.push(`%${search}%`); }
    sql += ' ORDER BY id DESC';
    const products = await queryAll(sql, params);
    res.json({ success: true, data: products });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// 获取单个商品
router.get('/:id', async (req, res) => {
  try {
    const product = await queryOne('SELECT * FROM products WHERE id = ?', [req.params.id]);
    if (!product) return res.status(404).json({ success: false, error: '商品不存在' });
    res.json({ success: true, data: product });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// 创建商品
router.post('/', async (req, res) => {
  try {
    const { name, category, subCategory, imageUrl, price, stock, tags } = req.body;
    const result = await execute(
      'INSERT INTO products (name, category, sub_category, image_url, price, stock, tags) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [name, category, subCategory || '', imageUrl || '', price, stock, tags || '']
    );
    saveToDisk();
    events.broadcast('products_changed');
    res.json({ success: true, data: { id: result.lastInsertRowid } });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// 更新商品
router.put('/:id', async (req, res) => {
  try {
    const existing = await queryOne('SELECT * FROM products WHERE id = ?', [req.params.id]);
    if (!existing) return res.status(404).json({ success: false, error: '商品不存在' });
    const { name, category, subCategory, imageUrl, price, stock, tags } = req.body;
    await execute(
      `UPDATE products SET name=?, category=?, sub_category=?, image_url=?, price=?, stock=?, tags=?, updated_at=CURRENT_TIMESTAMP WHERE id=?`,
      [
        name ?? existing.name, category ?? existing.category,
        subCategory ?? existing.sub_category, imageUrl ?? existing.image_url,
        price ?? existing.price, stock ?? existing.stock,
        tags ?? existing.tags ?? '', req.params.id
      ]
    );
    saveToDisk();
    events.broadcast('products_changed');
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// 删除商品
router.delete('/:id', async (req, res) => {
  try {
    await execute('DELETE FROM products WHERE id = ?', [req.params.id]);
    saveToDisk();
    events.broadcast('products_changed');
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// 批量同步商品
router.post('/sync', async (req, res) => {
  try {
    const { products } = req.body;
    if (!Array.isArray(products)) return res.status(400).json({ success: false, error: 'products必须为数组' });

    await transaction(async () => {
      for (const p of products) {
        const existing = await queryOne('SELECT id FROM products WHERE id = ?', [p.id]);
        if (existing) {
          await execute(
            'UPDATE products SET name=?, category=?, sub_category=?, image_url=?, price=?, stock=?, tags=?, updated_at=CURRENT_TIMESTAMP WHERE id=?',
            [p.name, p.category, p.subCategory || '', p.imageUrl || '', p.price, p.stock, p.tags || '', p.id]
          );
        } else {
          await execute(
            'INSERT INTO products (id, name, category, sub_category, image_url, price, stock, tags) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
            [p.id, p.name, p.category, p.subCategory || '', p.imageUrl || '', p.price, p.stock, p.tags || '']
          );
        }
      }
    });

    events.broadcast('products_changed');
    res.json({ success: true, message: `同步了 ${products.length} 个商品` });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

module.exports = router;
