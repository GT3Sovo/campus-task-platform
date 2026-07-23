const initSqlJs = require('sql.js');
const path = require('path');
const fs = require('fs');

const DB_PATH = path.join(__dirname, 'campus.db');

let _db;          // 对外暴露的包装对象
let _sqlDB;       // sql.js 原始 Database 实例
let _inTx = false; // 事务内标记

// ======================== 磁盘持久化 ========================
function saveToDisk() {
  const data = _sqlDB.export();
  fs.writeFileSync(DB_PATH, Buffer.from(data));
}

// ======================== 命名参数 → 位置参数 ========================
function convertNamedParams(sql, namedParams) {
  const paramNames = [];
  const convertedSql = sql.replace(/@(\w+)/g, (_, name) => {
    paramNames.push(name);
    return '?';
  });
  return {
    sql: convertedSql,
    values: paramNames.map(name => namedParams[name])
  };
}

function normalizeParams(sql, params) {
  if (params.length === 1 && typeof params[0] === 'object' && !Array.isArray(params[0])) {
    return convertNamedParams(sql, params[0]);
  }
  return { sql, values: params };
}

function bindIfNeeded(stmt, values) {
  if (values && values.length > 0) {
    stmt.bind(values);
  }
}

// ======================== 兼容包装层 ========================
function wrapDB(sqlDB) {
  return {
    prepare(sql) {
      const { sql: convertedSql } = normalizeParams(sql, []);

      return {
        get(...params) {
          const { values } = normalizeParams(sql, params);
          const stmt = sqlDB.prepare(convertedSql);
          bindIfNeeded(stmt, values);
          let row;
          if (stmt.step()) {
            row = stmt.getAsObject();
          }
          stmt.free();
          return row;
        },

        all(...params) {
          const { values } = normalizeParams(sql, params);
          const stmt = sqlDB.prepare(convertedSql);
          bindIfNeeded(stmt, values);
          const rows = [];
          while (stmt.step()) {
            rows.push(stmt.getAsObject());
          }
          stmt.free();
          return rows;
        },

        run(...params) {
          const { sql: runSql, values } = normalizeParams(sql, params);
          sqlDB.run(runSql, values);
          const idResult = sqlDB.exec('SELECT last_insert_rowid() AS id');
          const lastInsertRowid = idResult[0].values[0][0];
          const changes = sqlDB.getRowsModified();
          if (!_inTx) saveToDisk();
          return { changes, lastInsertRowid };
        }
      };
    },

    transaction(fn) {
      return () => {
        _inTx = true;
        sqlDB.run('BEGIN TRANSACTION');
        try {
          fn();
          sqlDB.run('COMMIT');
          saveToDisk();
        } catch (e) {
          sqlDB.run('ROLLBACK');
          throw e;
        } finally {
          _inTx = false;
        }
      };
    },

    exec(sql) {
      sqlDB.exec(sql);
      if (!_inTx) saveToDisk();
    },

    pragma(keyStr) {
      sqlDB.run(`PRAGMA ${keyStr}`);
    }
  };
}

// ======================== 初始化 ========================
async function initSQLInstance() {
  const SQL = await initSqlJs();
  if (fs.existsSync(DB_PATH)) {
    const fileBuffer = fs.readFileSync(DB_PATH);
    _sqlDB = new SQL.Database(fileBuffer);
  } else {
    _sqlDB = new SQL.Database();
  }
  _db = wrapDB(_sqlDB);
  return _db;
}

function getDB() {
  if (!_db) {
    throw new Error('Database not initialized. Call initDB() first.');
  }
  return _db;
}

async function initDB() {
  const db = await initSQLInstance();

  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');

  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT UNIQUE NOT NULL,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL CHECK(role IN ('requester', 'helper', 'admin')) DEFAULT 'requester',
      balance INTEGER NOT NULL DEFAULT 0,
      frozen_balance INTEGER NOT NULL DEFAULT 0,
      credit_score INTEGER NOT NULL DEFAULT 100,
      lat REAL,
      lng REAL,
      location_name TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS tasks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      requester_id INTEGER NOT NULL,
      helper_id INTEGER,
      title TEXT NOT NULL,
      description TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'other',
      reward INTEGER NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('pending', 'in_progress', 'pending_review', 'completed', 'disputed', 'cancelled')) DEFAULT 'pending',
      evidence_path TEXT,
      dispute_reason TEXT,
      admin_resolution TEXT,
      admin_resolution_reward_amount INTEGER,
      lat REAL,
      lng REAL,
      location_name TEXT,
      is_flagged INTEGER NOT NULL DEFAULT 0,
      flag_reason TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (requester_id) REFERENCES users(id),
      FOREIGN KEY (helper_id) REFERENCES users(id)
    );

    CREATE TABLE IF NOT EXISTS task_status_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      task_id INTEGER NOT NULL,
      from_status TEXT,
      to_status TEXT NOT NULL,
      operator_id INTEGER NOT NULL,
      remark TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (task_id) REFERENCES tasks(id),
      FOREIGN KEY (operator_id) REFERENCES users(id)
    );

    CREATE TABLE IF NOT EXISTS transactions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      type TEXT NOT NULL CHECK(type IN ('deposit', 'freeze', 'unfreeze', 'transfer_in', 'transfer_out', 'refund', 'withdraw')),
      amount INTEGER NOT NULL,
      balance_before INTEGER NOT NULL,
      balance_after INTEGER NOT NULL,
      related_task_id INTEGER,
      description TEXT NOT NULL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (user_id) REFERENCES users(id),
      FOREIGN KEY (related_task_id) REFERENCES tasks(id)
    );

    CREATE TABLE IF NOT EXISTS reviews (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      task_id INTEGER NOT NULL,
      reviewer_id INTEGER NOT NULL,
      target_user_id INTEGER NOT NULL,
      rating INTEGER NOT NULL CHECK(rating >= 1 AND rating <= 5),
      comment TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (task_id) REFERENCES tasks(id),
      FOREIGN KEY (reviewer_id) REFERENCES users(id),
      FOREIGN KEY (target_user_id) REFERENCES users(id)
    );

    CREATE TABLE IF NOT EXISTS notifications (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      type TEXT NOT NULL CHECK(type IN ('task_accepted', 'task_status_changed', 'task_completed', 'new_review', 'dispute', 'admin_resolved', 'system')),
      content TEXT NOT NULL,
      related_task_id INTEGER,
      is_read INTEGER NOT NULL DEFAULT 0,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (user_id) REFERENCES users(id),
      FOREIGN KEY (related_task_id) REFERENCES tasks(id)
    );

    CREATE INDEX IF NOT EXISTS idx_tasks_status ON tasks(status);
    CREATE INDEX IF NOT EXISTS idx_tasks_requester ON tasks(requester_id);
    CREATE INDEX IF NOT EXISTS idx_tasks_helper ON tasks(helper_id);
    CREATE INDEX IF NOT EXISTS idx_transactions_user ON transactions(user_id);
    CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id);
  `);

  // 兼容旧数据库：为已有表添加缺失列
  migrateAddColumn(db, 'users', 'lat', 'REAL');
  migrateAddColumn(db, 'users', 'lng', 'REAL');
  migrateAddColumn(db, 'tasks', 'lat', 'REAL');
  migrateAddColumn(db, 'tasks', 'lng', 'REAL');
  migrateAddColumn(db, 'users', 'location_name', 'TEXT');
  migrateAddColumn(db, 'tasks', 'location_name', 'TEXT');
  migrateAddColumn(db, 'tasks', 'is_flagged', 'INTEGER DEFAULT 0');
  migrateAddColumn(db, 'tasks', 'flag_reason', 'TEXT');

  // 争议图片
  migrateAddColumn(db, 'tasks', 'dispute_images', 'TEXT');

  // 裁决扣分记录
  migrateAddColumn(db, 'tasks', 'resolution_requester_deduct', 'INTEGER DEFAULT 0');
  migrateAddColumn(db, 'tasks', 'resolution_helper_deduct', 'INTEGER DEFAULT 0');

  // 补上 withdraw 类型
  migrateTransactionType(db);
  // 补上 cancelled 任务状态
  migrateTaskStatus(db);

  console.log('Database initialized successfully.');
  return db;
}

function migrateAddColumn(db, table, column, type) {
  const colExists = db.prepare(`PRAGMA table_info(${table})`).all().some(c => c.name === column);
  if (!colExists) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`);
    console.log(`  Migration: added ${table}.${column}`);
  }
}

// 为已有 transactions 表补上 'withdraw' 类型（SQLite 不支持 ALTER CHECK，需重建表）
function migrateTransactionType(db) {
  const row = db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='transactions'").get();
  if (row && row.sql && !row.sql.includes("'withdraw'")) {
    console.log('  Migration: updating transactions type constraint...');
    db.exec(`
      CREATE TABLE transactions_new (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
        type TEXT NOT NULL CHECK(type IN ('deposit','freeze','unfreeze','transfer_in','transfer_out','refund','withdraw')),
        amount INTEGER NOT NULL,
        balance_before INTEGER NOT NULL,
        balance_after INTEGER NOT NULL,
        related_task_id INTEGER,
        description TEXT NOT NULL,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (user_id) REFERENCES users(id),
        FOREIGN KEY (related_task_id) REFERENCES tasks(id)
      );
      INSERT INTO transactions_new SELECT * FROM transactions;
      DROP TABLE transactions;
      ALTER TABLE transactions_new RENAME TO transactions;
      CREATE INDEX IF NOT EXISTS idx_transactions_user ON transactions(user_id);
    `);
    console.log('  Migration: transactions type constraint updated.');
  }
}

// 为已有 tasks 表补上 'cancelled' 状态
function migrateTaskStatus(db) {
  const row = db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='tasks'").get();
  if (row && row.sql && !row.sql.includes("'cancelled'")) {
    console.log('  Migration: updating tasks status constraint...');
    db.exec(`
      CREATE TABLE tasks_new (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        requester_id INTEGER NOT NULL,
        helper_id INTEGER,
        title TEXT NOT NULL,
        description TEXT NOT NULL,
        category TEXT NOT NULL DEFAULT 'other',
        reward INTEGER NOT NULL,
        status TEXT NOT NULL CHECK(status IN ('pending','in_progress','pending_review','completed','disputed','cancelled')) DEFAULT 'pending',
        evidence_path TEXT,
        dispute_reason TEXT,
        admin_resolution TEXT,
        admin_resolution_reward_amount INTEGER,
        lat REAL,
        lng REAL,
        location_name TEXT,
        is_flagged INTEGER NOT NULL DEFAULT 0,
        flag_reason TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (requester_id) REFERENCES users(id),
        FOREIGN KEY (helper_id) REFERENCES users(id)
      );
      INSERT INTO tasks_new SELECT * FROM tasks;
      DROP TABLE tasks;
      ALTER TABLE tasks_new RENAME TO tasks;
      CREATE INDEX IF NOT EXISTS idx_tasks_status ON tasks(status);
      CREATE INDEX IF NOT EXISTS idx_tasks_requester ON tasks(requester_id);
      CREATE INDEX IF NOT EXISTS idx_tasks_helper ON tasks(helper_id);
    `);
    console.log('  Migration: tasks status constraint updated.');
  }
}

module.exports = { getDB, initDB };