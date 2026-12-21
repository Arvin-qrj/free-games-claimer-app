// 配置与记录持久化（userData 下 JSON 文件）
'use strict';

const fs = require('fs');
const path = require('path');

class Store {
  constructor(dir) {
    this.file = path.join(dir, 'data.json');
    try {
      this.data = JSON.parse(fs.readFileSync(this.file, 'utf8'));
    } catch {
      this.data = {};
    }
  }

  get(key, fallback = null) {
    const parts = key.split('.');
    let cur = this.data;
    for (const p of parts) {
      if (cur == null || typeof cur !== 'object') return fallback;
      cur = cur[p];
    }
    return cur === undefined ? fallback : cur;
  }

  set(key, value) {
    const parts = key.split('.');
    let cur = this.data;
    for (let i = 0; i < parts.length - 1; i++) {
      if (typeof cur[parts[i]] !== 'object' || cur[parts[i]] === null) cur[parts[i]] = {};
      cur = cur[parts[i]];
    }
    cur[parts[parts.length - 1]] = value;
    this.save();
  }

  save() {
    fs.writeFileSync(this.file, JSON.stringify(this.data, null, 2));
  }
}

class ClaimHistory {
  constructor(dir) {
    this.file = path.join(dir, 'claimed.json');
    try {
      this.items = JSON.parse(fs.readFileSync(this.file, 'utf8'));
    } catch {
      this.items = [];
    }
  }

  has(platform, id) {
    return this.items.some((i) => i.platform === platform && i.id === id);
  }

  add(platform, id, title) {
    this.items.push({ platform, id, title, at: new Date().toISOString() });
    this.save();
  }

  list(limit = 200) {
    return this.items.slice(-limit).reverse();
  }

  save() {
    fs.writeFileSync(this.file, JSON.stringify(this.items, null, 2));
  }
}

class LogBuffer {
  constructor(onLine) {
    this.lines = [];
    this.onLine = onLine;
  }

  log(msg, level = 'info') {
    const line = { t: new Date().toLocaleString(), level, msg: String(msg) };
    this.lines.push(line);
    if (this.lines.length > 1000) this.lines.shift();
    if (this.onLine) this.onLine(line);
    console.log(`[${line.t}] ${line.msg}`);
  }

  error(msg) {
    this.log(msg, 'error');
  }

  recent() {
    return this.lines.slice(-200);
  }
}

module.exports = { Store, ClaimHistory, LogBuffer };
