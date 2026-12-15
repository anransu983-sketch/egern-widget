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
