'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { app, safeStorage } = require('electron');
const initSqlJs = require('sql.js');

class LocalDatabase {
  constructor() {
    this.file = path.join(app.getPath('userData'), 'tongxing.sqlite');
    this.db = null;
    this.saveTimer = null;
  }

  async open() {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const SQL = await initSqlJs({
      locateFile: (file) => path.join(__dirname, 'node_modules', 'sql.js', 'dist', file)
    });
    const bytes = fs.existsSync(this.file) ? fs.readFileSync(this.file) : null;
    this.db = bytes ? new SQL.Database(bytes) : new SQL.Database();
    this.migrate();
    this.flush();
    return this.file;
  }

  migrate() {
    this.db.run(`
      CREATE TABLE IF NOT EXISTS app_state (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS rooms (
        code TEXT PRIMARY KEY,
        owner_id TEXT,
        status TEXT,
        data TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS members (
        id TEXT PRIMARY KEY,
        room_code TEXT NOT NULL,
        name TEXT,
        form TEXT,
        submitted_at INTEGER,
        updated_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS plans (
        id TEXT PRIMARY KEY,
        room_code TEXT NOT NULL,
        version INTEGER NOT NULL,
        data TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS ai_runs (
        id TEXT PRIMARY KEY,
        created_at INTEGER NOT NULL,
        model TEXT,
        status TEXT NOT NULL,
        request TEXT NOT NULL,
        response TEXT,
        error TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_members_room ON members(room_code);
      CREATE INDEX IF NOT EXISTS idx_plans_room ON plans(room_code, version);
    `);
  }

  one(sql, params = []) {
    const stmt = this.db.prepare(sql);
    stmt.bind(params);
    const row = stmt.step() ? stmt.getAsObject() : null;
    stmt.free();
    return row;
  }

  all(sql, params = []) {
    const stmt = this.db.prepare(sql);
    stmt.bind(params);
    const rows = [];
    while (stmt.step()) rows.push(stmt.getAsObject());
    stmt.free();
    return rows;
  }

  getState(key = 'tongxing.v1') {
    const row = this.one('SELECT value FROM app_state WHERE key = ?', [key]);
    return row ? row.value : null;
  }

  setState(value, key = 'tongxing.v1') {
    const now = Date.now();
    this.db.run('INSERT INTO app_state(key,value,updated_at) VALUES(?,?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at', [key, String(value), now]);
    try {
      const state = JSON.parse(value);
      this.syncRooms(state.rooms || {}, now);
      this.syncSolo(state.solo || {}, now);
    } catch (e) {
      throw new Error('应用状态格式不正确，未写入数据库');
    }
    this.scheduleFlush();
  }

  syncRooms(rooms, now) {
    this.db.run('DELETE FROM rooms');
    this.db.run('DELETE FROM members');
    this.db.run('DELETE FROM plans');
    Object.values(rooms).forEach((room) => {
      if (!room || !room.code) return;
      this.db.run('INSERT INTO rooms(code,owner_id,status,data,updated_at) VALUES(?,?,?,?,?)',
        [room.code, room.ownerId || '', room.status || 'open', JSON.stringify(room), now]);
      (room.members || []).forEach((m) => {
        if (!m || !m.id) return;
        this.db.run('INSERT INTO members(id,room_code,name,form,submitted_at,updated_at) VALUES(?,?,?,?,?,?)',
          [m.id, room.code, m.name || '', JSON.stringify(m.form || {}), m.submittedAt || null, now]);
      });
      (room.plans || []).forEach((p) => {
        this.db.run('INSERT INTO plans(id,room_code,version,data,created_at) VALUES(?,?,?,?,?)',
          [p.id || room.code + ':v' + p.version, room.code, p.version || 0, JSON.stringify(p), p.createdAt || now]);
      });
    });
  }

  syncSolo(solo, now) {
    (solo.plans || []).forEach((p) => {
      this.db.run('INSERT INTO plans(id,room_code,version,data,created_at) VALUES(?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data,created_at=excluded.created_at',
        ['solo:v' + p.version, 'SOLO', p.version || 0, JSON.stringify(p), p.createdAt || now]);
    });
  }

  getSetting(key) {
    const row = this.one('SELECT value FROM settings WHERE key = ?', [key]);
    if (!row) return '';
    return this.decrypt(row.value);
  }

  setSetting(key, value) {
    this.db.run('INSERT INTO settings(key,value,updated_at) VALUES(?,?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at',
      [key, this.encrypt(String(value == null ? '' : value)), Date.now()]);
    this.scheduleFlush();
  }

  encrypt(value) {
    if (!value) return '';
    if (safeStorage && safeStorage.isEncryptionAvailable()) {
      return 'enc:' + safeStorage.encryptString(value).toString('base64');
    }
    return 'plain:' + value;
  }

  decrypt(value) {
    if (!value) return '';
    if (value.startsWith('enc:')) {
      if (!safeStorage || !safeStorage.isEncryptionAvailable()) return '';
      try { return safeStorage.decryptString(Buffer.from(value.slice(4), 'base64')); }
      catch (e) {
        console.error('设置项解密失败（密钥随系统账户/用户数据目录绑定，迁移或覆盖后需重新填写）：', e.message);
        return '';
      }
    }
    return value.startsWith('plain:') ? value.slice(6) : value;
  }

  logAI(run) {
    this.db.run('INSERT INTO ai_runs(id,created_at,model,status,request,response,error) VALUES(?,?,?,?,?,?,?)',
      [run.id, run.createdAt, run.model || '', run.status, JSON.stringify(run.request || {}), run.response || '', run.error || '']);
    this.scheduleFlush();
  }

  stats() {
    return {
      file: this.file,
      rooms: this.one('SELECT COUNT(*) AS n FROM rooms').n,
      members: this.one('SELECT COUNT(*) AS n FROM members').n,
      plans: this.one('SELECT COUNT(*) AS n FROM plans').n,
      aiRuns: this.one('SELECT COUNT(*) AS n FROM ai_runs').n
    };
  }

  scheduleFlush() {
    clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => this.flush(), 120);
  }

  flush() {
    if (!this.db) return;
    try {
      const data = Buffer.from(this.db.export());
      const tmp = this.file + '.tmp';
      fs.writeFileSync(tmp, data);
      fs.renameSync(tmp, this.file);
    } catch (e) {
      console.error('SQLite flush failed:', e);
    }
  }

  close() {
    clearTimeout(this.saveTimer);
    this.flush();
    if (this.db) this.db.close();
    this.db = null;
  }
}

module.exports = { LocalDatabase };
