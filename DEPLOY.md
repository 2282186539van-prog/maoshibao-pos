# 🚀 云端部署指南 — 猫屎宝POS

## 为什么需要云端部署？

场馆内无法携带电脑 → 把后端部署到云服务器 → 平板通过4G/WiFi直接访问

```
  ☁️  Render.com (免费)
  │  https://xxx.onrender.com
  │
  ├── 📱 平板1 (4G)
  ├── 📱 平板2 (4G)  
  └── 💻 家里电脑 (管理后台)
```

---

## 方式一：Render.com 一键部署（推荐，免费）

### 1. 准备工作
- GitHub 账号：https://github.com （免费注册）
- Render 账号：https://render.com （用GitHub登录）

### 2. 上传代码到 GitHub
- 在GitHub新建仓库，如 `maoshibao-pos`
- 把本目录所有文件上传到仓库

### 3. 在 Render 部署（云端互通版）
- 打开 https://dashboard.render.com
- 点击 **New → Blueprint**（会自动读取仓库里的 render.yaml）
- 连接你的 GitHub 仓库，一键部署（已配置：Root Directory = backend、Start = node server.js）
- 部署后添加数据库环境变量（**必须做**，否则启动失败）：
  - Environment → Environment Variables：
    - `MYSQL_HOST` = mysql6.sqlpub.com
    - `MYSQL_PORT` = 3311
    - `MYSQL_USER` = juenini
    - `MYSQL_PASSWORD` = 你的 SQLPub 数据库密码
    - `MYSQL_DB` = juenini
- 点击 **Create Web Service** / 重新部署

### 4. 获取你的云端地址
部署完成后（约3-5分钟），Render会给你一个地址：
```
https://maoshibao-pos.onrender.com
```

### 5. 平板连接
在平板浏览器打开：
```
https://maoshibao-pos.onrender.com/setup.html
```
扫码 → 添加到主屏幕 → 完成！

---

## 方式二：直接访问（备用）

平板浏览器直接打开你部署后的地址即可：
```
https://你的应用名.onrender.com
```

首次访问会自动提示"添加到主屏幕"。

---

## 注意事项

- ⏰ **免费套餐**：15分钟无访问会自动休眠，下次访问需等待30-60秒唤醒
- 💾 **数据持久化**：数据库文件存储在 Render 的持久化磁盘中（1GB免费）
- 🔒 **安全**：建议在 Render 设置中开启 Basic Auth（如需要）
- 📶 **网络要求**：平板需要能访问互联网（4G或WiFi）
- 🖨️ **打印机**：平板需Chrome浏览器，蓝牙直连打印机

---

## 本地开发（可选）

如果在家测试，仍可用 `setup.bat` 在电脑上启动本地服务器。
