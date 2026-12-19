/**
 * Sổ dữ liệu xúc xắc – máy chủ Google Apps Script
 * Lưu lịch sử phiên vào Google Sheet: Kho 1 → trang "DuLieu", Kho 2 → trang "DuLieu2".
 *
 * Cài đặt: Tiện ích mở rộng → Apps Script → dán file này → Lưu
 *          → Triển khai → Tùy chọn triển khai mới → Ứng dụng web
 *          (Thực thi với tư cách: Tôi · Người có quyền truy cập: Bất kỳ ai)
 *          → copy URL Web App dán vào app.
 */
const VER = '19/12/2026-d';
const SHEET_NAME = 'DuLieu';
let KHO = 1; // kho đang xử lý trong lần gọi này (1 hoặc 2)
const HEADER = ['Phiên', 'XN1', 'XN2', 'XN3', 'Tổng', 'Kết quả', 'Cập nhật lúc'];
// MẬT KHẨU: BẮT BUỘC đổi chuỗi này thành mật khẩu riêng, ít nhất 12 ký tự (nên trộn chữ, số).
// Link Web App nằm công khai trong index.html trên GitHub, nên mật khẩu là lớp bảo vệ duy nhất.
// Còn để mặc định hoặc ngắn hơn 12 ký tự thì máy chủ TỪ CHỐI mọi lệnh đọc/ghi (dữ liệu trên app vẫn nằm chờ, không mất).
const SECRET = 'xucxac123';

function doGet(e) { return handle_((e && e.parameter) || {}); }
function doPost(e) {
  let body = {};
  try { body = JSON.parse((e && e.postData && e.postData.contents) || '{}'); } catch (err) {}
  return handle_(body);
}

const DEFAULT_SECRET = 'xucxac123';
const MIN_SECRET_LEN = 12;
// Thông báo về điện thoại qua Gmail (thay cho ntfy hay bị "429 Too Many Requests").
// Công cụ chụp gửi kèm mã này; mã chỉ dùng được để gửi email về chính chủ Google này, không đọc/ghi dữ liệu.
const NOTIFY_TOKEN = ''; // BẢN BÀN GIAO: để trống = tắt thông báo Gmail. Muốn bật: đặt một mã riêng khó đoán (vd 'tb-' + 24 ký tự ngẫu nhiên) và chép đúng mã đó vào "ma_thong_bao" trong 4-CongCuChup/bi_mat.json
const NOTIFY_MAX_PER_HOUR = 20;
const MAX_FAIL = 20, FAIL_WINDOW_S = 600; // sai quá 20 lần trong 10 phút -> tạm khoá 10 phút (chỉ chặn mật khẩu SAI)
const WRONG_DELAY_MS = 1500, LOCKED_DELAY_MS = 8000; // mỗi lần gõ sai phải chờ; đang tạm khoá thì chờ lâu hơn -> làm chậm dò mật khẩu

function handle_(q) {
  try {
    const cache = CacheService.getScriptCache();
    if (q.action === 'notify') return out_(notify_(q, cache));
    if (secretYeu_()) return out_({ ok: false, error: 'Máy chủ từ chối: SECRET trong Code.gs còn là mặc định hoặc ngắn hơn ' + MIN_SECRET_LEN + ' ký tự – đổi SECRET rồi triển khai phiên bản mới' });
    // Mật khẩu đúng luôn được vào, kể cả khi đang tạm khoá: người lạ gõ sai liên tục không khoá được chủ.
    // Chống dò mật khẩu dựa vào độ dài mật khẩu (≥ 12 ký tự), không dựa vào việc khoá.
    if (String(q.key || '') !== String(SECRET)) {
      const fail = Number(cache.get('fail') || 0);
      // Mật khẩu đúng vẫn luôn vào được (theo yêu cầu chủ hệ thống). Để việc khoá có tác dụng thật với người dò:
      // mỗi lần sai bị giữ lại vài giây, khi đã quá MAX_FAIL thì giữ lâu hơn nữa.
      if (fail >= MAX_FAIL) { cache.put('fail', String(fail + 1), FAIL_WINDOW_S); Utilities.sleep(LOCKED_DELAY_MS); return out_({ ok: false, error: 'Tạm khoá 10 phút do sai mật khẩu quá nhiều lần' }); }
      cache.put('fail', String(fail + 1), FAIL_WINDOW_S);
      Utilities.sleep(WRONG_DELAY_MS);
      return out_({ ok: false, error: 'Sai mật khẩu' });
    }
    // Kho phải ghi rõ 1 hoặc 2 (không tự hiểu giá trị lạ là Kho 1)
    const k = Number(q.kho);
    if (k !== 1 && k !== 2) return out_({ ok: false, error: 'Thiếu hoặc sai số kho (chỉ nhận 1 hoặc 2)' });
    KHO = k;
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

function notify_(q, cache) {
  if (!NOTIFY_TOKEN || String(q.token || '') !== NOTIFY_TOKEN) return { ok: false, error: 'Sai mã thông báo' };
  const n = Number(cache.get('notify') || 0);
  if (n >= NOTIFY_MAX_PER_HOUR) return { ok: false, error: 'Đã gửi quá ' + NOTIFY_MAX_PER_HOUR + ' email trong 1 giờ' };
  cache.put('notify', String(n + 1), 3600);
  const to = Session.getEffectiveUser().getEmail();
  MailApp.sendEmail({ to: to, subject: '[Xúc xắc] ' + String(q.title || 'Thông báo').slice(0, 120), body: String(q.message || '').slice(0, 3000) });
  return { ok: true, sent: 'email', quota: MailApp.getRemainingDailyQuota() };
}

// Chạy hàm này MỘT LẦN trong trình sửa Apps Script (chọn thuGuiEmail → Chạy) để cấp quyền gửi email và nhận email thử.
function thuGuiEmail() {
  MailApp.sendEmail(Session.getEffectiveUser().getEmail(), '[Xúc xắc] Thử thông báo', 'Nếu thấy email này là công cụ chụp đã gửi được thông báo về điện thoại qua Gmail.');
}

function secretYeu_() { return String(SECRET) === DEFAULT_SECRET || String(SECRET).length < MIN_SECRET_LEN; }

function out_(o) {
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
function key_(r) { return r[1] + '-' + r[2] + '-' + r[3]; }

function list_() {
  const sh = sheet_(), n = sh.getLastRow() - 1;
  if (n <= 0) return [];
  return sh.getRange(2, 1, n, 4).getValues().map(validRow_).filter(Boolean);
}

function save_(rows) {
  const lock = LockService.getScriptLock(); lock.waitLock(20000);
  try {
    // Cùng một phiên xuất hiện nhiều lần trong lô: giống hệt thì gộp; khác nhau thì KHÔNG ghi, trả về xung đột để duyệt.
    // Mỗi dòng có thể kèm cột 5 = giá trị máy gửi đã thấy trên Sheet trước khi sửa ('' = phiên mới).
    const want = {}, base = {}, order = [], dupBad = {};
    let bad = 0;
    rows.forEach(function (r0) {
      const r = validRow_(r0);
      if (!r) { bad++; return; }
      const p = r[0];
      if (want[p] === undefined) { order.push(p); want[p] = r; if (r0.length >= 5 && r0[4] != null) base[p] = String(r0[4]); }
      else if (key_(want[p]) !== key_(r)) dupBad[p] = (dupBad[p] || [key_(want[p])]).concat([key_(r)]);
    });
    const sh = sheet_(), n = sh.getLastRow() - 1, W = HEADER.length;
    const data = n > 0 ? sh.getRange(2, 1, n, W).getValues() : [], idx = {};
    data.forEach(function (v, i) { idx[Number(v[0])] = i; });
    const now = new Date(), adds = [], saved = [], conflicts = [];
    let added = 0, updated = 0, same = 0, minI = Infinity, maxI = -1;
    order.forEach(function (p) {
      const r = want[p], t = r[1] + r[2] + r[3], line = [r[0], r[1], r[2], r[3], t, t >= 11 ? 'Tài' : 'Xỉu', now];
      if (dupBad[p]) { conflicts.push({ p: p, why: 'trung_trong_lo', values: dupBad[p] }); return; }
      const i = idx[p];
      if (i !== undefined && i >= 0) {
        const curK = data[i][1] + '-' + data[i][2] + '-' + data[i][3];
        if (curK === key_(r)) { same++; saved.push(p); return; }          // giống hệt: xác nhận, không ghi lại
        if (base[p] !== undefined && base[p] !== curK) {                   // Sheet đã bị máy khác sửa sau lúc máy này đọc
          conflicts.push({ p: p, why: 'khac_ban_goc', sheet: [data[i][1], data[i][2], data[i][3]], mine: [r[1], r[2], r[3]], base: base[p] });
          return;
        }
        data[i] = line; updated++; if (i < minI) minI = i; if (i > maxI) maxI = i;
      } else { adds.push(line); added++; }
      saved.push(p);
    });
    // ghi một lần cho cả đoạn bị sửa (chỉ từ dòng 2 trở xuống, không bao giờ đụng dòng tiêu đề)
    if (updated && minI >= 0) sh.getRange(2 + minI, 1, maxI - minI + 1, W).setValues(data.slice(minI, maxI + 1));
    if (adds.length) sh.getRange(Math.max(2, sh.getLastRow() + 1), 1, adds.length, W).setValues(adds);
    if (added) sortSheet_(sh);
    if (added || updated) bump_();
    return { added: added, updated: updated, same: same, bad: bad, saved: saved, conflicts: conflicts };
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
