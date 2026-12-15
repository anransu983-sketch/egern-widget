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
  return { backgroundImage: 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAcFBQYFBAcGBgYIBwcICxILCwoKCxYPEA0SGhYbGhkWGRgcICgiHB4mHhgZIzAkJiorLS4tGyIyNTEsNSgsLSz/2wBDAQcICAsJCxULCxUsHRkdLCwsLCwsLCwsLCwsLCwsLCwsLCwsLCwsLCwsLCwsLCwsLCwsLCwsLCwsLCwsLCwsLCz/wAARCAJYAlgDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwD3+jFApaR2hRRRQAUc0UUAJzRilooATFKKKKAFzRmkooEFFGaKBi5NJRRQIKKKKBiEUbR6UtFAABRRRQAhFGKWigABNLk0lFAgooooGFFFFABRRRQAUZNFFAhMUbRS0UDCjJoooAKTHtS0UAJSjNFFABSUtFABQOKKKACiiigApcmkooEBJNJilooGIBiloooAKTaKWigQm0elGBS0UDEwPSloooAXJ9aM0lFAgoyaKKADJpM0tJigAooooGFFKKKAEopaKAEoxRiloAB1oo70UCAUUgpaBhRRRQAUUUUAFFFFABRRRQAUUUUAIaWiigAooooAKKKKACiiigAooooAKKKKACiiigAopMUtABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUneloAKQ0tHegAo70UUAFFFFABRQKKACiiigAooooAKKKKACiiigApKWigBBS0lLQAUUUUAFFFFABRRRQAlLSCloAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAopDS0AFFFFABRmijFABRRRQAUUUUAFFFFABRRRQAUUUlAC0UUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFJmgBaO9GaKACiiigApKWigAFFFFABRRRQAUUUUAFFFFABRRQaACiiigAooooAKDRSUAFLRiigAooooAQUtIKWgAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKAEzQKWigAooooAKKKKACkpaKAEpaTFLQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRmigAooooAKKKKACiiigAFFIKWgAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKBBRRRQMKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooASlpKKAFooooAKKKKACiiigBBS0UUAFFFFABRRRQAUUUUAFFFFABS0lFAgooooGFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRSUUALRRRQAUUUUAFFFFABRRRQAUUUUAFFFFACCloooAKKKKACiiigAooooEFFFFAwooooAKSlpKAClpKWgAooooAKKKKACig0UAFFFFABRQKKBBRRRQMKKKKACiiigAooooASloooAKKMUUCCiiigYUUUUAFFFFABRRRQAUUUZoAKKKKACiiigAooooAKKKKACiiigAooooAKKKKAEoxS0dqACiiigAooooAKKKKACiiigAooooATNLSUtABRRSUALRRRQAUUUUAFFFFABRRRQAUUUUAFIaWigAxRRRQAUUUUAFFJS0AFFFFABRR3oNABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFAC5pKKKBBRRRQMKKKKACk70tFABRRRQAGkpaMUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUYoooAKKKKACiiigAopRQaBCUUUUDEpaKKACiiigAooooAKKKKAEpaTFLQAUUUUAHeigUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUZoAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAzRRRQIKKKKBhRRRQAUUUUAFFFFABRRRQAUUUUAFFFFAAKKKM0AFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRSZpaACiiigAoooNABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFAgooooGFFFBoAKKSloAKKKKACiiigAooooAKKKKACiiigAzRSUUALRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRSZoELRSCloGGKSlpDQAtFAooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACjNFJQACloooATFLRRQAUUUUALikpaDQISiiigYUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUCCiiigYUUUUAFFFFABRRRQAUUUUAFFFFABRRRQIKKKKBhRRS9qBCUUUUDCiiigAooooAKKKKACiiigAooooAKKKKACiiigAoopKAFooooAKKKKACiiigAooooAKKKDQACiiigQUUUUDCiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKAFFJQKKBBRRRQMKKKKACiiigAooooEFFFFAwooooEFFBooGFFFFABRRRQAUUUUAFFFFABRRRQAUUppKBBRQKU0ANpaKKBhRRRQAUUUUAFFFFABRRRQAUUUUAFFJS0AFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQIKKKKBhRRRQAUUUUAFFFFABRRRQAUUUUAFFLSUCCiiigYUUUUAFFFFABRRRQAUUUUAGKKKKAClFJRQIWg0maKACiiigYUUUUAFFFFABRRRQAUUUUAFFFFACmkoooEFFFFAwooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiikFAC0UUUAFFFFABRRRQAUUUUAGKKXNJQIKKKKBhRRRQAUUUUAFFFFAC0Gkpc0CEooNFAxaSiigQUZpDQKBi0YopaBCUUUUDCiiigAooooAKKKKACiiigAooooAKKKBQAUUUUAFFFFABRRRQAUUUUAJS0lFAC0UneloAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACig0lAC0UUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUZopKAFopBS0AFFFFAhO9LRRQMKKKKAA0CiigAooooAKKKKACiiigAooooAKKKKACiiigAooooEFFFFAwooooAKKKKAEopaKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooASijFGKAFFFFFABRRRQAgozSiigAooooAKKKKACiiigAooooAKKKKAClFJSigQGkNLSUAJS0lLQMKKKKBBRSd6WgYuKKSigQUUUUDCiiigAooooAKKKKACiiigAooooAKKTNLQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUgoAWiiigAooooAKKKKACiiigAopDRQAtFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFACUtFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABSd6WigAooooAKKKKACiiigAooooAKKKKBC0UlFABRRRQAUUUUDCiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKSlooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACkpaKACiiigAoNFFAgooooGFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFGKACiiigAooooAKKKKACiiigAooooAKKKKACiikoAWiiigAooooAKSlNJQAoooFFABRRRQAUUUUAFBoooAKKKKACiiigAooooAKKKKACilooEJRRRQMKKKKACiiigAooooAKKKKACiiigAooooABRSCloAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKUUCDtSUZpc0AFFJmigAooooASlFJilxQMKKKKACig0UAFFFFABSUtFABRRRQAUUUUAFJilozQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFAC0lFFAgopKKBi0UUUAFFFFABRRRQAUUUUAFFFFABRRRQAgpaQUtABRRRQAUUUUAFFFLQISiikoGLRRmjNAgooooGFFFFABRRRQAUUUUAApe1JRQIKKSloGFFJ3paACiiigAooooAKKWkoEFFFFAwooooAKKKKACiiigAooooAKMUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUopKBBRiiigAooooGFFFFABRRRQAUUUUAFFFFABRRRQAgpaQUtABRRRQAYooooAWjtRSUCCjFFFACUUtFAwFFLikNAgooooGFFFFABRRSUALSUtFACUuKMUtAhMUYpaDQAlBoooAKKKKBhRRRQIKKKKBhRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFAB3ooooAKKKKACg0UUCCiiigYUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFACCloFLQISiiigYUUUUAFFFFABRRRQAUUUUAFFFFAgooooGFFFFABSUtFABRRS9qBB2o7UlFABRRRQAUZpetNNAC0UgpaBhRRRQAUUUUAFFFFABRRRQAUUUUAFJS0UAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFAAaKQ0UAKKKBRQAUUUUAFFFFABRS4pMUCCiiigYUUUlAC0UUUAFFFFABRRRQAUUUUAFFFFAgooooGFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFACmkoooEFFFFAwooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAoooNAhDRSnpRQMKKQUtABRRRQAUUUUALR2pM0UCCiiigYUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUtIaBBRRRQMKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKBCCloooGFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUtAhKKKKAFpKKKACiiigYUUUUAFFFFABRRRQAUUUUAFFFFABRR2ooAKKO1FABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFBpKAFooooAKKO1FAgooooGFFFFABRRRQAUUUUAFFFFABRRRQAUUUUCCiiigYUUUUCCijNFABRRRQAUUUUDCiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooEFFFFAwooooASlopKAFooooAKKKKACiiigAooooAKKKKACig0UAFJS0mKAFooooAQ0UtGKAEopaKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKAEFLQKBQIKQ07vSUAFFFFAwooooAKKKKACiiigAooooAKKKKACiiigAope1JQIKKKKBhRRRQAlHWlooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKBBRRRQAUUUUDCiiigAooooEFFFFAwooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiijFABRRRQAUUUUAFFFFABRRRQAUCkFLQIWikooAKKXNJQAUUUUDCiiigAooooAKKKKACiigUAFFBooEFFFFAwooooAKKKKBBRRRQMKKKKACiiigApaTpRmgQGiijFAwooooAKSlpKAFpaSjNAgooooGFFFFABRRRQAUUUGgAooFGKBBRRRQMKKKM0CCiiigYUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFAooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACjvRRQAUUuKQ0CCiiigAooooGFFFFABRRRQAUUvakoEFJ3paKBhRRR2oEFFFFAwooooEFGaKKBhRRS9qBCUuaSkzQA7NJSZpaACiiigYUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRSUALRRRQAUUUUAAooooAKKKKACiiigAooooAKKKKACiiigAooooAKMUUCgQYopaBQAlFLSUAFFFFAwooooAM0GkoxQAuaKKKACiiigAooooAKKKKACiiigQUnelpKBi96O1FFAgooooGFFFFABR3oooAKKDSUCF7UlKKXFADaWjFFABRRRQMKKKKACikFLQAUUUUCCiiigYUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQIKKKKBhRRRQIKKKKBhSUtFABRRRQAUUUUAFFFJmgQ6koooAKKKKBhR3oooAO9LijFFAhDRRRQAUUUUDCiiloEJR3oooGFLSUvagQlJ3paSgYtL2pKKBBRRRQMKKKKACiiigANFFFABSikooELRSUUAFFFFABSUtFAwFGKKWgQhooooAQ0tFFAwooooAKKKKACiiigAooooAKKKKACkpaDQAUUUUAFFFFABRRRQAUUUUALSGiigQUUUUDCiiigAooooEFFLSUAFFFFACGg0tFAwoopaBCUUUUDCiiigQUUUUDCiiigAooooAKKKKAClpKKBBR3paSgAooooAKKKKBhRRRQAUUUCgAoopaBCUmKWigYUUUUALSUtGKBCUUUUDCiiigAooooAKWikoEFFFFAwooooAKKKKAFxSUUUCCiiigYUUUUAFFFFABRRSUALS0lHagQUUhooGLRRS4oEJRS0lABRRRQAGkFONNoAWigUUDFpKBRQISloooAKKKKBhRS9qSgQUUUUDCiiigAooooAKKKKACiiigAopRSUCCiijvQMKKKKACiiigAoNFFACUooooAKKKKBBQKKKACiiigApaTvRQAGiiigAooooGFFFFABRRRQAUUUUAFFFFABSUtFABRRSYoABS0UUAFFFFABRRRQACigUUAFFFFABRRRQAtJRRQIKKKKBhRRRQAtJRRQIKKKKBhRRRQIDRQaKBhRRRQAUnelooEHeiiigYUUUUAFFFFABRRRQAUUUUAFLSUUCCiiigYUUUUAFFFFABRRRQAUUUUAFFFFAgooopDClpKKYgopc0UANpRRRQMKKKKACiiigAooooAKKKKACiiigAooooEFFFFABRRRQMKKKKAEFFLRQACik7UZoAWiiigAooooAKKKKBBRRRQMKKKKBBRRRQMKKKKACiiigBBS0UUAHeiijtQAd6KKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAoNFFAAKKKKACiiigBO9HelooAKXNJRQIU0lFFABRSUtAwooooAKKKKACiiigAooooAKKKKACiiigAooopAFFFFMAooooAKKKKACiiigAoFFFAhaM0UUAJmiiigAooopDCiiimAUUUUAFFFFAgooooGFFFFAgooooGFFFFABRRRQAUUUUAFFFFAAaKKKACiiigAooooEFFFFAwooooAKKKKACiiigAooooEFFFFAwooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooA/9k=' };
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
