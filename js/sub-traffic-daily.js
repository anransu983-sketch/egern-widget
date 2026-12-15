/**
 * Egern 小组件：订阅流量监控 · Hark 改版 v1（iOS 液态玻璃风格 + 多订阅）
 * 基于 milull/milu 的 jclldy.js 改写
 * 苏安苒自用改版（2026-12-15）：中号 3–4 个订阅时每行内联显示该订阅今日用量，
 * 4 个订阅时缩小圆环保证左侧合计/今日不被挤掉；今日起点取昨天最后一次刷新的剩余量。
 *
 * 新增：
 *   - 同时读取最多 4 个订阅（并行请求，各自缓存）
 *   - 本地 SVG 圆环，去掉 quickchart.io 依赖，离线也能画
 *   - 今日已用流量、日均可用（按最近的重置日/到期日计算）、到期/流量偏低提醒
 *   - 「更新 MM-dd HH:mm」显示刷新时间
 *
 * Env：
 *   SUB1_URL / SUB1_NAME / SUB1_TOTAL_GB / SUB1_RESET_DAY … SUB4_*（推荐）
 *   或兼容原版：SUBSCRIPTION_URL 用 | 分隔多个地址，SUBSCRIPTION_NAME、RESET_DAY、PLAN_TOTAL_GB 同样用 | 对应
 *   WIDGET_TITLE（多订阅时的标题）、REFRESH_HOURS、SUBSCRIPTION_USER_AGENT
 */

function hashString(value) {
  let hash = 5381;
  for (let i = 0; i < value.length; i += 1) hash = ((hash << 5) + hash) ^ value.charCodeAt(i);
  return (hash >>> 0).toString(36);
}

function storageKey(url) {
  return `egern.subscription.traffic.v1.${hashString(url)}`;
}

function readHeader(headers, name) {
  if (!headers) return '';
  if (typeof headers.get === 'function') return headers.get(name) || '';
  const target = String(name).toLowerCase();
  const matchedKey = Object.keys(headers).find(key => key.toLowerCase() === target);
  return matchedKey ? headers[matchedKey] : '';
}

function parseUserInfo(raw) {
  const values = {};
  String(raw || '').split(';').forEach(part => {
    const index = part.indexOf('=');
    if (index < 1) return;
    const key = part.slice(0, index).trim().toLowerCase();
    const value = Number(part.slice(index + 1).trim());
    if (Number.isFinite(value)) values[key] = value;
  });

  if (!Number.isFinite(values.upload) || !Number.isFinite(values.download) || !Number.isFinite(values.total)) {
    return null;
  }

  const upload = Math.max(0, values.upload);
  const download = Math.max(0, values.download);
  const total = Math.max(0, values.total);
  const used = upload + download;
  const unlimited = total === 0;
  const remaining = unlimited ? Infinity : Math.max(0, total - used);
  const expireValue = Number(values.expire) || 0;
  const expireAt = expireValue > 1000000000000 ? expireValue : expireValue * 1000;

  return { upload, download, total, used, remaining, unlimited, expireAt };
}

function unitBytes(value, unit) {
  const powers = { B: 0, KB: 1, MB: 2, GB: 3, TB: 4, PB: 5 };
  const power = powers[String(unit || '').toUpperCase()];
  if (power == null) return null;
  return Number(value) * (1024 ** power);
}

function parseBodyInfo(body) {
  const source = String(body || '').replace(/\\u([0-9a-fA-F]{4})/g, (_, code) => String.fromCharCode(parseInt(code, 16)));
  const expireMatch = source.match(/(?:有效期|到期(?:时间)?|过期(?:时间)?)[：:\s]*([12]\d{3}[-/.]\d{1,2}[-/.]\d{1,2})/i);
  const remainingMatch = source.match(/剩余(?:流量)?[：:\s]*([0-9]+(?:\.[0-9]+)?)\s*(PB|TB|GB|MB|KB|B)/i);
  if (!remainingMatch) return null;

  const remaining = unitBytes(remainingMatch[1], remainingMatch[2]);
  if (!Number.isFinite(remaining)) return null;

  const totalMatch = source.match(/(?:总(?:流量|量)|套餐流量)[：:\s]*([0-9]+(?:\.[0-9]+)?)\s*(PB|TB|GB|MB|KB|B)/i);
  const usedMatch = source.match(/已用(?:流量)?[：:\s]*([0-9]+(?:\.[0-9]+)?)\s*(PB|TB|GB|MB|KB|B)/i);
  const total = totalMatch ? unitBytes(totalMatch[1], totalMatch[2]) : null;
  const explicitUsed = usedMatch ? unitBytes(usedMatch[1], usedMatch[2]) : null;
  const used = Number.isFinite(explicitUsed)
    ? explicitUsed
    : Number.isFinite(total)
      ? Math.max(0, total - remaining)
      : null;

  let expireAt = 0;
  if (expireMatch) {
    const normalized = expireMatch[1].replace(/[/.]/g, '-');
    const parsed = new Date(`${normalized}T23:59:59`);
    if (!Number.isNaN(parsed.getTime())) expireAt = parsed.getTime();
  }

  return {
    upload: null,
    download: null,
    total,
    used,
    remaining,
    unlimited: false,
    expireAt,
    partial: !Number.isFinite(total),
    source: 'body'
  };
}



// ---------------------------------------------------------------------------
// Node-count detection
// ---------------------------------------------------------------------------

function base64ToString(base64) {
  const cleaned = String(base64).replace(/-/g, '+').replace(/_/g, '/').replace(/[^A-Za-z0-9+/=]/g, '');
  if (!cleaned) return '';
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  let output = '';
  let buffer = 0;
  let bits = 0;
  for (let i = 0; i < cleaned.length; i += 1) {
    const char = cleaned[i];
    if (char === '=') break;
    const index = alphabet.indexOf(char);
    if (index < 0) continue;
    buffer = (buffer << 6) | index;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      output += String.fromCharCode((buffer >> bits) & 0xFF);
    }
  }
  return output;
}

const NODE_PROTOCOLS = [
  'vmess://', 'vless://', 'trojan://', 'hysteria2://', 'hysteria://',
  'hy2://', 'tuic://', 'ssr://', 'ss://', 'snell://', 'anytls://', 'wireguard://', 'wg://', 'socks5://', 'socks://', 'http://', 'https://'
];

function countProtocolLinks(text) {
  if (!text) return 0;
  let total = 0;
  for (const protocol of NODE_PROTOCOLS) {
    const re = protocol.startsWith('http') || protocol.startsWith('socks') ? new RegExp(`^\\s*${protocol}`, 'gm') : new RegExp(`(^|[^A-Za-z])${protocol}`, 'g');
    const matches = text.match(re);
    if (matches) total += matches.length;
  }
  return total;
}

function countClashProxies(text) {
  const flow = text.match(/^proxies:\s*\[([\s\S]*?)\]\s*$/m);
  if (flow) { const m = flow[1].match(/name:/g); return m ? m.length : 0; }
  const startMatch = text.match(/^proxies:[ \t]*(#.*)?$/m);
  if (!startMatch) return 0;
  const rest = text.slice(startMatch.index + startMatch[0].length);
  // 顶格 "- name:" 也属于 proxies 列表，只在遇到下一个顶级键时结束
  const endMatch = rest.match(/\n[^\s#\-][^\n]*:/);
  const section = endMatch ? rest.slice(0, endMatch.index) : rest;
  const nameMatches = section.match(/(^|\n)\s*-\s*(\{\s*)?['"]?name['"]?\s*:/g);
  return nameMatches ? nameMatches.length : 0;
}

// Surge / Loon / Quantumult X 等文本格式
function countSurgeLike(text) {
  let n = 0;
  const surge = text.match(/^\s*[^#;\n=]+=\s*(ss|ssr|vmess|vless|trojan|snell|tuic|hysteria2?|wireguard|anytls|socks5(-tls)?|https?)\s*,/gim);
  if (surge) n += surge.length;
  const qx = text.match(/^\s*(shadowsocks|vmess|vless|trojan|http|socks5)\s*=\s*[^,\n]+,/gim);
  if (qx) n += qx.length;
  return n;
}

function countNodes(bodyText) {
  if (!bodyText) return 0;
  const raw = String(bodyText);

  const direct = countProtocolLinks(raw);
  if (direct > 0) return direct;

  const clash = countClashProxies(raw);
  if (clash > 0) return clash;

  const surge = countSurgeLike(raw);
  if (surge > 0) return surge;

  const trimmed = raw.trim();
  if (trimmed.length > 20 && /^[A-Za-z0-9+/=_\-\s]+$/.test(trimmed)) {
    const decoded = base64ToString(trimmed);
    const decodedCount = countProtocolLinks(decoded) || countSurgeLike(decoded);
    if (decodedCount > 0) return decodedCount;
  }

  return 0;
}

async function fetchSubscription(ctx, url, customUA) {
  const userAgents = [...new Set([
    customUA,
    'clash.meta',
    'clash-verge/v2.2.3',
    'v2rayN/6.42',
    'Surge/5.0',
    'Quantumult%20X/1.5.0',
    'mihomo/1.18.10',
    'Shadowrocket/2070'
  ].filter(Boolean))];

  const extract = async response => {
    const headerData = parseUserInfo(readHeader(response?.headers, 'subscription-userinfo'));
    let bodyText = '';
    try {
      bodyText = await response.text();
    } catch {
      bodyText = '';
    }
    const status = Number(response?.status || 0);
    if (!headerData && (status >= 400 || /访问被拒绝|IP\s*未授权|信任\s*IP/.test(bodyText))) {
      const m = bodyText.match(/当前\s*IP[：:]\s*(?:<[^>]+>\s*)*([0-9a-fA-F.:]+)/);
      denied = /IP\s*未授权|信任\s*IP/.test(bodyText)
        ? `机场拒绝：当前 IP${m ? ' ' + m[1] : ''} 未授权，去机场用户中心添加信任 IP`
        : `机场拒绝访问（HTTP ${status}），检查订阅链接是否失效`;
      return { traffic: null, nodeCount: 0 };
    }
    return {
      traffic: headerData || parseBodyInfo(bodyText),
      nodeCount: countNodes(bodyText)
    };
  };

  let bestNodeCount = 0;
  let denied = '';
  let succeeded = false;
  let foundTraffic = null;

  const deadline = Date.now() + 18000; // 总时长上限，避免超过脚本 30 秒超时
  for (const userAgent of userAgents) {
    if (succeeded && Date.now() > deadline) break;
    try {
      const response = await ctx.http.get(url, {
        timeout: 8000,
        redirect: 'manual',
        headers: { 'User-Agent': userAgent }
      });
      succeeded = true;

      if (foundTraffic && bestNodeCount > 0) break;
      const direct = await extract(response);
      bestNodeCount = Math.max(bestNodeCount, direct.nodeCount);
      if (direct.traffic && !foundTraffic) foundTraffic = direct.traffic;
      if (foundTraffic && bestNodeCount > 0) return { traffic: foundTraffic, nodeCount: bestNodeCount };
      if (foundTraffic) continue; // 有流量但没数出节点：换个客户端 UA 再取一次正文

      const location = readHeader(response.headers, 'location');
      if (location && response.status >= 300 && response.status < 400) {
        const target = new URL(location, url).toString();
        const redirected = await ctx.http.get(target, {
          timeout: 8000,
          redirect: 'follow',
          headers: { 'User-Agent': userAgent }
        });
        const final = await extract(redirected);
        bestNodeCount = Math.max(bestNodeCount, final.nodeCount);
        if (final.traffic && !foundTraffic) foundTraffic = final.traffic;
        if (foundTraffic && bestNodeCount > 0) return { traffic: foundTraffic, nodeCount: bestNodeCount };
      }
    } catch {
      // Try the next common subscription client identity.
    }
  }

  if (!succeeded) throw new Error('订阅请求失败，请检查链接或网络');
  if (!foundTraffic && !bestNodeCount && denied) throw new Error(denied);
  return { traffic: foundTraffic, nodeCount: bestNodeCount };
}


// ---------------------------------------------------------------------------
// 多订阅配置
// ---------------------------------------------------------------------------

const MAX_SUBS = 4;

function splitList(v) {
  return String(v || '').split(/\s*[|\n]\s*/).map(s => s.trim()).filter(Boolean);
}

function mergedEnv(ctx) {
  const env = { ...(ctx.env || {}) };
  const block = String(env.CONFIG || env.SUBS || '');
  if (block.trim()) {
    const bare = [];
    for (const rawLine of block.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line) continue;
      const m = line.match(/^([A-Za-z][A-Za-z0-9_]*)\s*=\s*(.+)$/);
      if (m && !/^https?$/i.test(m[1])) { env[m[1].toUpperCase()] = m[2].trim(); continue; }
      for (const u of line.split(/\s+/)) if (/^https?:\/\//i.test(u)) bare.push(u.trim());
    }
    let slot = 1;
    for (const u of bare) {
      while (slot <= MAX_SUBS && env[`SUB${slot}_URL`]) slot += 1;
      if (slot > MAX_SUBS) break;
      env[`SUB${slot}_URL`] = u;
      slot += 1;
    }
  }
  return env;
}

function readSubs(ctx) {
  const env = mergedEnv(ctx);
  const subs = [];
  // 方式一：SUB1_URL … SUB4_URL，各自可配名称/总量/重置日
  for (let i = 1; i <= MAX_SUBS; i += 1) {
    const url = String(env[`SUB${i}_URL`] || '').trim();
    if (!url) continue;
    subs.push({
      url,
      name: String(env[`SUB${i}_NAME`] || '').trim() || ['圣何塞','英国 9929','美西 4837','hk-v6'][i-1] || `订阅 ${i}`,
      planGB: String(env[`SUB${i}_TOTAL_GB`] || '').trim() || ['800','820','800','2048'][i-1] || '',
      resetDay: String(env[`SUB${i}_RESET_DAY`] || '').trim() || ['23','30','18','24'][i-1] || '',
    });
  }
  // 方式二（兼容原版）：SUBSCRIPTION_URL 里用 | 或换行分隔多个地址，名称/重置日同样用 | 对应
  const urls = splitList(env.SUBSCRIPTION_URL);
  const names = splitList(env.SUBSCRIPTION_NAME);
  const resets = splitList(env.RESET_DAY);
  const totals = splitList(env.PLAN_TOTAL_GB);
  urls.forEach((url, i) => {
    if (subs.some(s => s.url === url)) return;
    subs.push({
      url,
      name: names[i] || (urls.length === 1 && names[0]) || `订阅 ${subs.length + 1}`,
      planGB: totals[i] || totals[0] || '',
      resetDay: resets[i] || (urls.length === 1 ? resets[0] : '') || '',
    });
  });
  return subs.slice(0, MAX_SUBS);
}

function applyPlanTotal(sub, traffic) {
  const planGB = sub.planGB ? Number(sub.planGB) : 100;
  if (!traffic || Number.isFinite(traffic.total) || !Number.isFinite(planGB) || planGB <= 0) return traffic;
  const total = planGB * (1024 ** 3);
  return { ...traffic, total, used: Math.max(0, total - traffic.remaining), partial: false, totalEstimated: true };
}

function dayKey(d) {
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
}

// 今日已用：以昨天最后一次刷新的剩余量为起点（没有昨天的记录时以今天第一次刷新为准）
function todayUsed(ctx, key, traffic) {
  if (!traffic || traffic.unlimited || !Number.isFinite(traffic.remaining)) return null;
  const k = `${key}.day`;
  const today = dayKey(new Date());
  const yesterday = dayKey(new Date(Date.now() - 86400000));
  let snap = null;
  try { snap = ctx.storage?.getJSON(k); } catch {}
  if (!snap || snap.date !== today) {
    const start = snap && snap.date === yesterday && Number.isFinite(snap.last) && traffic.remaining <= snap.last + 1048576
      ? snap.last
      : traffic.remaining;
    snap = { date: today, start, last: traffic.remaining };
  } else if (traffic.remaining > snap.start + 1048576) {
    // 剩余量明显回升 = 套餐已重置，今日起点重新记
    snap = { date: today, start: traffic.remaining, last: traffic.remaining };
  } else {
    snap.last = traffic.remaining;
  }
  try { ctx.storage?.setJSON(k, snap); } catch {}
  const used = Math.max(0, snap.start - traffic.remaining);
  // 近 7 天每日用量历史
  const hk = `${key}.hist`;
  let hist = {};
  try { hist = ctx.storage?.getJSON(hk) || {}; } catch {}
  hist[today] = used;
  const keep = {};
  for (let i = 0; i < 8; i++) { const d = dayKey(new Date(Date.now() - i * 86400000)); if (hist[d] != null) keep[d] = hist[d]; }
  try { ctx.storage?.setJSON(hk, keep); } catch {}
  return used;
}

function readHist(ctx, key) {
  let hist = {};
  try { hist = ctx.storage?.getJSON(`${key}.hist`) || {}; } catch {}
  const arr = [];
  for (let i = 6; i >= 0; i--) { const d = dayKey(new Date(Date.now() - i * 86400000)); arr.push(hist[d] == null ? null : hist[d]); }
  return arr; // 旧 → 今天
}

async function loadOne(ctx, sub) {
  const key = `egern.subscription.hark.v2.${hashString(sub.url)}`;
  const ua = String(ctx.env?.SUBSCRIPTION_USER_AGENT || '').trim();
  try {
    const fetched = await fetchSubscription(ctx, sub.url, ua);
    let prev = null;
    try { prev = ctx.storage?.getJSON(key); } catch {}
    // 本次没数到节点时沿用上次成功数到的节点数
    if (!(fetched.nodeCount > 0) && prev?.nodeCount > 0) fetched.nodeCount = prev.nodeCount;
    // 上次有流量、这次没拿到：别用「仅节点」覆盖，走缓存并提示
    if (!fetched.traffic && prev?.traffic) throw new Error('本次机场未返回用量，显示上次数据');
    if (fetched.traffic) {
      const result = { mode: 'live', traffic: applyPlanTotal(sub, fetched.traffic), nodeCount: fetched.nodeCount, updatedAt: Date.now() };
      ctx.storage?.setJSON(key, result);
      const today = todayUsed(ctx, key, result.traffic);
      return { ...sub, ...result, today, hist: readHist(ctx, key) };
    }
    if (fetched.nodeCount > 0) {
      const result = { mode: 'nodesOnly', nodeCount: fetched.nodeCount, updatedAt: Date.now() };
      ctx.storage?.setJSON(key, result);
      return { ...sub, ...result };
    }
    throw new Error('订阅未返回可识别的流量信息');
  } catch (error) {
    const msg = String(error?.message || error || '加载失败');
    const cached = ctx.storage?.getJSON(key);
    if (cached && (cached.traffic || cached.nodeCount)) {
      const today = cached.traffic ? todayUsed(ctx, key, cached.traffic) : null;
      return { ...sub, ...cached, mode: 'stale', error: msg, today, hist: readHist(ctx, key) };
    }
    return { ...sub, mode: 'error', error: msg };
  }
}

async function loadAll(ctx) {
  const subs = readSubs(ctx);
  if (!subs.length) return [];
  return Promise.all(subs.map(s => loadOne(ctx, s)));
}

// ---------------------------------------------------------------------------
// 计算
// ---------------------------------------------------------------------------

function daysUntil(ts) {
  if (!ts) return null;
  return Math.ceil((ts - Date.now()) / 86400000);
}

function nextReset(resetDayStr) {
  const resetDay = Number(resetDayStr);
  if (!resetDayStr || !Number.isFinite(resetDay) || resetDay < 1 || resetDay > 31) return null;
  const now = new Date();
  const last = (y, m) => new Date(y, m + 1, 0).getDate();
  let y = now.getFullYear(), m = now.getMonth();
  let d = Math.min(resetDay, last(y, m));
  if (now.getDate() > d) { m += 1; if (m > 11) { m = 0; y += 1; } d = Math.min(resetDay, last(y, m)); }
  const target = new Date(y, m, d);
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return { days: Math.max(0, Math.round((target - today) / 86400000)), date: target.getTime() };
}

function pctLeft(t) {
  if (!t || t.unlimited || !Number.isFinite(t.total) || t.total <= 0) return null;
  return Math.max(0, Math.min(1, t.remaining / t.total));
}

function fmtBytes(bytes, decimals = 1) {
  if (!Number.isFinite(bytes)) return '不限量';
  if (bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'];
  const i = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  const v = bytes / (1024 ** i);
  return `${v.toFixed(v >= 100 ? 0 : v >= 10 ? Math.min(1, decimals) : decimals)} ${units[i]}`;
}

function splitBytes(bytes) {
  const s = fmtBytes(bytes);
  const k = s.lastIndexOf(' ');
  return k > 0 ? { n: s.slice(0, k), u: s.slice(k + 1) } : { n: s, u: '' };
}

function fmtDate(ts) {
  if (!ts) return '长期有效';
  const d = new Date(ts);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function fmtTime(ts) {
  const d = new Date(ts);
  return `${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

// 月底/重置/到期 中最近的一个，用于算「日均可用」
function dailyBudget(s) {
  const t = s.traffic;
  if (!t || t.unlimited || !Number.isFinite(t.remaining)) return null;
  const cands = [];
  const r = nextReset(s.resetDay);
  if (r) cands.push(Math.max(1, r.days));
  const e = daysUntil(t.expireAt);
  if (e != null && e > 0) cands.push(e);
  if (!cands.length) return null;
  return t.remaining / Math.min(...cands);
}

// 按近 7 天（不含今天）平均用量预测还能用多少天
function forecast(s) {
  const t = s.traffic;
  if (!t || t.unlimited || !Number.isFinite(t.remaining)) return { text: '不限量', color: C.ok };
  const past = (s.hist || []).slice(0, 6).filter(v => v != null && v > 0);
  const vals = past.length ? past : (s.today > 0 ? [s.today] : []);
  if (!vals.length) return { text: '用量统计中…', color: C.dim };
  const avg = vals.reduce((a, b) => a + b, 0) / vals.length;
  const days = Math.floor(t.remaining / avg);
  const r = nextReset(s.resetDay);
  const e = daysUntil(t.expireAt);
  const limit = Math.min(...[r ? r.days : Infinity, e != null ? e : Infinity]);
  if (days > 999) return { text: '按近期速度 充足', color: C.ok };
  if (Number.isFinite(limit) && days >= limit) return { text: `预计够用 ${days} 天 ✓`, color: C.ok };
  if (Number.isFinite(limit)) return { text: `约 ${days} 天用完 · 早于重置`, color: C.warn };
  return { text: `预计还能用 ${days} 天`, color: days <= 7 ? C.warn : C.ok };
}

function status(s) {
  if (s.mode === 'error') return { label: '失败', color: C.fail };
  if (s.mode === 'stale') return { label: '缓存', color: C.warn };
  if (s.mode === 'nodesOnly') return { label: '节点', color: C.accent };
  const t = s.traffic;
  const days = daysUntil(t.expireAt);
  const p = pctLeft(t);
  if ((!t.unlimited && t.remaining <= 0) || (days != null && days <= 0)) return { label: '已到期', color: C.fail };
  if ((p != null && p <= 0.2) || (days != null && days <= 7)) return { label: '偏低', color: C.warn };
  return { label: '正常', color: C.ok };
}

// ---------------------------------------------------------------------------
// 视觉：iOS 液态玻璃
// ---------------------------------------------------------------------------

const PALETTE = ['#BF5AF2', '#0A84FF', '#30D158', '#FF9F0A'];

const C = {
  text: { light: '#000000', dark: '#FFFFFF' },
  dim:  { light: '#3C3C4399', dark: '#EBEBF599' },
  glass: { light: '#FFFFFFA6', dark: '#FFFFFF1A' },
  accent: '#BF5AF2',
  ok: '#30D158',
  warn: '#FF9F0A',
  fail: '#FF453A',
};

function bg() {
  return {
    type: 'linear',
    colors: [{ light: '#F3EEFF', dark: '#1A0F33' }, { light: '#EEF4FF', dark: '#0B1530' }, { light: '#F2FBF7', dark: '#06120E' }],
    stops: [0, 0.55, 1],
    startPoint: { x: 0, y: 0 },
    endPoint: { x: 1, y: 1 },
  };
}

let _glassMode = true;

function styleMode(ctx) {
  // 透明/经典切换：WIDGET_STYLE=glass（默认，根容器不设背景渐变，壁纸透出来）| classic
  const value = String((ctx.env || {}).WIDGET_STYLE || "glass").trim().toLowerCase();
  return value === "classic" ? "classic" : "glass";
}

function rootBg() {
  return { backgroundImage: 'data:image/jpeg;base64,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' };
}

function layoutMode(ctx) {
  // 版式切换：LAYOUT=rings（默认，环形版）| v2（仪表盘版）
  const value = String((ctx.env || {}).LAYOUT || "rings").trim().toLowerCase();
  return value === "v2" || value === "card" ? value : "rings";
}

// 纯色渐变：见雷达透明版同名修补。backgroundColor 里的 {light,dark} 自适应色
// 在深色下可能直接渲染成纯白，backgroundGradient 能正确解析，所以卡片背景
// 也用起止同色的渐变来画，backgroundColor 只留作兜底。
function solidGradient(color) {
  return {
    type: "linear",
    colors: [color, color],
    startPoint: { x: 0, y: 0 },
    endPoint: { x: 0, y: 1 }
  };
}

function svgUri(svg) { return 'data:image/svg+xml,' + encodeURIComponent(svg); }

// 本地 SVG 圆环，不再依赖 quickchart.io（更快、离线可用）
function ringsSvg(values, size, stroke, gap) {
  const h = size / 2;
  let body = '';
  values.forEach((v, i) => {
    const r = h - stroke / 2 - i * (stroke + gap);
    if (r <= stroke / 2) return;
    const c = 2 * Math.PI * r;
    const p = Math.max(0, Math.min(1, Number(v.pct) || 0));
    body += `<circle cx='${h}' cy='${h}' r='${r.toFixed(2)}' fill='none' stroke='${v.color}' stroke-opacity='0.22' stroke-width='${stroke}'/>`;
    if (p > 0) {
      // 用 path 圆弧绘制进度，不依赖 stroke-dasharray
      if (p >= 0.999) {
        body += `<circle cx='${h}' cy='${h}' r='${r.toFixed(2)}' fill='none' stroke='${v.color}' stroke-width='${stroke}'/>`;
      } else {
        const a = p * 2 * Math.PI;
        const x = (h + r * Math.sin(a)).toFixed(2), y = (h - r * Math.cos(a)).toFixed(2);
        body += `<path d='M ${h} ${(h - r).toFixed(2)} A ${r.toFixed(2)} ${r.toFixed(2)} 0 ${p > 0.5 ? 1 : 0} 1 ${x} ${y}' fill='none' stroke='${v.color}' stroke-width='${stroke}' stroke-linecap='round'/>`;
      }
    }
  });
  return svgUri(`<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 ${size} ${size}'>${body}</svg>`);
}

// 半圆仪表
function gaugeSvg(pct, color, w) {
  const stroke = 12, r = (w - stroke) / 2, cx = w / 2, cy = w / 2, h = w / 2 + stroke / 2;
  const p = Math.max(0, Math.min(1, Number(pct) || 0));
  const pt = a => [(cx - r * Math.cos(a)).toFixed(2), (cy - r * Math.sin(a)).toFixed(2)];
  const [x0, y0] = pt(0), [x1, y1] = pt(Math.PI), [xp, yp] = pt(Math.PI * p);
  let body = `<path d='M ${x0} ${y0} A ${r} ${r} 0 0 1 ${x1} ${y1}' fill='none' stroke='${color}' stroke-opacity='0.22' stroke-width='${stroke}' stroke-linecap='round'/>`;
  if (p > 0.005) body += `<path d='M ${x0} ${y0} A ${r} ${r} 0 0 1 ${xp} ${yp}' fill='none' stroke='${color}' stroke-width='${stroke}' stroke-linecap='round'/>`;
  return svgUri(`<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 ${w} ${h}'>${body}</svg>`);
}

// 近 7 天用量柱状图（最后一根是今天）
function sparkSvg(values, color, w, h) {
  const n = values.length, gap = 3, bw = (w - gap * (n - 1)) / n;
  const max = Math.max(1, ...values.map(v => v || 0));
  let body = '';
  values.forEach((v, i) => {
    const x = (i * (bw + gap)).toFixed(1);
    const bh = v ? Math.max(2, (v / max) * h) : 2;
    const op = v == null ? 0.15 : (i === n - 1 ? 1 : 0.55);
    body += `<rect x='${x}' y='${(h - bh).toFixed(1)}' width='${bw.toFixed(1)}' height='${bh.toFixed(1)}' rx='${Math.min(2, bw / 2).toFixed(1)}' fill='${color}' fill-opacity='${op}'/>`;
  });
  return svgUri(`<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 ${w} ${h}'>${body}</svg>`);
}

// 近 7 天分组柱状图（多订阅大号用）
function weekSvg(list, w, h) {
  const n = 7, groupGap = 10, m = list.length || 1;
  const gw = (w - groupGap * (n - 1)) / n;
  const bw = Math.max(2, (gw - 2 * (m - 1)) / m);
  const vals = list.map(s => (s.hist || [null, null, null, null, null, null, s.today]).map(v => v || 0));
  const max = Math.max(1, ...vals.flat());
  let body = '';
  for (let d = 0; d < n; d++) {
    list.forEach((s, k) => {
      const v = vals[k][d] || 0;
      const bh = v ? Math.max(2, (v / max) * (h - 1)) : 2;
      const x = d * (gw + groupGap) + k * (bw + 2);
      const op = v ? (d === n - 1 ? 1 : 0.6) : 0.15;
      body += `<rect x='${x.toFixed(1)}' y='${(h - bh).toFixed(1)}' width='${bw.toFixed(1)}' height='${bh.toFixed(1)}' rx='${Math.min(2.5, bw / 2).toFixed(1)}' fill='${colorOf(k)}' fill-opacity='${op}'/>`;
    });
  }
  return svgUri(`<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 ${w} ${h}'>${body}</svg>`);
}

function barSvg(pct, color, w, h) {
  const p = Math.max(0, Math.min(1, Number(pct) || 0));
  const r = h / 2, fw = p > 0 ? Math.max(h, w * p) : 0;
  return svgUri(`<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 ${w} ${h}'><rect width='${w}' height='${h}' rx='${r}' fill='${color}' fill-opacity='0.2'/>` +
    (fw ? `<rect width='${fw.toFixed(1)}' height='${h}' rx='${r}' fill='${color}'/>` : '') + `</svg>`);
}

function T(value, size, color, weight = 'regular', extra = {}) {
  return { type: 'text', text: String(value), font: { size, weight }, textColor: color || C.text, maxLines: 1, minScale: 0.6, ...extra };
}

function icon(name, color, size = 12) {
  return { type: 'image', src: `sf-symbol:${name}`, width: size, height: size, color };
}

function dot(color) {
  return { type: 'stack', width: 6, height: 6, borderRadius: 3, backgroundColor: color, children: [] };
}

function glass(children, extra = {}) {
  return { type: 'stack', direction: 'column', alignItems: 'start', gap: 6, padding: 12, borderRadius: 20, backgroundColor: C.glass, ...(_glassMode ? { backgroundGradient: solidGradient(C.glass) } : {}), children, ...extra };
}

function colorOf(i) { return PALETTE[i % PALETTE.length]; }

function lastUpdated(list) {
  const ts = Math.max(0, ...list.map(s => s.updatedAt || 0));
  return ts ? fmtTime(ts) : '--';
}

function header(list, title) {
  const bad = list.filter(s => status(s).color !== C.ok).length;
  return {
    type: 'stack', direction: 'row', alignItems: 'center', gap: 5,
    children: [
      icon('chart.pie.fill', C.accent, 13),
      T(title, 13, C.text, 'semibold'),
      { type: 'spacer' },
      ...(bad ? [dot(C.warn)] : []),
      T(`更新 ${lastUpdated(list)}`, 10, C.dim),
    ],
  };
}

function bigRemain(t, size) {
  const b = splitBytes(t.remaining);
  return {
    type: 'stack', direction: 'row', alignItems: 'end', gap: 2,
    children: [T(b.n, size, C.text, 'bold'), T(b.u, Math.round(size * 0.45), C.dim, 'semibold')],
  };
}

function subLine(s) {
  const t = s.traffic;
  const parts = [];
  const e = daysUntil(t.expireAt);
  parts.push(e == null ? '长期有效' : `到期 ${Math.max(0, e)} 天`);
  const r = nextReset(s.resetDay);
  if (r) parts.push(r.days === 0 ? '今日重置' : `重置 ${r.days} 天`);
  if (s.nodeCount > 0) parts.push(`${s.nodeCount} 节点`);
  return parts.join(' · ');
}

// 一条订阅的行（多订阅列表用）
function subRow(s, i, barW, opts = {}) {
  const color = colorOf(i);
  const st = status(s);
  if (!s.traffic) {
    return {
      type: 'stack', direction: 'column', alignItems: 'start', gap: 4,
      children: [
        { type: 'stack', direction: 'row', alignItems: 'center', gap: 5, children: [dot(color), T(s.name, 12, C.text, 'semibold'), { type: 'spacer' }, T(st.label, 10, st.color, 'semibold')] },
        T(s.nodeCount > 0 ? `${s.nodeCount} 节点 · 未提供流量信息` : (s.error || '读取失败'), 10, C.dim),
      ],
    };
  }
  const t = s.traffic;
  const p = pctLeft(t);
  const expDays = daysUntil(t.expireAt);
  const reset = nextReset(s.resetDay);
  const cardLine = opts.cardDetail
    ? `${fmtDate(t.expireAt)} · ${expDays == null ? '长期有效' : `剩余 ${Math.max(0, expDays)} 天`}${reset ? ` · ${reset.days === 0 ? '今日重置' : `重置 ${reset.days} 天`}` : ''} · 剩 ${fmtBytes(t.remaining)}`
    : null;
  return {
    type: 'stack', direction: 'column', alignItems: 'start', gap: opts.todayInline ? 2 : 4,
    children: [
      {
        type: 'stack', direction: 'row', alignItems: 'center', gap: 5,
        children: [
          dot(st.color === C.ok ? color : st.color),
          T(s.name, opts.nameSize || 12, C.text, 'semibold'),
          { type: 'spacer' },
          ...(opts.todayInline ? [T(`今日 ${s.today == null ? '--' : fmtBytes(s.today)}`, 9, color, 'semibold', { minScale: 0.8 })] : []),
          ...(opts.cardDetail
            ? [T(`${fmtBytes(t.used)} / ${fmtBytes(t.total)}`, 10, C.text, 'bold', { minScale: 0.8 }),
               ...(p != null ? [T(`  ${Math.round((1 - p) * 100)}%`, 10, color, 'semibold')] : [])]
            : [T(fmtBytes(t.remaining), opts.valueSize || 14, C.text, 'bold'),
               ...(p != null ? [T(`  ${Math.round(p * 100)}%`, 10, color, 'semibold')] : [])]),
        ],
      },
      { type: 'image', src: barSvg(p == null ? 1 : p, color, barW, opts.barH || 4), width: barW, height: opts.barH || 4 },
      ...(cardLine ? [T(cardLine, 8.5, expDays != null && expDays <= 30 ? '#E5484D' : C.dim, 'medium', { minScale: 0.75 })] : []),
      ...(opts.detailText ? [T(opts.detailText(s), 9.5, C.dim, 'medium', { minScale: 0.8 })] : []),
      ...(opts.detail ? [T(subLine(s) + (s.today != null ? ` · 今日 ${fmtBytes(s.today)}` : ''), 10, C.dim)] : []),
    ],
  };
}

function refreshAt(ctx) {
  const v = Number(mergedEnv(ctx).REFRESH_HOURS);
  const h = Number.isFinite(v) ? Math.min(24, Math.max(0.5, v)) : 2;
  return new Date(Date.now() + h * 3600000).toISOString();
}

function titleOf(ctx, list) {
  const t = String(mergedEnv(ctx).WIDGET_TITLE || '').trim();
  if (t) return t;
  return list.length === 1 ? list[0].name : '自建';
}

function emptyWidget(ctx, message, sub) {
  return {
    type: 'widget', padding: 16, gap: 8, ...rootBg(),
    children: [
      { type: 'stack', direction: 'row', alignItems: 'center', gap: 5, children: [icon('chart.pie.fill', C.accent, 13), T('订阅流量', 13, C.text, 'semibold')] },
      { type: 'spacer' },
      icon('link.badge.plus', C.dim, 22),
      T(message, 14, C.text, 'semibold'),
      T(sub, 10, C.dim, 'regular', { maxLines: 3 }),
      { type: 'spacer' },
    ],
  };
}

/* ---------- 单订阅 ---------- */

function singleSmall(ctx, s) {
  const t = s.traffic;
  const p = pctLeft(t);
  return {
    type: 'widget', padding: 14, gap: 6, ...rootBg(), refreshAfter: refreshAt(ctx),
    children: [
      { type: 'stack', direction: 'row', alignItems: 'center', gap: 5, children: [icon('chart.pie.fill', C.accent, 12), T(s.name, 12, C.text, 'semibold'), { type: 'spacer' }, dot(status(s).color)] },
      { type: 'spacer' },
      {
        type: 'stack', direction: 'row', alignItems: 'center', gap: 8,
        children: [
          { type: 'stack', direction: 'column', alignItems: 'start', gap: 0, children: [T('剩余流量', 10, C.dim, 'medium'), bigRemain(t, 24)] },
          { type: 'spacer' },
          { type: 'image', src: ringsSvg([{ pct: p == null ? 1 : p, color: C.accent }], 100, 14, 0), width: 44, height: 44 },
        ],
      },
      { type: 'spacer' },
      T(subLine(s), 10, C.dim),
      T(s.today != null ? `今日已用 ${fmtBytes(s.today)}` : `更新 ${fmtTime(s.updatedAt)}`, 10, C.dim),
    ],
  };
}

function singleMedium(ctx, s) {
  const t = s.traffic;
  const p = pctLeft(t);
  const daily = dailyBudget(s);
  const kv = (k, v) => ({ type: 'stack', direction: 'column', alignItems: 'start', gap: 1, flex: 1, children: [T(k, 10, C.dim), T(v, 13, C.text, 'semibold')] });
  return {
    type: 'widget', padding: 14, gap: 8, ...rootBg(), refreshAfter: refreshAt(ctx),
    children: [
      header([s], s.name),
      {
        type: 'stack', direction: 'row', alignItems: 'center', gap: 12, flex: 1,
        children: [
          {
            type: 'stack', direction: 'column', alignItems: 'center', gap: 2, width: 96,
            children: [
              { type: 'image', src: ringsSvg([{ pct: p == null ? 1 : p, color: C.accent }], 120, 14, 0), width: 78, height: 78 },
              T(p == null ? (t.unlimited ? '不限量' : '--') : `剩 ${Math.round(p * 100)}%`, 11, C.accent, 'semibold'),
            ],
          },
          glass([
            T('剩余流量', 10, C.dim, 'medium'),
            bigRemain(t, 26),
            { type: 'stack', direction: 'row', gap: 8, children: [kv('已用', fmtBytes(t.used)), kv('总量', t.unlimited ? '不限量' : fmtBytes(t.total)), kv('日均可用', daily == null ? '--' : fmtBytes(daily))] },
            T(subLine(s) + (s.today != null ? ` · 今日 ${fmtBytes(s.today)}` : ''), 10, C.dim),
          ], { flex: 1, gap: 4 }),
        ],
      },
    ],
  };
}

function singleLarge(ctx, s) {
  const t = s.traffic;
  const p = pctLeft(t);
  const daily = dailyBudget(s);
  const r = nextReset(s.resetDay);
  const cell = (k, v, c) => glass([T(k, 10, C.dim, 'medium'), T(v, 15, c || C.text, 'bold')], { flex: 1, padding: [10, 12], borderRadius: 16, gap: 3 });
  // 纵向撑满：去掉末尾 spacer，改在各段之间插弹性 spacer，多余高度均匀分到间距里（与雷达同款做法）
  const sections = [
    header([s], s.name),
    {
      type: 'stack', direction: 'row', alignItems: 'center', gap: 14,
      children: [
        { type: 'image', src: ringsSvg([{ pct: p == null ? 1 : p, color: C.accent }], 140, 16, 0), width: 96, height: 96 },
        { type: 'stack', direction: 'column', alignItems: 'start', gap: 2, children: [T('剩余流量', 11, C.dim, 'medium'), bigRemain(t, 34), T(p == null ? '' : `剩余 ${Math.round(p * 100)}% · 状态 ${status(s).label}`, 11, C.accent, 'semibold')] },
        { type: 'spacer' },
      ],
    },
    { type: 'image', src: barSvg(p == null ? 1 : p, C.accent, 300, 6), width: 300, height: 6 },
    { type: 'stack', direction: 'row', gap: 8, children: [cell('下载', Number.isFinite(t.download) ? fmtBytes(t.download) : '--'), cell('上传', Number.isFinite(t.upload) ? fmtBytes(t.upload) : '--'), cell('今日已用', s.today == null ? '--' : fmtBytes(s.today))] },
    { type: 'stack', direction: 'row', gap: 8, children: [cell('套餐总量', t.unlimited ? '不限量' : fmtBytes(t.total)), cell('日均可用', daily == null ? '--' : fmtBytes(daily), C.ok), cell('节点', s.nodeCount > 0 ? `${s.nodeCount} 个` : '--')] },
    { type: 'stack', direction: 'row', gap: 8, children: [cell('套餐到期', fmtDate(t.expireAt)), cell('流量重置', r ? (r.days === 0 ? '今日' : `${r.days} 天后`) : '--', C.accent)] },
  ];
  const children = [];
  sections.forEach((sec, i) => { if (i) children.push({ type: 'spacer' }); children.push(sec); });
  return {
    type: 'widget', padding: 16, gap: 10, ...rootBg(), refreshAfter: refreshAt(ctx),
    children,
  };
}

/* ---------- 多订阅 ---------- */

// 环形版小号：圆环 + 合计剩余，下面每个订阅一行（带细进度条）

// ===== 仪表盘版（v2）渲染器：与环形版共用同一份数据层与卡片组件，
// 仅多订阅时的版式不同，由 LAYOUT 环境变量切换（rings=环形版默认，v2=仪表盘版） =====
function v2MultiSmall(ctx, list) {
  const shown = list.slice(0, 3);
  const withT = shown.filter(s => s.traffic && !s.traffic.unlimited && Number.isFinite(s.traffic.remaining));
  const sumRemain = withT.reduce((a, s) => a + s.traffic.remaining, 0);
  const sumToday = shown.reduce((a, s) => a + (s.today || 0), 0);
  const two = shown.length <= 2;
  return {
    type: 'widget', padding: 14, gap: two ? 7 : 8, ...rootBg(), refreshAfter: refreshAt(ctx),
    children: [
      { type: 'stack', direction: 'row', alignItems: 'center', gap: 5, children: [icon('chart.pie.fill', C.accent, 12), T(titleOf(ctx, list), 12, C.text, 'semibold'), { type: 'spacer' }, T(lastUpdated(list), 9, C.dim)] },
      ...(two ? [{ type: 'stack', direction: 'column', alignItems: 'start', gap: 0, children: [T('合计剩余', 9, C.dim, 'medium'), bigRemain({ remaining: sumRemain }, 24)] }] : []),
      { type: 'spacer' },
      ...shown.map((s, i) => subRow(s, i, 126, { valueSize: 12, barH: 3 })),
      { type: 'spacer' },
      T(`今日已用 ${fmtBytes(sumToday)}`, 10, C.accent, 'semibold'),
    ],
  };
}

function v2MultiMedium(ctx, list) {
  const shown = list.slice(0, 4);
  if (shown.length === 2) {
    return {
      type: 'widget', padding: [9, 11], gap: 5, ...rootBg(), refreshAfter: refreshAt(ctx),
      children: [header(list, titleOf(ctx, list)), { type: 'stack', direction: 'row', gap: 7, flex: 1, children: shown.map((s, i) => detailCard(s, i)) }],
    };
  }
  if (shown.length === 3) {
    return {
      type: 'widget', padding: [9, 11], gap: 5, ...rootBg(), refreshAfter: refreshAt(ctx),
      children: [header(list, titleOf(ctx, list)), { type: 'stack', direction: 'row', gap: 6, flex: 1, children: shown.map((s, i) => compactCard(s, i)) }],
    };
  }
  return {
    type: 'widget', padding: [10, 12], gap: 6, ...rootBg(), refreshAfter: refreshAt(ctx),
    children: [
      header(list, titleOf(ctx, list)),
      {
        type: 'stack', direction: 'row', alignItems: 'center', gap: 10, flex: 1,
        children: [
          { type: 'image', src: ringsSvg(shown.map((s, i) => ({ pct: s.traffic ? (pctLeft(s.traffic) ?? 1) : 0, color: colorOf(i) })), 120, 12, 3), width: 64, height: 64 },
          glass(shown.map((s, i) => subRow(s, i, 190, { valueSize: 12, barH: 3, todayInline: true, nameSize: 11 })), { flex: 1, gap: 5, padding: [8, 10] }),
        ],
      },
    ],
  };
}

function v2MultiLarge(ctx, list) {
  const shown = list.slice(0, 4);
  const withT = shown.filter(s => s.traffic && !s.traffic.unlimited && Number.isFinite(s.traffic.remaining));
  const sumRemain = withT.reduce((a, s) => a + s.traffic.remaining, 0);
  const sumToday = shown.reduce((a, s) => a + (s.today || 0), 0);
  const odd = shown.length % 2 === 1;
  const two = shown.length === 2;
  const O = { height: odd ? 146 : (two ? 140 : 128), gap: odd || two ? 4 : 3, padding: [9, 11], name: 12, big: 22, small: 10 };
  const cells = shown.map((s, i) => detailCard(s, i, O));
  if (odd) cells.push(sumCard(shown, sumRemain, sumToday, O));
  const rows = [];
  // 行高固定，避免 Egern 把整行撑高后卡片上下居中留白
  for (let k = 0; k < cells.length; k += 2) rows.push({ type: 'stack', direction: 'row', alignItems: 'start', gap: 8, height: O.height, children: cells.slice(k, k + 2) });
  if (two) rows.push(weekCard(shown, 132));
  const top = odd ? [] : [{
    type: 'stack', direction: 'row', alignItems: 'end', gap: 6,
    children: [
      T(`${shown.length} 个订阅 合计剩余`, 11, C.dim, 'medium'),
      bigRemain({ remaining: sumRemain }, 20),
      { type: 'spacer' },
      T(`今日已用 ${fmtBytes(sumToday)}`, 11, C.accent, 'semibold'),
    ],
  }];
  // 纵向撑满：去掉末尾 spacer，改在各段之间插弹性 spacer，多余高度均匀分到间距里（与雷达同款做法）
  const sections = [header(list, titleOf(ctx, list)), ...top, ...rows];
  const children = [];
  sections.forEach((s, i) => { if (i) children.push({ type: 'spacer' }); children.push(s); });
  return {
    type: 'widget', padding: [12, 14], gap: 8, ...rootBg(), refreshAfter: refreshAt(ctx),
    children,
  };
}

function multiSmall(ctx, list) {
  const shown = list.slice(0, 4);
  const n = shown.length;
  const withT = shown.filter(s => s.traffic && !s.traffic.unlimited && Number.isFinite(s.traffic.remaining));
  const sumRemain = withT.reduce((a, s) => a + s.traffic.remaining, 0);
  const sumToday = shown.reduce((a, s) => a + (s.today || 0), 0);
  const line = (s, i) => {
    const p = s.traffic ? pctLeft(s.traffic) : null;
    return {
      type: 'stack', direction: 'column', alignItems: 'start', gap: 2,
      children: [
        { type: 'stack', direction: 'row', alignItems: 'center', gap: 4, children: [dot(colorOf(i)), T(s.name, 10, C.text, 'semibold'), { type: 'spacer' }, T(s.traffic ? fmtBytes(s.traffic.remaining) : '失败', 10, C.text, 'bold'), ...(p != null ? [T(` ${Math.round(p * 100)}%`, 9, colorOf(i), 'semibold')] : [])] },
        ...(n <= 3 ? [{ type: 'image', src: barSvg(p == null ? 1 : p, colorOf(i), 146, 3), width: 144, height: 3 }] : []),
      ],
    };
  };
  return {
    type: 'widget', padding: 13, gap: 6, ...rootBg(), refreshAfter: refreshAt(ctx),
    children: [
      { type: 'stack', direction: 'row', alignItems: 'center', gap: 5, children: [icon('chart.pie.fill', C.accent, 12), T(titleOf(ctx, list), 12, C.text, 'semibold'), { type: 'spacer' }, T(lastUpdated(list).slice(-5), 9, C.dim)] },
      { type: 'spacer' },
      {
        type: 'stack', direction: 'row', alignItems: 'center', gap: 8,
        children: [
          { type: 'image', src: ringsSvg(shown.map((s, i) => ({ pct: s.traffic ? (pctLeft(s.traffic) ?? 1) : 0, color: colorOf(i) })), 120, 16, 3), width: 44, height: 44 },
          { type: 'stack', direction: 'column', alignItems: 'start', gap: 0, children: [T('合计剩余', 9, C.dim, 'medium'), bigRemain({ remaining: sumRemain }, 19), T(`今日 ${fmtBytes(sumToday)}`, 9, C.accent, 'semibold')] },
        ],
      },
      { type: 'spacer' },
      ...shown.map(line),
    ],
  };
}

// 详情卡（两订阅中号 / 大号网格共用）
function detailCard(s, i, o = {}) {
  const F = { name: o.name || 11, big: o.big || 19, small: o.small || 9 };
  const CARD = { flex: 1, height: o.height || 108, gap: o.gap || 2, padding: o.padding || [7, 9], borderRadius: 16 };
  const t9 = (txt, c, w) => T(txt, F.small, c || C.dim, w || 'medium', { minScale: 1 });
  const color = colorOf(i);
  const st = status(s);
  const right = st.color !== C.ok && s.traffic ? t9(st.label, st.color, 'semibold') : t9(s.nodeCount > 0 ? `${s.nodeCount} 节点` : '-- 节点');
  const head = {
    type: 'stack', direction: 'row', alignItems: 'center', gap: 4,
    children: [dot(st.color === C.ok ? color : st.color), T(s.name, F.name, C.text, 'semibold', { minScale: 1 }), { type: 'spacer' }, right],
  };
  if (!s.traffic) return glass([head, { type: 'spacer' }, T(s.nodeCount > 0 && !s.error ? '没有流量信息' : '读取失败', 13, C.dim, 'semibold', { minScale: 1 }), t9(s.error || (s.nodeCount > 0 ? '机场未返回用量' : '稍后自动重试')), { type: 'spacer' }], CARD);
  const t = s.traffic;
  const p = pctLeft(t);
  const daily = dailyBudget(s);
  const e = daysUntil(t.expireAt);
  const r = nextReset(s.resetDay);
  const b = splitBytes(t.remaining);
  const fc = forecast(s);
  return glass([
    head,
    {
      type: 'stack', direction: 'row', alignItems: 'end', gap: 4,
      children: [
        {
          type: 'stack', direction: 'column', alignItems: 'start', gap: 0,
          children: [
            { type: 'stack', direction: 'row', alignItems: 'end', gap: 2, children: [T(b.n, F.big, C.text, 'bold', { minScale: 1 }), T(b.u, F.small, C.dim, 'semibold', { minScale: 1 })] },
            T(`已用 ${fmtBytes(t.used)} / ${t.unlimited ? '∞' : fmtBytes(t.total)}`, F.small, C.dim, 'medium', { minScale: 0.7 }),
          ],
        },
        { type: 'spacer' },
        {
          type: 'stack', direction: 'column', alignItems: 'center', gap: -4,
          children: [
            { type: 'image', src: gaugeSvg(p == null ? 1 : p, color, 64), width: 40, height: 23 },
            T(p == null ? '∞' : `${Math.round(p * 100)}%`, F.small, color, 'bold', { minScale: 1 }),
          ],
        },
      ],
    },
    {
      type: 'stack', direction: 'row', alignItems: 'end', gap: 5,
      children: [
        { type: 'image', src: sparkSvg(s.hist || [null, null, null, null, null, null, s.today], color, 70, 14), width: 52, height: 12 },
        t9(`今日 ${s.today == null ? '--' : fmtBytes(s.today)}`, C.text, 'semibold'),
      ],
    },
    t9(`日均可用 ${daily == null ? '--' : fmtBytes(daily)}`),
    t9(fc.text, fc.color, 'semibold'),
    t9(`${e == null ? '长期有效' : `到期 ${Math.max(0, e)} 天`} · ${r ? (r.days === 0 ? '今日重置' : `重置 ${r.days} 天`) : '不重置'}`),
  ], CARD);
}

// 紧凑卡（三订阅中号）：窄列，信息精简
function compactCard(s, i) {
  const color = colorOf(i);
  const st = status(s);
  const t8 = (txt, c, w) => T(txt, 8.5, c || C.dim, w || 'medium', { minScale: 0.8 });
  const CARD = { flex: 1, height: 108, gap: 2, padding: [7, 8], borderRadius: 16 };
  const head = {
    type: 'stack', direction: 'row', alignItems: 'center', gap: 3,
    children: [dot(st.color === C.ok ? color : st.color), T(s.name, 10, C.text, 'semibold', { minScale: 0.8 })],
  };
  if (!s.traffic) return glass([head, { type: 'spacer' }, T(s.nodeCount > 0 && !s.error ? '没有流量信息' : '读取失败', 12, C.dim, 'semibold'), t8(s.error || (s.nodeCount > 0 ? '机场未返回用量' : '稍后重试')), { type: 'spacer' }], CARD);
  const t = s.traffic;
  const p = pctLeft(t);
  const b = splitBytes(t.remaining);
  const fc = forecast(s);
  const e = daysUntil(t.expireAt);
  const r = nextReset(s.resetDay);
  return glass([
    head,
    {
      type: 'stack', direction: 'row', alignItems: 'end', gap: 2,
      children: [
        T(b.n, 17, C.text, 'bold', { minScale: 0.7 }), T(b.u, 8.5, C.dim, 'semibold', { minScale: 1 }),
        { type: 'spacer' },
        T(p == null ? '∞' : `${Math.round(p * 100)}%`, 9, color, 'bold', { minScale: 1 }),
      ],
    },
    { type: 'image', src: barSvg(p == null ? 1 : p, color, 90, 4), width: 84, height: 4 },
    {
      type: 'stack', direction: 'row', alignItems: 'end', gap: 3,
      children: [
        { type: 'image', src: sparkSvg(s.hist || [null, null, null, null, null, null, s.today], color, 70, 14), width: 30, height: 10 },
        t8(`今日 ${s.today == null ? '--' : fmtBytes(s.today)}`, C.text, 'semibold'),
      ],
    },
    t8(fc.text, fc.color, 'semibold'),
    t8(`${e == null ? '长期' : `到期${Math.max(0, e)}天`}${r ? (r.days === 0 ? '·今日重置' : `·重置${r.days}天`) : ''}`),
  ], CARD);
}

// 环形版中号：左侧同心圆环 + 合计，右侧玻璃卡列表（≤2 个订阅时每行多一行明细）
function multiMedium(ctx, list) {
  const shown = list.slice(0, 4);
  const n = shown.length;
  const withT = shown.filter(s => s.traffic && !s.traffic.unlimited && Number.isFinite(s.traffic.remaining));
  const sumRemain = withT.reduce((a, s) => a + s.traffic.remaining, 0);
  const sumToday = shown.reduce((a, s) => a + (s.today || 0), 0);
  const ringStroke = n >= 4 ? 10 : 12;
  const valueSize = n >= 4 ? 12 : (n === 3 ? 13 : 14);
  const barH = n >= 4 ? 3 : 4;
  const detailText = n <= 2 ? (s) => {
    const parts = [`今日 ${s.today == null ? '--' : fmtBytes(s.today)}`];
    const d = dailyBudget(s);
    if (d != null) parts.push(`日均 ${fmtBytes(d)}`);
    const r = nextReset(s.resetDay);
    const e = s.traffic ? daysUntil(s.traffic.expireAt) : null;
    if (r) parts.push(r.days === 0 ? '今日重置' : `重置 ${r.days} 天`);
    else if (e != null) parts.push(`到期 ${Math.max(0, e)} 天`);
    return parts.join(' · ');
  } : null;
  const ringSize = n >= 4 ? 56 : 68;
  return {
    type: 'widget', padding: n >= 4 ? [10, 12] : [12, 14], gap: n >= 4 ? 6 : 8, ...rootBg(), refreshAfter: refreshAt(ctx),
    children: [
      header(list, titleOf(ctx, list)),
      {
        type: 'stack', direction: 'row', alignItems: 'center', gap: n >= 4 ? 10 : 12, flex: 1,
        children: [
          {
            type: 'stack', direction: 'column', alignItems: 'center', gap: 2, width: n >= 4 ? 76 : 84,
            children: [
              { type: 'image', src: ringsSvg(shown.map((s, i) => ({ pct: s.traffic ? (pctLeft(s.traffic) ?? 1) : 0, color: colorOf(i) })), 120, ringStroke, 3), width: ringSize, height: ringSize },
              { type: 'stack', direction: 'row', alignItems: 'end', gap: 1, children: [T(splitBytes(sumRemain).n, n >= 4 ? 14 : 15, C.text, 'bold', { minScale: 0.8 }), T(splitBytes(sumRemain).u, 8, C.dim, 'semibold', { minScale: 1 })] },
              T(`今日 ${fmtBytes(sumToday)}`, 9, C.accent, 'semibold', { minScale: 0.8 }),
            ],
          },
          glass(shown.map((s, i) => subRow(s, i, 190, { valueSize, barH, detailText, todayInline: n >= 3, cardDetail: n >= 3, nameSize: n >= 4 ? 11 : 12 })), { flex: 1, gap: n >= 4 ? 4 : (n === 3 ? 6 : 8), padding: n >= 4 ? [7, 10] : [9, 12] }),
        ],
      },
    ],
  };
}

// 大号：两列详情卡网格；3 个订阅时第 4 格放合计卡，4 个时顶部一行合计
function sumCard(shown, sumRemain, sumToday, o) {
  const nodes = shown.reduce((a, s) => a + (s.nodeCount || 0), 0);
  return glass([
    { type: 'stack', direction: 'row', alignItems: 'center', gap: 4, children: [icon('sum', C.accent, 11), T(`${shown.length} 个订阅合计`, 12, C.text, 'semibold', { minScale: 1 })] },
    {
      type: 'stack', direction: 'row', alignItems: 'center', gap: 8,
      children: [
        { type: 'image', src: ringsSvg(shown.map((s, i) => ({ pct: s.traffic ? (pctLeft(s.traffic) ?? 1) : 0, color: colorOf(i) })), 120, 12, 3), width: 56, height: 56 },
        {
          type: 'stack', direction: 'column', alignItems: 'start', gap: 1,
          children: [T('合计剩余', 10, C.dim, 'medium', { minScale: 1 }), bigRemain({ remaining: sumRemain }, 22)],
        },
      ],
    },
    T(`今日已用 ${fmtBytes(sumToday)}`, 10, C.accent, 'semibold', { minScale: 1 }),
    T(nodes ? `共 ${nodes} 节点` : ' ', 10, C.dim, 'medium', { minScale: 1 }),
  ], { flex: 1, height: o.height, gap: 5, padding: o.padding, borderRadius: 16 });
}

function weekCard(shown, height) {
  const now = new Date();
  const wk = ['日', '一', '二', '三', '四', '五', '六'];
  const labels = [];
  for (let i = 6; i >= 0; i--) labels.push(i === 0 ? '今' : wk[new Date(now.getTime() - i * 86400000).getDay()]);
  const legend = shown.map((s, i) => ({ type: 'stack', direction: 'row', alignItems: 'center', gap: 3, children: [dot(colorOf(i)), T(s.name, 9, C.dim, 'medium', { minScale: 1 })] }));
  const week = shown.reduce((a, s) => a + (s.hist || []).reduce((x, v) => x + (v || 0), 0), 0);
  return glass([
    {
      type: 'stack', direction: 'row', alignItems: 'center', gap: 6,
      children: [T('近 7 天用量', 11, C.text, 'semibold', { minScale: 1 }), T(`共 ${fmtBytes(week)}`, 10, C.accent, 'semibold', { minScale: 1 }), { type: 'spacer' }, ...legend],
    },
    { type: 'spacer' },
    { type: 'image', src: weekSvg(shown, 300, Math.max(30, height - 58) + 6), width: 296, height: Math.max(30, height - 58) },
    { type: 'stack', direction: 'row', gap: 0, children: labels.map((l, i) => T(l, 9, i === 6 ? C.text : C.dim, i === 6 ? 'semibold' : 'medium', { flex: 1, textAlign: 'center', minScale: 1 })) },
  ], { height, gap: 4, padding: [9, 11], borderRadius: 16 });
}

// 环形版大号：顶部大圆环 + 合计，下面每个订阅一张玻璃行卡，底部近 7 天用量图
function multiLarge(ctx, list) {
  const shown = list.slice(0, 4);
  const n = shown.length;
  const withT = shown.filter(s => s.traffic && !s.traffic.unlimited && Number.isFinite(s.traffic.remaining));
  const sumRemain = withT.reduce((a, s) => a + s.traffic.remaining, 0);
  const sumToday = shown.reduce((a, s) => a + (s.today || 0), 0);
  const nodes = shown.reduce((a, s) => a + (s.nodeCount || 0), 0);
  const rowH = n >= 4 ? 48 : (n === 3 ? 52 : 56);
  const chartH = n >= 4 ? 0 : (n === 3 ? 0 : 100);
  const rows = shown.map((s, i) => glass([subRow(s, i, 290, { detail: true, valueSize: n >= 4 ? 13 : 15, barH: n >= 4 ? 4 : 5 })], { padding: [9, 12], borderRadius: 16, height: rowH, gap: 0 }));
  const summary = {
    type: 'stack', direction: 'row', alignItems: 'center', gap: 14, height: n >= 4 ? 72 : 80,
    children: [
      { type: 'image', src: ringsSvg(shown.map((s, i) => ({ pct: s.traffic ? (pctLeft(s.traffic) ?? 1) : 0, color: colorOf(i) })), 140, n >= 4 ? 10 : 13, 3), width: n >= 4 ? 70 : 78, height: n >= 4 ? 70 : 78 },
      {
        type: 'stack', direction: 'column', alignItems: 'start', gap: 2,
        children: [
          T(`${n} 个订阅 · 合计剩余`, 11, C.dim, 'medium'),
          bigRemain({ remaining: sumRemain }, 30),
          T(`今日已用 ${fmtBytes(sumToday)}${nodes ? ` · ${nodes} 节点` : ''}`, 11, C.accent, 'semibold'),
        ],
      },
      { type: 'spacer' },
    ],
  };
  // 纵向撑满：去掉末尾 spacer，改在各段之间插弹性 spacer，多余高度均匀分到间距里（与雷达同款做法）
  const sections = [header(list, titleOf(ctx, list)), summary, ...rows, ...(chartH ? [weekCard(shown, chartH)] : [])];
  const children = [];
  sections.forEach((s, i) => { if (i) children.push({ type: 'spacer' }); children.push(s); });
  return {
    type: 'widget', padding: [12, 14], gap: 7, ...rootBg(), refreshAfter: refreshAt(ctx),
    children,
  };
}

/* ---------- 锁屏 ---------- */

function lockWidget(list, family) {
  const ok = list.filter(s => s.traffic);
  if (!ok.length) return { type: 'widget', children: [{ type: 'text', text: list.length ? '订阅流量：读取失败' : '订阅流量：待配置', font: { size: 12, weight: 'semibold' } }] };
  if (family === 'accessoryInline') {
    return { type: 'widget', children: [{ type: 'text', text: ok.map(s => `${s.name} ${fmtBytes(s.traffic.remaining)}`).join(' · '), maxLines: 1, minScale: 0.6 }] };
  }
  if (family === 'accessoryCircular') {
    const s = ok[0];
    const p = pctLeft(s.traffic);
    return {
      type: 'widget', padding: 8, backgroundImage: ringsSvg([{ pct: p == null ? 1 : p, color: 'white' }], 60, 6, 0),
      children: [
        { type: 'spacer' },
        { type: 'text', text: p == null ? '∞' : `${Math.round(p * 100)}%`, font: { size: 14, weight: 'bold' }, textAlign: 'center' },
        { type: 'text', text: splitBytes(s.traffic.remaining).n, font: { size: 9 }, textAlign: 'center', opacity: 0.7, maxLines: 1, minScale: 0.5 },
        { type: 'spacer' },
      ],
    };
  }
  return {
    type: 'widget', padding: [2, 4], gap: 2,
    children: ok.slice(0, 3).map(s => ({
      type: 'stack', direction: 'row', alignItems: 'center', gap: 4,
      children: [
        { type: 'image', src: 'sf-symbol:chart.pie.fill', width: 10, height: 10 },
        { type: 'text', text: `${s.name} ${fmtBytes(s.traffic.remaining)}`, font: { size: 'caption1', weight: 'semibold' }, maxLines: 1, minScale: 0.6 },
        { type: 'spacer' },
        { type: 'text', text: (() => { const e = daysUntil(s.traffic.expireAt); return e == null ? '' : `${Math.max(0, e)}天`; })(), font: { size: 'caption2' }, opacity: 0.7 },
      ],
    })),
  };
}

// 单机大字卡（参考图样式）：小号一台一个，LAYOUT=card + CARD_INDEX=1..4 选哪条订阅
function gib(bytes) { return `${(bytes / 1024 ** 3).toFixed(2)} GiB`; }
function singleCard(ctx, list) {
  const env = mergedEnv(ctx);
  const idx = Math.min(list.length, Math.max(1, Number(env.CARD_INDEX) || 1)) - 1;
  const s = list[idx];
  const mode = String(env.CARD_MODE || '').trim().toLowerCase() === 'single' ? '单向流量' : '双向流量';
  const now = new Date();
  const stamp = `${now.getFullYear()}/${String(now.getMonth() + 1).padStart(2, '0')}/${String(now.getDate()).padStart(2, '0')} ${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}:${String(now.getSeconds()).padStart(2, '0')}`;
  const center = (children, gap) => ({ type: 'stack', direction: 'column', alignItems: 'center', gap, flex: 1, children });
  if (!s.traffic) {
    return { type: 'widget', padding: 14, ...rootBg(), refreshAfter: refreshAt(ctx),
      children: [center([T(s.name, 17, '#7A1F4D', 'bold'), T(s.error || '读取失败', 13, '#FF453A', 'semibold')], 8)] };
  }
  const t = s.traffic;
  return {
    type: 'widget', padding: [16, 12], backgroundImage: 'data:image/jpeg;base64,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', refreshAfter: refreshAt(ctx),
    children: [center([
      T(s.name, 17, '#7A1F4D', 'bold'),
      T(`${mode}: ${Math.round(t.total / 1024 ** 3)}GiB/月`, 13, '#C2437E', 'medium'),
      { type: 'spacer' },
      T(gib(t.used), 33, '#FF7EB6', 'bold', { minScale: 0.7 }),
      { type: 'stack', direction: 'row', alignItems: 'center', gap: 10, children: [
        T(`↑ ${gib(t.upload)}`, 13, '#5C4453', 'medium', { minScale: 0.75 }),
        T(`↓ ${gib(t.download)}`, 13, '#5C4453', 'medium', { minScale: 0.75 }),
      ] },
      { type: 'spacer' },
      T(stamp, 13, '#5C4453', 'medium'),
      T(s.resetDay ? `重置日: ${s.resetDay}日` : '重置日: --', 14, '#B7791F', 'semibold'),
    ], 5)],
  };
}

export default async function (ctx) {
  _glassMode = styleMode(ctx) === "glass";
  const layout = layoutMode(ctx);
  const list = await loadAll(ctx);
  const family = ctx.widgetFamily || 'systemMedium';
  if (family.startsWith('accessory')) return lockWidget(list, family);
  if (layout === 'card' && list.length) return singleCard(ctx, list);
  if (!list.length) return emptyWidget(ctx, '等待订阅地址', '在 Env 里填 SUB1_URL、SUB2_URL…（最多 4 个），或在 SUBSCRIPTION_URL 里用 | 分隔多个地址');
  if (list.length === 1) {
    const s = list[0];
    if (!s.traffic) return emptyWidget(ctx, s.nodeCount > 0 ? `${s.nodeCount} 个可用节点` : '无法读取流量', s.error || '订阅未提供流量信息');
    if (family === 'systemSmall') return singleSmall(ctx, s);
    if (family === 'systemLarge' || family === 'systemExtraLarge') return singleLarge(ctx, s);
    return singleMedium(ctx, s);
  }
  if (family === 'systemSmall') return layout === 'v2' ? v2MultiSmall(ctx, list) : multiSmall(ctx, list);
  if (family === 'systemLarge' || family === 'systemExtraLarge') return layout === 'v2' ? v2MultiLarge(ctx, list) : multiLarge(ctx, list);
  return layout === 'v2' ? v2MultiMedium(ctx, list) : multiMedium(ctx, list);
}
