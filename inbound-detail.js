'use strict';
// Trang CHI TIẾT Inbound: heatmap task (hoặc SL) theo người × giờ, bảng theo giờ, bảng theo kho. Mỗi thẻ có sắp xếp + Tải Excel.
// Cùng kiểu trang Detail của Sorting. Dữ liệu: DATA HUB qua inbound-data.js, xem lại được theo ngày.
const REFRESH_MS = 300000;
const { loadHub } = window.IBD;

const $ = id => document.getElementById(id);
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = n => Number(Math.round(n) || 0).toLocaleString('en-US');
const f1 = n => (Math.round(n * 10) / 10).toLocaleString('en-US');
const pad = n => String(n).padStart(2, '0');
const ymd = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
const sum = a => a.reduce((x, y) => x + y, 0);

let loading = false, A = null;
function showMsg(t) { const m = $('msg'); m.hidden = !t; m.textContent = t; }

async function load(force) {
  if (loading) return; loading = true; $('btnReload').disabled = true;
  const day = $('date').value || ymd(new Date());
  showMsg('Đang tải dữ liệu ngày ' + day + '…');
  try {
    const hub = await loadHub(force);
    const tasks = hub.tasks.filter(x => x.date === day && x.t);
    A = { day, tasks };
    if (!tasks.length) { showMsg('Không có dữ liệu inbound cho ngày ' + day + '.'); $('main').hidden = true; }
    else { showMsg(''); $('main').hidden = false; render(); }
    $('live').textContent = 'Cập nhật ' + new Date().toLocaleTimeString('vi-VN', { hour12: false });
  } catch (e) { showMsg('Không tải được: ' + (e.message || e)); }
  finally { loading = false; $('btnReload').disabled = false; }
}

// ---------------- Bảng dùng chung: sắp xếp + xuất Excel cho từng thẻ ----------------
// Mỗi bảng khai báo cột {k, label, v (giá trị để sắp xếp/xuất), f (HTML hiển thị, tuỳ chọn), x (giá trị xuất Excel, tuỳ chọn), num}.
// Bấm tiêu đề cột hoặc dùng ô "Sắp xếp" ở góc thẻ; nút "Excel" xuất đúng thứ tự đang xem (toàn bộ dòng, không chỉ phần đang hiện).
const TB = {};
function cmp(a, b) {
  if (a == null && b == null) return 0; if (a == null) return 1; if (b == null) return -1;
  return typeof a === 'string' || typeof b === 'string' ? String(a).localeCompare(String(b), 'vi') : a - b;
}
function sortedRows(t) {
  const c = t.cols.find(x => x.k === t.sort.k) || t.cols[0];
  return t.rows.slice().sort((x, y) => { const a = c.v(x), b = c.v(y); if (a == null || b == null) return cmp(a, b); return t.sort.dir * cmp(a, b); });
}
function regTable(id, cfg) {
  const old = TB[id];
  TB[id] = { ...cfg, sort: old && cfg.cols.some(c => c.k === old.sort.k) ? old.sort : cfg.sort, all: old ? old.all : false };
  drawTable(id);
}
function drawTable(id) {
  const t = TB[id], el = $(id); if (!t || !el) return;
  let rows = sortedRows(t); const total = rows.length;
  if (t.limit && !t.all) rows = rows.slice(0, t.limit);
  const arrow = k => k === t.sort.k ? (t.sort.dir < 0 ? ' ▼' : ' ▲') : '';
  el.dataset.tb = id;
  el.innerHTML = '<tr>' + (t.rank ? '<th>#</th>' : '') + t.cols.map(c => '<th data-k="' + c.k + '" class="' + (c.k === t.sort.k ? 'on' : '') + '">' + c.label + arrow(c.k) + '</th>').join('') + '</tr>' +
    rows.map((r, i) => '<tr class="' + (t.rowCls ? t.rowCls(r) : '') + '">' + (t.rank ? '<td>' + (i + 1) + '</td>' : '') + t.cols.map(c => '<td' + (c.cls ? ' class="' + c.cls(r) + '"' : '') + (c.style ? ' style="' + c.style(r) + '"' : '') + '>' + (c.f ? c.f(r) : (c.v(r) == null ? '–' : fmt(c.v(r)))) + '</td>').join('') + '</tr>').join('') +
    (t.total ? '<tr class="tot">' + (t.rank ? '<td></td>' : '') + t.cols.map((c, i) => '<td>' + (i === 0 ? 'Total' : (t.total[c.k] == null ? '' : fmt(t.total[c.k]))) + '</td>').join('') + '</tr>' : '');
  syncTools(id, total);
}
function syncTools(id, total) {
  const t = TB[id], box = document.querySelector('.tools[data-for="' + id + '"]'); if (!box) return;
  if (!box.firstChild) {
    box.innerHTML = '<label>Sort by <select class="srt"></select></label><button type="button" class="dir" title="Reverse sort order"></button>' +
      (t.limit ? '<button type="button" class="more"></button>' : '') + '<button type="button" class="xls">Download Excel</button>';
  }
  const sel = box.querySelector('.srt');
  if (sel.dataset.cols !== t.cols.map(c => c.k).join('|')) { sel.innerHTML = t.cols.map(c => '<option value="' + c.k + '">' + c.label.replace(/<[^>]+>/g, '') + '</option>').join(''); sel.dataset.cols = t.cols.map(c => c.k).join('|'); }
  sel.value = t.sort.k; box.querySelector('.dir').textContent = t.sort.dir < 0 ? '▼ Descending' : '▲ Ascending';
  const more = box.querySelector('.more'); if (more) { more.hidden = total <= t.limit; more.textContent = t.all ? 'Show top ' + t.limit : 'Show all (' + fmt(total) + ')'; }
}
document.addEventListener('click', e => {
  const th = e.target.closest('table[data-tb] th[data-k]');
  if (th) { const t = TB[th.closest('table').dataset.tb]; if (!t.rows.length) return; const k = th.dataset.k; t.sort = { k, dir: t.sort.k === k ? -t.sort.dir : (typeof t.cols.find(c => c.k === k).v(t.rows[0] || {}) === 'string' ? 1 : -1) }; drawTable(th.closest('table').dataset.tb); return; }
  const box = e.target.closest('.tools'); if (!box) return; const id = box.dataset.for, t = TB[id]; if (!t) return;
  if (e.target.closest('.dir')) { t.sort.dir = -t.sort.dir; drawTable(id); }
  else if (e.target.closest('.more')) { t.all = !t.all; drawTable(id); }
  else if (e.target.closest('.xls')) exportTable(id);
});
document.addEventListener('change', e => {
  const sel = e.target.closest('.tools .srt'); if (!sel) return; const id = sel.closest('.tools').dataset.for, t = TB[id];
  const first = t.rows[0], c = t.cols.find(x => x.k === sel.value); t.sort = { k: sel.value, dir: first && typeof c.v(first) === 'string' ? 1 : -1 }; drawTable(id);
});
function exportTable(id) {
  if (typeof XLSX === 'undefined') { alert('Could not load the Excel library (Internet needed for xlsx.full.min.js)'); return; }
  const t = TB[id]; if (!t) return;
  const aoa = [t.cols.map(c => c.label.replace(/<[^>]+>/g, ''))].concat(sortedRows(t).map(r => t.cols.map(c => { const v = c.x ? c.x(r) : c.v(r); return v == null ? '' : (typeof v === 'number' ? Math.round(v * 100) / 100 : v); })));
  if (t.total) aoa.push(t.cols.map((c, i) => i === 0 ? 'Total' : (t.total[c.k] == null ? '' : t.total[c.k])));
  const wb = XLSX.utils.book_new(), ws = XLSX.utils.aoa_to_sheet(aoa);
  ws['!cols'] = t.cols.map((c, i) => ({ wch: i === 0 ? 24 : 14 }));
  XLSX.utils.book_append_sheet(wb, ws, (t.title || id).slice(0, 31).replace(/[\\/?*[\]:]/g, ' '));
  XLSX.writeFile(wb, 'InboundDetail_' + id + '_' + (A ? A.day : ymd(new Date())) + '.xlsx');
}


// ---------------- Hiển thị ----------------
let heatMetric = 'tasks', heatWh = '';
const bar = pct => '<div style="width:' + Math.max(1, Math.min(100, pct)).toFixed(0) + '%"></div>';
const hourOf = t => +t.t.slice(11, 13);
function render() { renderHeat(); renderHourly(); renderWh(); }

function renderHeat() {
  const hs = [...new Set(A.tasks.map(hourOf))].sort((a, b) => a - b), by = {};
  A.tasks.forEach(t => {
    if (heatWh && t.wh !== heatWh) return;
    const p = by[t.key] || (by[t.key] = { w: t.key, name: t.name || t.id || '?', pos: t.pos || '', byH: {}, tot: 0 }), v = heatMetric === 'tasks' ? 1 : t.qty, h = hourOf(t);
    p.byH[h] = (p.byH[h] || 0) + v; p.tot += v;
  });
  const rows = Object.values(by).map(p => { const k = Object.keys(p.byH).map(Number); return { ...p, full: p.name, first: Math.min(...k), last: Math.max(...k) }; });
  const max = Math.max(1, ...rows.flatMap(p => Object.values(p.byH))), unit = heatMetric === 'tasks' ? 'tasks' : 'qty';
  const total = { tot: sum(rows.map(r => r.tot)) }; hs.forEach(h => { total['h' + h] = sum(rows.map(r => r.byH[h] || 0)); });
  const cols = [{ k: 'name', label: 'Employee', v: r => r.name.toLowerCase(), f: r => '<span title="' + esc(r.full) + '">' + esc(r.name) + '</span>', x: r => r.name },
    { k: 'pos', label: 'Position', v: r => (r.pos || '').toLowerCase(), f: r => esc(r.pos), x: r => r.pos }]
    .concat(hs.map(h => ({ k: 'h' + h, label: h + 'h', v: r => r.byH[h] || 0, f: r => { const n = r.byH[h] || 0; return n ? String(fmt(n)) : ''; }, cls: () => 'hc',
      style: r => { const n = r.byH[h] || 0; return n ? 'background:rgba(31,95,216,' + (0.12 + 0.88 * n / max).toFixed(2) + ');color:' + (n / max > 0.5 ? '#fff' : '#111827') : ''; } })))
    .concat([{ k: 'tot', label: 'Total', v: r => r.tot, cls: () => 'tc' }, { k: 'first', label: 'First hour', v: r => r.first, f: r => r.first + 'h' }, { k: 'last', label: 'Last hour', v: r => r.last, f: r => r.last + 'h' }]);
  regTable('heat', { title: 'Heatmap ' + unit + ' by hour', sort: { k: 'tot', dir: -1 }, rows, cols, total });
  const peak = hs.map(h => ({ h, n: total['h' + h] })).reduce((x, y) => y.n > x.n ? y : x, { h: 0, n: 0 });
  $('heatInfo').textContent = rows.length + ' people · ' + fmt(total.tot) + ' ' + unit + ' · peak hour ' + peak.h + 'h (' + fmt(peak.n) + ' ' + unit + ')' + (heatWh ? ' · ' + heatWh : '');
}
document.addEventListener('change', e => {
  if (e.target.id === 'heatMetric') { heatMetric = e.target.value; if (A && A.tasks.length) renderHeat(); }
  if (e.target.id === 'heatWh') { heatWh = e.target.value; if (A && A.tasks.length) renderHeat(); }
});

function renderHourly() {
  const g = {};
  A.tasks.forEach(t => { const h = hourOf(t), x = g[h] || (g[h] = { h, tasks: 0, qty: 0, ppl: new Set() }); x.tasks++; x.qty += t.qty; x.ppl.add(t.key); });
  const rows = Object.values(g).sort((a, b) => a.h - b.h), maxQ = Math.max(1, ...rows.map(h => h.qty));
  regTable('hourly', { title: 'By hour', sort: { k: 'h', dir: 1 }, rows, cols: [
    { k: 'h', label: 'Hour', v: h => h.h, f: h => h.h + 'h' }, { k: 'tasks', label: 'Task', v: h => h.tasks }, { k: 'qty', label: 'Qty', v: h => h.qty },
    { k: 'ppl', label: 'People', v: h => h.ppl.size }, { k: 'qpp', label: 'Qty / person', v: h => h.qty / h.ppl.size },
    { k: 'spt', label: 'Qty / task', v: h => h.qty / h.tasks, f: h => f1(h.qty / h.tasks) },
    { k: 'bar', label: '', v: h => h.qty, f: h => bar(h.qty * 100 / maxQ), cls: () => 'bar', x: () => null },
  ] });
}

function renderWh() {
  const g = {};
  A.tasks.forEach(t => { const k = t.wh + '|' + t.type, x = g[k] || (g[k] = { wh: t.wh, type: t.type, tasks: 0, qty: 0, ppl: new Set() }); x.tasks++; x.qty += t.qty; x.ppl.add(t.key); });
  regTable('whs', { title: 'Warehouse', sort: { k: 'qty', dir: -1 }, rows: Object.values(g), cols: [
    { k: 'wh', label: 'Warehouse', v: l => l.wh, f: l => esc(l.wh) }, { k: 'type', label: 'Type', v: l => l.type, f: l => esc(l.type) },
    { k: 'tasks', label: 'Task', v: l => l.tasks }, { k: 'qty', label: 'Qty', v: l => l.qty },
    { k: 'ppl', label: 'People', v: l => l.ppl.size }, { k: 'spt', label: 'Qty / task', v: l => l.qty / l.tasks, f: l => f1(l.qty / l.tasks) },
  ] });
}

// ---------------- Khởi động ----------------
$('date').value = ymd(new Date()); $('date').max = ymd(new Date());
$('date').addEventListener('change', () => load());
$('btnToday').addEventListener('click', () => { $('date').value = ymd(new Date()); load(true); });
$('btnReload').addEventListener('click', () => load(true));
setInterval(() => { if (!document.hidden && $('date').value === ymd(new Date())) load(true); }, REFRESH_MS);
load();
