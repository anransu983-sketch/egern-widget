// MyProbe 探针小组件：读 probe.suanran9527.com/api/nodes，波奇粉配色
const API = 'https://probe.suanran9527.com/api/nodes';
const INK = '#7A1F4D', DIM = '#8A5A72', PINK = '#E5488C', OK = '#30B060', BAD = '#E5484D';

function T(text, size, color, weight = 'regular', extra = {}) {
  return { type: 'text', text: String(text), font: { size, weight }, textColor: color, maxLines: 1, minScale: 0.7, ...extra };
}
function rate(bps) {
  if (!Number.isFinite(bps) || bps < 0) return '--';
  if (bps >= 1048576) return `${(bps / 1048576).toFixed(1)}M/s`;
  if (bps >= 1024) return `${(bps / 1024).toFixed(0)}K/s`;
  return `${Math.round(bps)}B/s`;
}
function bg() {
  return { backgroundGradient: { type: 'linear', colors: ['#FFF0F6E6', '#FFD6E8E6'], startPoint: { x: 0, y: 0 }, endPoint: { x: 0, y: 1 } } };
}

function bar(pct, w = 150) {
  const v = Math.max(0, Math.min(100, pct || 0));
  const svg = `<svg xmlns='http://www.w3.org/2000/svg' width='${w}' height='6'><rect width='${w}' height='6' rx='3' fill='#F3C6DA'/><rect width='${(w * v / 100).toFixed(1)}' height='6' rx='3' fill='#E5488C'/></svg>`;
  return { type: 'image', src: 'data:image/svg+xml,' + encodeURIComponent(svg), width: w, height: 6 };
}
function detailWidget(ctx, nodes, refreshAfter) {
  const idx = Math.min(nodes.length, Math.max(1, Number((ctx.env || {}).PROBE_INDEX) || 1)) - 1;
  const n = nodes[idx];
  const month = (n.month_rx_gb || 0) + (n.month_tx_gb || 0);
  const up = n.uptime ? `${Math.floor(n.uptime / 86400)} 天 ${Math.floor(n.uptime % 86400 / 3600)} 小时` : '--';
  const row = (label, val, pct) => ({ type: 'stack', direction: 'column', alignItems: 'start', gap: 2, children: [
    { type: 'stack', direction: 'row', alignItems: 'center', gap: 5, children: [T(label, 11, DIM, 'semibold'), { type: 'spacer' }, T(val, 12, INK, 'bold')] },
    bar(pct, 300),
  ] });
  const probes = (n.probes || []).slice(0, 3).map(pr =>
    T(`${pr.name} ${Math.round(pr.latency_ms || 0)}ms · 丢包 ${pr.loss_pct || 0}%`, 10, DIM, 'medium'));
  return { type: 'widget', padding: [12, 14], gap: 6, url: 'https://probe.suanran9527.com/#' + n.id, ...bg(), refreshAfter, children: [
    { type: 'stack', direction: 'row', alignItems: 'center', gap: 5, children: [
      { type: 'stack', width: 8, height: 8, borderRadius: 4, backgroundColor: n.online ? OK : BAD, children: [] },
      T(n.name, 16, INK, 'bold'), { type: 'spacer' },
      T(n.days_left != null ? `余期 ${n.days_left} 天` : '', 11, PINK, 'bold')] },
    T(`在线 ${up} · ${n.cpu_cores || ''}核 · ${n.ip_country || ''} ${n.ip_isp || ''}`, 10, DIM, 'medium'),
    row('CPU', `${(n.cpu || 0).toFixed(1)}% · 负载 ${(n.load1 || 0).toFixed(2)}`, n.cpu),
    row('内存', `${(n.mem || 0).toFixed(1)}%`, n.mem),
    row('硬盘', `${(n.disk || 0).toFixed(1)}%`, n.disk),
    row('流量', `${month.toFixed(1)} / ${n.quota_gb || '--'} GB`, n.quota_gb ? month / n.quota_gb * 100 : 0),
    T(`实时 ↓${rate(n.rx)} ↑${rate(n.tx)} · 本月 ↓${(n.month_rx_gb || 0).toFixed(1)} ↑${(n.month_tx_gb || 0).toFixed(1)} GB`, 10.5, INK, 'semibold'),
    T(`余值 ¥${n.remain_value ?? '--'} · 到期 ${n.expire_date || '--'}${n.quota_forecast_days != null ? ` · 预计 ${n.quota_forecast_days} 天超额` : ''}`, 10.5, DIM, 'medium'),
    ...probes,
  ] };
}

export default async function (ctx) {
  const family = ctx.widgetFamily || 'systemMedium';
  let nodes = [], err = '';
  try {
    const r = await ctx.http.get(API, { timeout: 10000, headers: { 'User-Agent': 'Egern-MyProbe-Widget' } });
    let body = '';
    if (typeof r.text === 'function') body = await r.text();
    else if (typeof r.body === 'string') body = r.body;
    else if (r.data) body = typeof r.data === 'string' ? r.data : JSON.stringify(r.data);
    nodes = JSON.parse(body).nodes || [];
  } catch (e) { err = '探针接口读取失败'; }
  const refreshAfter = new Date(Date.now() + 5 * 60000).toISOString();
  if (!nodes.length) {
    return { type: 'widget', padding: 14, ...bg(), refreshAfter,
      children: [T('MyProbe 探针', 15, INK, 'bold'), T(err || '暂无节点', 12, BAD, 'semibold')] };
  }
  if ((ctx.env || {}).PROBE_INDEX) return detailWidget(ctx, nodes, refreshAfter);
  const online = nodes.filter(n => n.online).length;
  const now = new Date();
  const stamp = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  const head = { type: 'stack', direction: 'row', alignItems: 'center', gap: 5, children: [
    T('MyProbe 探针', 14, INK, 'bold'), { type: 'spacer' },
    T(`${online}/${nodes.length} 在线 · ${stamp}`, 10, DIM, 'semibold')] };

  if (family === 'systemSmall') {
    const worst = [...nodes].sort((a, b) => (b.cpu || 0) - (a.cpu || 0))[0];
    return { type: 'widget', padding: 14, gap: 4, ...bg(), refreshAfter, children: [
      T('MyProbe', 13, INK, 'bold'),
      T(`${online}/${nodes.length}`, 34, online === nodes.length ? PINK : BAD, 'bold'),
      T('节点在线', 11, DIM, 'medium'),
      { type: 'spacer' },
      T(`最忙 ${worst.name} CPU ${Math.round(worst.cpu || 0)}%`, 10, DIM, 'medium'),
    ] };
  }
  const rows = nodes.map(n => {
    const month = (n.month_rx_gb || 0) + (n.month_tx_gb || 0);
    const line2 = n.online
      ? `CPU ${Math.round(n.cpu || 0)}% · 内存 ${Math.round(n.mem || 0)}% · ↓${rate(n.rx)} ↑${rate(n.tx)}`
      : '离线';
    const line3 = `本月 ${month.toFixed(1)} GB${n.quota_gb ? ` / ${n.quota_gb} GB` : ''}${n.days_left != null ? ` · 到期 ${n.days_left} 天` : ''}`;
    return { type: 'stack', direction: 'column', alignItems: 'start', gap: 1, url: 'https://probe.suanran9527.com/#' + n.id, children: [
      { type: 'stack', direction: 'row', alignItems: 'center', gap: 5, children: [
        { type: 'stack', width: 7, height: 7, borderRadius: 4, backgroundColor: n.online ? OK : BAD, children: [] },
        T(n.name, 12, INK, 'semibold'), { type: 'spacer' },
        T(line3, 9.5, n.days_left != null && n.days_left <= 7 ? BAD : DIM, 'medium'),
      ] },
      T(line2, 10, DIM, 'medium'),
    ] };
  });
  return { type: 'widget', padding: [12, 14], gap: 7, ...bg(), refreshAfter, children: [head, ...rows] };
}
