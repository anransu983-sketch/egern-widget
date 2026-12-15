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
