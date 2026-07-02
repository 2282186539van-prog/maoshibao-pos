const express = require('express');
const cors = require('cors');
const path = require('path');
const fs = require('fs');
const { initDb } = require('./db');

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
const API_BASE = process.env.API_BASE || `http://localhost:${PORT}`;

// ===== 中间件 =====
app.use(cors());
app.use(express.json({ limit: '10mb' }));

// ===== 初始化数据库 =====
initDb();

// ===== API 路由 =====
app.use('/api/products', productsRouter);
app.use('/api/orders', ordersRouter);
app.use('/api/categories', categoriesRouter);
app.use('/api/stats', statsRouter);

// ===== 配置端点（前端用来自动获取API地址） =====
app.get('/api/config', (req, res) => {
  res.json({ apiBase: API_BASE, port: PORT, name: config.name });
});

// ===== 健康检查 =====
app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString(), port: PORT });
});

// ===== 静态文件服务 =====
app.use(express.static(path.join(__dirname, '..', 'frontend')));

// ===== 启动 =====
app.listen(PORT, '0.0.0.0', () => {
  // 收集局域网IP
  const lanUrls = [];
  try {
    const nets = require('os').networkInterfaces();
    for (const name of Object.keys(nets)) {
      for (const net of nets[name]) {
        if (net.family === 'IPv4' && !net.internal) {
          lanUrls.push(`http://${net.address}:${PORT}`);
        }
      }
    }
  } catch (e) { /* skip */ }

  const localUrl = `http://localhost:${PORT}`;
  const setupUrl = localUrl + '/setup.html';

  console.log('');
  console.log('╔══════════════════════════════════════════════╗');
  console.log('║       🐱  猫屎宝 POS 收银系统              ║');
  console.log('║          版本 v2.1 — 多设备版              ║');
  console.log('╠══════════════════════════════════════════════╣');
  console.log('║                                              ║');
  console.log('║  💻 本机访问:                                ║');
  console.log(`║     ${localUrl}`.padEnd(50) + '║');

  if (lanUrls.length > 0) {
    console.log('║                                              ║');
    console.log('║  📱 平板扫码连接 (局域网):                  ║');
    lanUrls.forEach(url => {
      console.log(`║     ${url}`.padEnd(50) + '║');
    });
    console.log('║                                              ║');
    console.log('║  📷 平板打开以下地址可看二维码:             ║');
    if (lanUrls.length > 0) {
      const setupLan = lanUrls[0] + '/setup.html';
      console.log(`║     ${setupLan}`.padEnd(50) + '║');
    }
  } else {
    console.log('║  ⚠️  未检测到局域网IP (请检查WiFi连接)      ║');
  }

  console.log('║                                              ║');
  console.log('║  📋 多平板部署:                              ║');
  console.log('║  1. 电脑和平板连同一WiFi                     ║');
  console.log('║  2. 平板浏览器打开上方局域网地址             ║');
  console.log('║  3. 添加到主屏幕 (PWA安装)                  ║');
  console.log('║  4. 两台平板共享同一数据库，数据自动同步     ║');
  console.log('║                                              ║');
  console.log('║  💾 数据库: data/pos.db                      ║');
  console.log('╚══════════════════════════════════════════════╝');
  console.log('');
});
