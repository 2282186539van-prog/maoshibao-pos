const express = require('express');
const router = express.Router();
const { queryAll, queryOne, execute } = require('../db');
const events = require('../events');

// 获取分类列表
router.get('/', async (req, res) => {
  try {
    const categories = await queryAll('SELECT * FROM categories ORDER BY display_order ASC');
    const result = categories.map(c => ({
      ...c,
      subs: c.subs ? JSON.parse(c.subs) : []
    }));
    res.json({ success: true, data: result });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// 创建分类
router.post('/', async (req, res) => {
  try {
    const { name, subs, display_order } = req.body;
    const result = await execute(
      'INSERT INTO categories (name, subs, display_order) VALUES (?, ?, ?)',
      [name, JSON.stringify(subs || []), display_order || 0]
    );
    events.broadcast('products_changed');
    res.json({ success: true, data: { id: result.lastInsertRowid } });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// 更新分类
router.put('/:id', async (req, res) => {
  try {
    const existing = await queryOne('SELECT * FROM categories WHERE id = ?', [req.params.id]);
    if (!existing) {
      return res.status(404).json({ success: false, error: '分类不存在' });
    }
    const { name, subs, display_order } = req.body;
    await execute(
      'UPDATE categories SET name = ?, subs = ?, display_order = ? WHERE id = ?',
      [
        name || existing.name,
        subs !== undefined ? JSON.stringify(subs) : existing.subs,
        display_order !== undefined ? display_order : existing.display_order,
        req.params.id
      ]
    );
    events.broadcast('products_changed');
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// 删除分类
router.delete('/:id', async (req, res) => {
  try {
    await execute('DELETE FROM categories WHERE id = ?', [req.params.id]);
    events.broadcast('products_changed');
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

module.exports = router;
