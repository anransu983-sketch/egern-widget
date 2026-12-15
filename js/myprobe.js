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
  return { backgroundImage: 'data:image/jpeg;base64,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NRhN1SOuTViCLNCMaqMy4tyR0ql9kO/pXVfZNw6U0WHzdK2jLQ86adyhplsQRxXTWkPAqC0tNpHFbNvDgDis5s0p3CGHpV+JMCkjTFTAVkdFxCOKglTNWTUbUXFa5nSQjPSofJA7VoSLULLzScgVNMhVAKHHFS4pjjilc0jBIqSUzvUkgqOrR1QENQvUxqCU4qimiMnFKslVpZMGo1l5qbGajqaStmlNV4XzVgcimapDakQ81GaclMTNC3atKE8Vk255FaUB4oOWaLVFA6UUGYUUUUAFFFFABRRRQAUUUUALRmkooAWkoooAKKKKACiiigAooooAKKKKACiiigApaSigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAYy5qvMnBq3UUo4NAGHerjNYV0OTXRXy8GsG6Xk0HTTKAHNXrVRxVQ8GrED4NJlzjdGzCgIqdYR6VVtZM4rRjORUuRySpIWKICrca4qNBVhBSuTyWJFp4pgp4oADTDTzSGgCFhURWrBFNK0rFJkG2opF4q2VqCYcUJFJlCUVCanm61AatHTAa1VpzxVlqq3HSqNDPnbmoVfmnz9arg80hGlbt0q/Gcism3fpWlC2RQMlIpBxTuopD1oEyxCea0rdqyY25rRtm6UznqI0l6UtMjPFPoMAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAoopCaAFqOU8UrPioJZBigChedDWFdDk1s3T5zWRcck0HTTM5xSI2DT5BUBODSNnsa1pJyK2rZsgVzNtJgityzmGBUNGEjXjHFTqKrQuCBVpCKVjBseKWkBpc1RIUUlLQIKTFLmmlhQMRuBVS4bipZZOKoXEvWkUkQStzUeaYzZNKtWjrghTVWccVaNQSigtmXOtVGGDWlMlUpVwaACFsGtK3fpWSpwavWz9KBmopyKRqbE2RTyKAEQ81ftm6Vn9DVq3bBpmM0bMJ4qeqlu3Aq0vSg5mLRRRQIKKKKACiiigAooooAKKKKACiiigApaSloASiiigAp1Npc0AJRRRQAUUUUAFFFFABRRRQAUtJS5oAMUlLmkoAKKKKACiiigAooooAKKQnFMZwKAHk4ppfHeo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pWjBH0qnbc1qW69KylI2jEv2K4Irp9O6CubtTgiuh05+lXTkZVInQwDgVYCCq1qwIFXFrcwIjEDUMsIx0q7imOOKYHPX9tkHiuZv7Xk8V290gINYl5ADnikaRVzip7cgniqzQn0rp7i0yTxVNrPnpSsacphGI+lMKEVutZ+1VpbQjtSsLlMrFFW3gI7UwxGlYXKV6XNS+UfSjyjRYViMUtO2GkKmkKw3NGaMUlACilpBS0AFLSUUALVi36iq1WrfqKANi0OAKKigbAFFMR6jRRSityQFFBpKACiiigAooooAKKKKACiiigAoopRQAlFKaSgAooooAKKKKACiiigApaSloASlpKKAI5elYmpLwa3ZBxWRqCZBqZbDRyF8PmNUD1rV1BOTWU45riqLU66bEpc0gpaxNR1NYUtFMRC0YNQSQjFXKY65FNNisY1yu3NUhcFG61rXceQaxLqMgmt4MxmjVtNSK4+ate31bj71cRuZTUqXLL3re5hynfpqgI61Wu74Mp5rkY75h3p7XpI60XHYsahMCTzWPJJzUk0peoAhJqWUkPVyat26kkVFDASRxWna2+McVnJlxRYtY+laUQwKhhjwKsqK55O5skTwtgiteynwRzWIpwaswy7TVQlYUo3Oys7gEDmtSKUEVxlreYxzW1aXgOOa6oyucso2OgDU1zxVSK4BHWnPMMdasixFcHrWfMM1ZmfNVWOaZvBFWSMGoDCM9KuPUVI2sQfZwe1QTWgI6VpoM0rJkUBY5ya09qrNa89K6WSEHtVZrcZ6UBymGLT2pTZ+1biwD0qQW49KVhOJzbWftUL2h9K6hrYHtUElqPSixPIcw9sR2qFoSK6OW19qqSW3tRYXIY3lGjyjWp9n56VIltntSsRKNjGMR9KYykVuPacdKpzW+O1FiUZoHNWoODSGLBqWNcUWHylpGwKKjBwKKLC5T1qiiitjMKKKKACiiigAooooAKKKKACiiigApRSUUAKaSiigAooooAKKKKACiiigAooooAKKKKAEbpWfeplTWjVa5XINJgcjqMfJrElTmup1GLOaw5oPm6VzVI3OimzPCGnCM1dS39qmFvx0rNUze5neWaTYa0zb0n2f2qvZhczhGTT/ACCR0rSS29qnW29qapiuYE1puHSs2508nPFdkbYHtUT2QParULCaucBNpx54qnJYsO1egy6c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KKACiiigAooooAKKKKACiiigAooooAKKKKACiiigApRSUvagBKKKKACiiigCOUZFZt0vWtVhxVK6TINIqLMOY4NV2firV2uM1myHFSzqg7hI9NjfmomakRuaRoasDcVaU1m271fjPFBJLRQDRQACpkNQ09DVIxqIfIeKoz1eYZFVJ0oZnDcptTSKe4wajJqTqQ0nFOjfmo2NIpwaAsaMTVOrVRherSHIpiauWA1PBzUANPDUzGUB5FRsKkBoNBCbRDS5pxFMIpWNozuLRSUtI0EIqN0zUtIRQBnzRVSlirZdM1VlioAySnNKEq08dM24oHch20oyKnC0GOgY2OTFWUkBFVGQg0qsRTMpouNg1GVzUay1IjZoJiIUppBFWlUEUjx0jUrKxFWI3qIx4pVBFAy6jZq5AuazoTzWpajOKpGNQvQpxU4SkhHFTVRzDAlFPooAKWkpc0ABpKWkoAKKKKACiiigAooooAKKKKACiiigAooooAKKKKAFpKKKACiiigAooooAKKKKACoZlyKmpGGRQBh3sXWsS5TBNdRdRZBrDvYsE1LN6cjHbrSA1JKuDUXekdK1LUDVowtxWTEcGr0D0hMvBqUNUQPFJuoETg09DVdWqVDTREkWl5FRypkU6M1IwyKo59mZksdVnTFacq1WdKlnRGVzPcVETg1dkjqpIhFI0HxPzV6F6ylJBq5A9AGiDkUtRRtUoNMTQ4GnBqjozTuZSgS0hGaarU8Ggys0MIptSkZphFFjSMxuaWkopGqYEVE65qbNNNIZTkSqzLir7rVd1oArdKeMUjDFMzg0ASFARUTx4qVGqQqGFAMz2yKkifmpZYvaodpBpkKJfhbIqwACKz4WxV2NsikWKyVEyVaHIpGWgCGIc1qWg6VQRea0rUdKpGFQ0ohxUlMi6U+qMAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigCKVMism9h61tEZFVLmPINBSdjlLqLBPFUmFb17B14rHmjwak6oSIFNWoXqrUkbYNI0ZqRtkUrVXherI5FIkZuxUqPUTCmbsUwNCN6sKcisyOSrcUmaaOepEmcVXYVZzkVE4oYoSsV2Wq0sWauEU1lzSOhGU8eDSxnBq5LHVV1waRRaierKNWdG2DVqN6ALVIRTVanUCCnBqaaSmRKNyYGlqIGnq1MxcbCMtNNS01losOMrEeaKCMUlI2TuNYVBIKsGoZBQUVnFQOKsN1qNhmgCEHBqeN81A60iNg0gL2AwqGSOnxNmpiMigCjjBqeJ6WRKjHBoGXo2zUvWqkTVZU8UxD1HNXbftVJetXbemjCoaMR4FS1FF0qWqMAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKWig0AJRRRQAUUUUAFFFFABRRRQAUx1yKfRQBl3cOQaxLuHBNdTMmRWTeQdeKTNISsczIuDTM4NXrqLBNUHGDUnVF3LEUmKuxSZFZKtg1ZhlpDsaXWonGKI3yKkIyKBFfdg1NFLiopFqLJU0xNXNeKXI61ITmsuGbFXY5cimc0lZj2FNpxOaYaRrCVxrDIqrMtW+oqKUZFBqZ7HBqSOSo5xg1W34NIZsRyVMrZrKhm96uRyZoCxcBoNRq2aeDQIKUHFJRTJauSK1PqDOKerUzGUB5GajZalBzSlc0EqVisRUb1ZZKhdaVjaMylJ1pgqaVaiVeaCuZDWXNRGM5q8keaVouKdjOUyrHxVlGqF120iNg0hwdyyRkVC6VMjZFKVzQakKDBqwhqPbzU8SZoE3YljXJq/bpUMEdX4UwKpHPORNGOKfSAYFLTMgooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooARhkVVuIsg1bprrkUAc3ewdeKxbhMGusvIsg1z17FgmpZvTkZR4pUbBpZFwajNSdKL0MtXY5ARWKj4NW4ZqANIjIqCRKdHJkVIcEUCKZypqaKXFEiVAQQaZnONzSSXIp26s5JCKmElMxWjLYakbkVXElO8zNI3i7le5XrWbLwa1JTkVnXC8mkWRxyYNXIZelZnQ1NG+KBmzFLmrCPmsiKWrcUtAmjQBp2arJJUytQIcaKM0UxND1apVaq9ODUXMpQJzg0xlpoegvTMuVohkTNRiPmrBIptA9QRcUrjijNIeaLjUGypMKr9DV11zVaRcUjeMbDomqypzVJTg1ZibNA2TquTVuCKo4FzWlBHTRhOQ6GPFWVXFCLgU6qMWFFFFABRS0UAJRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQBXuEyDWFfw9a6NxkVmXkWQaRUXZnJzx4JqqwrXvIsE1mSLg1LOyDuisxxT45MGmOKjBwaRRpxS+9W45ayI2q1HJQBpZBFRumahSWpg+aBNEJXFKM1NjNASmYziREmmlyKseXUUkRoJjKxGZOKry81KykVGVpHQncpyDmmg4qxIlV3XFAyRHxViOWqO7FPV6BmrHL71ajlzWOklWI5aYmjXV81IDWdHNVlJM0ibFmio1bNOzmgQuaKKKYrCUtFFAWQooxRS5oHYawqCRasGmFc0gKRU5qzbocipFhyelXLe3xjiqSMpTJraPpWjGuBUUMeBVlRimYN3FooopiCiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAWkoooAKKKKACiiigAooooAKKKKACiiigBaSiigAPSq1wmQaKKAMO+j61iXC4JooqWdNNlJxUJHNFFSbj0qUHFFFMZIrkVNHJRRSAsxvmrCc0UUyJE6LmleLiiimcstGVJosGq5SiikzemyN0qpMmKKKRoym/BpoaiigESo1To1FFBSJ0erMchoopiLUb5qwhoopCY+lFFFMkXFGKKKQwooopgIacgyaKKERIuwRA1eijAFFFUc0iwq4paKKZIuKDRRQAlFFFAC0UUUAf//Z' };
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
  const up = n.uptime ? `${Math.floor(n.uptime / 86400)}天${Math.floor(n.uptime % 86400 / 3600)}小时` : '--';
  const memUsed = n.mem_total ? (n.mem_total * (n.mem || 0) / 100 / 1048576).toFixed(0) : '--';
  const memTot = n.mem_total ? (n.mem_total / 1048576).toFixed(0) : '--';
  const row = (label, val, pct, sub) => ({ type: 'stack', direction: 'column', alignItems: 'start', gap: 1, children: [
    { type: 'stack', direction: 'row', alignItems: 'center', gap: 4, children: [
      T(label, 11, DIM, 'semibold'), T(val, 12, INK, 'bold'), { type: 'spacer' }, T(sub, 10, DIM, 'medium')] },
    bar(pct, 300)] });
  const probes = (n.probes || []).slice(0, 3)
    .map(pr => `${pr.name.replace('浙江', '')} ${Math.round(pr.latency_ms || 0)}ms 丢包${Math.round(pr.loss_pct || 0)}%`).join(' · ');
  return { type: 'widget', padding: [10, 14], gap: 4, url: 'https://probe.suanran9527.com/#' + n.id, ...bg(), refreshAfter, children: [
    { type: 'stack', direction: 'row', alignItems: 'center', gap: 5, children: [
      { type: 'stack', width: 8, height: 8, borderRadius: 4, backgroundColor: n.online ? OK : BAD, children: [] },
      T(n.name, 16, INK, 'bold'), { type: 'spacer' },
      T(n.days_left != null ? `余期${n.days_left}天` : '', 11, PINK, 'bold')] },
    T(`在线${up}${n.price ? ` · ${n.bill_cycle === 'monthly' ? '月付' : '年付'}¥${n.price}` : ''} · ${n.cpu_cores || ''}核 · 余值${n.remain_value != null ? '¥' + n.remain_value : '--'}`, 10.5, DIM, 'medium'),
    row('CPU', `${(n.cpu || 0).toFixed(1)}%`, n.cpu, `负载${(n.load1 || 0).toFixed(2)}/${n.cpu_cores || ''}核`),
    row('内存', `${(n.mem || 0).toFixed(1)}%`, n.mem, `${memUsed}/${memTot} MB`),
    row('硬盘', `${(n.disk || 0).toFixed(1)}%`, n.disk, n.disk_total ? `${(n.disk_total * (n.disk || 0) / 100 / 1073741824).toFixed(1)}/${(n.disk_total / 1073741824).toFixed(1)}G` : ''),
    row('流量', n.quota_gb ? `${(month / n.quota_gb * 100).toFixed(1)}%` : '--', n.quota_gb ? month / n.quota_gb * 100 : 0,
      `${month.toFixed(1)}/${n.quota_gb || '--'} GB`),
    T(`实时 ↓${rate(n.rx)} ↑${rate(n.tx)} · 本月 ↑${(n.month_tx_gb || 0).toFixed(1)} ↓${(n.month_rx_gb || 0).toFixed(1)} GB · 到期${n.expire_date || '--'}`, 10.5, INK, 'semibold'),
    T(`广东 ${probes}`, 10, DIM, 'medium'),
  ] };
}

function pageWidget(ctx, nodes, refreshAfter) {
  const env = ctx.env || {};
  const idx = Math.min(nodes.length, Math.max(1, Number(env.PROBE_INDEX) || 1)) - 1;
  const n = nodes[idx];
  const month = (n.month_rx_gb || 0) + (n.month_tx_gb || 0);
  const head = title => ({ type: 'stack', direction: 'row', alignItems: 'center', gap: 5, children: [
    T(n.name, 16, INK, 'bold'), { type: 'spacer' }, T(title, 11, PINK, 'bold')] });
  const line = (a, b) => ({ type: 'stack', direction: 'row', alignItems: 'center', gap: 5, children: [
    T(a, 11.5, DIM, 'semibold'), { type: 'spacer' }, T(b, 11.5, INK, 'bold')] });
  let title = '概览', rows = [];
  if (env.PROBE_PAGE === 'route') {
    title = '线路 · 广东';
    rows = (n.probes || []).map(pr => line(pr.name, `${Math.round(pr.latency_ms || 0)}ms · 丢包 ${pr.loss_pct || 0}%`));
    rows.push(line('IP', `${n.ip_country || ''} ${n.ip_isp || ''}`), line('ASN', n.ip_asn || '--'));
  } else if (env.PROBE_PAGE === 'traffic') {
    title = '流量';
    rows = [line('本月合计', `${month.toFixed(1)} GB`), line('下行', `${(n.month_rx_gb || 0).toFixed(1)} GB`),
      line('上行', `${(n.month_tx_gb || 0).toFixed(1)} GB`), line('配额', `${n.quota_gb || '--'} GB`),
      line('已用占比', n.quota_gb ? `${(month / n.quota_gb * 100).toFixed(1)}%` : '--'),
      line('实时', `↓${rate(n.rx)} ↑${rate(n.tx)}`),
      line('超额预测', n.quota_forecast_days != null ? `${n.quota_forecast_days} 天后 (${n.quota_forecast_date || ''})` : '--')];
  } else if (env.PROBE_PAGE === 'spec') {
    title = '规格';
    rows = [line('CPU', `${n.cpu_cores || ''}核 · ${(n.cpu || 0).toFixed(1)}%`),
      line('内存', `${n.mem_total ? (n.mem_total / 1048576).toFixed(0) : '--'} MB · ${(n.mem || 0).toFixed(1)}%`),
      line('硬盘', `${n.disk_total ? (n.disk_total / 1073741824).toFixed(1) : '--'} G · ${(n.disk || 0).toFixed(1)}%`),
      line('套餐', n.price ? `¥${n.price} / ${n.bill_cycle === 'monthly' ? '月' : '年'}` : '--'),
      line('购买', n.buy_date || '--'), line('到期', `${n.expire_date || '--'}${n.days_left != null ? ` (余${n.days_left}天)` : ''}`),
      line('余值', n.remain_value != null ? `¥${n.remain_value}` : '--'),
      line('系统', n.os || '--')];
  }
  return { type: 'widget', padding: [12, 14], gap: 8, url: 'https://probe.suanran9527.com/#' + n.id, ...bg(), refreshAfter,
    children: [head(title), ...rows, { type: 'spacer' }, T('上下滑切换页面 · 点开完整详情 ›', 9.5, DIM, 'medium')] };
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
  if ((ctx.env || {}).PROBE_PAGE) return pageWidget(ctx, nodes, refreshAfter);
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
