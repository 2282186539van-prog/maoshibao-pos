const initSqlJs = require('sql.js');
const fs = require('fs');
const path = require('path');

// 数据库路径: 支持云部署 (Render/Docker) 的环境变量
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const DB_PATH = path.join(DATA_DIR, 'pos.db');

// 确保data目录存在
if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

let SQL = null;
let db = null;
let saveTimer = null;

// 初始化数据库
async function initDb() {
  SQL = await initSqlJs();

  // 尝试从文件加载
  if (fs.existsSync(DB_PATH)) {
    const fileBuffer = fs.readFileSync(DB_PATH);
    db = new SQL.Database(fileBuffer);
    console.log('📦 已加载现有数据库');
  } else {
    db = new SQL.Database();
    console.log('📦 已创建新数据库');
  }

  // 创建表结构
  db.run(`
    CREATE TABLE IF NOT EXISTS products (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT '',
      sub_category TEXT DEFAULT '',
      image_url TEXT DEFAULT '',
      price REAL NOT NULL DEFAULT 0,
      stock INTEGER NOT NULL DEFAULT 0,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )
  `);

  db.run(`
    CREATE TABLE IF NOT EXISTS categories (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      subs TEXT DEFAULT '[]',
      display_order INTEGER DEFAULT 0,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )
  `);

  db.run(`
    CREATE TABLE IF NOT EXISTS orders (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_no TEXT NOT NULL,
      total REAL NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'completed',
      payment_method TEXT DEFAULT 'cash',
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )
  `);

  db.run(`
    CREATE TABLE IF NOT EXISTS order_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_id INTEGER NOT NULL,
      product_id INTEGER NOT NULL,
      product_name TEXT NOT NULL,
      quantity INTEGER NOT NULL,
      price REAL NOT NULL,
      total REAL NOT NULL,
      FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE
    )
  `);

  db.run(`
    CREATE TABLE IF NOT EXISTS daily_stats (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      date TEXT NOT NULL,
      product_id INTEGER NOT NULL,
      product_name TEXT NOT NULL,
      total_quantity INTEGER NOT NULL DEFAULT 0,
      total_amount REAL NOT NULL DEFAULT 0,
      UNIQUE(date, product_id)
    )
  `);

  // 创建索引
  db.run('CREATE INDEX IF NOT EXISTS idx_products_category ON products(category)');
  db.run('CREATE INDEX IF NOT EXISTS idx_orders_date ON orders(created_at)');
  db.run('CREATE INDEX IF NOT EXISTS idx_order_items_order ON order_items(order_id)');
  db.run('CREATE INDEX IF NOT EXISTS idx_daily_stats_date ON daily_stats(date)');

  saveToDisk();
  console.log('✅ 数据库表结构已就绪');

  // 设置定时保存（每30秒）
  saveTimer = setInterval(saveToDisk, 30000);

  return db;
}

// 保存到磁盘
function saveToDisk() {
  if (!db) return;
  try {
    const data = db.export();
    const buffer = Buffer.from(data);
    fs.writeFileSync(DB_PATH, buffer);
  } catch (err) {
    console.error('保存数据库失败:', err.message);
  }
}

// 获取数据库实例
function getDb() {
  if (!db) throw new Error('数据库未初始化，请先调用 initDb()');
  return db;
}

// ========== 查询辅助函数 ==========

// 查询多条记录
function queryAll(sql, params = []) {
  const stmt = db.prepare(sql);
  if (params.length > 0) stmt.bind(params);
  const results = [];
  while (stmt.step()) {
    results.push(stmt.getAsObject());
  }
  stmt.free();
  return results;
}

// 查询单条记录
function queryOne(sql, params = []) {
  const stmt = db.prepare(sql);
  if (params.length > 0) stmt.bind(params);
  let result = null;
  if (stmt.step()) {
    result = stmt.getAsObject();
  }
  stmt.free();
  return result;
}

// 执行SQL（INSERT/UPDATE/DELETE）- 不自动保存，由调用方或定时器负责
function execute(sql, params = []) {
  db.run(sql, params);
  const lid = lastInsertId();
  const changes = db.getRowsModified();
  return { lastInsertRowid: lid, changes };
}

// 获取最后插入的ID
function lastInsertId() {
  try {
    const results = db.exec('SELECT last_insert_rowid() as id');
    if (results.length > 0 && results[0].values.length > 0) {
      return results[0].values[0][0];
    }
  } catch (e) { /* fallback */ }
  return 0;
}

// 事务执行
function transaction(fn) {
  db.run('BEGIN TRANSACTION');
  try {
    const result = fn();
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
