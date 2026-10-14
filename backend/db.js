// ================================================================
// 数据库层 v2.2 — 双模式
//   ☁️ 云端模式：设置 TURSO_URL / TURSO_AUTH_TOKEN 环境变量时，
//      使用 Turso（libSQL，云端 SQLite），多终端共享同一份数据
//   💾 本地模式：未设置时回退到 sql.js（WASM SQLite）文件存储，
//      保持局域网单机可用
// ================================================================
const fs = require('fs');
const path = require('path');

const IS_CLOUD = !!(process.env.TURSO_URL && process.env.TURSO_AUTH_TOKEN);

let client = null;      // Turso/libSQL 客户端（云端）
let SQL = null;         // sql.js 模块（本地）
let db = null;          // sql.js 数据库实例（本地）
let saveTimer = null;
let activeConn = null;  // 云端事务执行期间的连接
let _lastRowid = 0;     // 最近一次写入的自增ID

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const DB_PATH = path.join(DATA_DIR, 'pos.db');

// 建表语句（云端与本地共用）
const DDL = [
  `CREATE TABLE IF NOT EXISTS products (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    category TEXT NOT NULL DEFAULT '',
    sub_category TEXT DEFAULT '',
    image_url TEXT DEFAULT '',
    price REAL NOT NULL DEFAULT 0,
    stock INTEGER NOT NULL DEFAULT 0,
    tags TEXT DEFAULT '',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS categories (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    subs TEXT DEFAULT '[]',
    display_order INTEGER DEFAULT 0,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS orders (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    order_no TEXT NOT NULL,
    total REAL NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'completed',
    payment_method TEXT DEFAULT 'cash',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS order_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    order_id INTEGER NOT NULL,
    product_id INTEGER NOT NULL,
    product_name TEXT NOT NULL,
    quantity INTEGER NOT NULL,
    price REAL NOT NULL,
    total REAL NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS daily_stats (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    date TEXT NOT NULL,
    product_id INTEGER NOT NULL,
    product_name TEXT NOT NULL,
    total_quantity INTEGER NOT NULL DEFAULT 0,
    total_amount REAL NOT NULL DEFAULT 0,
    UNIQUE(date, product_id)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_products_category ON products(category)`,
  `CREATE INDEX IF NOT EXISTS idx_orders_date ON orders(created_at)`,
  `CREATE INDEX IF NOT EXISTS idx_order_items_order ON order_items(order_id)`,
  `CREATE INDEX IF NOT EXISTS idx_daily_stats_date ON daily_stats(date)`,
  // 兼容旧库：补充 tags 列（已存在则忽略）
  `ALTER TABLE products ADD COLUMN tags TEXT DEFAULT ''`
];

// 订单号唯一约束：多终端同时下单也不会撞号
const DDL_UNIQUE_ORDER_NO = `CREATE UNIQUE INDEX IF NOT EXISTS idx_orders_order_no ON orders(order_no)`;

function ignorable(err) {
  return /already exists|duplicate column|UNIQUE constraint failed/i.test(String(err && err.message || err));
}

// 初始化数据库
async function initDb() {
  if (IS_CLOUD) {
    const { createClient } = require('@libsql/client');
    client = createClient({ url: process.env.TURSO_URL, authToken: process.env.TURSO_AUTH_TOKEN });
    for (const sql of DDL) {
      try { await client.execute(sql); }
      catch (e) { if (!ignorable(e)) throw e; }
    }
    try { await client.execute(DDL_UNIQUE_ORDER_NO); } catch (e) { if (!ignorable(e)) console.warn('订单号唯一索引创建失败:', e.message); }
    console.log('☁️ 已连接 Turso 云数据库');
    return client;
  }

  // ---- 本地 sql.js 模式 ----
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  SQL = await require('sql.js')();
  const existed = fs.existsSync(DB_PATH);
  db = existed ? new SQL.Database(fs.readFileSync(DB_PATH)) : new SQL.Database();
  console.log(existed ? '📦 已加载现有数据库' : '📦 已创建新数据库');

  for (const sql of DDL) {
    try { db.run(sql); }
    catch (e) { if (!ignorable(e)) throw e; }
  }
  try { db.run(DDL_UNIQUE_ORDER_NO); } catch (e) { if (!ignorable(e)) console.warn('订单号唯一索引创建失败:', e.message); }

  saveToDisk();
  console.log('✅ 数据库表结构已就绪');
  saveTimer = setInterval(saveToDisk, 30000);
  return db;
}

// 保存到磁盘（仅本地模式；云端数据由 Turso 持久化）
function saveToDisk() {
  if (IS_CLOUD || !db) return;
  try {
    fs.writeFileSync(DB_PATH, Buffer.from(db.export()));
  } catch (err) {
    console.error('保存数据库失败:', err.message);
  }
}

// 获取数据库实例
function getDb() {
  if (IS_CLOUD) return client;
  if (!db) throw new Error('数据库未初始化，请先调用 initDb()');
  return db;
}

// ========== 查询辅助函数（统一 async，云端/本地通用） ==========

async function queryAll(sql, params = []) {
  if (IS_CLOUD) {
    const conn = activeConn || client;
    const r = await conn.execute({ sql, args: params });
    return r.rows;
  }
  const stmt = db.prepare(sql);
  if (params.length > 0) stmt.bind(params);
  const results = [];
  while (stmt.step()) results.push(stmt.getAsObject());
  stmt.free();
  return results;
}

async function queryOne(sql, params = []) {
  if (IS_CLOUD) {
    const conn = activeConn || client;
    const r = await conn.execute({ sql, args: params });
    return r.rows[0] || null;
  }
  const stmt = db.prepare(sql);
  if (params.length > 0) stmt.bind(params);
  const result = stmt.step() ? stmt.getAsObject() : null;
  stmt.free();
  return result;
}

async function execute(sql, params = []) {
  if (IS_CLOUD) {
    const conn = activeConn || client;
    const r = await conn.execute({ sql, args: params });
    _lastRowid = Number(r.lastInsertRowid) || 0;
    return { lastInsertRowid: _lastRowid, changes: r.rowsAffected };
  }
  db.run(sql, params);
  const lid = lastInsertId();
  return { lastInsertRowid: lid, changes: db.getRowsModified() };
}

// 获取最后插入的ID（云端读取最近一次 execute 记录的自增ID）
function lastInsertId() {
  if (IS_CLOUD) return _lastRowid;
  try {
    const results = db.exec('SELECT last_insert_rowid() as id');
    if (results.length > 0 && results[0].values.length > 0) {
      return results[0].values[0][0];
    }
  } catch (e) { /* fallback */ }
  return 0;
}

// 事务执行（云端：libSQL 事务；本地：BEGIN/COMMIT）
async function transaction(fn) {
  if (IS_CLOUD) {
    const tx = await client.transaction('write');
    const prev = activeConn;
    activeConn = tx;
    try {
      const result = await fn();
      await tx.commit();
      return result;
    } catch (err) {
      try { await tx.rollback(); } catch (e2) { /* ignore */ }
      throw err;
    } finally {
      activeConn = prev;
    }
  }
  db.run('BEGIN TRANSACTION');
  try {
    const result = await fn();
    db.run('COMMIT');
    saveToDisk();
    return result;
  } catch (err) {
    db.run('ROLLBACK');
    throw err;
  }
}

// 关闭数据库
function closeDb() {
  if (saveTimer) clearInterval(saveTimer);
  if (db) {
    saveToDisk();
    db.close();
    db = null;
  }
}

// 进程退出时保存
process.on('exit', () => saveToDisk());
process.on('SIGINT', () => { saveToDisk(); process.exit(); });
process.on('SIGTERM', () => { saveToDisk(); process.exit(); });

module.exports = {
  IS_CLOUD,
  initDb,
  getDb,
  saveToDisk,
  queryAll,
  queryOne,
  execute,
  transaction,
  lastInsertId,
  closeDb
};
