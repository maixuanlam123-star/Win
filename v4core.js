/* Xúc Xắc V4 · lõi tính toán dùng chung cho app (Web Worker) và trình chạy tuần tự (Node).
   Một hàm dự báo duy nhất: predictTarget(state, t, cfg) chỉ đọc các dòng có chỉ số < t.
   Không có dữ liệu tương lai đi vào: mã phiên chỉ dùng để kiểm tra liền mạch, không làm đặc trưng. */
function V4Factory(V3Factory) {
  'use strict';
  var VERSION = 'v4.0.0';
  var IDS = ['TX', 'SUM', 'DELTA', 'SHAPE', 'DICE', 'KNN', 'DTW', 'RF', 'XGB', 'ENS'];
  var SEARCH_IDS = ['TX', 'SUM', 'DELTA', 'SHAPE', 'DICE', 'KNN', 'DTW'];
  var NAMES = { TX: 'Chuỗi Tài/Xỉu', SUM: 'Tổng điểm', DELTA: 'Biến thiên', SHAPE: 'Hình dạng', DICE: 'Ba viên', KNN: 'Láng giềng gần',
    DTW: 'Căn chỉnh DTW', RF: 'Random Forest', XGB: 'XGBoost', ENS: 'Tổ hợp RF+XGB+KNN' };
  var W = { shape: 0.25, delta: 0.20, dice: 0.20, tx: 0.15, peak: 0.10, vol: 0.10 };
  var DEFAULT_CFG = {
    config_id: 'v4-default', init_rows: 400, min_rows_selector: 1000, window: 600, min_coverage: 0.9, min_n: 10,
    retrain_step: 200, Ls: [3, 5, 7, 10, 12, 15, 20, 21, 30, 50, 100], Ks: [10, 20, 50, 100, 200],
    methods: { TX: { L: 5 }, SUM: { L: 5, K: 50 }, DELTA: { L: 5, K: 50 }, SHAPE: { L: 5, K: 50 }, DICE: { L: 5, K: 50 },
      KNN: { L: 5, K: 50 }, DTW: { L: 5, K: 50 }, RF: {}, XGB: {}, ENS: {} },
    disabled: [] };

  /* ================= 1. Dữ liệu ================= */
  function labelOf(s) { return s >= 11 ? 1 : 0; }
  // CSV phien,xn1,xn2,xn3,tong,ket_qua (UTF-8, có/không BOM). Trả dòng hợp lệ + cách ly, không tự chọn bản mới nhất.
  function parseCSV(text) {
    text = String(text).replace(/^\uFEFF/, '');
    var lines = text.split(/\r?\n/), head = (lines[0] || '').trim().toLowerCase().split(',').map(function (x) { return x.trim(); });
    var want = ['phien', 'xn1', 'xn2', 'xn3', 'tong', 'ket_qua'], col = {}, i;
    for (i = 0; i < want.length; i++) { var c = head.indexOf(want[i]); if (c < 0 && i < 4) return { error: 'Thiếu cột ' + want[i] }; col[want[i]] = c; }
    var seen = new Map(), quarantine = [], dupExact = 0, bad = new Set();
    for (i = 1; i < lines.length; i++) {
      var ln = lines[i].trim(); if (!ln) continue;
      var f = ln.split(','), reason = null, id = Number(f[col.phien]), d = [Number(f[col.xn1]), Number(f[col.xn2]), Number(f[col.xn3])];
      if (!Number.isSafeInteger(id) || id <= 0) reason = 'mã phiên không hợp lệ';
      else if (!d.every(function (x) { return Number.isInteger(x) && x >= 1 && x <= 6; })) reason = 'mặt xúc xắc ngoài 1–6';
      else {
        var s = d[0] + d[1] + d[2];
        if (col.tong >= 0 && f[col.tong] !== undefined && f[col.tong].trim() !== '' && Number(f[col.tong]) !== s) reason = 'sai tổng (ghi ' + f[col.tong] + ', tính ' + s + ')';
        else if (col.ket_qua >= 0 && f[col.ket_qua] !== undefined && f[col.ket_qua].trim() !== '') {
          var k = f[col.ket_qua].trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
          var lab = k === 'tai' ? 1 : k === 'xiu' ? 0 : -1;
          if (lab < 0) reason = 'nhãn không đọc được'; else if (lab !== labelOf(s)) reason = 'sai nhãn (ghi ' + f[col.ket_qua].trim() + ')';
        }
      }
      if (reason) { quarantine.push({ line: i + 1, id: f[col.phien], reason: reason }); continue; }
      var key = d.join('-');
      if (seen.has(id)) {
        if (seen.get(id).key === key) dupExact++;
        else { bad.add(id); quarantine.push({ line: i + 1, id: id, reason: 'trùng mã nhưng khác mặt với dòng ' + seen.get(id).line }); }
        continue;
      }
      seen.set(id, { key: key, d: d, line: i + 1 });
    }
    var rows = [];
    seen.forEach(function (v, id) { if (!bad.has(id)) rows.push([id, v.d[0], v.d[1], v.d[2]]); else quarantine.push({ line: v.line, id: id, reason: 'mã xung đột, cách ly cả hai bản' }); });
    rows.sort(function (a, b) { return a[0] - b[0]; });
    return { rows: rows, dupExact: dupExact, quarantine: quarantine };
  }
  function validateRows(rows) {
    if (!Array.isArray(rows)) throw new Error('rows phải là mảng');
    var prev = 0;
    for (var i = 0; i < rows.length; i++) {
      var r = rows[i];
      if (!Array.isArray(r) || r.length !== 4 || !Number.isSafeInteger(r[0]) || !(r[0] > prev)) throw new Error('Dòng ' + i + ': mã phiên phải tăng dần, không trùng');
      for (var j = 1; j <= 3; j++) if (!Number.isInteger(r[j]) || r[j] < 1 || r[j] > 6) throw new Error('Dòng ' + i + ': mặt xúc xắc ngoài 1–6');
      prev = r[0];
    }
    return true;
  }
  function revision(rows) { // dấu kiểm nội dung (FNV-1a 2 nhánh), đổi khi sửa bất kỳ dòng nào kể cả ở giữa
    var h1 = 0x811c9dc5, h2 = 0x9747b28c;
    for (var i = 0; i < rows.length; i++) for (var j = 0; j < 4; j++) { var v = rows[i][j]; h1 = Math.imul(h1 ^ (v & 0xffff), 16777619) >>> 0; h1 = Math.imul(h1 ^ (v >>> 16), 16777619) >>> 0; h2 = Math.imul(h2 ^ (v + i * 7), 2246822519) >>> 0; }
    return rows.length + '-' + h1.toString(16).padStart(8, '0') + h2.toString(16).padStart(8, '0');
  }
  function summary(rows) {
    var n = rows.length, tai = 0, gaps = 0;
    for (var i = 0; i < n; i++) { tai += labelOf(rows[i][1] + rows[i][2] + rows[i][3]); if (i && rows[i][0] !== rows[i - 1][0] + 1) gaps++; }
    var dev = Math.floor(n * 0.8);
    return { rows: n, first: n ? rows[0][0] : null, last: n ? rows[n - 1][0] : null, tai: tai, xiu: n - tai, gaps: gaps, segments: n ? gaps + 1 : 0,
      dev: dev, eval: n - dev, eval_first: n > dev ? rows[dev][0] : null, revision: revision(rows) };
  }

  /* ================= 2. Trạng thái (mảng liên tục) ================= */
  function buildState(rows) {
    validateRows(rows);
    var n = rows.length, st = { n: n, rows: rows, id: new Float64Array(n), S: new Int32Array(n), B: new Uint8Array(n), D: new Int8Array(3 * n),
      run: new Int32Array(n), pk: new Int8Array(n), dS: new Int32Array(n) };
    for (var i = 0; i < n; i++) {
      var r = rows[i]; st.id[i] = r[0]; st.D[3 * i] = r[1]; st.D[3 * i + 1] = r[2]; st.D[3 * i + 2] = r[3];
      st.S[i] = r[1] + r[2] + r[3]; st.B[i] = labelOf(st.S[i]);
      st.run[i] = i && r[0] === rows[i - 1][0] + 1 ? st.run[i - 1] + 1 : 1; // số dòng liền mã kết thúc tại i
      st.dS[i] = i ? st.S[i] - st.S[i - 1] : 0;
    }
    // đỉnh/đáy: chỉ xác nhận khi cả hai hàng xóm đã quan sát và liền mã
    for (i = 1; i < n - 1; i++) if (st.run[i + 1] >= 3) { var a = st.S[i - 1], b = st.S[i], c = st.S[i + 1]; st.pk[i] = b > a && b > c ? 1 : b < a && b < c ? -1 : 0; }
    return st;
  }
  function targetInfo(st, t) { // t = số dòng đã biết; dự báo cho mã cuối + 1
    if (t < 1) return { target: null, valid: false };
    var target = st.id[t - 1] + 1, observed = t < st.n, valid = observed && st.id[t] === target;
    return { target: target, observed: observed, valid: valid, missing: observed && !valid, actual: valid ? st.B[t] : null };
  }

  /* ================= 3. Tìm mẫu tương đồng ================= */
  // Quét toàn bộ mẫu hợp lệ cho truy vấn Q = [t−L, t). Mẫu H = [j, j+L), nhãn j+L; j + L < t − L; H+nhãn liền mã.
  // Không dùng nhãn theo sau khi tính khoảng cách hay phá hòa.
  var scratch = null;
  function ensureScratch(n) {
    if (scratch && scratch.cap >= n) return scratch;
    var cap = Math.max(1024, n + 16);
    scratch = { cap: cap, j: new Int32Array(cap), sum: new Float64Array(cap), delta: new Float64Array(cap), shape: new Float64Array(cap), dice: new Float64Array(cap),
      tx: new Float64Array(cap), peak: new Float64Array(cap), vol: new Float64Array(cap), knn: new Float64Array(cap), key: new Float64Array(cap), stamp: new Int32Array(cap + 256), gen: 1 };
    return scratch;
  }
  function sdOf(S, j, L) { var m = 0, k; for (k = 0; k < L; k++) m += S[j + k]; m /= L; var v = 0; for (k = 0; k < L; k++) v += (S[j + k] - m) * (S[j + k] - m); return Math.sqrt(v / L); }
  function scan(st, t, L) {
    var res = { L: L, t: t, ok: false, count: 0 };
    if (t < L || st.run[t - 1] < L) { res.reason = 'truy vấn chưa đủ ' + L + ' phiên liền mã'; return res; }
    var q = t - L, last = t - 2 * L - 1; // j tối đa
    var sc = ensureScratch(st.n), S = st.S, D = st.D, B = st.B, pk = st.pk, run = st.run;
    var sdq = sdOf(S, q, L), c = 0, inL = 1 / L, inL1 = 1 / (L - 1), inL2 = L > 2 ? 1 / (L - 2) : 0;
    for (var j = 0; j <= last; j++) {
      if (run[j + L] < L + 1) continue;
      var sAbs = 0, dAbs = 0, hAbs = 0, cAbs = 0, tx = 0, pkm = 0, k;
      var q0 = S[q], h0 = S[j];
      for (k = 0; k < L; k++) {
        var a = S[q + k], b = S[j + k];
        sAbs += a > b ? a - b : b - a;
        if (B[q + k] !== B[j + k]) tx++;
        var qq = 3 * (q + k), hh = 3 * (j + k), e;
        e = D[qq] - D[hh]; cAbs += e < 0 ? -e : e; e = D[qq + 1] - D[hh + 1]; cAbs += e < 0 ? -e : e; e = D[qq + 2] - D[hh + 2]; cAbs += e < 0 ? -e : e;
        if (k > 0) {
          e = (a - S[q + k - 1]) - (b - S[j + k - 1]); dAbs += e < 0 ? -e : e;
          e = (a - q0) - (b - h0); hAbs += e < 0 ? -e : e;
          if (k < L - 1 && pk[q + k] !== pk[j + k]) pkm++;
        }
      }
      sc.j[c] = j;
      sc.sum[c] = sAbs * inL / 15; sc.delta[c] = dAbs * inL1 / 30; sc.shape[c] = hAbs * inL1 / 30; sc.dice[c] = cAbs * inL / 15;
      sc.tx[c] = tx * inL; sc.peak[c] = pkm * inL2;
      var dv = sdq - sdOf(S, j, L); sc.vol[c] = (dv < 0 ? -dv : dv) / 7.5; if (sc.vol[c] > 1) sc.vol[c] = 1;
      sc.knn[c] = W.shape * sc.shape[c] + W.delta * sc.delta[c] + W.dice * sc.dice[c] + W.tx * sc.tx[c] + W.peak * sc.peak[c] + W.vol * sc.vol[c];
      c++;
    }
    res.ok = true; res.count = c; return res;
  }
  // Sắp theo khoảng cách tăng dần, hòa chọn mã bắt đầu nhỏ hơn; trả mảng chỉ số trong scratch (đã sắp).
  function order(arr, c) {
    var sc = scratch, key = sc.key;
    for (var i = 0; i < c; i++) key[i] = Math.round(arr[i] * 1e9) * 131072 + i; // i tăng theo j nên hòa → j nhỏ hơn
    var ks = key.subarray(0, c).slice().sort(), out = new Int32Array(c);
    for (i = 0; i < c; i++) out[i] = ks[i] % 131072;
    return out;
  }
  // Lọc giao nhau: giữ lần lượt, bỏ mẫu có [j, j+L] giao với mẫu đã giữ. Dừng khi đủ kmax.
  function filterOverlap(st, idx, L, kmax) {
    var sc = scratch, g = ++sc.gen, kept = [], examined = 0;
    if (g > 2e9) { sc.stamp.fill(0); sc.gen = g = 1; }
    for (var i = 0; i < idx.length && kept.length < kmax; i++) {
      var p = idx[i], j = sc.j[p]; examined++;
      if (sc.stamp[j] === g) continue;
      kept.push(p);
      var lo = Math.max(0, j - L), hi = Math.min(sc.cap + 255, j + L);
      for (var u = lo; u <= hi; u++) sc.stamp[u] = g;
    }
    return { kept: kept, examined: examined };
  }
  function vote(st, js, L, n) { var a = 0; for (var i = 0; i < n; i++) a += st.B[js[i] + L]; return a; }
  function fromVotes(a, n, minN, extra) {
    var o = { n: n, a: a, raw: n ? a / n : null };
    if (n < minN) { o.status = n === 0 ? 'no_match' : 'few_samples'; o.p = null; o.reason = n === 0 ? 'không có mẫu' : 'chưa đủ ' + minN + ' mẫu (có ' + n + ')'; }
    else { o.status = 'ok'; o.p = (a + 1) / (n + 2); }
    if (extra) for (var k in extra) o[k] = extra[k];
    return o;
  }
  // DTW trên chuỗi tổng, cùng độ dài, dải Sakoe–Chiba, đầu/cuối cố định; hòa: chéo > dọc > ngang; chuẩn hóa theo độ dài đường đi.
  var dtwBuf = null;
  function dtw(S, q, j, L) {
    var r = Math.max(1, Math.ceil(0.1 * L)), W1 = L + 1, sz = W1 * W1;
    if (!dtwBuf || dtwBuf.c.length < sz) dtwBuf = { c: new Float64Array(sz), l: new Int32Array(sz) };
    var C = dtwBuf.c, Ln = dtwBuf.l, INF = 1e18, x, y;
    for (x = 0; x <= L; x++) for (y = 0; y <= L; y++) { C[x * W1 + y] = INF; Ln[x * W1 + y] = 0; }
    C[0] = 0;
    for (x = 1; x <= L; x++) {
      var y0 = Math.max(1, x - r), y1 = Math.min(L, x + r);
      for (y = y0; y <= y1; y++) {
        var d = S[q + x - 1] - S[j + y - 1]; d = (d < 0 ? -d : d) / 15;
        var dg = C[(x - 1) * W1 + y - 1], vt = C[(x - 1) * W1 + y], hz = C[x * W1 + y - 1], b = dg, bl = Ln[(x - 1) * W1 + y - 1];
        if (vt < b) { b = vt; bl = Ln[(x - 1) * W1 + y]; }
        if (hz < b) { b = hz; bl = Ln[x * W1 + y - 1]; }
        C[x * W1 + y] = b + d; Ln[x * W1 + y] = bl + 1;
      }
    }
    return C[L * W1 + L] / Ln[L * W1 + L];
  }

  // Dự báo của 7 phương pháp tìm mẫu tại t theo cấu hình riêng từng họ. detail=true trả cả danh sách mẫu.
  function searchMethods(st, t, cfg, detail, only) {
    var out = {}, byL = {}, minN = cfg.min_n, m;
    for (var ii = 0; ii < SEARCH_IDS.length; ii++) {
      var id = SEARCH_IDS[ii]; if (only && only.indexOf(id) < 0) continue;
      if (cfg.disabled && cfg.disabled.indexOf(id) >= 0) { out[id] = { status: 'disabled', p: null, reason: 'tắt trong cấu hình' }; continue; }
      m = cfg.methods[id]; (byL[m.L] = byL[m.L] || []).push(id);
    }
    for (var Lk in byL) {
      var L = +Lk, ids = byL[Lk], sc = scan(st, t, L);
      if (!sc.ok) { ids.forEach(function (id) { out[id] = { status: 'no_context', p: null, reason: sc.reason, L: L }; }); continue; }
      var c = sc.count, S = scratch, knnOrder = null;
      ids.forEach(function (id) {
        var mc = cfg.methods[id], K = mc.K, ord, f, a, n, list, dmap = null;
        if (id === 'TX') {
          var ex = []; for (var i = 0; i < c; i++) if (S.tx[i] === 0) ex.push(i);
          f = filterOverlap(st, ex, L, 1e9); n = f.kept.length; list = f.kept;
          a = 0; for (i = 0; i < n; i++) a += st.B[S.j[list[i]] + L];
          out[id] = fromVotes(a, n, minN, { L: L, before: ex.length, after: n, candidates: c });
        } else if (id === 'DTW') {
          if (!knnOrder) knnOrder = order(S.knn, c);
          var C = Math.min(c, Math.max(500, 5 * K)), q = t - L, arr = [];
          for (var u = 0; u < C; u++) { var p = knnOrder[u]; arr.push([dtw(st.S, q, S.j[p], L), S.j[p], p]); }
          arr.sort(function (x, y) { return x[0] - y[0] || x[1] - y[1]; });
          f = filterOverlap(st, arr.map(function (x) { return x[2]; }), L, K); list = f.kept; n = list.length;
          dmap = new Map(arr.map(function (x) { return [x[2], x[0]]; }));
          a = 0; for (i = 0; i < n; i++) a += st.B[S.j[list[i]] + L];
          out[id] = fromVotes(a, n, minN, { L: L, K: K, before: c, prefilter: C, after: n, approx: C < c });
          if (detail) out[id].dtw = list.map(function (p) { return dmap.get(p); });
        } else {
          var arrName = { SUM: 'sum', DELTA: 'delta', SHAPE: 'shape', DICE: 'dice', KNN: 'knn' }[id];
          ord = id === 'KNN' ? (knnOrder = knnOrder || order(S.knn, c)) : order(S[arrName], c);
          f = filterOverlap(st, ord, L, K); list = f.kept; n = list.length;
          a = 0; for (i = 0; i < n; i++) a += st.B[S.j[list[i]] + L];
          out[id] = fromVotes(a, n, minN, { L: L, K: K, before: c, after: n, examined: f.examined });
        }
        if (detail) out[id].samples = list.map(function (p) {
          var j = S.j[p];
          return { start: st.id[j], end: st.id[j + L - 1], next_id: st.id[j + L], j: j, d: { sum: S.sum[p], delta: S.delta[p], shape: S.shape[p], dice: S.dice[p], tx: S.tx[p], peak: S.peak[p], vol: S.vol[p], knn: S.knn[p] },
            score: 100 * (1 - (id === 'TX' ? S.tx[p] : id === 'DTW' ? dmap.get(p) : S[{ SUM: 'sum', DELTA: 'delta', SHAPE: 'shape', DICE: 'dice', KNN: 'knn' }[id]][p])), next: st.B[j + L], next_sum: st.S[j + L] };
        });
      });
    }
    return out;
  }

  /* ================= 4. Mô hình học máy (dùng bộ V3, khớp lại mỗi 200 dòng) ================= */
  var V3E = V3Factory ? V3Factory() : null;
  // Trả Q[t] = [pRF, pXGB, pEnsembleV3] cho t ≥ mốc khởi đầu; mỗi khối [A, A+200) học trên đúng A dòng đầu.
  function mlPredictions(st, kho, cache, onProgress) {
    if (!V3E || st.n < 1000) return { Q: [], from: Infinity, reason: st.n < 1000 ? 'cần ≥ 1.000 dòng' : 'thiếu bộ V3' };
    var r, from = Infinity;
    try { r = V3E.run(kho, st.rows.map(function (x) { return x.slice(); }), cache, onProgress); }
    catch (e) { return { Q: [], from: Infinity, reason: 'RF/XGB không sẵn sàng: ' + (e && e.message || e) }; }
    // làm tròn 6 chữ số như bộ nhớ đệm của V3 trong app, để app (dùng chung cache V3) và trình chạy Node trùng từng số
    for (var t = 0; t < r.oos.length; t++) if (r.oos[t]) { if (from === Infinity) from = t; r.oos[t] = r.oos[t].map(function (x) { return Math.round(x * 1e6) / 1e6; }); }
    return { Q: r.oos, from: from, v3: r };
  }

  /* ================= 5. Dự báo đủ 10 phương pháp tại t ================= */
  function predictTarget(st, t, cfg, ml, detail) {
    if (t < cfg.init_rows) return combine(st, t, cfg, ml, null);
    return combine(st, t, cfg, ml, searchMethods(st, t, cfg, detail));
  }
  // Ghép 7 họ tìm mẫu (sm, có thể lấy từ bộ nhớ đệm) với RF/XGB/ENS. App và trình chạy tuần tự đều đi qua hàm này.
  function combine(st, t, cfg, ml, sm) {
    var info = targetInfo(st, t), out = { t: t, target: info.target, models: {} };
    if (t < cfg.init_rows) { IDS.forEach(function (id) { out.models[id] = { status: 'init', p: null, reason: 'đang khởi tạo (' + cfg.init_rows + ' dòng đầu)' }; }); return out; }
    for (var k in sm) out.models[k] = sm[k];
    var q = ml && ml.Q && ml.Q[t], dis = cfg.disabled || [];
    ['RF', 'XGB'].forEach(function (id, i) {
      if (dis.indexOf(id) >= 0) out.models[id] = { status: 'disabled', p: null };
      else out.models[id] = q ? { status: 'ok', p: q[i], trained_rows: Math.floor(t / cfg.retrain_step) * cfg.retrain_step } : { status: 'not_ready', p: null, reason: ml && ml.reason ? ml.reason : 'chưa đủ dữ liệu học (cần mốc 1.000 dòng)' };
    });
    if (dis.indexOf('ENS') >= 0) out.models.ENS = { status: 'disabled', p: null };
    else {
      var parts = ['RF', 'XGB', 'KNN'].map(function (id) { return out.models[id] && out.models[id].status === 'ok' ? out.models[id].p : null; });
      out.models.ENS = parts.every(function (x) { return x != null; }) ? { status: 'ok', p: (parts[0] + parts[1] + parts[2]) / 3 } : { status: 'not_ready', p: null, reason: 'cần đủ RF, XGB và KNN' };
    }
    out.v3 = q ? q.slice() : null;
    return out;
  }
  function sideOf(p) { return p == null ? null : p > 0.5 ? 1 : p < 0.5 ? 0 : -1; } // -1 = hòa

  /* ================= 6. Bộ tự chọn ================= */
  // hist: danh sách mục tiêu hợp lệ đã có kết quả, mỗi mục {preds:{id:p|null}, y}. Chỉ dùng 600 mục gần nhất trước t.
  function select(hist, now, cfg, current, rowsKnown) {
    var Wn = cfg.window, res = { status: 'insufficient', selected: null, table: [] };
    if (rowsKnown < cfg.min_rows_selector || hist.length < Wn) { res.reason = 'cần ≥ ' + cfg.min_rows_selector + ' dòng và ' + Wn + ' mục tiêu đã chấm (có ' + hist.length + ')'; return res; }
    var lo = hist.length - Wn, best = null;
    for (var ii = 0; ii < IDS.length; ii++) {
      var id = IDS[ii], hits = 0, cov = 0, br = 0, pred = 0;
      for (var i = lo; i < hist.length; i++) {
        var h = hist[i], p = h.preds[id];
        if (p == null) { br += 0.25; continue; }
        cov++; br += (p - h.y) * (p - h.y);
        var s = sideOf(p); if (s >= 0) { pred++; if (s === h.y) hits++; }
      }
      var row = { id: id, hits: hits, cover: cov / Wn, decided: pred, brier: br / Wn, eligible: cov / Wn >= cfg.min_coverage, available: now[id] != null };
      res.table.push(row);
      if (!row.eligible || !row.available) continue;
      if (!best || hits > best.hits || (hits === best.hits && (row.brier < best.brier - 1e-12 ||
          (Math.abs(row.brier - best.brier) <= 1e-12 && id === current && best.id !== current)))) best = row;
    }
    if (!best) { res.reason = 'không có phương pháp đủ độ phủ ≥ ' + Math.round(cfg.min_coverage * 100) + '% và có dự báo cho phiên này'; return res; }
    res.status = 'ok'; res.selected = best.id; res.p = now[best.id];
    var ties = res.table.filter(function (r) { return r.eligible && r.available && r.hits === best.hits; });
    res.reason = best.id + ' đúng ' + best.hits + '/' + Wn + ' (Brier ' + best.brier.toFixed(4) + ')' + (ties.length > 1 ? ', hòa số đúng với ' + (ties.length - 1) + ' phương pháp, phá hòa bằng Brier' + (ties.some(function (r) { return Math.abs(r.brier - best.brier) <= 1e-12 && r.id !== best.id; }) ? ' rồi giữ mô hình hiện tại/thứ tự ID' : '') : '');
    return res;
  }
  // V3 gốc: chọn RF/XGB/Ensemble-V3 theo 600 dòng gần nhất (quy tắc V3: ≥ 0,5 là Tài, hòa Brier, thứ tự RF→XGB→Ens).
  function v3Select(ml, st, t) {
    if (!ml || !ml.Q || !ml.Q[t] || t - 600 < ml.from) return null;
    var hits = [0, 0, 0], br = [0, 0, 0];
    for (var i = t - 600; i < t; i++) for (var j = 0; j < 3; j++) { var q = ml.Q[i][j], y = st.B[i]; if ((q >= 0.5 ? 1 : 0) === y) hits[j]++; br[j] += (q - y) * (q - y); }
    var b = 0; for (var k = 1; k < 3; k++) if (hits[k] > hits[b] || (hits[k] === hits[b] && br[k] < br[b])) b = k;
    return { best: b, p: ml.Q[t][b], side: ml.Q[t][b] >= 0.5 ? 1 : 0 };
  }

  /* ================= 7. Chạy tuần tự (dùng đúng predictTarget như app) ================= */
  // Trạng thái loại trừ nhau cho mỗi t = 1..n: init, missing_target, pending, insufficient, tie, predicted.
  function replay(st, kho, cfg, ml, opts) {
    opts = opts || {}; var from = opts.from || 1, to = opts.to == null ? st.n : opts.to, onRow = opts.onRow, onProgress = opts.onProgress;
    var hist = opts.hist || [], current = opts.current || null, recent = opts.recent || [];
    for (var t = from; t <= to; t++) {
      var info = targetInfo(st, t), rec = { t: t, target: info.target, last_observed: st.id[t - 1], actual: info.actual };
      var pr = opts.predictFn ? opts.predictFn(t) : predictTarget(st, t, cfg, ml, false), now = {};
      IDS.forEach(function (id) { now[id] = pr.models[id].p; });
      rec.models = pr.models; rec.v3 = v3Select(ml, st, t);
      // mốc cơ sở (chỉ dùng quá khứ)
      var maj = 0, mN = 0; for (var u = Math.max(0, t - 600); u < t; u++) { maj += st.B[u]; mN++; }
      rec.base = { ALWAYS_T: 1, ALWAYS_X: 0, REPEAT: st.B[t - 1], MAJ600: mN ? (2 * maj >= mN ? 1 : 0) : null, HALF: null, V3: rec.v3 ? rec.v3.side : null };
      if (t < cfg.init_rows) rec.state = 'init';
      else {
        var sel = select(hist, now, cfg, current, t);
        rec.sel = sel;
        if (sel.status !== 'ok') rec.state = info.missing ? 'missing_target' : !info.observed ? 'pending' : 'insufficient';
        else {
          current = sel.selected;
          var s = sideOf(sel.p);
          rec.state = info.missing ? 'missing_target' : !info.observed ? 'pending' : s < 0 ? 'tie' : 'predicted';
        }
      }
      if (t < cfg.init_rows && info.missing) rec.state = 'init';
      if (info.valid && t >= cfg.init_rows) hist.push({ preds: now, y: info.actual, t: t });
      if (onRow) onRow(rec);
      if (onProgress && (t % 250 === 0 || t === to)) { if (onProgress(t, to) === false) return { stopped: t, hist: hist, current: current }; }
    }
    return { stopped: null, hist: hist, current: current };
  }

  /* ================= 8. Chỉ số ================= */
  function metrics(items) { // items: {p (có thể null), side (1/0/null), y}
    var N = items.length, dec = 0, hit = 0, br = 0, nb = 0, ll = 0, tp = 0, tpN = 0, tn = 0, tnN = 0, streak = 0, maxStreak = 0;
    var bins = [[0, .45], [.45, .49], [.49, .51], [.51, .55], [.55, 1.01]].map(function (b) { return { lo: b[0], hi: b[1], n: 0, sp: 0, sy: 0 }; });
    items.forEach(function (it) {
      if (it.p != null) { br += (it.p - it.y) * (it.p - it.y); nb++; var pc = Math.min(1 - 1e-6, Math.max(1e-6, it.p)); ll += -(it.y * Math.log(pc) + (1 - it.y) * Math.log(1 - pc));
        for (var b = 0; b < bins.length; b++) if (it.p >= bins[b].lo && it.p < bins[b].hi) { bins[b].n++; bins[b].sp += it.p; bins[b].sy += it.y; break; } }
      if (it.side === 0 || it.side === 1) {
        dec++; var ok = it.side === it.y; if (ok) hit++;
        if (it.y === 1) { tpN++; if (ok) tp++; } else { tnN++; if (ok) tn++; }
        if (ok) streak = 0; else { streak++; if (streak > maxStreak) maxStreak = streak; }
      }
    });
    return { targets: N, decided: dec, hits: hit, accuracy: dec ? hit / dec : null, coverage: N ? dec / N : null, hits_over_all: N ? hit / N : null,
      balanced: tpN && tnN ? (tp / tpN + tn / tnN) / 2 : null, brier: nb ? br / nb : null, n_prob: nb, logloss: nb ? ll / nb : null, longest_miss: maxStreak,
      calibration: bins.map(function (b) { return { range: b.lo + '–' + Math.min(1, b.hi), n: b.n, mean_p: b.n ? b.sp / b.n : null, rate_tai: b.n ? b.sy / b.n : null }; }) };
  }
  function rng(seed) { var a = seed >>> 0; return function () { a = (a + 0x6D2B79F5) >>> 0; var t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
  // Bootstrap theo khối trong từng đoạn (cắt khối ở biên đoạn). d: chênh lệch từng cặp, seg: mã đoạn cùng độ dài.
  function blockBootstrap(d, seg, block, reps, seed) {
    var blocks = [], i = 0, N = d.length;
    while (i < N) { var s = seg[i], j = i; while (j < N && seg[j] === s && j - i < block) j++; blocks.push([i, j]); i = j; }
    var R = rng(seed), means = new Float64Array(reps), total = 0;
    for (i = 0; i < N; i++) total += d[i];
    for (var r = 0; r < reps; r++) {
      var sum = 0, cnt = 0;
      while (cnt < N) { var b = blocks[Math.floor(R() * blocks.length)]; for (var u = b[0]; u < b[1] && cnt < N; u++) { sum += d[u]; cnt++; } }
      means[r] = sum / N;
    }
    var sorted = Array.from(means).sort(function (a, b) { return a - b; }), le = 0, ge = 0;
    for (r = 0; r < reps; r++) { if (means[r] <= 0) le++; if (means[r] >= 0) ge++; }
    return { mean: N ? total / N : 0, lo: sorted[Math.floor(0.025 * reps)], hi: sorted[Math.min(reps - 1, Math.ceil(0.975 * reps) - 1)], p: Math.min(1, 2 * Math.min(le, ge) / reps), reps: reps, block: block, n: N };
  }
  function holm(ps) { // ps: [{name,p}] → p đã hiệu chỉnh
    var o = ps.map(function (x, i) { return { i: i, p: x.p }; }).sort(function (a, b) { return a.p - b.p; }), m = o.length, adj = new Array(m), run = 0;
    o.forEach(function (x, k) { run = Math.max(run, Math.min(1, (m - k) * x.p)); adj[x.i] = run; });
    return adj;
  }

  return { VERSION: VERSION, IDS: IDS, SEARCH_IDS: SEARCH_IDS, NAMES: NAMES, WEIGHTS: W, DEFAULT_CFG: DEFAULT_CFG,
    parseCSV: parseCSV, validateRows: validateRows, revision: revision, summary: summary, buildState: buildState, targetInfo: targetInfo,
    scan: scan, order: order, filterOverlap: filterOverlap, dtw: dtw, searchMethods: searchMethods, scratch: function () { return scratch; },
    mlPredictions: mlPredictions, predictTarget: predictTarget, combine: combine, sideOf: sideOf, select: select, v3Select: v3Select, replay: replay,
    metrics: metrics, blockBootstrap: blockBootstrap, holm: holm, rng: rng };
}
if (typeof module !== 'undefined' && module.exports) module.exports = { V4Factory: V4Factory };
