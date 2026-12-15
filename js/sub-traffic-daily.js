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
  return { backgroundImage: 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAkGBwgHBgkIBwgKCgkLDRYPDQwMDRsUFRAWIB0iIiAdHx8kKDQsJCYxJx8fLT0tMTU3Ojo6Iys/RD84QzQ5Ojf/2wBDAQoKCg0MDRoPDxo3JR8lNzc3Nzc3Nzc3Nzc3Nzc3Nzc3Nzc3Nzc3Nzc3Nzc3Nzc3Nzc3Nzc3Nzc3Nzc3Nzc3Nzf/wAARCAMgAZADASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwD2SiiikbhRRRQAUYoooAKXNJRQAtGaSigAooooAMUYoooAKMUUUALRSUUAFLSUUAFFFFAC0mBRRQAUUUUAGKKKKACiiigBaKSigBaM0lFABiiiloATrRgUtJQAYFFFFAC5opKKAF5pDRRQAlLRQKACiiigAooooAKKBRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFAC0lFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUtJQAUUUUAFFFFABRRRQAUUUUAAooFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUtACUUtJQAUUUUAFFFFABRRRQAUUUUAFFFFAC0lFFABRRRQAtJRRQAUUUUAFFFFABRRRQAUUUUAApaSigAooooAKKKKAClpKKAFpKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKAFpKKKACiiigAooooAKKKKACiiigApaSloAKSiigAooooAKKKKACiiloASilpKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKWkoAKKKKACiiigAooooAKKKKACiiigAooooAKKKWgBKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACilpKACiiigAooooAKKKKACiiigAooooAKKKKAFpKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACilpKACiiigAooooAKKWkoAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAopaSgAooooAKKKKACilpKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKWkpaAEooooAKKWigBKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAWkopaAEooooAKKKKACiiigBaKSigAooooAKKKKACiiigAooooGFFFLQISiiigAooooAKKKKACiiigAooooAWkoooAKWkooAKWkooAKKKWgApKWkoAKKKKACiiigAooooAKWkpaAEpaSloASiiigBaSiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACilooASiiigAooooAKWkpaACkpaSgBaSlpKACiiloASiiigBaKSigBaKSigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAopaSgAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiloASiiigBaSlpKACilooASiiigAooooAKKKKACiiigAooooAWkoooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKWkooAKKKKAFpKKKAClpKKACiiloASiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAopaSgAooooAKKKKACiiigAooooAKKKKACiiigBaKSigBaSiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKBRQAUUUUAFFFFABRRRQAUUtJQAUUUUAFFFFABRS0UAFFFJQAUUUUAFFFFABRRRQAUUUUAFFFFAAaBRRQAUUUUAFFFFABRRRQAUUUUAFLSUUALRSUUAFFFFABRRRQAUUUUAFFFFAAKWkFFABRRRQAUtFFACUtJRQAUUUUAFFFFABS0lFACmkoooAKKKWgBKKWkoAWkpaSgAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACilpKAFoopKADFFLSUAFFFFAwooooEFFFFAAKKBS0AJRRRQAtFJS0AFJRRQAtJRRQAUUUUAFFFFAC0UUUAFFJS0AJRRRQAUUUUAFFFFABRRRQAUUUUDCiiloEJRRRQAUUUUALSUUUAFFFFABRRRQAUUUUAFFFFAwooooEFFFFABRRQaAAUtJS0AJRRRQAUUtFACUUUUAFFFFABRRRQAUUUUALSUUtACUUUUAFFFFABRRRQAUUUUAFFFFABRS0lABS0lFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFAC0hpaSgAFFApaAEooooAWkoooAKKKKACiiigAooooAKKWigAooooASiiigAooooGFFFFAgooooAKKWigBKKKKACiiigAooooAKKKKACiiigAooooAKKKKACilpKACiiigYUUUUCCiiigAooooAKWkFFAC0UlFAC0lFFABRRRQAUUUUDCiiigQUUUUAFFFFABRRRQAUUUUAFLSUtACUUUUAFFFFABRRS0AJRRRQAUUUtACUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUtJS0AFJS0UAJRRRQAUUUUAFFFFAwopaSgQtJRRQAUUUtACUUUUAFFFFABRS0lABRRRQAUUUCgAopaSgAopaSgAopaSgAoopaAEoopaAEooooAKKKKACiiigAooooGFFFFAgooooGFFFFABRRRQIKKKKACiiigAooooAKKKKACilooASilpKACiiigBaKKSgAooooAKKKKACloooASiiigBaSlpKAFpKKWgBKWkpaAEpc0lFAC0lFLQAlFFFABRRS0AJRS0lABRRRQAUUUUAFFFFAwooooAKKKKBBRS0lABRS0UAJRRRQAUUUUALRSUUALSUUUAFFFFABRS0UAJRRRQAUUtFACUtJS0AJRRRQAtJS0lABRRRQAUUUUALRSUtACUUtFACUUUUALSUtJQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUtJQAtJRRQAUUUtACUtIaKACilooASiiigBaSiigBaSiloASilpKACiiigBaKSigBaSiloASiiigApaSigApaSloASiiloAKKSloASilooASiiigBaKKSgAooooAKWkooAWkoooAKKKKACiiigBaSiigBaKKSgAopaSgBTSUtJQAUtJRQAtJRRQAtJS0lABRRRQAUUUUDCiiigQUtJS0AJRRRQAUUtJQAUUUUAFLSUUALSUUUALSUtFACUUUUAFFFFABRRRQMKKKKACilooEJS0lFABRRRQAUUUUAFFFLQAlFLRQAlFFFABRRRQAUUUUAFFFFAC0lLSUAFFFFABRRRQMKKWkoEFFFFABRRRQAUUUUAFFFLQAlFFFABRRRQAUtJRQAtJRRQAUUUUAFFFFABRRRQAUUUUDCiiigQUUUUAFFAooAKKKKAFpKKKACiiigAooooAKKKKACiiigAooooAKWkpaAEooooAKKWkoAKKKKACiiigAooooAKKKKACiq9zewWzBJHzK33YkBZ2+gHP41Xe5vHGdkNoh6GY73P/AQcD8zQBo013WMZkZVHqxxWRJ5Tf6+6u7g+gfy1/JcfrmocWSHMen2+f7zqGP5mg0VOb6Gq2pWCnDXtsD6GZf8AGgajYn/l9tv+/q/41nLeMvEcUSD0VMUv2124eOJh6FaCvYzNdHSQZjdXHqpzTqw82TnMlhBn+8ihT+Y5qWIAf8el/NEf+ecx81f15/I0EOnNbo16Kofbprb/AI/4MR/894Msn4jqv6j3q7HIksayROrowyrKcgj60EDqWkpaAEooooAKKKKACiiigAooooAKKBRQAUUUUDCiiigQUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUALRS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' };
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
    type: 'widget', padding: [16, 12], backgroundImage: 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAkGBwgHBgkIBwgKCgkLDRYPDQwMDRsUFRAWIB0iIiAdHx8kKDQsJCYxJx8fLT0tMTU3Ojo6Iys/RD84QzQ5Ojf/2wBDAQoKCg0MDRoPDxo3JR8lNzc3Nzc3Nzc3Nzc3Nzc3Nzc3Nzc3Nzc3Nzc3Nzc3Nzc3Nzc3Nzc3Nzc3Nzc3Nzc3Nzf/wAARCAMgAZADASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwD2SiiikbhRRRQAUYoooAKXNJRQAtGaSigAooooAMUYoooAKMUUUALRSUUAFLSUUAFFFFAC0mBRRQAUUUUAGKKKKACiiigBaKSigBaM0lFABiiiloATrRgUtJQAYFFFFAC5opKKAF5pDRRQAlLRQKACiiigAooooAKKBRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFAC0lFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUtJQAUUUUAFFFFABRRRQAUUUUAAooFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUtACUUtJQAUUUUAFFFFABRRRQAUUUUAFFFFAC0lFFABRRRQAtJRRQAUUUUAFFFFABRRRQAUUUUAApaSigAooooAKKKKAClpKKAFpKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKAFpKKKACiiigAooooAKKKKACiiigApaSloAKSiigAooooAKKKKACiiloASilpKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKWkoAKKKKACiiigAooooAKKKKACiiigAooooAKKKWgBKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACilpKACiiigAooooAKKKKACiiigAooooAKKKKAFpKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACilpKACiiigAooooAKKWkoAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAopaSgAooooAKKKKACilpKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKWkpaAEooooAKKWigBKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAWkopaAEooooAKKKKACiiigBaKSigAooooAKKKKACiiigAooooGFFFLQISiiigAooooAKKKKACiiigAooooAWkoooAKWkooAKWkooAKKKWgApKWkoAKKKKACiiigAooooAKWkpaAEpaSloASiiigBaSiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACilooASiiigAooooAKWkpaACkpaSgBaSlpKACiiloASiiigBaKSigBaKSigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAopaSgAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiloASiiigBaSlpKACilooASiiigAooooAKKKKACiiigAooooAWkoooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKWkooAKKKKAFpKKKAClpKKACiiloASiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAopaSgAooooAKKKKACiiigAooooAKKKKACiiigBaKSigBaSiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKBRQAUUUUAFFFFABRRRQAUUtJQAUUUUAFFFFABRS0UAFFFJQAUUUUAFFFFABRRRQAUUUUAFFFFAAaBRRQAUUUUAFFFFABRRRQAUUUUAFLSUUALRSUUAFFFFABRRRQAUUUUAFFFFAAKWkFFABRRRQAUtFFACUtJRQAUUUUAFFFFABS0lFACmkoooAKKKWgBKKWkoAWkpaSgAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACilpKAFoopKADFFLSUAFFFFAwooooEFFFFAAKKBS0AJRRRQAtFJS0AFJRRQAtJRRQAUUUUAFFFFAC0UUUAFFJS0AJRRRQAUUUUAFFFFABRRRQAUUUUDCiiloEJRRRQAUUUUALSUUUAFFFFABRRRQAUUUUAFFFFAwooooEFFFFABRRQaAAUtJS0AJRRRQAUUtFACUUUUAFFFFABRRRQAUUUUALSUUtACUUUUAFFFFABRRRQAUUUUAFFFFABRS0lABS0lFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFAC0hpaSgAFFApaAEooooAWkoooAKKKKACiiigAooooAKKWigAooooASiiigAooooGFFFFAgooooAKKWigBKKKKACiiigAooooAKKKKACiiigAooooAKKKKACilpKACiiigYUUUUCCiiigAooooAKWkFFAC0UlFAC0lFFABRRRQAUUUUDCiiigQUUUUAFFFFABRRRQAUUUUAFLSUtACUUUUAFFFFABRRS0AJRRRQAUUUtACUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUtJS0AFJS0UAJRRRQAUUUUAFFFFAwopaSgQtJRRQAUUUtACUUUUAFFFFABRS0lABRRRQAUUUCgAopaSgAopaSgAopaSgAoopaAEoopaAEooooAKKKKACiiigAooooGFFFFAgooooGFFFFABRRRQIKKKKACiiigAooooAKKKKACilooASilpKACiiigBaKKSgAooooAKKKKACloooASiiigBaSlpKAFpKKWgBKWkpaAEpc0lFAC0lFLQAlFFFABRRS0AJRS0lABRRRQAUUUUAFFFFAwooooAKKKKBBRS0lABRS0UAJRRRQAUUUUALRSUUALSUUUAFFFFABRS0UAJRRRQAUUtFACUtJS0AJRRRQAtJS0lABRRRQAUUUUALRSUtACUUtFACUUUUALSUtJQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUtJQAtJRRQAUUUtACUtIaKACilooASiiigBaSiigBaSiloASilpKACiiigBaKSigBaSiloASiiigApaSigApaSloASiiloAKKSloASilooASiiigBaKKSgAooooAKWkooAWkoooAKKKKACiiigBaSiigBaKKSgAopaSgBTSUtJQAUtJRQAtJRRQAtJS0lABRRRQAUUUUDCiiigQUtJS0AJRRRQAUUtJQAUUUUAFLSUUALSUUUALSUtFACUUUUAFFFFABRRRQMKKKKACilooEJS0lFABRRRQAUUUUAFFFLQAlFLRQAlFFFABRRRQAUUUUAFFFFAC0lLSUAFFFFABRRRQMKKWkoEFFFFABRRRQAUUUUAFFFLQAlFFFABRRRQAUtJRQAtJRRQAUUUUAFFFFABRRRQAUUUUDCiiigQUUUUAFFAooAKKKKAFpKKKACiiigAooooAKKKKACiiigAooooAKWkpaAEooooAKKWkoAKKKKACiiigAooooAKKKKACiq9zewWzBJHzK33YkBZ2+gHP41Xe5vHGdkNoh6GY73P/AQcD8zQBo013WMZkZVHqxxWRJ5Tf6+6u7g+gfy1/JcfrmocWSHMen2+f7zqGP5mg0VOb6Gq2pWCnDXtsD6GZf8AGgajYn/l9tv+/q/41nLeMvEcUSD0VMUv2124eOJh6FaCvYzNdHSQZjdXHqpzTqw82TnMlhBn+8ihT+Y5qWIAf8el/NEf+ecx81f15/I0EOnNbo16Kofbprb/AI/4MR/894Msn4jqv6j3q7HIksayROrowyrKcgj60EDqWkpaAEooooAKKKKACiiigAooooAKKBRQAUUUUDCiiigQUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUALRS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', refreshAfter: refreshAt(ctx),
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
