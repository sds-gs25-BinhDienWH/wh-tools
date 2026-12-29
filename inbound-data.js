'use strict';
// Nạp và chuẩn hoá dữ liệu DATA HUB (Google Sheet công khai) cho các trang Inbound: inbound.html (năng suất) và inbound-detail.html (heatmap).
// Mỗi dòng quét = 1 task. Kho mát: tab InbTracking. Kho đông: tab TrackingHis (Activity Type = Receipt).
// Khi làm bản kỹ: chỉ cần thay file này bằng nguồn chính thức, hai trang giữ nguyên.
(function () {
const HUB_ID = '1TVFXkRhCm3Lcxgp3gEMNPfH_w-damb9ZYtvJPTqGbzk';
const GID = { staff: 0, chilled: 1277697059, frozen: 1139832777 };
const TIMEOUT_MS = 60000;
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

const ms = t => Date.parse(String(t).replace(' ', 'T'));
window.IBD = { loadHub, ms, strip };
})();
