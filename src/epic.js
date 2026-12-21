// Epic Games 免费游戏：设备码登录 + 免费游戏发现 + 领取
// 凭据流程参考 legendary / epicgames-freegames-node / epicgames-client
'use strict';

const http = require('./http');

const OAUTH_HOST = 'https://account-public-service-prod03.ol.epicgames.com';
const CLIENT_ID = '98f7e42c2e3a4f86a74eb43fbb41ed39';
const CLIENT_SECRET = '0a2449a2-001a-451e-afec-3e812901c4d7';
const BASIC = Buffer.from(`${CLIENT_ID}:${CLIENT_SECRET}`).toString('base64');

const FREE_GAMES_PROMOTIONS =
  'https://store-site-backend-static.ak.epicgames.com/freeGamesPromotions';
const ORDER_QUICKPURCHASE =
  'https://orderprocessor-public-service-ecomprod01.ol.epicgames.com/orderprocessor/api/shared/accounts/{account_id}/orders/quickPurchase';
const PURCHASE_PAGE =
  'https://launcher-website-prod07.ol.epicgames.com/purchase?showNavigation=true';
const ORDER_PREVIEW = 'https://payment-website-pci.ol.epicgames.com/purchase/order-preview';
const ORDER_CONFIRM = 'https://payment-website-pci.ol.epicgames.com/purchase/confirm-order';
const UA = 'UELauncher/11.0.1-14907503+++Portal+Release-Live Windows/10.0.19041.1.256.64bit';

class EpicClient {
  constructor(store, log) {
    this.store = store; // persist { refreshToken, displayName, accountId }
    this.log = log;
    this.accessToken = null;
    this.expiresAt = 0;
    this.account = null;
  }

  get saved() {
    return this.store.get('epic', null);
  }

  // 第一步：发起设备授权，返回 { userCode, verificationUri, deviceCode, interval }
  async startDeviceLogin() {
    const clientTok = await this._clientCredentialsToken();
    const resp = await http.post(
      `${OAUTH_HOST}/account/api/oauth/deviceAuthorization`,
      'prompt=login',
      {
        headers: {
          Authorization: `bearer ${clientTok.access_token}`,
          'Content-Type': 'application/x-www-form-urlencoded',
          'User-Agent': UA,
        },
      },
    );
    const d = resp.data;
    return {
      userCode: d.user_code,
      verificationUri: d.verification_uri_complete || d.verification_uri,
      deviceCode: d.device_code,
      interval: d.interval || 5,
      expiresIn: d.expires_in || 600,
    };
  }

  // 第二步：轮询直到用户在网页上确认
  async waitForDeviceLogin(deviceCode, interval = 5, maxSeconds = 600) {
    const deadline = Date.now() + maxSeconds * 1000;
    while (Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, interval * 1000));
      try {
        const resp = await http.post(
          `${OAUTH_HOST}/account/api/oauth/token`,
          new URLSearchParams({
            grant_type: 'device_code',
            device_code: deviceCode,
            token_type: 'eg1',
          }).toString(),
          {
            headers: {
              Authorization: `Basic ${BASIC}`,
              'Content-Type': 'application/x-www-form-urlencoded',
              'User-Agent': UA,
            },
          },
        );
        const d = resp.data;
        if (d.access_token && d.refresh_token) {
          this.store.set('epic', {
            refreshToken: d.refresh_token,
            accountId: d.account_id,
            displayName: d.displayName,
            savedAt: Date.now(),
          });
          this._applySession(d);
          this.log(`Epic 授权成功：${d.displayName}`);
          return { ok: true, displayName: d.displayName };
        }
      } catch (err) {
        const msg = err && err.data && err.data.errorCode ? err.data.errorCode : '';
        if (!/authorization_pending|slow_down/.test(msg)) {
          throw new Error(`Epic 设备授权失败: ${msg || err.message}`);
        }
      }
    }
    throw new Error('Epic 设备授权超时，请重试');
  }

  async _clientCredentialsToken() {
    return (
      await http.post(
        `${OAUTH_HOST}/account/api/oauth/token`,
        'grant_type=client_credentials&token_type=eg1',
        {
          headers: {
            Authorization: `Basic ${BASIC}`,
            'Content-Type': 'application/x-www-form-urlencoded',
            'User-Agent': UA,
          },
        },
      )
    ).data;
  }

  _applySession(session) {
    this.accessToken = session.access_token;
    this.expiresAt = session.expires_at
      ? Date.parse(session.expires_at)
      : Date.now() + (session.expires_in || 3600) * 1000;
    this.account = { id: session.account_id, name: session.displayName };
  }

  // 用 refresh_token 刷新会话
  async ensureLogin() {
    const saved = this.saved;
    if (!saved || !saved.refreshToken) throw new Error('Epic 未授权，请先在设置里完成 Epic 授权');
    if (this.accessToken && Date.now() < this.expiresAt - 60 * 1000) return;
    const resp = await http.post(
      `${OAUTH_HOST}/account/api/oauth/token`,
      new URLSearchParams({
        grant_type: 'refresh_token',
        refresh_token: saved.refreshToken,
        token_type: 'eg1',
      }).toString(),
      {
        headers: {
          Authorization: `Basic ${BASIC}`,
          'Content-Type': 'application/x-www-form-urlencoded',
          'User-Agent': UA,
        },
      },
    );
    const d = resp.data;
    if (d.refresh_token) {
      this.store.set('epic', { ...saved, refreshToken: d.refresh_token });
    }
    this._applySession(d);
  }

  // 获取当前可领取的免费游戏（100% 折扣的限时免费）
  async listFreeGames(country = 'CN') {
    const resp = await http.get(
      `${FREE_GAMES_PROMOTIONS}?locale=zh-CN&country=${country}&allowCountries=${country}`,
      { headers: { 'User-Agent': UA } },
    );
    const items = resp.data?.data?.Catalog?.searchStore?.elements || [];
    const now = Date.now();
    const out = [];
    for (const item of items) {
      const price = item.price && item.price.totalPrice;
      if (!price || price.discountPrice !== 0) continue;
      let active = null;
      const allPromos = [
        ...((item.promotions && item.promotions.promotionalOffers) || []),
        ...((item.promotions && item.promotions.upcomingPromotionalOffers) || []),
      ];
      for (const po of allPromos) {
        for (const offer of (po && po.promotionalOffers) || []) {
          const start = Date.parse(offer.startDate);
          const end = Date.parse(offer.endDate);
          const pct = offer.discountSetting && offer.discountSetting.discountPercentage;
          if (pct === 0 || start < now < end) {
            if (start <= now && now < end && (pct === 0 || pct === 100)) active = offer;
          }
        }
      }
      if (!active) continue;
      out.push({
        id: item.id,
        title: item.title,
        namespace: item.namespace,
        catalogNs: item.catalogNs && item.catalogNs.mappings
          ? item.catalogNs.mappings.pageSlug
          : item.urlSlug || item.productSlug,
        offerId: price.offerId || item.offerId || item.id,
        endDate: active.endDate,
      });
    }
    return out;
  }

  // 领取单个游戏（quickPurchase，失败转 CHECKOUT 完整下单流程）
  async claim(offer) {
    await this.ensureLogin();
    const body = {
      salesChannel: 'Launcher-purchase-client',
      entitlementSource: 'Launcher-purchase-client',
      returnSplitPaymentItems: false,
      lineOffers: [{ offerId: offer.offerId, quantity: 1, namespace: offer.namespace }],
    };
    let status;
    try {
      const resp = await http.post(
        ORDER_QUICKPURCHASE.replace('{account_id}', this.account.id),
        JSON.stringify(body),
        {
          headers: {
            Authorization: `bearer ${this.accessToken}`,
            'Content-Type': 'application/json',
            'User-Agent': UA,
          },
        },
      );
      status = resp.data && resp.data.quickPurchaseStatus;
    } catch (err) {
      const code = err && err.data && err.data.errorCode;
      if (code && /captcha/i.test(code)) throw new Error('Epic 要求人机验证(captcha)，稍后重试');
      throw err;
    }
    if (status === 'SUCCESS') return 'claimed';
    if (status === 'CHECKOUT' || status === 'PURCHASE_ENDED') {
      if (status === 'PURCHASE_ENDED') return 'failed';
    }
    if (status === 'CHECKOUT') {
      // 完整下单：purchaseToken → order-preview → confirm-order
      const page = await http.get(`${PURCHASE_PAGE}&namespace=${offer.namespace}&offers=${offer.offerId}`, {
        headers: { Authorization: `bearer ${this.accessToken}`, 'User-Agent': UA },
        raw: true,
      });
      const m = /name="purchaseToken"\s+value="([^"]+)"/.exec(page.data) ||
        /id="purchaseToken"[^>]*value="([^"]+)"/.exec(page.data);
      if (!m) throw new Error('无法获取 purchaseToken');
      const token = m[1];
      const headers = {
        Authorization: `bearer ${this.accessToken}`,
        'Content-Type': 'application/json',
        'User-Agent': UA,
        'x-requested-with': token,
      };
      const preview = (
        await http.post(
          ORDER_PREVIEW,
          JSON.stringify({
            useDefault: true,
            setDefault: false,
            namespace: offer.namespace,
            country: null,
            countryName: null,
            orderId: null,
            orderComplete: null,
            orderError: null,
            orderPending: null,
            offers: [offer.offerId],
            offerPrice: '',
          }),
          { headers },
        )
      ).data;
      const confirm = (
        await http.post(
          ORDER_CONFIRM,
          JSON.stringify({
            useDefault: true,
            setDefault: false,
            namespace: preview.namespace,
            country: preview.country,
            countryName: preview.countryName,
            orderId: null,
            orderComplete: null,
            orderError: null,
            orderPending: null,
            offers: preview.offers,
            includeAccountBalance: false,
            totalAmount: preview.orderResponse && preview.orderResponse.totalPrice,
            affiliateId: '',
            creatorSource: '',
            syncToken: preview.syncToken,
          }),
          { headers },
        )
      ).data;
      return confirm && confirm.confirmation ? 'claimed' : 'failed';
    }
    throw new Error(`未知购买状态: ${status}`);
  }

  async logout() {
    this.store.set('epic', null);
    this.accessToken = null;
    this.account = null;
  }
}

module.exports = { EpicClient };
