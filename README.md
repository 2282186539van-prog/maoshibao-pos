# 🐱 猫屎宝 POS 收银系统 v2.0

## 项目结构

```
重构/
├── original/              # 原始文件备份
│   └── index.html         # 原始版本（GitHub上的版本）
├── backend/               # 后端服务器
│   ├── server.js          # Express 主服务器
│   ├── db.js              # SQLite 数据库封装
│   ├── package.json       # Node.js 依赖
│   ├── routes/
│   │   ├── products.js    # 商品管理 API
│   │   ├── orders.js      # 订单管理 API
│   │   ├── categories.js  # 分类管理 API
│   │   └── stats.js       # 统计查询 API
│   └── data/
│       └── pos.db         # SQLite 数据库文件（自动创建）
├── frontend/
│   └── index.html         # 增强版前端界面
├── start.bat              # 一键启动脚本
├── start-backend.bat      # 仅启动后端
└── README.md
```

## 快速启动

### 方式1：一键启动
双击 `start.bat`，自动启动后端并打开浏览器。

### 方式2：手动启动
```bash
cd backend
npm install    # 首次运行需要安装依赖
npm start      # 启动服务器
```
然后访问 http://localhost:3456

## 新增功能

### 1. 🏦 自有数据库
- **SQLite 数据库**：商品、订单、日统计全部持久化存储
- **数据同步**：前端自动与后端同步，30秒自动保存
- **离线后备**：后端不可用时自动使用 localStorage
- **无需 Firebase**：完全独立运行

### 2. 💰 下单自动弹出收款码
- 下单后自动弹出支付弹窗
- 支持**微信支付**和**支付宝**收款码
- 可在打印机设置中配置收款码图片URL
- 选择支付方式后自动切换对应二维码

### 3. 📋 完善的订单查看
- 订单列表：显示订单号、时间、件数、金额、支付方式
- **点击展开**：查看订单明细（商品/数量/单价）
- 日期筛选：今天/昨天/自定义范围
- 每个订单支持**重新打印小票**
- 订单总数实时统计

### 4. 📊 日订单统计
- **今日汇总**：订单数、总营收、总件数
- **商品统计表**：每个商品的出货数量和金额总计
- **日期范围查询**：支持自定义日期范围统计
- 当天下单列表一览

### 5. 🖨️ 艾印50mm打印机优化
优化内容：
- **GBK 编码**：优先使用浏览器原生 `TextEncoder('gbk')`，附带 200+ 汉字后备映射表
- **50mm 纸宽适配**：商品名自动截断，排版适合窄纸
- **ESC/POS 指令**：
  - `1B 40` - 初始化打印机
  - `1C 26` - 汉字模式
  - `1B 61 01` - 居中对齐
  - `1B 61 00` - 左对齐
  - `1D 56 00` - 自动切纸
- **分块发送**：512字节分块，避免蓝牙缓冲区溢出
- **断线重连**：自动检测打印机断开并提示

小票格式：
```
        《我在猫饭屋想你》
        打印时间: 2026-07-01 16:30:00
--------------------------------
订单号: MSB2026070116300001
--------------------------------
商品         数量   金额
刀宗吧唧     x 2  ¥16.00
钥匙扣       x 1  ¥15.00
--------------------------------
          总计: ¥31.00
          感谢惠顾!
```

## API 文档

### 商品管理
| 方法 | 路径 | 说明 |
|------|------|------|
| GET | /api/products | 获取商品列表（支持分类/搜索筛选） |
| POST | /api/products | 创建商品 |
| PUT | /api/products/:id | 更新商品 |
| DELETE | /api/products/:id | 删除商品 |
| POST | /api/products/sync | 批量同步商品 |

### 订单管理
| 方法 | 路径 | 说明 |
|------|------|------|
| GET | /api/orders | 获取订单列表（支持日期筛选/分页） |
| GET | /api/orders/today/count | 今日订单数 |
| POST | /api/orders | 创建订单（含库存扣减和日统计更新） |
| DELETE | /api/orders/:id | 删除订单（恢复库存） |

### 分类管理
| 方法 | 路径 | 说明 |
|------|------|------|
| GET | /api/categories | 获取分类列表 |
| POST | /api/categories | 创建分类 |
| PUT | /api/categories/:id | 更新分类 |
| DELETE | /api/categories/:id | 删除分类 |

### 统计查询
| 方法 | 路径 | 说明 |
|------|------|------|
| GET | /api/stats/daily?date=YYYY-MM-DD | 日统计（含商品明细） |
| GET | /api/stats/range?from=...&to=... | 日期范围统计 |
| GET | /api/stats/today | 今日实时统计 |

## 技术栈

### 后端
- **Node.js** + **Express** - HTTP 服务器
- **sql.js** - 纯 JavaScript 实现的 SQLite（WebAssembly，无需编译）
- **cors** - 跨域支持

### 前端
- **原生 HTML/CSS/JS** - 无框架依赖
- **Web Bluetooth API** - 蓝牙打印机连接
- **Fetch API** - 后端数据交互
- **localStorage** - 离线后备存储

### 打印机
- **ESC/POS** 指令集
- **GBK** 编码（Chinese characters）
- **Web Bluetooth** GATT 协议
