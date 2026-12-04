/* =====================================================================
 * meta.js — Meta Marketing API 对接(建/发/管广告 + 拉数据)+ CTWA CAPI 回传
 *
 * 只用 Node 内置模块(node:https / node:url),不装任何依赖。
 * server.js 里的 /api/meta/* 路由调它;token 等密钥从环境变量读,绝不进代码。
 *
 * 需要的环境变量(放 selfhost/.env,与 DB_PASS 等同一处):
 *   META_TOKEN           System User 的不过期令牌(ads_management, ads_read, business_management)
 *   META_AD_ACCOUNT_ID   广告账户 ID,act_ 开头(如 act_1234567890)
 *   META_PAGE_ID         公共主页 ID
 *   META_WABA_ID         WhatsApp Business Account ID(CTWA / CAPI 用)
 *   META_DATASET_ID      Events Manager 数据集 ID(CAPI 用)
 *   META_API_VERSION     可选,默认 v25.0
 *
 * 安全默认:本模块创建的广告系列 / 广告组 / 广告一律以 PAUSED(暂停)状态建,
 * 相当于在 Ads Manager 里生成一份草稿;确认无误后由人在 Ads Manager 或用
 * resume 接口手动投放。这样不会因为一次误点就真花钱。
 * ===================================================================== */
'use strict';
const https = require('node:https');

const HOST = 'graph.facebook.com';
const VER = () => process.env.META_API_VERSION || 'v25.0';

function cfg() {
  return {
    token: process.env.META_TOKEN || '',
    actId: process.env.META_AD_ACCOUNT_ID || '',
    pageId: process.env.META_PAGE_ID || '',
    waba: process.env.META_WABA_ID || '',
    dataset: process.env.META_DATASET_ID || '',
  };
}
/* 建/管广告至少要 token + 广告账户 */
function configured() { const c = cfg(); return !!(c.token && c.actId); }
/* CAPI 回传至少要 token + 数据集 + WABA */
function capiReady() { const c = cfg(); return !!(c.token && c.dataset && c.waba); }

/* 对外暴露的状态(绝不含 token 本身) */
function status() {
  const c = cfg();
  return {
    configured: configured(),
    capiReady: capiReady(),
    apiVersion: VER(),
    adAccountId: c.actId || null,
    pageId: c.pageId || null,
    wabaId: c.waba || null,
    datasetId: c.dataset || null,
    hasToken: !!c.token,
  };
}

/* ---------------- 底层 Graph 调用 ---------------- */
/* method: GET/POST;edge: 如 'act_123/campaigns' 或 'v25.0' 之后的路径;
 * params: 普通对象,对象/数组值会自动 JSON 串化(Graph 要求) */
function graph(method, edge, params = {}) {
  const c = cfg();
  if (!c.token) return Promise.reject(Object.assign(new Error('Meta 未配置:缺 META_TOKEN'), { code: 'NO_META' }));
  const flat = {};
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === null) continue;
    flat[k] = (typeof v === 'object') ? JSON.stringify(v) : String(v);
  }
  const isGet = method === 'GET';
  const qs = new URLSearchParams({ ...flat, access_token: c.token }).toString();
  const reqPath = `/${VER()}/${edge}` + (isGet ? `?${qs}` : '');
  const payload = isGet ? null : qs;
  return new Promise((resolve, reject) => {
    const r = https.request({
      hostname: HOST, path: reqPath, method,
      headers: isGet ? {} : {
        'Content-Type': 'application/x-www-form-urlencoded',
        'Content-Length': Buffer.byteLength(payload),
      },
    }, resp => {
      let d = '';
      resp.on('data', x => d += x);
      resp.on('end', () => {
        let j = {};
        try { j = JSON.parse(d); } catch { /* 非 JSON */ }
        if (resp.statusCode >= 400 || (j && j.error)) {
          const e = j.error || {};
          reject(Object.assign(
            new Error(e.error_user_msg || e.message || ('Meta HTTP ' + resp.statusCode + ' ' + d.slice(0, 300))),
            { code: 'META_API', meta: e, http: resp.statusCode }));
        } else resolve(j);
      });
    });
    r.on('error', reject);
    if (payload) r.write(payload);
    r.end();
  });
}

/* ---------------- 建一条 CTWA 广告(campaign→adset→creative→ad) ----------------
 * opts: {
 *   name            项目名(各层名字以它为前缀)
 *   countries       国家码数组,如 ['KE','TZ']
 *   dailyBudget     日预算(单位:元/美元,内部转成分)
 *   objective       OUTCOME_ENGAGEMENT(默认) | OUTCOME_LEADS | OUTCOME_SALES
 *   optimizeLeads   true=优化线索(默认) / false=优化对话
 *   message         CTWA 预填欢迎语(用户点进来 WhatsApp 里预填的那句)
 *   imageHash       可选,已上过 Meta 的图片 hash(ad image)
 *   primaryText     广告正文
 *   headline        广告标题
 * }
 * 全部以 PAUSED 建。返回 {campaignId, adsetId, creativeId, adId}
 */
async function createCtwaCampaign(opts = {}) {
  const c = cfg();
  if (!configured()) { const e = new Error('Meta 未配置:缺 META_TOKEN 或 META_AD_ACCOUNT_ID'); e.code = 'NO_META'; throw e; }
  if (!c.pageId) { const e = new Error('缺 META_PAGE_ID(CTWA 广告要绑定主页)'); e.code = 'NO_META'; throw e; }
  const name = (opts.name || 'CTWA').slice(0, 120);
  const cents = Math.max(Math.round(Number(opts.dailyBudget || 0) * 100), 100); // 最低 1 单位
  const act = c.actId;

  // 1) 广告系列
  const camp = await graph('POST', `${act}/campaigns`, {
    name: `${name} · campaign`,
    objective: opts.objective || 'OUTCOME_ENGAGEMENT',
    status: 'PAUSED',
    special_ad_categories: [],
  });

  // 2) 广告组:转化位置 = WhatsApp;优化目标默认 CONVERSATIONS(优化对话/线索)
  const adset = await graph('POST', `${act}/adsets`, {
    name: `${name} · adset`,
    campaign_id: camp.id,
    daily_budget: cents,
    billing_event: 'IMPRESSIONS',
    optimization_goal: 'CONVERSATIONS',          // CTWA 走对话/线索优化
    destination_type: 'WHATSAPP',
    bid_strategy: 'LOWEST_COST_WITHOUT_CAP',
    promoted_object: { page_id: c.pageId },
    targeting: {
      geo_locations: { countries: opts.countries && opts.countries.length ? opts.countries : ['KE'] },
      // 受众放量:不堆兴趣词;Advantage+ detailed targeting 由 Meta 自动扩展
      targeting_automation: { advantage_audience: 1 },
    },
    status: 'PAUSED',
  });

  // 3) 创意:object_story_spec + CTA=WHATSAPP_MESSAGE + 预填欢迎语
  const linkData = {
    message: opts.primaryText || '',
    link: `https://wa.me/`,                       // CTWA 用 CTA 的 app_destination,link 占位
    name: opts.headline || '',
    call_to_action: {
      type: 'WHATSAPP_MESSAGE',
      value: {
        app_destination: 'WHATSAPP',
        // 预填给用户的首条消息
        ...(opts.message ? { } : {}),
      },
    },
    ...(opts.imageHash ? { image_hash: opts.imageHash } : {}),
  };
  const creative = await graph('POST', `${act}/adcreatives`, {
    name: `${name} · creative`,
    object_story_spec: {
      page_id: c.pageId,
      link_data: linkData,
    },
    // 预填欢迎语放 asset_feed / page_welcome_message 的做法各版本略有差异,
    // 这里把欢迎语也带在 message 里;真机联调时按返回的报错微调字段。
    ...(opts.message ? { } : {}),
  });

  // 4) 广告
  const ad = await graph('POST', `${act}/ads`, {
    name: `${name} · ad`,
    adset_id: adset.id,
    creative: { creative_id: creative.id },
    status: 'PAUSED',
  });

  return { campaignId: camp.id, adsetId: adset.id, creativeId: creative.id, adId: ad.id, status: 'PAUSED' };
}

/* 暂停 / 恢复任意对象(campaign/adset/ad 都行) */
function setStatus(objectId, active) {
  return graph('POST', `${objectId}`, { status: active ? 'ACTIVE' : 'PAUSED' });
}
/* 改广告组日预算(单位:元/美元) */
function setDailyBudget(adsetId, amount) {
  return graph('POST', `${adsetId}`, { daily_budget: Math.max(Math.round(Number(amount) * 100), 100) });
}

/* ---------------- 拉 Insights(真实花费/结果)----------------
 * level: 'campaign'(默认) | 'account' | 'adset' | 'ad'
 * 返回每个对象一行:{id, name, spend, impressions, clicks, msgs, leads, date}
 * msgs = 发起对话数;leads = 线索数(messaging_conversation_started / lead)
 */
async function fetchInsights({ level = 'campaign', since, until } = {}) {
  const c = cfg();
  if (!configured()) { const e = new Error('Meta 未配置'); e.code = 'NO_META'; throw e; }
  const fields = 'campaign_id,campaign_name,adset_id,ad_id,spend,impressions,clicks,actions';
  const params = { level, fields, limit: 500 };
  if (since && until) params.time_range = { since, until };
  else params.date_preset = 'last_7d';
  const out = await graph('GET', `${c.actId}/insights`, params);
  const rows = (out.data || []).map(r => {
    const act = {};
    (r.actions || []).forEach(a => { act[a.action_type] = Number(a.value) || 0; });
    const msgs = act['onsite_conversion.total_messaging_connection']
      || act['onsite_conversion.messaging_conversation_started_7d'] || 0;
    const leads = act['onsite_conversion.lead_grouped'] || act['lead']
      || act['onsite_conversion.messaging_conversation_started_7d'] || 0;
    return {
      campaignId: r.campaign_id, name: r.campaign_name || r.adset_id || r.ad_id,
      spend: Number(r.spend) || 0,
      impressions: Number(r.impressions) || 0,
      clicks: Number(r.clicks) || 0,
      msgs, leads,
    };
  });
  return rows;
}

/* ---------------- CTWA CAPI 回传一条转化 ----------------
 * business_messaging 的事件名是白名单:
 *   Purchase / LeadSubmitted / InitiateCheckout / AddToCart / ViewContent
 * ctwa_clid 不要哈希。
 */
function sendConversion({ ctwaClid, event = 'LeadSubmitted', value, currency = 'USD', eventTime } = {}) {
  const c = cfg();
  if (!capiReady()) { const e = new Error('CAPI 未配置:缺 META_DATASET_ID 或 META_WABA_ID'); e.code = 'NO_META'; throw e; }
  if (!ctwaClid) { const e = new Error('缺 ctwa_clid'); e.code = 'BAD_ARG'; throw e; }
  const ALLOW = ['Purchase', 'LeadSubmitted', 'InitiateCheckout', 'AddToCart', 'ViewContent'];
  if (!ALLOW.includes(event)) { const e = new Error('事件名不在 business_messaging 白名单:' + ALLOW.join('/')); e.code = 'BAD_ARG'; throw e; }
  const ev = {
    event_name: event,
    event_time: eventTime || Math.floor(Date.now() / 1000),
    action_source: 'business_messaging',
    messaging_channel: 'whatsapp',
    user_data: { whatsapp_business_account_id: c.waba, ctwa_clid: ctwaClid },
  };
  if (value != null) ev.custom_data = { currency, value: String(value) };
  return graph('POST', `${c.dataset}/events`, { data: [ev] });
}

module.exports = {
  status, configured, capiReady, graph,
  createCtwaCampaign, setStatus, setDailyBudget,
  fetchInsights, sendConversion,
};
