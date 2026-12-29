'use strict';
// BÁO CÁO NĂNG SUẤT THEO NGƯỜI: gộp 3 nguồn (Inbound, Sorting, Mover) thành một lưới người × giờ.
// Màu ô = loại việc, số trong ô = SL hoàn thành trong giờ đó. Một người làm nhiều việc thì mọi việc nằm cùng một dòng.
//  - Inbound: DATA HUB (Google Sheet công khai), qua inbound-data.js.
//  - Sorting: proxy Apps Script của Sorting, action "jobs" + "summary", mã xem lưu ở localStorage (dk_sorting) do dashboard.html cất.
//  - Mover:   proxy Apps Script điều hàng, action "moverDay" (mới, phải Deploy lại proxy/Code.gs), mã xem ở dk_mover.
// Ca làm tạm suy ra từ giờ quét đầu và cuối (chưa dùng lịch SHIFT). Người ở các nguồn ghép theo tên không dấu, ghép tay được ở cuối trang.
const SORT_URL = 'https://script.google.com/macros/s/AKfycbwlsdDJd7GGRSIB9PMv_lV7BAhATWSfbUTy4uvjMugrm0t9pFSJYJq3uEMHmt1q5ixAEg/exec';
const MOVER_URL = 'https://script.google.com/macros/s/AKfycbyV5otbjq-5N00CMUl-7mbyC36Ztqf87C8IIzaIOiRjqwV_HGsKF7akzkFIjBcBO-VZNQ/exec';
const REFRESH_MS = 300000;
const SRC = { I: 'Inbound', S: 'Sorting', M: 'Mover' };

const $ = id => document.getElementById(id);
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = n => Number(Math.round(n) || 0).toLocaleString('vi-VN');
const pad = n => String(n).padStart(2, '0');
const ymd = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
const get = k => { try { return localStorage.getItem(k) || ''; } catch (e) { return ''; } };
const put = (k, v) => { try { localStorage.setItem(k, v); } catch (e) { /* bỏ qua */ } };
const { loadHub, strip } = window.IBD;

// khoá có thể nhập sẵn bằng #key=<Sorting>&mkey=<Mover> (giống dashboard.html), rồi xoá khỏi thanh địa chỉ
const hp = new URLSearchParams(location.hash.replace(/^#/, ''));
if (hp.get('key')) put('dk_sorting', hp.get('key'));
if (hp.get('mkey')) put('dk_mover', hp.get('mkey'));
if (location.hash) history.replaceState(null, '', location.pathname + location.search);

let alias = {}; try { alias = JSON.parse(get('pp_alias') || '{}') || {}; } catch (e) { alias = {}; }
const canon = n => { let k = strip(n); for (let i = 0; i < 5 && alias[k]; i++) k = alias[k]; return k; };

async function post(url, body) {
  const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 120000);
  try {
    const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(body), signal: ctl.signal });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const d = await r.json(); if (d && d.__error) throw new Error(d.__error);
    return d;
  } finally { clearTimeout(t); }
}

// Mỗi nguồn trả về danh sách {src, name, id, pos, t (ms), qty}
async function loadInbound(day, force) {
  const hub = await loadHub(force);
  return hub.tasks.filter(x => x.date === day && x.t).map(x => ({ src: 'I', name: x.name || x.id, id: x.id, pos: x.pos, t: Date.parse(x.t.replace(' ', 'T')), qty: x.qty }));
}
async function loadSorting(day) {
  const key = get('dk_sorting'); if (!key) throw new Error('chưa có mã Sorting (mở thẻ Productivity ở trang chủ một lần để lưu mã)');
  const [jobs, sm] = await Promise.all([post(SORT_URL, { action: 'jobs', key, date: day, to: day }), post(SORT_URL, { action: 'summary', key, date: day, to: day }).catch(() => null)]);
  const nm = {}; if (sm && sm.people) sm.people.forEach(p => { nm[p.id] = p; });
  return (jobs.rows || []).map(r => { const p = nm[r.w] || {}; return { src: 'S', name: p.full || p.name || r.w, id: r.w, pos: p.pos || '', t: Date.parse(r.cf), qty: Number(r.q) || 0 }; }).filter(x => isFinite(x.t));
}
async function loadMover(day) {
  const key = get('dk_mover'); if (!key) throw new Error('chưa có mã Mover (mở thẻ Progress ở trang chủ một lần để lưu mã)');
  const d = await post(MOVER_URL, { action: 'moverDay', key, date: day });
  return (d.rows || []).map(r => ({ src: 'M', name: r.name || r.id, id: r.id, pos: 'Mover', t: Date.parse(r.end.replace(' ', 'T')), qty: Number(r.qty) || 0 })).filter(x => isFinite(x.t));
}

let loading = false, D = null;       // D = { day, recs, status, people, hmin, hmax }
const flt = { pos: '', sort: 'name' };
function showMsg(t) { const m = $('msg'); m.hidden = !t; m.textContent = t; }

async function load(force) {
  if (loading) return; loading = true; $('btnReload').disabled = true;
  const day = $('date').value || ymd(new Date());
  showMsg('Đang tải dữ liệu ngày ' + day + ' từ 3 nguồn…');
  const jobs = { I: () => loadInbound(day, force), S: () => loadSorting(day), M: () => loadMover(day) };
  const status = {}, recs = [];
  await Promise.all(Object.keys(jobs).map(async k => {
    try { const r = await jobs[k](); status[k] = { ok: true, n: r.length }; recs.push(...r); }
    catch (e) { status[k] = { ok: false, msg: e && e.name === 'AbortError' ? 'quá thời gian chờ' : String((e && e.message) || e) }; }
  }));
  D = { day, recs, status }; build(); render();
  const bad = Object.keys(status).filter(k => !status[k].ok);
  showMsg(bad.length ? bad.map(k => SRC[k] + ': ' + status[k].msg).join(' · ') : '');
  $('live').textContent = 'Cập nhật ' + new Date().toLocaleTimeString('vi-VN', { hour12: false });
  loading = false; $('btnReload').disabled = false;
}

// Gộp người: khoá = tên không dấu (qua bảng ghép tay), mỗi người có theo giờ × nguồn
function build() {
  const P = {};
  D.recs.forEach(r => {
    const k = canon(r.name), p = P[k] || (P[k] = { k, name: '', names: {}, pos: new Set(), cell: {}, tot: { I: 0, S: 0, M: 0 }, first: Infinity, last: -Infinity, srcs: new Set() });
    const h = new Date(r.t).getHours(), c = (p.cell[h] || (p.cell[h] = {})); const x = c[r.src] || (c[r.src] = { qty: 0, n: 0 });
    x.qty += r.qty; x.n++; p.tot[r.src] += r.qty; p.srcs.add(r.src); p.names[r.name] = (p.names[r.name] || 0) + 1;
    if (r.pos) p.pos.add(r.pos); if (r.t < p.first) p.first = r.t; if (r.t > p.last) p.last = r.t;
  });
  Object.values(P).forEach(p => { p.name = Object.keys(p.names).sort((a, b) => b.length - a.length)[0]; p.total = p.tot.I + p.tot.S + p.tot.M; });   // ưu tiên tên dài (đầy đủ)
  D.people = Object.values(P);
  const hs = D.recs.map(r => new Date(r.t).getHours());
  D.hmin = Math.min(6, ...(hs.length ? hs : [6])); D.hmax = Math.max(20, ...(hs.length ? hs : [20]));
}

function render() {
  $('chips').innerHTML = Object.keys(SRC).map(k => { const s = D.status[k]; return '<span class="chip ' + (s.ok ? 'ok' : 'err') + '" title="' + esc(s.ok ? s.n + ' dòng' : s.msg) + '">' + SRC[k] + (s.ok ? ' · ' + fmt(s.n) : ' · lỗi') + '</span>'; }).join('');
  $('legend').innerHTML = '<span><i class="i-I"></i>Inbound</span><span><i class="i-S"></i>Sorting</span><span><i class="i-M"></i>Mover</span><span><i class="i-off"></i>Ngoài ca</span><span><i class="i-brk"></i>Giờ nghỉ</span><span><i class="i-idle"></i>Trong ca, không có sản lượng</span>';
  const poss = [...new Set(D.people.flatMap(p => [...p.pos]))].sort();
  if (flt.pos && !poss.includes(flt.pos)) flt.pos = '';
  $('fPos').innerHTML = '<option value="">Tất cả</option>' + poss.map(x => '<option' + (x === flt.pos ? ' selected' : '') + '>' + esc(x) + '</option>').join('');
  $('fSort').value = flt.sort;
  const ppl = D.people.filter(p => !flt.pos || p.pos.has(flt.pos));
  ppl.sort((a, b) => flt.sort === 'tot' ? b.total - a.total : flt.sort === 'first' ? a.first - b.first : a.name.localeCompare(b.name, 'vi'));
  if (!ppl.length) { $('grid').innerHTML = ''; $('alias').hidden = true; if (!$('msg').textContent) showMsg('Không có dữ liệu cho ngày ' + D.day); return; }
  const hrs = []; for (let h = D.hmin; h <= D.hmax; h++) hrs.push(h);
  let html = '<tr><th>Tên</th><th>Vị trí</th>' + hrs.map(h => '<th>' + h + ':00</th>').join('') + '<th>Tổng SL</th></tr>';
  ppl.forEach(p => {
    const fh = new Date(p.first).getHours(), lh = new Date(p.last).getHours(), fm = new Date(p.first).getMinutes(), lm = new Date(p.last).getMinutes();
    html += '<tr><td class="nm" title="' + esc(Object.keys(p.names).join(' / ')) + '">' + esc(p.name) + '</td><td class="ps">' + esc([...p.pos].join(', ')) + '</td>';
    hrs.forEach(h => {
      const c = p.cell[h];
      if (h < fh || h > lh) { html += '<td class="off"></td>'; return; }
      if (!c) { html += '<td class="' + (h === 12 ? 'brk' : 'idle') + '"></td>'; return; }
      const segs = ['I', 'S', 'M'].filter(s => c[s]).map(s => '<b class="' + s + '" title="' + SRC[s] + ': ' + fmt(c[s].qty) + ' SL, ' + c[s].n + ' dòng">' + fmt(c[s].qty) + '</b>').join('');
      html += '<td><div class="cell">' + (h === fh && fm >= 15 ? '<u>&gt;</u>' : '') + segs + (h === lh && lm <= 45 ? '<u>&lt;</u>' : '') + '</div></td>';
    });
    html += '<td class="sum">' + fmt(p.total) + ['I', 'S', 'M'].filter(s => p.tot[s]).map(s => '<span class="t ' + s + '" title="' + SRC[s] + '">' + fmt(p.tot[s]) + '</span>').join('') + '</td></tr>';
  });
  $('grid').innerHTML = html;
  renderAlias();
}

// Người chỉ có ở một nguồn: cho chọn gộp vào một người ở nguồn khác (cùng người, tên viết khác)
function renderAlias() {
  const single = D.people.filter(p => p.srcs.size === 1);
  const box = $('aliasList'); $('alias').hidden = !single.length && !Object.keys(alias).length;
  box.innerHTML = single.map(p => {
    const s = [...p.srcs][0], opts = D.people.filter(q => q !== p && !q.srcs.has(s));
    return '<div><span class="src ' + s + '">' + SRC[s] + '</span><b>' + esc(p.name) + '</b> → gộp vào <select data-k="' + esc(p.k) + '"><option value="">(giữ riêng)</option>' +
      opts.map(q => '<option value="' + esc(q.k) + '">' + esc(q.name) + ' (' + [...q.srcs].map(x => SRC[x]).join(' + ') + ')</option>').join('') + '</select></div>';
  }).join('') + (Object.keys(alias).length ? '<div><button type="button" id="aliasClear">Xoá toàn bộ ghép tay</button></div>' : '');
}
$('aliasList').addEventListener('change', e => {
  const sel = e.target.closest('select'); if (!sel || !sel.value) return;
  alias[sel.dataset.k] = sel.value; put('pp_alias', JSON.stringify(alias)); build(); render();
});
$('aliasList').addEventListener('click', e => { if (e.target.id === 'aliasClear') { alias = {}; put('pp_alias', '{}'); build(); render(); } });

function downloadXlsx() {
  if (typeof XLSX === 'undefined') { alert('Chưa tải được thư viện Excel (cần Internet để tải xlsx.full.min.js)'); return; }
  if (!D || !D.people.length) return;
  const hrs = []; for (let h = D.hmin; h <= D.hmax; h++) hrs.push(h);
  const ppl = D.people.slice().sort((a, b) => a.name.localeCompare(b.name, 'vi'));
  const wb = XLSX.utils.book_new();
  const add = (n, rows, w) => { const ws = XLSX.utils.aoa_to_sheet(rows); ws['!cols'] = w.map(x => ({ wch: x })); XLSX.utils.book_append_sheet(wb, ws, n); };
  add('Theo người', [['Tên', 'Vị trí'].concat(hrs.map(h => h + ':00'), ['Inbound', 'Sorting', 'Mover', 'Tổng SL'])].concat(ppl.map(p =>
    [p.name, [...p.pos].join(', ')].concat(hrs.map(h => { const c = p.cell[h]; return c ? ['I', 'S', 'M'].reduce((s, k) => s + (c[k] ? c[k].qty : 0), 0) : ''; }), [p.tot.I, p.tot.S, p.tot.M, p.total]))), [24, 18].concat(hrs.map(() => 8), [10, 10, 10, 10]));
  const det = [['Tên', 'Giờ', 'Việc', 'SL', 'Số dòng']];
  ppl.forEach(p => hrs.forEach(h => ['I', 'S', 'M'].forEach(s => { const c = p.cell[h] && p.cell[h][s]; if (c) det.push([p.name, h + ':00', SRC[s], c.qty, c.n]); })));
  add('Chi tiết', det, [24, 8, 10, 10, 10]);
  XLSX.writeFile(wb, 'NangSuatTheoNguoi_' + D.day + '.xlsx');
}

$('date').value = ymd(new Date()); $('date').max = ymd(new Date());
$('date').addEventListener('change', () => load());
$('btnToday').addEventListener('click', () => { $('date').value = ymd(new Date()); load(true); });
$('btnReload').addEventListener('click', () => load(true));
$('btnXlsx').addEventListener('click', downloadXlsx);
$('fPos').addEventListener('change', e => { flt.pos = e.target.value; if (D) render(); });
$('fSort').addEventListener('change', e => { flt.sort = e.target.value; if (D) render(); });
setInterval(() => { if (!document.hidden && $('date').value === ymd(new Date())) load(true); }, REFRESH_MS);
load();
