/**
 * Sổ dữ liệu xúc xắc – máy chủ Google Apps Script
 * Lưu lịch sử phiên vào Google Sheet: Kho 1 → trang "DuLieu", Kho 2 → trang "DuLieu2".
 *
 * Cài đặt: Tiện ích mở rộng → Apps Script → dán file này → Lưu
 *          → Triển khai → Tùy chọn triển khai mới → Ứng dụng web
 *          (Thực thi với tư cách: Tôi · Người có quyền truy cập: Bất kỳ ai)
 *          → copy URL Web App dán vào app.
 */
const VER = '07/12/2026-a';
const SHEET_NAME = 'DuLieu';
let KHO = 1; // kho đang xử lý trong lần gọi này (1 hoặc 2)
const HEADER = ['Phiên', 'XN1', 'XN2', 'XN3', 'Tổng', 'Kết quả', 'Cập nhật lúc'];
// MẬT KHẨU: đổi chuỗi này thành mật khẩu của bạn. App sẽ hỏi mật khẩu này (chỉ một lần trên mỗi máy).
const SECRET = 'xucxac123';

function doGet(e) { return handle_((e && e.parameter) || {}); }
function doPost(e) {
  let body = {};
  try { body = JSON.parse((e && e.postData && e.postData.contents) || '{}'); } catch (err) {}
  return handle_(body);
}

const DEFAULT_SECRET = 'xucxac123';
const MAX_FAIL = 20, FAIL_WINDOW_S = 600; // sai quá 20 lần trong 10 phút -> tạm khoá 10 phút

function handle_(q) {
  try {
    const cache = CacheService.getScriptCache();
    if (Number(cache.get('fail') || 0) >= MAX_FAIL) return out_({ ok: false, error: 'Tạm khoá 10 phút do sai mật khẩu quá nhiều lần' });
    if (String(q.key || '') !== String(SECRET)) {
      cache.put('fail', String(Number(cache.get('fail') || 0) + 1), FAIL_WINDOW_S);
      return out_({ ok: false, error: 'Sai mật khẩu' });
    }
    KHO = Number(q.kho) === 2 ? 2 : 1;
    switch (q.action) {
      case 'ping': return out_({ ok: true, ver: VER, kho: KHO });
      case 'rev': return out_({ ok: true, ver: VER, kho: KHO, rev: rev_() });
      case 'list': return out_({ ok: true, ver: VER, kho: KHO, rev: rev_(), rows: list_() });
      case 'save': return out_(Object.assign({ ok: true, ver: VER, kho: KHO }, save_(q.rows || []), { rev: rev_() }));
      case 'delete': return out_({ ok: false, error: 'Dữ liệu nguồn không được xoá' });
      default: return out_({ ok: false, error: 'Lệnh không hợp lệ' });
    }
  } catch (err) {
    return out_({ ok: false, error: String(err && err.message || err) });
  }
}

function out_(o) {
  if (o && o.ok && String(SECRET) === DEFAULT_SECRET) o.warn = 'Mật khẩu máy chủ đang là mặc định – hãy đổi SECRET trong Code.gs';
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

// Số hiệu thay đổi: tăng mỗi lần lưu/xoá, để máy khác biết có dữ liệu mới mà không phải tải lại cả bảng.
function revKey_() { return KHO === 2 ? 'REV2' : 'REV'; }
function rev_() { return Number(PropertiesService.getScriptProperties().getProperty(revKey_()) || 0); }
function bump_() { const p = PropertiesService.getScriptProperties(), k = revKey_(); p.setProperty(k, String(Number(p.getProperty(k) || 0) + 1)); }

function sheet_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const name = KHO === 2 ? SHEET_NAME + '2' : SHEET_NAME;
  let sh = ss.getSheetByName(name);
  if (!sh) sh = ss.insertSheet(name);
  if (sh.getLastRow() === 0) {
    sh.getRange(1, 1, 1, HEADER.length).setValues([HEADER]).setFontWeight('bold');
    sh.setFrozenRows(1);
  }
  return sh;
}

function validRow_(r) {
  if (!Array.isArray(r) || r.length < 4) return null;
  const p = Number(r[0]), d = [Number(r[1]), Number(r[2]), Number(r[3])];
  if (!Number.isInteger(p) || p <= 0) return null;
  if (!d.every(function (x) { return Number.isInteger(x) && x >= 1 && x <= 6; })) return null;
  return [p, d[0], d[1], d[2]];
}

function list_() {
  const sh = sheet_(), n = sh.getLastRow() - 1;
  if (n <= 0) return [];
  return sh.getRange(2, 1, n, 4).getValues().map(validRow_).filter(Boolean);
}

function save_(rows) {
  const lock = LockService.getScriptLock(); lock.waitLock(20000);
  try {
    // gộp phiên trùng trong cùng một lô: giữ bản gửi sau cùng
    const want = {}, order = [];
    let bad = 0;
    rows.forEach(function (r0) {
      const r = validRow_(r0);
      if (!r) { bad++; return; }
      if (want[r[0]] === undefined) order.push(r[0]);
      want[r[0]] = r;
    });
    const sh = sheet_(), n = sh.getLastRow() - 1, W = HEADER.length;
    const data = n > 0 ? sh.getRange(2, 1, n, W).getValues() : [], idx = {};
    data.forEach(function (v, i) { idx[Number(v[0])] = i; });
    const now = new Date(), adds = [], saved = [];
    let added = 0, updated = 0, minI = Infinity, maxI = -1;
    order.forEach(function (p) {
      const r = want[p], t = r[1] + r[2] + r[3], line = [r[0], r[1], r[2], r[3], t, t >= 11 ? 'Tài' : 'Xỉu', now];
      const i = idx[p];
      if (i !== undefined && i >= 0) { data[i] = line; updated++; if (i < minI) minI = i; if (i > maxI) maxI = i; }
      else { adds.push(line); added++; }
      saved.push(p);
    });
    // ghi một lần cho cả đoạn bị sửa (chỉ từ dòng 2 trở xuống, không bao giờ đụng dòng tiêu đề)
    if (updated && minI >= 0) sh.getRange(2 + minI, 1, maxI - minI + 1, W).setValues(data.slice(minI, maxI + 1));
    if (adds.length) sh.getRange(Math.max(2, sh.getLastRow() + 1), 1, adds.length, W).setValues(adds);
    if (added) sortSheet_(sh);
    if (added || updated) bump_();
    return { added: added, updated: updated, bad: bad, saved: saved };
  } finally { lock.releaseLock(); }
}

function delete_(ps) {
  const lock = LockService.getScriptLock(); lock.waitLock(20000);
  try {
    const sh = sheet_(), n = sh.getLastRow() - 1, want = {};
    ps.forEach(function (p) { want[Number(p)] = true; });
    if (n <= 0) return { deleted: 0 };
    const rowsToDel = [];
    sh.getRange(2, 1, n, 1).getValues().forEach(function (v, i) { if (want[Number(v[0])]) rowsToDel.push(i + 2); });
    rowsToDel.reverse().forEach(function (r) { sh.deleteRow(r); });
    if (rowsToDel.length) bump_();
    return { deleted: rowsToDel.length };
  } finally { lock.releaseLock(); }
}

function sortSheet_(sh) {
  const n = sh.getLastRow() - 1;
  if (n > 1) sh.getRange(2, 1, n, HEADER.length).sort(1);
}
