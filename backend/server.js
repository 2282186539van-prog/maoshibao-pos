const express = require('express');
const cors = require('cors');
const path = require('path');
const fs = require('fs');
const { initDb, IS_CLOUD, IS_MYSQL } = require('./db');
const events = require('./events');

const productsRouter = require('./routes/products');
const ordersRouter = require('./routes/orders');
const categoriesRouter = require('./routes/categories');
const statsRouter = require('./routes/stats');

const app = express();

// ===== 读取配置 =====
const configPath = path.join(__dirname, 'config.json');
let config = { port: 3456, name: '猫屎宝POS' };
try {
  if (fs.existsSync(configPath)) {
    config = { ...config, ...JSON.parse(fs.readFileSync(configPath, 'utf8')) };
  }
} catch (e) { /* 使用默认配置 */ }

const PORT = process.env.PORT || config.port || 3456;
const API_BASE = process.env.API_BASE || '';

// ===== 中间件 =====
app.use(cors());
app.use(express.json({ limit: '10mb' }));

// ===== API 路由 =====
app.use('/api/products', productsRouter);
app.use('/api/orders', ordersRouter);
app.use('/api/categories', categoriesRouter);
app.use('/api/stats', statsRouter);

// ===== SSE 实时推送端点 =====
events.register(app);

// ===== 配置端点（前端用来自动获取API地址） =====
app.get('/api/config', (req, res) => {
  res.json({ apiBase: API_BASE || (req.protocol + '://' + req.get('host')), port: PORT, name: config.name });
});

// ===== 健康检查 =====
app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', db: IS_MYSQL ? 'mysql' : (IS_CLOUD ? 'turso' : 'sqlite'), timestamp: new Date().toISOString(), port: PORT });
});

// ===== 静态文件服务 =====
app.use(express.static(path.join(__dirname, '..', 'frontend')));

// ===== 启动 =====
async function main() {
  await initDb();

  app.listen(PORT, '0.0.0.0', () => {
    console.log('');
    console.log('╔══════════════════════════════════════════════╗');
    console.log('║       🐱  猫屎宝 POS 收银系统              ║');
    console.log('║          版本 v2.3 — 云端互通版            ║');
    console.log('╠══════════════════════════════════════════════╣');
    const dbLabel = IS_MYSQL ? '🐬 MySQL 云端 (SQLPub)' : (IS_CLOUD ? '☁️ Turso 云端' : '💾 本地 SQLite');
    console.log(`║  数据库: ${dbLabel}             ║`);
    console.log(`║  端口:   ${String(PORT).padEnd(40)}║`);
    console.log('║  实时推送: /api/events (SSE) 已就绪         ║');
    console.log('╚══════════════════════════════════════════════╝');
    console.log('');
  });
}

main().catch(err => {
  console.error('启动失败:', err.message);
  process.exit(1);
});
