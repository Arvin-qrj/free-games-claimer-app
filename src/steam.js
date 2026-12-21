// Steam 免费内容：搜索当前限免 → 逐个 addfreelicense 领取
// 参考 ArchiSteamFarm 的 FreeGames 插件思路
'use strict';

const http = require('./http');

const SEARCH_URL =
  'https://store.steampowered.com/search/results/?query&start=0&count=50&dynamic_data=&sort_by=_ASC&specials=1&maxprice=free&infinite=1';
const APPDETAILS = 'https://store.steampowered.com/api/appdetails?appids=';
const ADD_FREE_LICENSE = 'https://checkout.steampowered.com/checkout/addfreelicense';

function parseCookieHeader(header) {
  const jar = {};
  for (const part of String(header || '').split(';')) {
    const idx = part.indexOf('=');
    if (idx > 0) jar[part.slice(0, idx).trim()] = part.slice(idx + 1).trim();
  }
  return jar;
}

function cookieExpiry(jar) {
  // steamLoginSecure 是 "steamid||ticket"，ticket 含签发时间戳(前10位秒)
  const v = jar.steamLoginSecure || '';
  const m = /\|\|(\d{10})/.exec(decodeURIComponent(v));
  if (!m) return null;
  const issued = Number(m[1]) * 1000;
  const year = 365 * 24 * 3600 * 1000;
  return { issuedAt: issued, estimatedExpiry: issued + year };
}

class SteamClient {
  constructor(store, log) {
    this.store = store; // persist { cookieHeader, cookieSavedAt }
    this.log = log;
  }

  get jar() {
    if (!this._jar) {
      this._jar = parseCookieHeader(this.store.get('steam.cookieHeader', ''));
      if (!this._jar.sessionid) this._jar.sessionid = randomSessionId();
    }
    return this._jar;
  }

  get cookieStatus() {
    const header = this.store.get('steam.cookieHeader', '');
    if (!header) return { configured: false };
    const j = parseCookieHeader(header);
    const ok = Boolean(j.steamLoginSecure);
    const exp = cookieExpiry(j);
    return {
      configured: ok,
      expiry: exp ? exp.estimatedExpiry : null,
      daysLeft: exp ? Math.round((exp.estimatedExpiry - Date.now()) / 86400000) : null,
    };
  }

  setCookie(header) {
    const j = parseCookieHeader(header);
    if (!j.steamLoginSecure) throw new Error('Cookie 中缺少 steamLoginSecure，请从已登录的浏览器复制完整 Cookie');
    if (!j.sessionid) j.sessionid = randomSessionId();
    this.store.set('steam', {
      cookieHeader: Object.entries(j).map(([k, v]) => `${k}=${v}`).join('; '),
      cookieSavedAt: Date.now(),
    });
    this._jar = j;
    this.log('Steam Cookie 已保存');
  }

  _headers(extra = {}) {
    return {
      Cookie: Object.entries(this.jar).map(([k, v]) => `${k}=${v}`).join('; '),
      'User-Agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36',
      ...extra,
    };
  }

  // 拉取当前限免/免费可入库的 app 列表
  async listFreeApps() {
    const out = [];
    for (let start = 0; start < 100; start += 50) {
      const url = SEARCH_URL.replace('start=0', `start=${start}`);
      const resp = await http.get(url, { headers: this._headers(), raw: true });
      let html = resp.data;
      // 返回是 JSON 包裹的 results_html，引号被转义
      if (html && typeof html === 'string' && html.trimStart().startsWith('{')) {
        try {
          html = JSON.parse(html).results_html || '';
        } catch { /* 保持原文 */ }
      }
      const ids = [...String(html).matchAll(/data-ds-appid="?(\d+)"?/g)].map((m) => m[1]);
      const seen = new Set();
      for (const id of ids) {
        if (seen.has(id)) continue;
        seen.add(id);
        out.push(id);
      }
      if (ids.length < 25) break; // 结果不足说明翻完了
    }
    return out;
  }

  async _subsWithPrice(appid) {
    const resp = await http.get(`${APPDETAILS}${appid}&cc=cn&l=schinese&filters=price_overview,subs,release_date`, {
      headers: this._headers(),
    });
    const d = resp.data && resp.data[appid] && resp.data[appid].data;
    if (!d) return null;
    const subs = (d.subs || []).map((s) => ({ id: s.packageid, text: s.text }));
    const price = d.price_overview ? d.price_overview.final : 0;
    return { isFree: d.is_free_game === true || d.is_free === true || price === 0, price, subs };
  }

  // 领取一个 sub（免费 license）
  async claimSub(subid) {
    const resp = await http.post(
      `${ADD_FREE_LICENSE}/${subid}?action=addfreelicense&sessionid=${encodeURIComponent(this.jar.sessionid)}`,
      null,
      {
        headers: this._headers({
          Referer: `https://store.steampowered.com/app/${subid}/`,
          'Content-Type': 'application/x-www-form-urlencoded',
        }),
        raw: true,
      },
    );
    let json;
    try {
      json = JSON.parse(resp.data);
    } catch {
      if (/登录|Login|sign in/i.test(resp.data)) throw new Error('Steam Cookie 已失效，请重新配置');
      throw new Error(`Steam 领取异常响应: ${String(resp.data).slice(0, 120)}`);
    }
    // purchase_result_detail: 1 = 成功, 9 = 已拥有, 14 = 需要购物车等
    return json.purchase_result_detail;
  }

  // 领取所有当前限免；返回统计
  async claimAllFree() {
    const status = this.cookieStatus;
    if (!status.configured) throw new Error('Steam 未配置 Cookie');
    const appIds = await this.listFreeApps();
    this.log(`Steam：发现 ${appIds.length} 个免费条目，开始检查…`);
    let claimed = 0;
    let owned = 0;
    let failed = 0;
    for (const appid of appIds) {
      try {
        const info = await this._subsWithPrice(appid);
        if (!info || !info.subs.length) continue;
        for (const sub of info.subs) {
          if (!sub.id) continue;
          const detail = await this.claimSub(sub.id);
          if (detail === 1) {
            claimed += 1;
            this.log(`Steam：领取成功 sub=${sub.id} (${sub.text})`);
          } else if (detail === 9) {
            owned += 1;
          } else {
            failed += 1;
            this.log(`Steam：sub=${sub.id} 领取失败 detail=${detail}`);
          }
        }
      } catch (err) {
        failed += 1;
        this.log(`Steam：app=${appid} 处理失败：${err.message}`);
        if (/Cookie 已失效/.test(err.message)) break;
      }
      await new Promise((r) => setTimeout(r, 1500)); // 限速，避免触发风控
    }
    return { found: appIds.length, claimed, owned, failed };
  }
}

function randomSessionId() {
  const hex = '0123456789ABCDEF';
  let s = '';
  for (let i = 0; i < 16; i++) s += hex[Math.floor(Math.random() * 16)];
  return s;
}

module.exports = { SteamClient };
