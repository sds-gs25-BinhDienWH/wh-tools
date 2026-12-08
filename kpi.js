'use strict';
// Phân tích chuyên sâu KPI & năng suất SORTING (SAMSUNG SDS).
// Lấy TOÀN BỘ task của một ngày qua proxy Sorting (action "jobs", mỗi dòng một task) rồi tự tính trên trình duyệt:
// giờ làm thực tế, SL/giờ, nhịp độ, nghỉ giữa ca, Zone/Line, mã hàng/cửa hàng. Tên người lấy từ action "summary".
// Xu hướng 7 ngày dùng action "summary" từng ngày. Mã xem bảng lấy từ localStorage (dk_sorting) do dashboard.html lưu.
const SORT_URL = 'https://script.google.com/macros/s/AKfycbwlsdDJd7GGRSIB9PMv_lV7BAhATWSfbUTy4uvjMugrm0t9pFSJYJq3uEMHmt1q5ixAEg/exec';
const REFRESH_MS = 120000;          // hôm nay: tự phân tích lại mỗi 2 phút
const MIN_ACTIVE_H = 1;             // người làm ít hơn 1 giờ thực tế: không tính SL/giờ (tránh số ảo)

const $ = id => document.getElementById(id);
const get = k => { try { return localStorage.getItem(k) || ''; } catch (e) { return ''; } };
const put = (k, v) => { try { v ? localStorage.setItem(k, v) : localStorage.removeItem(k); } catch (e) { /* bị chặn thì hỏi lại */ } };
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = n => Number(Math.round(n) || 0).toLocaleString('en-US');
const f1 = n => (Math.round(n * 10) / 10).toLocaleString('en-US');
const pad = n => String(n).padStart(2, '0');
const ymd = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
const hhmm = t => { const d = new Date(t); return pad(d.getHours()) + ':' + pad(d.getMinutes()); };
const median = a => { if (!a.length) return 0; const s = a.slice().sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const pctile = (a, p) => { if (!a.length) return 0; const s = a.slice().sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(s.length * p))]; };
const sum = a => a.reduce((x, y) => x + y, 0);

// key nhập sẵn bằng #key=... (cất vào máy rồi xoá khỏi thanh địa chỉ)
const hp = new URLSearchParams(location.hash.replace(/^#/, ''));
if (hp.get('key')) put('dk_sorting', hp.get('key'));
if (location.hash) history.replaceState(null, '', location.pathname + location.search);

async function post(body) {
  const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 120000);
  try {
    const r = await fetch(SORT_URL, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(body), signal: ctl.signal });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const d = await r.json();
    if (d && d.__error) throw new Error(d.__error);
    return d;
  } finally { clearTimeout(t); }
}

let loading = false, A = null, sortKey = 'qty', sortDir = -1;

async function load() {
  if (loading) return;
  const key = get('dk_sorting');
  if (!key) { $('keys').hidden = false; $('main').hidden = true; return; }
  $('keys').hidden = true; loading = true; $('btnReload').disabled = true;
  const day = $('date').value || ymd(new Date());
  showMsg('Loading data for ' + day + ' from the warehouse server (about 10 s)…');
  try {
    const [jobs, sum_] = await Promise.all([
      post({ action: 'jobs', key, date: day, to: day }),
      post({ action: 'summary', key, date: day, to: day }).catch(() => null),
    ]);
    const names = {};
    if (sum_ && sum_.people) sum_.people.forEach(p => { names[p.id] = p; });
    A = analyze(jobs.rows || [], names, 600);
    A.day = day;
    if (!A.tasks.length) { showMsg('No sorting data for ' + day + '.'); $('main').hidden = true; }
    else { showMsg(''); $('main').hidden = false; render(); }
    $('live').textContent = 'Updated ' + new Date().toLocaleTimeString('en-GB', { hour12: false });
  } catch (e) {
    showMsg('Could not load data: ' + (e.message || e));
  } finally { loading = false; $('btnReload').disabled = false; }
}
function showMsg(t) { const m = $('msg'); m.hidden = !t; m.textContent = t; }

// ---------------- Tính toán ----------------
function analyze(rows, names, gapSec) {
  const tasks = rows.map(r => ({ z: r.z, l: r.l, st: r.st, it: r.it, nm: r.nm, q: Number(r.q) || 0, w: r.w, sc: Date.parse(r.sc), cf: Date.parse(r.cf) }))
    .filter(t => isFinite(t.sc) && isFinite(t.cf)).map(t => { t.pace = null; t.h = new Date(t.cf).getHours(); return t; });
  const by = {};
  tasks.forEach(t => { (by[t.w] = by[t.w] || []).push(t); });
  const people = [], breaks = [];
  Object.keys(by).forEach(w => {
    const ts = by[w].sort((a, b) => a.cf - b.cf);
    let active = 0, prev = null, starts = 0; const paces = [];
    ts.forEach(t => {
      if (prev === null) starts++;
      else {
        const gap = (t.cf - prev) / 1000;
        if (gap <= gapSec) { active += gap; paces.push(gap); t.pace = gap; }
        else { starts++; const mid = new Date(prev + (t.cf - prev) / 2).getHours() + new Date(prev + (t.cf - prev) / 2).getMinutes() / 60;
          breaks.push({ w, from: prev, to: t.cf, len: gap, lunch: mid >= 11 && mid <= 13.5 && gap <= 5400 }); }
      }
      prev = t.cf;
    });
    active += starts * median(paces);   // task đầu ca / sau nghỉ: tính bằng nhịp trung vị của chính người đó
    const first = ts[0].sc, last = ts[ts.length - 1].cf, span = (last - first) / 1000, qty = sum(ts.map(t => t.q));
    const idle = Math.max(0, span - active), activeH = active / 3600;
    people.push({ w, name: (names[w] && names[w].name) || w, full: (names[w] && names[w].full) || w, pos: (names[w] && names[w].pos) || '', tasks: ts.length, qty, active, activeH, span, idle, first, last,
      qph: activeH >= MIN_ACTIVE_H ? qty / activeH : null, tph: activeH >= MIN_ACTIVE_H ? ts.length / activeH : null,
      pace: median(paces), brk: sum(breaks.filter(b => b.w === w).map(b => b.len)) / 60,
      brkOther: sum(breaks.filter(b => b.w === w && !b.lunch).map(b => b.len)) / 60, byHour: {} });
    ts.forEach(t => { people[people.length - 1].byHour[t.h] = (people[people.length - 1].byHour[t.h] || 0) + 1; });
  });
  const med = median(people.filter(p => p.qph != null).map(p => p.qph));
  people.forEach(p => { p.index = p.qph != null && med ? p.qph / med * 100 : null; });

  const hours = {};
  tasks.forEach(t => { const h = hours[t.h] || (hours[t.h] = { h: t.h, tasks: 0, qty: 0, ppl: new Set(), cyc: [] }); h.tasks++; h.qty += t.q; h.ppl.add(t.w); if (t.pace != null) h.cyc.push(t.pace); });
  const lines = {};
  tasks.forEach(t => { const k = t.l || '?', l = lines[k] || (lines[k] = { l: k, z: t.z, tasks: 0, qty: 0, ppl: new Set(), cyc: [] }); l.tasks++; l.qty += t.q; l.ppl.add(t.w); if (t.pace != null) l.cyc.push(t.pace); });
  const group = key => { const g = {}; tasks.forEach(t => { const x = g[t[key]] || (g[t[key]] = { id: t[key], nm: t.nm, tasks: 0, qty: 0 }); x.tasks++; x.qty += t.q; }); return Object.values(g).sort((a, b) => b.qty - a.qty); };
  const totalQty = sum(tasks.map(t => t.q)), activeH = sum(people.map(p => p.activeH));
  const cycAll = tasks.filter(t => t.pace != null).map(t => t.pace);
  return { tasks, people, breaks, hours: Object.values(hours).sort((a, b) => a.h - b.h), lines: Object.values(lines), items: group('it'), stores: group('st'), gapSec,
    totalQty, totalTasks: tasks.length, activeH, teamQph: activeH ? totalQty / activeH : 0, teamTph: activeH ? tasks.length / activeH : 0,
    paceMed: median(cycAll), paceP90: pctile(cycAll, 0.9), medQph: med,
    first: Math.min(...tasks.map(t => t.sc)), last: Math.max(...tasks.map(t => t.cf)) };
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
  XLSX.writeFile(wb, 'SortingKPI_' + id + '_' + (A ? A.day : ymd(new Date())) + '.xlsx');
}

// ---------------- Hiển thị ----------------
let heatMetric = 'tasks', heatZone = '';
const bar = pct => '<div style="width:' + Math.max(1, Math.min(100, pct)).toFixed(0) + '%"></div>';
function render() {
  renderHeat(); renderHourly(); renderLines();
}

function renderHeat() {
  const a = A, hs = a.hours.map(h => h.h), by = {};
  a.tasks.forEach(t => {
    if (heatZone && t.z !== heatZone) return;
    const p = by[t.w] || (by[t.w] = { w: t.w, byH: {}, tot: 0 }), v = heatMetric === 'tasks' ? 1 : t.q;
    p.byH[t.h] = (p.byH[t.h] || 0) + v; p.tot += v;
  });
  const names = {}; a.people.forEach(p => { names[p.w] = p; });
  const rows = Object.values(by).map(p => ({ ...p, name: (names[p.w] || {}).name || p.w, full: (names[p.w] || {}).full || p.w, pos: (names[p.w] || {}).pos || '', first: Math.min(...Object.keys(p.byH).map(Number)), last: Math.max(...Object.keys(p.byH).map(Number)) }));
  const max = Math.max(1, ...rows.flatMap(p => Object.values(p.byH))), unit = heatMetric === 'tasks' ? 'tasks' : 'qty';
  const total = { tot: sum(rows.map(r => r.tot)) }; hs.forEach(h => { total['h' + h] = sum(rows.map(r => r.byH[h] || 0)); });
  const cols = [{ k: 'name', label: 'Employee', v: r => r.name.toLowerCase(), f: r => '<span title="' + esc(r.full) + '">' + esc(r.name) + '</span>', x: r => r.name },
    { k: 'pos', label: 'Position', v: r => (r.pos || '').toLowerCase(), f: r => esc(r.pos), x: r => r.pos }]
    .concat(hs.map(h => ({ k: 'h' + h, label: h + 'h', v: r => r.byH[h] || 0, f: r => { const n = r.byH[h] || 0; return n ? String(fmt(n)) : ''; }, cls: () => 'hc',
      style: r => { const n = r.byH[h] || 0; return n ? 'background:rgba(31,95,216,' + (0.12 + 0.88 * n / max).toFixed(2) + ');color:' + (n / max > 0.5 ? '#fff' : '#111827') : ''; } })))
    .concat([{ k: 'tot', label: 'Total', v: r => r.tot, cls: () => 'tc' }, { k: 'first', label: 'First hour', v: r => r.first, f: r => r.first + 'h' }, { k: 'last', label: 'Last hour', v: r => r.last, f: r => r.last + 'h' }]);
  regTable('heat', { title: 'Heatmap ' + unit + ' by hour', sort: { k: 'tot', dir: -1 }, rows, cols, total: Object.assign(total, {}) });
  const tot = a.hours.map(h => ({ h: h.h, n: total['h' + h.h] })); const peak = tot.reduce((x, y) => y.n > x.n ? y : x);
  $('heatInfo').textContent = rows.length + ' people · ' + fmt(total.tot) + ' ' + unit + ' · peak hour ' + peak.h + 'h (' + fmt(peak.n) + ' ' + unit + ')' + (heatZone ? ' · Zone ' + heatZone : '');
}
document.addEventListener('change', e => {
  if (e.target.id === 'heatMetric') { heatMetric = e.target.value; if (A) renderHeat(); }
  if (e.target.id === 'heatZone') { heatZone = e.target.value; if (A) renderHeat(); }
});

function renderHourly() {
  const a = A, maxQ = Math.max(1, ...a.hours.map(h => h.qty));
  regTable('hourly', { title: 'By hour', sort: { k: 'h', dir: 1 }, rows: a.hours, cols: [
    { k: 'h', label: 'Hour', v: h => h.h, f: h => h.h + 'h' }, { k: 'tasks', label: 'Task', v: h => h.tasks }, { k: 'qty', label: 'Qty', v: h => h.qty },
    { k: 'ppl', label: 'People', v: h => h.ppl.size }, { k: 'qpp', label: 'Qty / person', v: h => h.qty / h.ppl.size },
    { k: 'spt', label: 'Qty / task', v: h => h.qty / h.tasks, f: h => f1(h.qty / h.tasks) },
    { k: 'bar', label: '', v: h => h.qty, f: h => bar(h.qty * 100 / maxQ), cls: () => 'bar', x: () => null },
  ] });
}

function renderLines() {
  const a = A;
  regTable('lines', { title: 'Zone-Line', sort: { k: 'l', dir: 1 }, rows: a.lines, cols: [
    { k: 'l', label: 'Line', v: l => l.l, f: l => esc(l.l) }, { k: 'tasks', label: 'Task', v: l => l.tasks }, { k: 'qty', label: 'Qty', v: l => l.qty },
    { k: 'ppl', label: 'People', v: l => l.ppl.size }, { k: 'spt', label: 'Qty / task', v: l => l.qty / l.tasks, f: l => f1(l.qty / l.tasks) },
  ] });
}

// ---------------- Chuyển trang ----------------
$('tabBoard').addEventListener('click', e => { e.preventDefault(); const k = get('dk_sorting'); location.href = 'sorting.html' + (k ? '#key=' + encodeURIComponent(k) : ''); });

// ---------------- Khởi động ----------------
$('date').value = ymd(new Date());
$('date').addEventListener('change', load);
$('btnToday').addEventListener('click', () => { $('date').value = ymd(new Date()); load(); });
$('btnReload').addEventListener('click', load);
$('keyForm').addEventListener('submit', e => { e.preventDefault(); const s = $('kSort').value.trim(); if (!s) return; put('dk_sorting', s); load(); });
setInterval(() => { if (!document.hidden && $('date').value === ymd(new Date())) load(); }, REFRESH_MS);
load();
