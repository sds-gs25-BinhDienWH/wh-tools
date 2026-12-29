'use strict';
(function () {
// Bảng NĂNG SUẤT INBOUND (tạm thời, để báo cáo). Đọc thẳng DATA HUB (Google Sheet công khai), có xem lại theo ngày.
// Mỗi dòng quét = 1 task. Kho mát: tab InbTracking (Insert Person ID / Insert Datetime / Qty).
// Kho đông: tab TrackingHis, chỉ lấy Activity Type = Receipt (Insert Person ID hoặc tên / Change Date / Inv. Qty).
// Tên + vị trí: tab nhân viên; mã quét → tên lấy từ cột Insert Person Name của TrackingHis (chỉ một phần mã có tên, còn lại hiện mã).
// Khi làm bản kỹ: thay load() bằng nguồn chính thức, phần vẽ giữ nguyên.

const HUB_ID = '1TVFXkRhCm3Lcxgp3gEMNPfH_w-damb9ZYtvJPTqGbzk';
const GID = { staff: 0, chilled: 1277697059, frozen: 1139832777 };
const REFRESH_MS = 300000;      // dữ liệu lớn: làm mới mỗi 5 phút (chỉ khi xem hôm nay)
const RELOAD_MS = 6 * 3600 * 1000;
const TIMEOUT_MS = 60000;

const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = n => Number(n || 0).toLocaleString('vi-VN');
const pad = n => String(n).padStart(2, '0');
const todayStr = () => { const d = new Date(); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); };
const hhmm = t => t ? String(t).slice(11, 16) : '–';
const strip = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').toLowerCase().replace(/\s+/g, ' ').trim();

// ---------- Đọc CSV ----------
function parseCsv(text) {
  const rows = []; let row = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; }
    else if (c === '"') q = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; }
    else if (c !== '\r') cell += c;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  const head = rows.shift() || [];
  return rows.filter(r => r.some(x => x !== '')).map(r => { const o = {}; head.forEach((h, i) => { o[h.trim()] = (r[i] || '').trim(); }); return o; });
}
async function fetchSheet(gid) {
  const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), TIMEOUT_MS);
  try {
    const res = await fetch('https://docs.google.com/spreadsheets/d/' + HUB_ID + '/export?format=csv&gid=' + gid, { signal: ctl.signal, cache: 'no-store' });
    if (!res.ok) throw new Error('HTTP ' + res.status + ' (DATA HUB có thể đã bị khoá chia sẻ)');
    const txt = await res.text();
    if (/^\s*<!doctype html|<html/i.test(txt.slice(0, 200))) throw new Error('DATA HUB không còn công khai');
    return parseCsv(txt);
  } finally { clearTimeout(t); }
}

// Giờ trong sheet có dòng ghi dd-MM-yyyy HH:mm:ss, dòng ghi yyyy-MM-dd HH:mm:ss: đưa về cùng một dạng
const normT = t => { const m = String(t || '').match(/^(\d{2})-(\d{2})-(\d{4})(.*)$/); return m ? m[3] + '-' + m[2] + '-' + m[1] + m[4] : String(t || ''); };

// ---------- Chuẩn hoá thành danh sách task ----------
let HUB = null, hubAt = 0;      // bản tải gần nhất (dùng lại khi đổi ngày)
async function loadHub(force) {
  if (!force && HUB && Date.now() - hubAt < 60000) return HUB;
  const [staff, chilled, frozen] = await Promise.all([GID.staff, GID.chilled, GID.frozen].map(fetchSheet));

  // tên + vị trí (có dấu) từ tab nhân viên, ghép theo tên không dấu
  const emp = {};
  staff.forEach(r => { const n = r['Tên nhân viên']; if (n) emp[strip(n)] = { name: n, pos: r['Vị trí'] || '' }; });
  // mã quét → tên (không dấu) từ TrackingHis; và tên → mã để gộp các dòng cũ không có mã
  const idName = {}, nameId = {};
  frozen.forEach(r => { const id = r['Insert Person ID'], nm = r['Insert Person Name']; if (id && nm) { idName[id] = nm; nameId[strip(nm)] = id; } });
  const who = (id, nm) => {
    const key = id || nameId[strip(nm)] || (nm ? 'n:' + strip(nm) : '');
    const raw = nm || idName[key] || '';
    const e = emp[strip(raw)];
    return { key, id: id || nameId[strip(nm)] || '', name: e ? e.name : raw, pos: e ? e.pos : '' };
  };

  const tasks = [];
  chilled.forEach(r => {
    const id = r['Insert Person ID']; if (!id) return;
    const w = who(id, ''), t = normT(r['Insert Datetime']);
    tasks.push({ date: r['_date'], t, key: w.key, id: w.id, name: w.name, pos: w.pos, qty: +r['Qty. - Qty.'] || 0, item: r['Item Code'], po: r['Inb. No.'], wh: 'Kho mát', type: r['Inb. Type'] || '' });
  });
  frozen.forEach(r => {
    if (r['Activity Type'] !== 'Receipt') return;
    const w = who(r['Insert Person ID'], r['Insert Person Name']); if (!w.key) return;
    tasks.push({ date: r['_date'], t: normT(r['Change Date']), key: w.key, id: w.id, name: w.name, pos: w.pos, qty: +r['Inv. Qty.'] || 0, item: r['Src. Item Code'] || r['Dest. Item Code'] || '', po: r['Ref. No.'] || r['Org. No.'] || '', wh: 'Kho đông', type: r['Menu Nm'] || 'Receipt' });
  });
  HUB = { tasks, days: [...new Set(tasks.map(x => x.date))].sort() }; hubAt = Date.now();
  return HUB;
}

// ---------- Tính số liệu một ngày ----------
const ms = t => Date.parse(String(t).replace(' ', 'T'));
function summarize(hub, date) {
  const rows = hub.tasks.filter(x => x.date === date && x.t);
  const P = {}, H = {}, W = {};
  rows.forEach(x => {
    const p = P[x.key] || (P[x.key] = { key: x.key, id: x.id, name: x.name, pos: x.pos, lines: 0, qty: 0, first: x.t, last: x.t });
    p.lines++; p.qty += x.qty; if (x.t < p.first) p.first = x.t; if (x.t > p.last) p.last = x.t;
    const h = +x.t.slice(11, 13); const hh = H[h] || (H[h] = { h, lines: 0, qty: 0 }); hh.lines++; hh.qty += x.qty;
    const wk = x.wh + '|' + x.type; const w = W[wk] || (W[wk] = { wh: x.wh, type: x.type, lines: 0, qty: 0 }); w.lines++; w.qty += x.qty;
  });
  const people = Object.values(P).map(p => ({ ...p, qtyPerHour: Math.round(p.qty / Math.max(1, (ms(p.last) - ms(p.first)) / 60000) * 60) }));
  return {
    date, rows, people, hourly: Object.values(H).sort((a, b) => a.h - b.h), wh: Object.values(W).sort((a, b) => b.qty - a.qty),
    total: { lines: rows.length, qty: rows.reduce((s, x) => s + x.qty, 0), items: new Set(rows.map(x => x.item).filter(Boolean)).size, last: rows.reduce((m, x) => x.t > m ? x.t : m, '') },
  };
}

// ---------- Vẽ ----------
let last = null, loading = false, st = { kind: 'loading' };
const flt = { pos: '', sort: 'qty', dir: -1 };
try { const s = JSON.parse(localStorage.getItem('ik_flt') || '{}'); if (s.sort) flt.sort = s.sort; if (s.dir) flt.dir = s.dir < 0 ? -1 : 1; if (s.pos) flt.pos = s.pos; } catch (e) { /* bỏ qua */ }
const saveFlt = () => { try { localStorage.setItem('ik_flt', JSON.stringify(flt)); } catch (e) { /* bỏ qua */ } if (last) render(last); };
const tph = p => Math.round(p.lines / Math.max(1, (ms(p.last) - ms(p.first)) / 60000) * 60);

function setStatus() {
  $('pstatus').textContent = st.kind === 'ok' ? 'Cập nhật lúc ' + st.time + (st.auto ? ' · tự làm mới mỗi 5 phút' : ' · ngày cũ, không tự làm mới') + (st.range ? ' · dữ liệu có: ' + st.range : '') :
    st.kind === 'err' ? 'Không tải được: ' + st.msg : 'Đang tải…';
    $('plive').textContent = st.kind === 'ok' && st.auto ? '● Trực tiếp' : '';
}
function drawTaskLine() {
  const box = $('hbars'), old = box.querySelector('svg.tl'); if (old) old.remove();
  const cols = [...box.querySelectorAll('.hb')]; if (!cols.length) return;
  const b0 = box.getBoundingClientRect(), tmax = Math.max(...cols.map(c => +c.dataset.t));
  if (!tmax) return;
  const bars = cols.map(c => c.querySelector('.b').getBoundingClientRect());
  const base = Math.max(...bars.map(r => r.bottom)), plotH = Math.max(40, base - Math.min(...bars.map(r => r.top)));
  const pts = cols.map(c => { const r = c.getBoundingClientRect(); return { x: r.left + r.width / 2 - b0.left, y: base - b0.top - (+c.dataset.t) / tmax * plotH * 0.92 }; });
  const NS = 'http://www.w3.org/2000/svg', svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('class', 'tl'); svg.setAttribute('width', b0.width); svg.setAttribute('height', b0.height);
  svg.innerHTML = '<polyline fill="none" stroke="#D97706" stroke-width="3" stroke-linejoin="round" points="' + pts.map(p => p.x.toFixed(1) + ',' + p.y.toFixed(1)).join(' ') + '"/>' +
    pts.map(p => '<circle cx="' + p.x.toFixed(1) + '" cy="' + p.y.toFixed(1) + '" r="4.5" fill="#fff" stroke="#D97706" stroke-width="2.5"/>').join('');
  box.appendChild(svg);
}

function render(d) {
  const t = d.total;
  $('sLines').textContent = fmt(t.lines); $('sQty').textContent = fmt(t.qty); $('sItems').textContent = fmt(t.items);
  $('sPeople').textContent = fmt(d.people.length); $('sLast').textContent = hhmm(t.last);

  const SORTS = { qty: p => p.qty, lines: p => p.lines, qph: p => p.qtyPerHour, tph, name: p => (p.name || p.id).toLowerCase(), start: p => p.first };
  const LABEL = { qty: 'SL', lines: 'Task', qph: 'SL/giờ', tph: 'Task/giờ', name: 'Nhân viên', start: 'Giờ bắt đầu' };
  const poss = [...new Set(d.people.map(p => p.pos).filter(Boolean))].sort();
  if (flt.pos && !poss.includes(flt.pos)) flt.pos = '';
  $('fPos').innerHTML = '<option value="">Tất cả</option>' + poss.map(x => '<option' + (x === flt.pos ? ' selected' : '') + '>' + esc(x) + '</option>').join('');
  $('fSort').innerHTML = Object.keys(SORTS).map(k => '<option value="' + k + '"' + (k === flt.sort ? ' selected' : '') + '>' + LABEL[k] + '</option>').join('');
  $('fDir').textContent = flt.dir < 0 ? '▼' : '▲';
  const ppl = d.people.filter(p => !flt.pos || p.pos === flt.pos), sk = SORTS[flt.sort] || SORTS.qty;
  ppl.sort((x, y) => { const a = sk(x), b = sk(y); return (a < b ? -1 : a > b ? 1 : 0) * flt.dir; });
  const max = Math.max(1, ...ppl.map(p => p.qty));
  const rowHtml = (p, i) => {
    const pct = Math.round(p.qty / max * 100);
    return `<div class="tr"><div class="c-no">${i + 1}</div>
      <div class="c-name" title="${esc(p.name || p.id)}">${esc(p.name || p.id || '?')}<span class="sub" title="${esc(p.id)}">${esc([p.name && p.id ? p.id : '', 'Bắt đầu ' + hhmm(p.first)].filter(Boolean).join(' · '))}</span></div>
      <div class="c-pos" title="${esc(p.pos)}">${esc(p.pos)}</div>
      <div class="c-n">${fmt(p.lines)}</div><div class="c-n">${fmt(p.qty)}</div><div class="c-n">${fmt(p.qtyPerHour)}</div><div class="c-n">${fmt(tph(p))}</div>
      <div class="c-bar"><div class="track" title="${pct}%"><i style="width:${pct}%"></i></div></div></div>`;
  };
  const split = ppl.length > 8 ? Math.ceil(ppl.length / 2) : ppl.length;
  $('rows').innerHTML = ppl.length ? ppl.slice(0, split).map(rowHtml).join('') : '<div class="empty">Chưa có dữ liệu cho ngày này</div>';
  $('rows2').innerHTML = ppl.slice(split).map((p, i) => rowHtml(p, split + i)).join('');
  $('half2').hidden = ppl.length <= split;
  $('tblbox').classList.toggle('two', ppl.length > split);

  const byH = {}, tH = {}; d.hourly.forEach(x => { byH[x.h] = x.qty; tH[x.h] = x.lines; });
  const hs = d.hourly.map(x => x.h), isToday = d.date === todayStr(), nowH = new Date().getHours();
  const from = hs.length ? Math.min(...hs) : 6, to = Math.min(23, Math.max(from + 5, ...(hs.length ? hs : [from]), isToday ? nowH : 0));
  const hmax = Math.max(1, ...Object.values(byH));
  let html = '';
  for (let h = from; h <= to; h++) {
    const n = byH[h] || 0;
    html += `<div class="hb ${isToday && h === nowH ? 'now' : ''}" data-t="${tH[h] || 0}"><div class="n">${n ? fmt(n) : ''}</div><div class="b" style="height:${n ? Math.max(Math.round(n / hmax * 100), 3) : 0}%"></div><div class="h">${h}h</div><div class="tk">${tH[h] ? fmt(tH[h]) : ''}</div></div>`;
  }
  $('hbars').innerHTML = html;
  $('hleg').innerHTML = '<span class="lq">Cột: SL</span><span class="lt">Đường: Task</span>';
  drawTaskLine();
  $('zrows').innerHTML = d.wh.map(z => `<div class="zr"><div>${esc(z.wh)}</div><div>${esc(z.type)}</div><div class="c-n">${fmt(z.lines)}</div><div class="c-n">${fmt(z.qty)}</div></div>`).join('') || '<div class="empty">–</div>';
}

async function load(force) {
  if (loading) return; loading = true;
  try {
    const date = $('date').value || todayStr();
    const hub = await loadHub(force);
    last = summarize(hub, date); render(last);
    const r = hub.days.filter(x => x.length === 10 && x >= '2026-12-01');
    st = { kind: 'ok', time: new Date().toLocaleTimeString('vi-VN', { hour12: false }), auto: date === todayStr(), range: r.length ? r[0].split('-').reverse().join('/') + ' → ' + r[r.length - 1].split('-').reverse().join('/') : '' };
  } catch (e) { st = { kind: 'err', msg: e && e.name === 'AbortError' ? 'quá thời gian chờ' : String((e && e.message) || e) }; }
  finally { loading = false; setStatus(); }
}

function downloadXlsx() {
  if (typeof XLSX === 'undefined') { alert('Chưa tải được thư viện Excel (cần Internet để tải xlsx.full.min.js)'); return; }
  if (!last) return;
  const d = last, wb = XLSX.utils.book_new();
  const add = (name, rows, w) => { const ws = XLSX.utils.aoa_to_sheet(rows); ws['!cols'] = w.map(x => ({ wch: x })); XLSX.utils.book_append_sheet(wb, ws, name); };
  add('Nhân viên', [['#', 'Mã quét', 'Tên', 'Vị trí', 'Task', 'SL', 'SL/giờ', 'Task/giờ', 'Bắt đầu', 'Kết thúc']].concat(
    d.people.slice().sort((a, b) => b.qty - a.qty).map((p, i) => [i + 1, p.id, p.name, p.pos, p.lines, p.qty, p.qtyPerHour, tph(p), p.first.slice(11), p.last.slice(11)])), [4, 14, 24, 16, 8, 9, 9, 9, 10, 10]);
  add('Theo giờ', [['Giờ', 'Task', 'SL']].concat(d.hourly.map(h => [h.h + 'h', h.lines, h.qty])), [8, 10, 10]);
  add('Theo kho', [['Kho', 'Loại', 'Task', 'SL']].concat(d.wh.map(z => [z.wh, z.type, z.lines, z.qty])), [10, 24, 10, 10]);
  add('Chi tiết', [['Ngày', 'Giờ quét', 'Kho', 'Mã quét', 'Tên', 'Mã hàng', 'PO / Inb No.', 'SL']].concat(d.rows.slice().sort((a, b) => a.t < b.t ? -1 : 1).map(x => [x.date, x.t.slice(11), x.wh, x.id, x.name, x.item, x.po, x.qty])), [11, 10, 10, 14, 24, 16, 20, 8]);
  XLSX.writeFile(wb, 'InboundProductivity_' + d.date + '.xlsx');
}

$('date').value = todayStr(); $('date').max = todayStr();
$('date').addEventListener('change', () => load());
$('btnToday').addEventListener('click', () => { $('date').value = todayStr(); load(true); });
$('btnXlsx').addEventListener('click', downloadXlsx);
$('fPos').addEventListener('change', e => { flt.pos = e.target.value; saveFlt(); });
$('fSort').addEventListener('change', e => { flt.sort = e.target.value; flt.dir = e.target.value === 'name' ? 1 : -1; saveFlt(); });
$('fDir').addEventListener('click', () => { flt.dir = -flt.dir; saveFlt(); });
window.addEventListener('resize', () => { if (last && !$('pr').hidden) drawTaskLine(); });

// Chỉ tải dữ liệu khi mở tab Năng suất lần đầu (dữ liệu vài MB); mỗi lần mở lại thì vẽ lại đường task vì lúc ẩn không đo được kích thước.
let started = false;
window.ikActivate = () => {
  if (!started) { started = true; setStatus(); load(); setInterval(() => { if (!$('pr').hidden && ($('date').value || todayStr()) === todayStr()) { hubAt = 0; load(true); } }, REFRESH_MS); }
  else if (last) drawTaskLine();
};
})();
