// 轻量 HTTP 封装：基于 Node 全局 fetch，带超时与错误规范化
'use strict';

async function request(method, url, body, opts = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), opts.timeout || 30000);
  try {
    const init = {
      method,
      headers: opts.headers || {},
      signal: controller.signal,
    };
    if (body !== undefined && body !== null && method !== 'GET') init.body = body;
    const resp = await fetch(url, init);
    const text = await resp.text();
    let data;
    try {
      data = JSON.parse(text);
    } catch {
      data = text;
    }
    if (opts.raw) return { status: resp.status, data: text, headers: resp.headers };
    if (!resp.ok) {
      const err = new Error(`HTTP ${resp.status} ${url}`);
      err.status = resp.status;
      err.data = data;
      throw err;
    }
    return { status: resp.status, data, headers: resp.headers };
  } finally {
    clearTimeout(timer);
  }
}

module.exports = {
  get: (url, opts) => request('GET', url, null, opts),
  post: (url, body, opts) => request('POST', url, body, opts),
};
