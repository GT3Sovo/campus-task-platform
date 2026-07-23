const jwt = require('jsonwebtoken');
require('dotenv').config();

const JWT_SECRET = process.env.JWT_SECRET || 'default_secret';

function generateToken(user) {
  return jwt.sign(
    { id: user.id, username: user.username, role: user.role },
    JWT_SECRET,
    { expiresIn: '24h' }
  );
}

function verifyToken(token) {
  return jwt.verify(token, JWT_SECRET);
}

/**
 * Express 中间件：解析 JWT（cookie 或 Authorization header）
 */
function authMiddleware(req, res, next) {
  let token = null;

  // URL 查询参数（最高优先级，支持同一浏览器多标签页登陆不同账号）
  if (req.query.token) {
    token = req.query.token;
  } else if (req.cookies && req.cookies.token) {
    token = req.cookies.token;
  } else if (req.headers.authorization && req.headers.authorization.startsWith('Bearer ')) {
    token = req.headers.authorization.slice(7);
  }

  if (!token) {
    res.locals.user = null;
    return next();
  }

  try {
    const decoded = verifyToken(token);
    res.locals.user = decoded;
    res.locals.tokenRaw = token;
    req.user = decoded;
  } catch (err) {
    res.locals.user = null;
    res.locals.tokenRaw = null;
  }

  next();
}

/**
 * 要求登录的中间件
 */
function requireAuth(req, res, next) {
  if (!res.locals.user) {
    if (req.path.startsWith('/api/')) {
      return res.status(401).json({ error: '请先登录' });
    }
    return res.redirect('/auth/login');
  }
  next();
}

/**
 * RBAC：要求指定角色
 */
function requireRole(...roles) {
  return (req, res, next) => {
    if (!res.locals.user) {
      return res.status(401).json({ error: '请先登录' });
    }
    if (!roles.includes(res.locals.user.role)) {
      return res.status(403).json({ error: '权限不足' });
    }
    next();
  };
}

module.exports = { generateToken, verifyToken, authMiddleware, requireAuth, requireRole };