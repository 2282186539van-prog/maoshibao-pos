// ================================================================
// 数据库层 v2.3 — 三模式（按环境变量自动选择）
//   🐬 MySQL 模式：设置 MYSQL_HOST 时启用（SQLPub 等云端 MySQL）
//   ☁️ Turso 模式：设置 TURSO_URL / TURSO_AUTH_TOKEN 时启用（libSQL）
//   💾 本地模式：以上都未设置时，回退 sql.js（WASM SQLite）文件存储
// ================================================================
const fs = require('fs');
const path = require('path');

const IS_MYSQL = !!(process.env.MYSQL_HOST);
const IS_TURSO = !IS_MYSQL && !!(process.env.TURSO_URL && process.env.TURSO_AUTH_TOKEN);
const IS_CLOUD = IS_MYSQL || IS_TURSO;

let pool = null;        // mysql2 连接池（MySQL 模式）
let client = null;      // Turso/libSQL 客户端（Turso 模式）
let SQL = null;         // sql.js 模块（本地）
let db = null;          // sql.js 数据库实例（本地）
let saveTimer = null;
let activeConn = null;  // 事务执行期间的连接
let _lastRowid = 0;     // 最近一次写入的自增ID

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const DB_PATH = path.join(DATA_DIR, 'pos.db');

// 时区：中国标准时间偏移（Render 服务器是 UTC，日期统计须按北京时间切天）
const TZ_OFFSET_HOURS = parseInt(process.env.TZ_OFFSET_HOURS || '8', 10) || 8;
function localDateStr() {
  return new Date(Date.now() + TZ_OFFSET_HOURS * 3600000).toISOString().split('T')[0];
}
function localDateTimeStr() {
  return new Date(Date.now() + TZ_OFFSET_HOURS * 3600000).toISOString().slice(0, 19).replace('T', ' ');
}

// ===== MySQL 建表语句 =====
const DDL_MYSQL = [
  `CREATE TABLE IF NOT EXISTS products (
    id INT AUTO_INCREMENT PRIMARY KEY,
    name VARCHAR(255) NOT NULL,
    category VARCHAR(255) NOT NULL DEFAULT '',
    sub_category VARCHAR(255) DEFAULT '',
    image_url MEDIUMTEXT,
    price DOUBLE NOT NULL DEFAULT 0,
    stock INT NOT NULL DEFAULT 0,
    tags MEDIUMTEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
  `CREATE TABLE IF NOT EXISTS categories (
    id INT AUTO_INCREMENT PRIMARY KEY,
    name VARCHAR(255) NOT NULL,
    subs VARCHAR(2000) DEFAULT '[]',
    display_order INT DEFAULT 0,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
  `CREATE TABLE IF NOT EXISTS orders (
    id INT AUTO_INCREMENT PRIMARY KEY,
    order_no VARCHAR(64) NOT NULL,
    total DOUBLE NOT NULL DEFAULT 0,
    status VARCHAR(20) NOT NULL DEFAULT 'completed',
    payment_method VARCHAR(20) DEFAULT 'cash',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
  `CREATE TABLE IF NOT EXISTS order_items (
    id INT AUTO_INCREMENT PRIMARY KEY,
    order_id INT NOT NULL,
    product_id INT NOT NULL,
    product_name VARCHAR(255) NOT NULL,
    quantity INT NOT NULL,
    price DOUBLE NOT NULL,
    total DOUBLE NOT NULL
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
  `CREATE TABLE IF NOT EXISTS daily_stats (
    id INT AUTO_INCREMENT PRIMARY KEY,
    date VARCHAR(10) NOT NULL,
    product_id INT NOT NULL,
    product_name VARCHAR(255) NOT NULL,
    total_quantity INT NOT NULL DEFAULT 0,
    total_amount DOUBLE NOT NULL DEFAULT 0,
    UNIQUE KEY uq_daily_date_product (date, product_id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`
];
// MySQL 不支持 CREATE INDEX IF NOT EXISTS，逐条执行并忽略重复错误
const DDL_MYSQL_INDEXES = [
  `CREATE INDEX idx_products_category ON products(category)`,
  `CREATE INDEX idx_orders_date ON orders(created_at)`,
  `CREATE INDEX idx_order_items_order ON order_items(order_id)`,
  `CREATE INDEX idx_daily_stats_date ON daily_stats(date)`,
  `CREATE UNIQUE INDEX idx_orders_order_no ON orders(order_no)`
];

// ===== SQLite/libSQL 建表语句（本地与 Turso 共用） =====
const DDL_SQLITE = [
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
const DDL_SQLITE_UNIQUE_ORDER_NO = `CREATE UNIQUE INDEX IF NOT EXISTS idx_orders_order_no ON orders(order_no)`;

function ignorable(err) {
  return /already exists|duplicate key|duplicate column|UNIQUE constraint failed/i.test(String(err && (err.message || err)));
}

// 初始化数据库
async function initDb() {
  if (IS_MYSQL) {
    const mysql = require('mysql2/promise');
    pool = mysql.createPool({
      host: process.env.MYSQL_HOST,
      port: parseInt(process.env.MYSQL_PORT || '3306', 10),
      user: process.env.MYSQL_USER || 'root',
      password: process.env.MYSQL_PASSWORD || '',
      database: process.env.MYSQL_DB,
      waitForConnections: true,
      connectionLimit: 8,
      connectTimeout: 15000,
      charset: 'utf8mb4',
      decimalNumbers: true,   // SUM(INT) 等聚合结果返回数字而非字符串
      dateStrings: true       // DATETIME 返回原始字符串，避免服务器时区把时间转偏 8 小时
    });
    // 验证连通性
    await pool.query('SELECT 1');
    for (const sql of DDL_MYSQL) {
      try { await pool.query(sql); }
      catch (e) { if (!ignorable(e)) throw e; }
    }
    for (const sql of DDL_MYSQL_INDEXES) {
      try { await pool.query(sql); }
      catch (e) { if (!ignorable(e)) console.warn('索引创建失败:', e.message); }
    }
    console.log('🐬 已连接 MySQL 云数据库 (SQLPub)');
    return pool;
  }

  if (IS_TURSO) {
    const { createClient } = require('@libsql/client');
    client = createClient({ url: process.env.TURSO_URL, authToken: process.env.TURSO_AUTH_TOKEN });
    for (const sql of DDL_SQLITE) {
      try { await client.execute(sql); }
      catch (e) { if (!ignorable(e)) throw e; }
    }
    try { await client.execute(DDL_SQLITE_UNIQUE_ORDER_NO); } catch (e) { if (!ignorable(e)) console.warn('订单号唯一索引创建失败:', e.message); }
    console.log('☁️ 已连接 Turso 云数据库');
    return client;
  }

  // ---- 本地 sql.js 模式 ----
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  SQL = await require('sql.js')();
  const existed = fs.existsSync(DB_PATH);
  db = existed ? new SQL.Database(fs.readFileSync(DB_PATH)) : new SQL.Database();
  console.log(existed ? '📦 已加载现有数据库' : '📦 已创建新数据库');

  for (const sql of DDL_SQLITE) {
    try { db.run(sql); }
    catch (e) { if (!ignorable(e)) throw e; }
  }
  try { db.run(DDL_SQLITE_UNIQUE_ORDER_NO); } catch (e) { if (!ignorable(e)) console.warn('订单号唯一索引创建失败:', e.message); }

  saveToDisk();
  console.log('✅ 数据库表结构已就绪');
  saveTimer = setInterval(saveToDisk, 30000);
  return db;
}

// 保存到磁盘（仅本地模式；云模式由数据库服务端持久化）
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
  if (IS_MYSQL) return pool;
  if (IS_TURSO) return client;
  if (!db) throw new Error('数据库未初始化，请先调用 initDb()');
  return db;
}

// ========== 查询辅助函数（统一 async，三种模式通用） ==========

async function queryAll(sql, params = []) {
  if (IS_MYSQL) {
    const conn = activeConn || pool;
    const [rows] = await conn.query(sql, params);
    return rows;
  }
  if (IS_TURSO) {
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
  if (IS_MYSQL) {
    const conn = activeConn || pool;
    const [rows] = await conn.query(sql, params);
    return rows[0] || null;
  }
  if (IS_TURSO) {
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
  if (IS_MYSQL) {
    const conn = activeConn || pool;
    const [r] = await conn.query(sql, params);
    _lastRowid = r.insertId || 0;
    return { lastInsertRowid: _lastRowid, changes: r.affectedRows || 0 };
  }
  if (IS_TURSO) {
    const conn = activeConn || client;
    const r = await conn.execute({ sql, args: params });
    _lastRowid = Number(r.lastInsertRowid) || 0;
    return { lastInsertRowid: _lastRowid, changes: r.rowsAffected };
  }
  db.run(sql, params);
  const lid = lastInsertId();
  return { lastInsertRowid: lid, changes: db.getRowsModified() };
}

// 获取最后插入的ID（云模式读取最近一次 execute 记录的自增ID）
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

// 事务执行（MySQL：连接级事务；Turso：libSQL 事务；本地：BEGIN/COMMIT）
async function transaction(fn) {
  if (IS_MYSQL) {
    const conn = await pool.getConnection();
    const prev = activeConn;
    activeConn = conn;
    try {
      await conn.beginTransaction();
      const result = await fn();
      await conn.commit();
      return result;
    } catch (err) {
      try { await conn.rollback(); } catch (e2) { /* ignore */ }
      throw err;
    } finally {
      activeConn = prev;
      conn.release();
    }
  }
  if (IS_TURSO) {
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
  if (pool) { pool.end().catch(() => {}); pool = null; }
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
  IS_MYSQL,
  IS_TURSO,
  IS_CLOUD,
  localDateStr,
  localDateTimeStr,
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
