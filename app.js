require('dotenv').config();

const express = require('express');
const http = require('http');
const path = require('path');
const cookieParser = require('cookie-parser');
const { Server } = require('socket.io');

const { initDB } = require('./database/init');
const { setIO } = require('./services/notificationService');
const { getStatusLabel } = require('./services/taskStateMachine');
const { authMiddleware } = require('./middleware/auth');
const ejsLayout = require('./middleware/ejsLayout');
const { UserModel, TaskModel } = require('./models');

// 路由
const authRoutes = require('./routes/auth');
const taskRoutes = require('./routes/tasks');
const transactionRoutes = require('./routes/transactions');
const reviewRoutes = require('./routes/reviews');
const notificationRoutes = require('./routes/notifications');
const adminRoutes = require('./routes/admin');
const profileRoutes = require('./routes/profile');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

// ==================== 中间件 ====================
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(cookieParser());
app.use(authMiddleware);

// 静态资源
app.use(express.static(path.join(__dirname, 'public')));
app.use('/uploads', express.static(path.join(__dirname, 'uploads')));

// ==================== 视图引擎 ====================
app.set('views', path.join(__dirname, 'views'));
app.set('view engine', 'ejs');
app.use(ejsLayout);

// ==================== 路由 ====================
app.get('/', (req, res) => {
  res.redirect('/auth/login');
});

app.get('/dashboard', authMiddleware, (req, res) => {
  if (!res.locals.user) return res.redirect('/auth/login');

  const user = UserModel.findById(res.locals.user.id);
  const role = res.locals.user.role;
  const myTasks = TaskModel.listByUser(res.locals.user.id, role === 'helper' ? 'helper' : 'requester');
  const recentTasks = res.locals.user.role === 'admin'
    ? TaskModel.listByStatus(null, 10, 0)
    : TaskModel.listByStatusPublic(null, res.locals.user.id, 10, 0);

  res.render('dashboard', { user, myTasks, recentTasks, getStatusLabel });
});

app.use('/auth', authRoutes);
app.use('/tasks', taskRoutes);
app.use('/transactions', transactionRoutes);
app.use('/reviews', reviewRoutes);
app.use('/notifications', notificationRoutes);
app.use('/admin', adminRoutes);
app.use('/profile', profileRoutes);

// ==================== Socket.IO ====================
io.on('connection', (socket) => {
  console.log('用户连接:', socket.id);

  socket.on('join', ({ userId }) => {
    if (userId) {
      socket.join(`user_${userId}`);
      console.log(`用户 ${userId} 加入房间 user_${userId}`);
    }
  });

  socket.on('disconnect', () => {
    console.log('用户断开:', socket.id);
  });
});

// ==================== 404 ====================
app.use((req, res) => {
  res.status(404).render('404');
});

// ==================== 错误处理 ====================
app.use((err, req, res, next) => {
  console.error('服务器错误:', err);
  res.status(500).send('服务器内部错误');
});

// ==================== 启动 ====================
const PORT = process.env.PORT || 3000;

async function start() {
  // 初始化数据库
  await initDB();

  // 设置 IO 给通知服务
  setIO(io);

  server.listen(PORT, () => {
    console.log(`========================================`);
    console.log(`  校园万事达 - 互助与众包任务平台`);
    console.log(`  登录页面: http://localhost:${PORT}/auth/login`);
    console.log(`  注册页面: http://localhost:${PORT}/auth/register`);
    console.log(`  多账号: 每个标签页打开上述地址即可独立登录`);
    console.log(`========================================`);
  });
}

start().catch(err => {
  console.error('启动失败:', err);
  process.exit(1);
});