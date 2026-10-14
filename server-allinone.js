// ================================================================
// 猫屎宝POS v2.1 — 单文件后端 (用于 CodeSandbox / Glitch / Railway)
// 把这个文件粘贴到 CodeSandbox 的 index.js 即可
// ================================================================

const express = require('express');
const cors = require('cors');
const initSqlJs = require('sql.js');
const fs = require('fs');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 3456;

app.use(cors());
app.use(express.json({ limit: '10mb' }));

// ===== 数据库 =====
let SQL, db, saveTimer;
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const DB_PATH = path.join(DATA_DIR, 'pos.db');
if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });

function saveToDisk() {
  if (!db) return;
  try { fs.writeFileSync(DB_PATH, Buffer.from(db.export())); } catch (e) {}
}
function queryAll(sql, params = []) {
  const stmt = db.prepare(sql); if (params.length) stmt.bind(params);
  const r = []; while (stmt.step()) r.push(stmt.getAsObject()); stmt.free(); return r;
}
function queryOne(sql, params = []) {
  const stmt = db.prepare(sql); if (params.length) stmt.bind(params);
  const r = stmt.step() ? stmt.getAsObject() : null; stmt.free(); return r;
}
function exec(sql, params = []) { db.run(sql, params); return { lid: lastId(), chg: db.getRowsModified() }; }
function lastId() { try { const r = db.exec('SELECT last_insert_rowid() as id'); return (r.length && r[0].values.length) ? r[0].values[0][0] : 0; } catch (e) { return 0; } }
function tx(fn) { db.run('BEGIN'); try { const r = fn(); db.run('COMMIT'); saveToDisk(); return r; } catch (e) { db.run('ROLLBACK'); throw e; } }

async function initDb() {
  SQL = await initSqlJs();
  db = fs.existsSync(DB_PATH) ? new SQL.Database(fs.readFileSync(DB_PATH)) : new SQL.Database();
  db.run(`CREATE TABLE IF NOT EXISTS products(id INTEGER PRIMARY KEY AUTOINCREMENT,name TEXT NOT NULL,category TEXT DEFAULT '',sub_category TEXT DEFAULT '',image_url TEXT DEFAULT '',price REAL DEFAULT 0,stock INTEGER DEFAULT 0,created_at DATETIME DEFAULT CURRENT_TIMESTAMP,updated_at DATETIME DEFAULT CURRENT_TIMESTAMP)`);
  db.run(`CREATE TABLE IF NOT EXISTS categories(id INTEGER PRIMARY KEY AUTOINCREMENT,name TEXT NOT NULL,subs TEXT DEFAULT '[]',display_order INTEGER DEFAULT 0,created_at DATETIME DEFAULT CURRENT_TIMESTAMP)`);
  db.run(`CREATE TABLE IF NOT EXISTS orders(id INTEGER PRIMARY KEY AUTOINCREMENT,order_no TEXT NOT NULL,total REAL DEFAULT 0,status TEXT DEFAULT 'completed',payment_method TEXT DEFAULT 'cash',created_at DATETIME DEFAULT CURRENT_TIMESTAMP)`);
  db.run(`CREATE TABLE IF NOT EXISTS order_items(id INTEGER PRIMARY KEY AUTOINCREMENT,order_id INTEGER NOT NULL,product_id INTEGER NOT NULL,product_name TEXT NOT NULL,quantity INTEGER NOT NULL,price REAL NOT NULL,total REAL NOT NULL)`);
  db.run(`CREATE TABLE IF NOT EXISTS daily_stats(id INTEGER PRIMARY KEY AUTOINCREMENT,date TEXT NOT NULL,product_id INTEGER NOT NULL,product_name TEXT NOT NULL,total_quantity INTEGER DEFAULT 0,total_amount REAL DEFAULT 0,UNIQUE(date,product_id))`);
  db.run('CREATE INDEX IF NOT EXISTS idx_products_cat ON products(category)');
  db.run('CREATE INDEX IF NOT EXISTS idx_orders_date ON orders(created_at)');
  db.run('CREATE INDEX IF NOT EXISTS idx_daily_date ON daily_stats(date)');
  saveToDisk(); saveTimer = setInterval(saveToDisk, 30000);
  console.log('DB ready');
}

// ===== 商品 API =====
app.get('/api/products', (req, res) => {
  try { const { category, subCategory, search } = req.query; let s = 'SELECT * FROM products WHERE 1=1', p = [];
    if (category) { s += ' AND category=?'; p.push(category); } if (subCategory) { s += ' AND sub_category=?'; p.push(subCategory); } if (search) { s += ' AND name LIKE ?'; p.push('%' + search + '%'); }
    res.json({ success: true, data: queryAll(s + ' ORDER BY id DESC', p) }); } catch (e) { res.status(500).json({ success: false, error: e.message }); }
});
app.get('/api/products/:id', (req, res) => {
  try { const p = queryOne('SELECT * FROM products WHERE id=?', [req.params.id]); p ? res.json({ success: true, data: p }) : res.status(404).json({ success: false }); } catch (e) { res.status(500).json({ success: false, error: e.message }); }
});
app.post('/api/products', (req, res) => {
  try { const { name, category, subCategory, imageUrl, price, stock } = req.body;
    const r = exec('INSERT INTO products(name,category,sub_category,image_url,price,stock) VALUES(?,?,?,?,?,?)', [name, category, subCategory || '', imageUrl || '', price, stock]);
    saveToDisk(); res.json({ success: true, data: { id: r.lid } }); } catch (e) { res.status(500).json({ success: false, error: e.message }); }
});
app.put('/api/products/:id', (req, res) => {
  try { const ex = queryOne('SELECT * FROM products WHERE id=?', [req.params.id]); if (!ex) return res.status(404).json({ success: false });
    const { name, category, subCategory, imageUrl, price, stock } = req.body;
    exec('UPDATE products SET name=?,category=?,sub_category=?,image_url=?,price=?,stock=?,updated_at=CURRENT_TIMESTAMP WHERE id=?', [name ?? ex.name, category ?? ex.category, subCategory ?? ex.sub_category, imageUrl ?? ex.image_url, price ?? ex.price, stock ?? ex.stock, req.params.id]);
    saveToDisk(); res.json({ success: true }); } catch (e) { res.status(500).json({ success: false, error: e.message }); }
});
app.delete('/api/products/:id', (req, res) => {
  try { exec('DELETE FROM products WHERE id=?', [req.params.id]); saveToDisk(); res.json({ success: true }); } catch (e) { res.status(500).json({ success: false, error: e.message }); }
});
app.post('/api/products/sync', (req, res) => {
  try { const { products } = req.body; if (!Array.isArray(products)) return res.status(400).json({ success: false, error: 'products必须为数组' });
    tx(() => { products.forEach(p => { const ex = queryOne('SELECT id FROM products WHERE id=?', [p.id]);
      ex ? exec('UPDATE products SET name=?,category=?,sub_category=?,image_url=?,price=?,stock=?,updated_at=CURRENT_TIMESTAMP WHERE id=?', [p.name, p.category, p.subCategory || '', p.imageUrl || '', p.price, p.stock, p.id])
         : exec('INSERT INTO products(id,name,category,sub_category,image_url,price,stock) VALUES(?,?,?,?,?,?,?)', [p.id, p.name, p.category, p.subCategory || '', p.imageUrl || '', p.price, p.stock]); }); });
    res.json({ success: true, message: '同步了 ' + products.length + ' 个商品' }); } catch (e) { res.status(500).json({ success: false, error: e.message }); }
});

// ===== 订单 API =====
app.post('/api/orders', (req, res) => {
  try { const { orderNo, items, total, status, paymentMethod } = req.body;
    if (!items || !Array.isArray(items) || !items.length) return res.status(400).json({ success: false, error: '订单必须包含商品' });
    let oid;
    tx(() => { exec('INSERT INTO orders(order_no,total,status,payment_method) VALUES(?,?,?,?)', [orderNo, total, status || 'completed', paymentMethod || 'cash']); oid = lastId();
      const today = new Date().toISOString().split('T')[0];
      items.forEach(it => { exec('INSERT INTO order_items(order_id,product_id,product_name,quantity,price,total) VALUES(?,?,?,?,?,?)', [oid, it.productId, it.name, it.quantity, it.price, it.total]);
        exec('UPDATE products SET stock=MAX(0,stock-?),updated_at=CURRENT_TIMESTAMP WHERE id=?', [it.quantity, it.productId]);
        const ex = queryOne('SELECT id FROM daily_stats WHERE date=? AND product_id=?', [today, it.productId]);
        ex ? exec('UPDATE daily_stats SET total_quantity=total_quantity+?,total_amount=total_amount+? WHERE id=?', [it.quantity, it.total, ex.id])
           : exec('INSERT INTO daily_stats(date,product_id,product_name,total_quantity,total_amount) VALUES(?,?,?,?,?)', [today, it.productId, it.name, it.quantity, it.total]); }); });
    res.json({ success: true, data: { id: oid, orderNo } }); } catch (e) { res.status(500).json({ success: false, error: e.message }); }
});
app.get('/api/orders', (req, res) => {
  try { const { date, startDate, endDate, page, pageSize } = req.query; let w = 'WHERE 1=1', p = [];
    if (date) { w += ' AND date(created_at)=?'; p.push(date); } if (startDate && endDate) { w += ' AND date(created_at) BETWEEN ? AND ?'; p.push(startDate, endDate); }
    const total = (queryOne('SELECT COUNT(*) as total FROM orders ' + w, p) || {}).total || 0;
    const pg = parseInt(page) || 1, sz = parseInt(pageSize) || 50;
    const orders = queryAll('SELECT * FROM orders ' + w + ' ORDER BY created_at DESC LIMIT ? OFFSET ?', [...p, sz, (pg - 1) * sz]);
    const result = orders.map(o => ({ ...o, items: queryAll('SELECT * FROM order_items WHERE order_id=?', [o.id]) }));
    res.json({ success: true, data: result, total, page: pg, pageSize: sz }); } catch (e) { res.status(500).json({ success: false, error: e.message }); }
});
app.get('/api/orders/today/count', (req, res) => {
  try { const r = queryOne("SELECT COUNT(*) as count FROM orders WHERE date(created_at)=?", [new Date().toISOString().split('T')[0]]); res.json({ success: true, data: { count: (r || {}).count || 0 } }); } catch (e) { res.status(500).json({ success: false, error: e.message }); }
});
app.get('/api/orders/:id', (req, res) => {
  try { const o = queryOne('SELECT * FROM orders WHERE id=?', [req.params.id]); if (!o) return res.status(404).json({ success: false }); o.items = queryAll('SELECT * FROM order_items WHERE order_id=?', [o.id]); res.json({ success: true, data: o }); } catch (e) { res.status(500).json({ success: false, error: e.message }); }
});
app.delete('/api/orders/:id', (req, res) => {
  try { const o = queryOne('SELECT * FROM orders WHERE id=?', [req.params.id]); if (!o) return res.status(404).json({ success: false });
    tx(() => { queryAll('SELECT * FROM order_items WHERE order_id=?', [req.params.id]).forEach(it => { exec('UPDATE products SET stock=stock+? WHERE id=?', [it.quantity, it.product_id]); });
      exec('DELETE FROM order_items WHERE order_id=?', [req.params.id]); exec('DELETE FROM orders WHERE id=?', [req.params.id]); });
    res.json({ success: true }); } catch (e) { res.status(500).json({ success: false, error: e.message }); }
});

// ===== 分类 API =====
app.get('/api/categories', (req, res) => {
  try { const cats = queryAll('SELECT * FROM categories ORDER BY display_order ASC'); res.json({ success: true, data: cats.map(c => ({ ...c, subs: JSON.parse(c.subs || '[]') })) }); } catch (e) { res.status(500).json({ success: false, error: e.message }); }
});
app.post('/api/categories', (req, res) => {
  try { const { name, subs, display_order } = req.body; const r = exec('INSERT INTO categories(name,subs,display_order) VALUES(?,?,?)', [name, JSON.stringify(subs || []), display_order || 0]); res.json({ success: true, data: { id: r.lid } }); } catch (e) { res.status(500).json({ success: false, error: e.message }); }
});
app.put('/api/categories/:id', (req, res) => {
  try { const ex = queryOne('SELECT * FROM categories WHERE id=?', [req.params.id]); if (!ex) return res.status(404).json({ success: false }); const { name, subs, display_order } = req.body; exec('UPDATE categories SET name=?,subs=?,display_order=? WHERE id=?', [name || ex.name, subs !== undefined ? JSON.stringify(subs) : ex.subs, display_order !== undefined ? display_order : ex.display_order, req.params.id]); res.json({ success: true }); } catch (e) { res.status(500).json({ success: false, error: e.message }); }
});
app.delete('/api/categories/:id', (req, res) => {
  try { exec('DELETE FROM categories WHERE id=?', [req.params.id]); res.json({ success: true }); } catch (e) { res.status(500).json({ success: false, error: e.message }); }
});

// ===== 统计 API =====
app.get('/api/stats/daily', (req, res) => {
  try { const date = req.query.date || new Date().toISOString().split('T')[0];
    const productStats = queryAll('SELECT * FROM daily_stats WHERE date=? ORDER BY total_amount DESC', [date]);
    const summary = queryOne("SELECT COUNT(DISTINCT o.id) as order_count, COALESCE(SUM(o.total),0) as total_revenue, COALESCE(SUM(ds.total_quantity),0) as total_items FROM daily_stats ds LEFT JOIN orders o ON date(o.created_at)=ds.date WHERE ds.date=?", [date]);
    const orders = queryAll("SELECT id,order_no,total,status,payment_method,created_at FROM orders WHERE date(created_at)=? ORDER BY created_at DESC", [date]);
    res.json({ success: true, data: { date, summary: { orderCount: (summary || {}).order_count || 0, totalRevenue: (summary || {}).total_revenue || 0, totalItems: (summary || {}).total_items || 0 }, productStats, orders } });
  } catch (e) { res.status(500).json({ success: false, error: e.message }); }
});
app.get('/api/stats/range', (req, res) => {
  try { const { from, to } = req.query; if (!from || !to) return res.status(400).json({ success: false });
    const dailySummary = queryAll("SELECT date,COUNT(DISTINCT o.id) as order_count,COALESCE(SUM(o.total),0) as total_revenue,COALESCE(SUM(ds.total_quantity),0) as total_items FROM daily_stats ds LEFT JOIN orders o ON date(o.created_at)=ds.date WHERE ds.date BETWEEN ? AND ? GROUP BY ds.date ORDER BY ds.date DESC", [from, to]);
    const productSummary = queryAll("SELECT product_id,product_name,SUM(total_quantity) as total_quantity,SUM(total_amount) as total_amount FROM daily_stats WHERE date BETWEEN ? AND ? GROUP BY product_id ORDER BY total_amount DESC", [from, to]);
    res.json({ success: true, data: { from, to, dailySummary, productSummary } });
  } catch (e) { res.status(500).json({ success: false, error: e.message }); }
});
app.get('/api/stats/today', (req, res) => {
  try { const today = new Date().toISOString().split('T')[0]; res.json({ success: true, data: { date: today, orderCount: (queryOne("SELECT COUNT(*) as count FROM orders WHERE date(created_at)=?", [today]) || {}).count || 0, totalRevenue: (queryOne("SELECT COALESCE(SUM(total),0) as total FROM orders WHERE date(created_at)=?", [today]) || {}).total || 0 } }); } catch (e) { res.status(500).json({ success: false, error: e.message }); }
});

// ===== 杂项 =====
app.get('/api/health', (req, res) => res.json({ status: 'ok' }));
app.get('/api/config', (req, res) => res.json({ apiBase: req.protocol + '://' + req.get('host'), port: PORT }));

// ===== 前端静态文件 =====
const PUBLIC = path.join(__dirname, 'public');
app.use(express.static(PUBLIC));

// ===== 启动 =====
initDb().then(() => {
  app.listen(PORT, '0.0.0.0', () => { console.log('MaoShibao POS running on port ' + PORT); });
});

process.on('SIGTERM', () => { saveToDisk(); process.exit(); });
