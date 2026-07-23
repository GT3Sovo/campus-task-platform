# 校园万事达 — 互助任务众包平台

面向大学校园的互助任务众包平台，支持任务发布→接单→凭证上传→验收→结算→互评的完整交易闭环。

## 技术栈

- **后端**：Node.js、Express、SQLite（sql.js）
- **前端**：EJS 模板引擎、HTML5、CSS、JavaScript
- **认证**：JWT（jsonwebtoken）+ bcryptjs
- **实时通信**：Socket.IO
- **AI 审核**：DeepSeek Chat API
- **文件上传**：Multer

## 核心功能

- **任务状态机**：6 状态（pending/in_progress/pending_review/completed/disputed/cancelled）+ 9 条合法转换路径
- **资金系统**：7 种交易类型，数据库事务保证原子性
- **信用评分系统**：多维度加减分（0~200 分区间）
- **AI 内容审核**：46 个违禁词 + DeepSeek API 并行审核，三级判定
- **实时通知**：Socket.IO WebSocket 推送 7 种通知类型
- **地理位置**：GeoHash 编解码 + Haversine 距离计算，67 个校园地标
- **RBAC 权限**：需求方/接单方/管理员三角色

## 快速启动

```bash
npm install
node app.js
```

访问：http://localhost:3000