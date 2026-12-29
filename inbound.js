'use strict';
// Bảng INBOUND. Giai đoạn 1: đọc các sheet báo cáo "[COLD-WH-SDS] - BÁO CÁO VẬN HÀNH" (Google Sheet, chia sẻ công khai).
// Ngày hiển thị là ngày đang chọn trong file nguồn (Trung tâm điều hành). Trang này chỉ đọc, không ghi gì.
// Giai đoạn 2: khi có DATA HUB thì thay hàm SOURCE.load() bên dưới bằng nguồn mới, phần vẽ giữ nguyên.

const SHEET_ID = '1cpqIJ_lIMkAskgCoQq0lS7ZnQIlP0TS0lDynnb2svUs';
const GID = { daily: 1710231645, inbound: 1851032537, booking: 18759618, quality: 433529302 };
const REFRESH_MS = 60000;
const RELOAD_MS = 6 * 3600 * 1000;
const TIMEOUT_MS = 30000;

const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// ---------- Nguồn dữ liệu (thay ở giai đoạn 2) ----------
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
  return rows.map(r => r.map(x => x.trim()));
}
async function fetchSheet(gid) {
  const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), TIMEOUT_MS);
  try {
    const res = await fetch('https://docs.google.com/spreadsheets/d/' + SHEET_ID + '/export?format=csv&gid=' + gid, { signal: ctl.signal, cache: 'no-store' });
    if (!res.ok) throw new Error('HTTP ' + res.status + ' (file nguồn có thể đã bị khoá chia sẻ)');
    const txt = await res.text();
    if (/^\s*<!doctype html|<html/i.test(txt.slice(0, 200))) throw new Error('File nguồn không còn công khai');
    return parseCsv(txt);
  } finally { clearTimeout(t); }
}
const SOURCE = {
  async load() {
    const [daily, inbound, booking, quality] = await Promise.all([GID.daily, GID.inbound, GID.booking, GID.quality].map(fetchSheet));
    return { daily, inbound, booking, quality };
  },
};

// ---------- Đọc bảng theo tiêu đề (không phụ thuộc số dòng cố định) ----------
const cellsOf = (r, c0, c1) => r.slice(c0, c1 + 1);
const blank = (r, c0, c1) => !cellsOf(r || [], c0, c1).some(x => x !== '');
const findRow = (rows, pred, from = 0) => { for (let i = from; i < rows.length; i++) if (pred(rows[i], i)) return i; return -1; };
const startsWith = (rows, text, from = 0) => findRow(rows, r => r.some(x => x.startsWith(text)), from);
// Bảng: dòng tiêu đề ở hdr, đọc các dòng dưới cho tới khi trống (hoặc gặp dòng thoả stop)
function table(rows, hdr, c0, c1, stop) {
  if (hdr < 0) return { head: [], body: [] };
  const head = cellsOf(rows[hdr], c0, c1), body = [];
  for (let i = hdr + 1; i < rows.length; i++) {
    if (blank(rows[i], c0, c1)) break;
    body.push(cellsOf(rows[i], c0, c1));
    if (stop && stop(rows[i])) break;
  }
  return { head, body };
}
const dateIn = s => (String(s).match(/\d{2}\/\d{2}\/\d{4}/) || [''])[0];

function parseAll(d) {
  const ib = d.inbound, bk = d.booking, ql = d.quality, dy = d.daily;
  const out = { date: '', at: '' };

  // Inbound / OTIF
  const kh = findRow(ib, r => r[1] === 'PO KẾ HOẠCH');
  out.otif = kh < 0 ? null : { head: cellsOf(ib[kh], 1, 6), val: cellsOf(ib[kh + 1] || [], 1, 6), note: cellsOf(ib[kh + 2] || [], 1, 6) };
  out.date = dateIn(ib[0] ? ib[0].join(' ') : '') || dateIn(dy[0] ? dy[0].join(' ') : '');
  out.kho = table(ib, startsWith(ib, '1. TỔNG HỢP') + 1, 1, 8);
  out.po = table(ib, startsWith(ib, '2. CẢNH BÁO') + 1, 1, 8);
  out.sup = table(ib, startsWith(ib, '3. SCORECARD') + 1, 1, 8);
  // Daily Inbound (plan / actual)
  const di = findRow(dy, r => r[0] === 'IB');
  out.daily = table(dy, di, 0, 7);

  // Booking
  const b0 = findRow(bk, r => r[0] === 'BOOKING');
  out.bkKpi = b0 < 0 ? null : { idx: [0, 2, 4, 5, 7, 9, 10, 12], head: [0, 2, 4, 5, 7, 9, 10, 12].map(i => bk[b0][i]), val: [0, 2, 4, 5, 7, 9, 10, 12].map(i => (bk[b0 + 1] || [])[i] || ''), note: [0, 2, 4, 5, 7, 9, 10, 12].map(i => (bk[b0 + 2] || [])[i] || '') };
  const s0 = findRow(bk, r => r[0] === 'Khung giờ');
  out.slots = table(bk, s0, 0, 10, r => r[0] === 'Tổng');
  const n0 = findRow(bk, r => r[0] === 'Khung giờ' && r[1] === 'NCC Mát');
  out.supSlots = table(bk, n0, 0, 8, r => r[0] === 'Tổng');
  const sl = startsWith(bk, 'Tổng NCC Booking');
  out.supSum = sl < 0 ? '' : bk[sl][0];
  const upd = findRow(bk, r => r.includes('Cập nhật'));
  out.at = upd < 0 ? '' : (bk[upd][bk[upd].indexOf('Cập nhật') + 2] || '');

  // Chất lượng
  const q0 = findRow(ql, r => r[1] === 'PCS NHẬN (MÁT)');
  out.qKpi = q0 < 0 ? null : { head: cellsOf(ql[q0], 1, 6), val: cellsOf(ql[q0 + 1] || [], 1, 6), note: cellsOf(ql[q0 + 2] || [], 1, 6) };
  out.pareto = table(ql, startsWith(ql, '1. PHÂN TÍCH') + 1, 1, 8);
  out.qSup = table(ql, startsWith(ql, '2. TOP 10') + 1, 1, 8);
  const lg = startsWith(ql, '3. NHẬT KÝ');
  out.logTitle = lg < 0 ? '' : ql[lg][1];
  out.log = table(ql, lg + 1, 1, 10);
  return out;
}

// ---------- Vẽ ----------
const isNum = s => /^[-+]?[\d.,]+\s*(%|')?$/.test(s) || s === '—';
const pct = s => { const m = String(s).replace('%', '').replace(',', '.'); return parseFloat(m); };
function cellHtml(v, head) {
  const t = String(v);
  if (/trạng thái|^loại$|đánh giá/i.test(head)) {
    const u = t.toUpperCase();
    const cls = /SHORT|NO-?SHOW|HƯ|CAO/.test(u) ? 'bad' : /FULL|^OK|THẤP|TỐT/.test(u) ? 'ok' : /PEND|TRUNG|DƯ/.test(u) ? 'warn' : '';
    return '<span class="chip ' + cls + '">' + esc(t) + '</span>';
  }
  if (/^(thiếu|gap)/i.test(head) && t && t !== '0') return '<span class="neg">' + esc(t) + '</span>';
  if (/^-\d/.test(t) && /%/.test(t)) return '<span class="neg">' + esc(t) + '</span>';
  return esc(t);
}
function tableHtml(t, opts) {
  opts = opts || {};
  if (!t || !t.body.length) return '<div class="wrap"><div class="empty">Chưa có dữ liệu</div></div>';
  const th = t.head.map(h => '<th' + (opts.left && opts.left.includes(h) ? '' : '') + '>' + esc(h) + '</th>').join('');
  const tb = t.body.map(r => {
    const tot = /^(tổng|total)$/i.test(r[opts.totCol || 0]);
    return '<tr' + (tot ? ' class="tot"' : '') + '>' + r.map((v, i) => '<td' + (isNum(v) && i > 0 ? ' class="r"' : '') + '>' + cellHtml(v, t.head[i] || '') + '</td>').join('') + '</tr>';
  }).join('');
  return '<div class="wrap"><table><thead><tr>' + th + '</tr></thead><tbody>' + tb + '</tbody></table></div>';
}
function kpiHtml(k, target) {   // target: { chỉ số ô: ngưỡng % }, dưới ngưỡng thì đỏ
  if (!k) return '';
  return '<div class="kpis">' + k.head.map((h, i) => {
    const v = k.val[i] || '–', p = pct(v);
    const cls = target && target[i] != null ? (p < target[i] ? 'red' : 'green') : '';
    return '<div class="kpi"><div class="l">' + esc(h) + '</div><div class="v ' + cls + '">' + esc(v) + '</div><div class="n">' + esc(k.note[i] || '') + '</div></div>';
  }).join('') + '</div>';
}
const sect = (title, html) => '<h2>' + esc(title) + '</h2>' + html;

function renderIb(d) {
  $('ib').innerHTML =
    kpiHtml(d.otif, { 3: 95, 4: 95 }) +
    sect('1. TỔNG HỢP NHẬP HÀNG THEO KHO', tableHtml(d.kho)) +
    sect('2. KẾ HOẠCH / THỰC TẾ (DAILY INBOUND)', tableHtml(d.daily)) +
    sect('3. CẢNH BÁO PO GIAO THIẾU / KHÔNG GIAO', tableHtml(d.po)) +
    sect('4. SCORECARD NHÀ CUNG CẤP (TOP 15 THEO KẾ HOẠCH)', tableHtml(d.sup));
}
const COL = { 'Đúng giờ': '#16a34a', 'Sớm': '#2563eb', 'Trễ': '#dc2626', 'Chưa CI': '#9ca3af' };
function renderBk(d) {
  let slots = '<div class="wrap"><div class="empty">Chưa có dữ liệu</div></div>';
  if (d.slots.body.length) {
    const body = d.slots.body.filter(r => r[0] !== 'Tổng'), tot = d.slots.body.find(r => r[0] === 'Tổng');
    const n = x => parseInt(String(x).replace(/\D/g, ''), 10) || 0;
    const rows = body.map(r => {
      const [ok, early, late, none] = [r[5], r[6], r[7], r[8]].map(n), sum = (ok + early + late + none) || 1;
      const bar = '<div class="stack" title="Đúng giờ ' + ok + ' · Sớm ' + early + ' · Trễ ' + late + ' · Chưa CI ' + none + '">' +
        [[ok, COL['Đúng giờ']], [early, COL['Sớm']], [late, COL['Trễ']], [none, COL['Chưa CI']]].map(x => '<i style="width:' + (x[0] / sum * 100) + '%;background:' + x[1] + '"></i>').join('') + '</div>';
      return '<tr><td>' + esc(r[0]) + '</td>' + [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(i => '<td class="r">' + esc(r[i]) + '</td>').join('') + '<td>' + bar + '</td></tr>';
    }).join('');
    const totRow = tot ? '<tr class="tot"><td>Tổng</td>' + [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(i => '<td class="r">' + esc(tot[i]) + '</td>').join('') + '<td></td></tr>' : '';
    slots = '<div class="wrap"><table><thead><tr>' + d.slots.head.slice(0, 11).map(h => '<th>' + esc(h) + '</th>').join('') + '<th>Cơ cấu</th></tr></thead><tbody>' + rows + totRow + '</tbody></table></div>' +
      '<div class="leg">' + Object.keys(COL).map(k => '<span><b style="background:' + COL[k] + '"></b>' + k + '</span>').join('') + '</div>';
  }
  $('bk').innerHTML =
    kpiHtml(d.bkKpi, { 7: 90 }) +
    sect('1. THEO KHUNG GIỜ BOOKING', slots) +
    sect('2. SỐ NCC BOOKING VÀ TỈ TRỌNG SLOT', (d.supSum ? '<p class="note">' + esc(d.supSum) + '</p>' : '') + tableHtml(d.supSlots));
}
function renderQl(d) {
  $('ql').innerHTML =
    kpiHtml(d.qKpi) +
    sect('1. PHÂN TÍCH PARETO NGUYÊN NHÂN', tableHtml(d.pareto, { totCol: 0 })) +
    sect('2. TOP 10 NHÀ CUNG CẤP PHÁT SINH HÀNG HƯ', tableHtml(d.qSup)) +
    sect(d.logTitle || '3. NHẬT KÝ HÀNG HƯ & HÀNG DƯ', tableHtml(d.log));
}

let busy = false;
function setStatus(kind, msg) {
  $('status').textContent = kind === 'err' ? 'Không tải được: ' + msg : kind === 'load' ? 'Đang tải…' : msg;
  $('dot').classList.toggle('err', kind === 'err');
  $('live').textContent = kind === 'ok' ? '● Tự làm mới mỗi ' + REFRESH_MS / 1000 + ' giây' : '';
}
async function refresh() {
  if (busy) return; busy = true; $('btnRefresh').disabled = true; setStatus('load');
  try {
    const d = parseAll(await SOURCE.load());
    $('day').textContent = d.date ? 'Ngày ' + d.date + ' (theo file nguồn)' : 'Ngày –';
    renderIb(d); renderBk(d); renderQl(d);
    const now = new Date();
    setStatus('ok', 'Cập nhật lúc ' + now.toLocaleTimeString('vi-VN') + (d.at ? ' · nguồn cập nhật ' + d.at : ''));
  } catch (e) {
    setStatus('err', e && e.name === 'AbortError' ? 'quá thời gian chờ' : String((e && e.message) || e));
  } finally { busy = false; $('btnRefresh').disabled = false; }
}

$('tabs').addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return;
  document.querySelectorAll('#tabs button').forEach(x => x.classList.toggle('on', x === b));
  document.querySelectorAll('.pane').forEach(p => { p.hidden = p.id !== b.dataset.t; });
  $('gbar').hidden = b.dataset.t === 'pr';          // tab Năng suất có thanh công cụ riêng (chọn ngày)
  if (b.dataset.t === 'pr' && window.ikActivate) window.ikActivate();
  try { history.replaceState(null, '', '#' + b.dataset.t); } catch (e2) { /* bỏ qua */ }
});
$('btnRefresh').addEventListener('click', refresh);
const h0 = location.hash.slice(1); if (['ib', 'bk', 'ql', 'pr'].includes(h0)) document.querySelector('#tabs [data-t="' + h0 + '"]').click();
refresh();
setInterval(refresh, REFRESH_MS);
setTimeout(() => location.reload(), RELOAD_MS);
