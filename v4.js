/* Xúc Xắc V4.2 · giao diện trong app (20/12 · V4.2). Lõi: v4core.js (dùng chung với trình chạy Node). Nhật ký: v4log.js (IndexedDB v2, chỉ ghi thêm).
   Sửa so với V4.0: (1) RF/XGB học theo lịch cố định 400/200, cache riêng, không chờ V3; (2) độ phủ tính theo QUYẾT ĐỊNH, một hàm chấm chung;
   (3) đính chính là chuỗi sự kiện, không mất khi kết quả đổi qua lại; (4) bằng chứng lấy từ evidence.json, xét hai cận khoảng.
   Thêm: chạy song song B3, B7, C1, C6 (thử nghiệm, có công tắc), không thay mặc định A2. */
'use strict';
/* ---------- V4.2.1 · P1-A: MỘT hàm tổng hợp nhật ký trực tiếp dùng chung cho khung Kiểm chứng, Thử nghiệm, Nhật ký, ô Tổng hợp, CSV ----------
   Lọc phạm vi TRƯỚC (kho, chế độ, chiến lược, phiên bản mô hình, cấu hình, bỏ bản cũ legacy) rồi mới nhóm theo mã đích.
   Không có dòng trong phạm vi → trả mẫu số 0 (giao diện hiện "Chưa có dữ liệu"), KHÔNG tự lấy nhóm khác. */
window.V4Sum = (() => {
  if (typeof V4Factory !== 'function') return null;
  const C = V4Factory(null);
  // chuẩn hóa một bản ghi (từ IndexedDB hoặc CSV): nhãn Tài=1, Xỉu=0, trống=null; p hữu hạn trong [0,1] hoặc null; legacy chỉ true khi thật sự true
  const lab = v => v === 1 || v === 0 ? v : v === 'Tài' || v === '1' || v === 1 ? 1 : v === 'Xỉu' || v === '0' ? 0 : null;
  const num = v => { if (v === null || v === undefined || v === '' || typeof v === 'boolean') return null; const x = typeof v === 'number' ? v : Number(String(v).trim().replace(',', '.')); return Number.isFinite(x) ? x : null; };
  const bool = v => v === true || v === 'true' || v === 'TRUE' || v === '1' || v === 1;
  function norm(r) {
    const f = r.f || r, h = r.head === undefined ? null : r.head, int = v => { const x = num(v); return x == null ? null : Math.trunc(x); };
    return { fk: f.fk || null, kho: int(f.kho), target: int(f.target), strategy: f.strategy || null, mode: f.mode || (bool(f.legacy) ? 'live' : null), model_version: f.model_version || null,
      config_id: f.config_id || null, legacy: bool(f.legacy), created: f.created_at_utc || null, p: num(f.p_tai),
      first: h ? lab(h.first) : lab(f.cham_lan_dau), label: h ? lab(h.label) : lab(f.nhan_hieu_luc), withdrawn: h ? (h.label == null && h.first != null) : (lab(f.cham_lan_dau) != null && lab(f.nhan_hieu_luc) == null) };
  }
  // CSV xuất từ tab Nhật ký → [{f, head}] (dùng cho nhập kiểm thử/đối chiếu); giữ nguyên giá trị gốc, chuẩn hóa khi tổng hợp
  function parseCSV(text) {
    const t = String(text).replace(/^\ufeff/, ''), out = []; let row = [], cell = '', q = false;
    for (let i = 0; i < t.length; i++) { const c = t[i];
      if (q) { if (c === '"') { if (t[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; }
      else if (c === '"') q = true; else if (c === ',') { row.push(cell); cell = ''; } else if (c === '\n' || c === '\r') { if (c === '\r' && t[i + 1] === '\n') i++; row.push(cell); out.push(row); row = []; cell = ''; } else cell += c; }
    if (cell !== '' || row.length) { row.push(cell); out.push(row); }
    const H = out.shift() || []; return out.filter(r => r.length > 1).map(r => { const o = {}; H.forEach((h, i) => o[h] = r[i] === undefined ? '' : r[i]); return o; });
  }
  function fromCSV(text) { return parseCSV(text).map(o => ({ f: o, head: { first: lab(o.cham_lan_dau), label: lab(o.nhan_hieu_luc) } })); }
  const inScope = (x, sc) => (sc.kho == null || x.kho === sc.kho) && (sc.mode == null || x.mode === sc.mode) && (!sc.strategy || x.strategy === sc.strategy)
    && (sc.model_version == null || x.model_version === sc.model_version) && (sc.config_id == null || x.config_id === sc.config_id) && (sc.includeLegacy || !x.legacy);
  // scope: {kho, mode:'live', strategy, model_version, config_id, includeLegacy, label:'first'|'effective', lastId (mã lớn nhất đã có trong dữ liệu)}
  function summarize(records, scope) {
    const sc = Object.assign({ mode: 'live', label: 'first', includeLegacy: false }, scope || {}), byT = new Map(); let dupSame = 0, conflicts = 0;
    for (const r of records) { const x = norm(r); if (x.target == null || !inScope(x, sc)) continue;
      const k = x.kho + '|' + x.target + '|' + x.strategy + '|' + x.model_version, o = byT.get(k);
      if (!o) { byT.set(k, x); continue; }
      if (o.p === x.p && o.first === x.first && o.label === x.label) { dupSame++; continue; }
      conflicts++; const q = o.first !== x.first || o.label !== x.label; // nhãn mâu thuẫn → cách ly; chỉ khác dự báo → giữ bản ghi sớm nhất
      if ((x.created || '~') < (o.created || '~')) { x.conflict = true; x.quarantine = q || o.quarantine; byT.set(k, x); } else { o.conflict = true; o.quarantine = q || o.quarantine; } }
    let N = 0, nProb = 0, sumB = 0, decided = 0, hits = 0, pending = 0, missing = 0, withdrawn = 0, quarantined = 0, total = 0;
    for (const x of byT.values()) { total++;
      if (x.quarantine) { quarantined++; continue; }
      const y = sc.label === 'first' ? x.first : x.label;
      if (y !== 0 && y !== 1) { if (x.withdrawn && sc.label !== 'first') withdrawn++; else if (sc.lastId != null && x.target <= sc.lastId) missing++; else pending++; continue; }
      if (x.withdrawn) withdrawn++;
      N++; const c = C.classifyP(x.p); if (c.prob) { nProb++; sumB += (x.p - y) ** 2; }
      if (c.side !== 0 && c.side !== 1) continue; decided++; if (c.side === y) hits++; }
    return { scope: sc, total, N, decided, hits, acc: decided ? hits / decided : null, coverage: N ? decided / N : null, nProb, brier: nProb ? sumB / nProb : null,
      pending, missing, withdrawn, dupSame, conflicts, quarantined };
  }
  // so hai nhóm trên GIAO mã đích có cùng nhãn (bảng so sánh tách khỏi thống kê từng nhóm)
  function compare(records, scA, scB) {
    const pick = sc => { const m = new Map(); records.forEach(r => { const x = norm(r); if (x.target != null && inScope(x, Object.assign({ mode: 'live', includeLegacy: false }, sc))) m.set(x.kho + '|' + x.target, x); }); return m; };
    const A = pick(scA), B = pick(scB), lb = scA.label || 'first', common = [];
    for (const [k, a] of A) { const b = B.get(k); if (!b) continue; const ya = lb === 'first' ? a.first : a.label, yb = lb === 'first' ? b.first : b.label; if ((ya === 0 || ya === 1) && ya === yb) common.push({ target: a.target, y: ya, a: C.sideOf(a.p), b: C.sideOf(b.p) }); }
    return { n: common.length, aHits: common.filter(c => c.a === c.y).length, bHits: common.filter(c => c.b === c.y).length, targets: common.map(c => c.target) };
  }
  return { norm, parseCSV, fromCSV, summarize, compare, lab };
})();
window.v4Update = (() => {
  const LOCK = window.V4_LOCKED, root = document.getElementById('ai4');
  if (!LOCK || !root || typeof V4Factory !== 'function' || typeof V3Factory !== 'function' || !window.V4Log) return null;
  const C0 = V4Factory(null), IDS = C0.IDS, NAMES = C0.NAMES, CODE_VER = C0.VERSION + '+' + LOCK.config_id, L4 = window.V4Log;
  window.V4_MODEL_VERSION = CODE_VER; // phiên bản mô hình đang dùng (bản vá giao diện/nhật ký 4.2.1 giữ nguyên vì đầu ra dự báo không đổi)
  const PAR = ['A2', 'B3', 'B7', 'C1', 'C6', 'E2'], PNAME = { A2: 'A2 · bộ chọn mặc định', B3: 'B3 · chọn RF/XGB', B7: 'B7 · RF/XGB/KNN/DTW', C1: 'C1 · 50% B3 + 50% B7', C6: 'C6 · theo 100 bất đồng', E2: 'E2 · B7 khi KNN/DTW đủ mẫu gần (V4.3)' };
  const $ = s => root.querySelector(s), esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const pc1 = x => x == null ? '–' : (100 * x).toFixed(1).replace('.', ',') + '%', pct = (a, b) => b ? pc1(a / b) : '–', f4 = x => x == null ? '–' : x.toFixed(4).replace('.', ',');
  const vi = n => Number(n).toLocaleString('vi-VN'), sideTxt = s => s === 1 ? 'Tài' : s === 0 ? 'Xỉu' : s === -1 ? 'Hòa' : '–';
  const cfgOf = k => Object.assign({}, C0.DEFAULT_CFG, LOCK.params || {}, { config_id: LOCK.config_id, methods: LOCK.kho[k], disabled: [] });
  const COL = (typeof CV !== 'undefined' && CV.length === 3) ? CV : ['#9b3fd1', '#d9343a', '#1e9e57']; // tím, đỏ, xanh
  const parOn = () => { try { return localStorage.getItem('xucxac.v42.parallel') !== '0'; } catch (e) { return true; } };

  /* ---------- Web Worker dựng từ chính mã lõi ---------- */
  function workerMain(C) {
    var mem = {}, jobs = {}, RS = {};
    function compactSM(sm) { var o = {}; for (var k in sm) { var x = sm[k]; o[k] = { s: x.status, p: x.p, n: x.n, a: x.a, L: x.L, K: x.K, r: x.reason }; } return o; }
    function expandSM(c) { var o = {}; for (var k in c) { var x = c[k]; o[k] = { status: x.s, p: x.p, n: x.n, a: x.a, L: x.L, K: x.K, reason: x.r }; } return o; }
    function firstDiff(a, b) { if (!a) return 0; var m = Math.min(a.length, b.length); for (var i = 0; i < m; i++) { var x = a[i], y = b[i]; if (x[0] !== y[0] || x[1] !== y[1] || x[2] !== y[2] || x[3] !== y[3]) return i; } return m; }
    function predict(d) {
      var t0 = Date.now(), rows = d.rows, cfg = d.cfg, st = C.buildState(rows), n = rows.length, cache = d.cache && d.cache.code === d.code ? d.cache : null;
      var fd = cache ? firstDiff(cache.rows, rows) : 0, sm = new Array(n + 1), reused = 0;
      if (cache) for (var t = cfg.init_rows; t <= fd && t < cache.sm.length; t++) if (cache.sm[t]) { sm[t] = cache.sm[t]; reused++; }
      var todo = 0; for (t = cfg.init_rows; t <= n; t++) if (!sm[t]) todo++;
      var done = 0;
      for (t = cfg.init_rows; t <= n; t++) {
        if (sm[t]) continue;
        sm[t] = compactSM(C.searchMethods(st, t, cfg, false)); done++;
        if (done % 200 === 0) postMessage({ id: d.id, type: 'progress', stage: 'Tìm mẫu', done: done, total: todo });
        if (done % 1500 === 0) postMessage({ id: d.id, type: 'checkpoint', cache: { code: d.code, rows: rows, sm: sm } });
      }
      // RF/XGB: lịch cố định (mốc 400, bước 200); cache riêng V4.2, độc lập cache V3
      var mc = new Map(Object.entries(d.mlcache || {})), mlAdd = {}, mlTot = 0, tSM = Date.now() - t0, tML0 = Date.now();
      var ml = C.mlPredictions(st, d.kho, { get: function (k) { return mc.get(k); }, set: function (k, v) { mc.set(k, v); mlAdd[k] = v; postMessage({ id: d.id, type: 'mlsave', key: k, v: v }); } }, function (a, b) { mlTot = b; postMessage({ id: d.id, type: 'progress', stage: 'RF/XGB (khối 200 dòng)', done: a, total: b }); }, cfg);
      // V4.2 tăng tốc: chạy tuần tự NỐI TIẾP. Các mục tiêu đã biết nhãn (t ≤ n−1) chỉ phụ thuộc phần dữ liệu trước nó,
      // nên giữ trạng thái (lịch sử bộ chọn, luồng song song, đếm trạng thái, cửa sổ 1.000) và chỉ chạy thêm các mục tiêu mới.
      // Mục tiêu đang chờ (t = n) chạy trên bản sao, không làm đổi trạng thái giữ lại. Dữ liệu cũ bị sửa → chạy lại từ đầu.
      var pf = function (t) { return C.combine(st, t, cfg, ml, t < cfg.init_rows ? null : expandSM(sm[t])); };
      var okR = function (R) { return R && R.key === d.code && R.n0 >= 1 && R.n0 <= n && C.revision(rows.slice(0, R.n0)) === R.rev0; };
      var R = RS[d.kho]; RS[d.kho] = null;
      if (!okR(R)) { R = null; var S = d.rstate; if (okR(S)) { var rn = C.makeRunner(cfg); rn.restore(S.runner); R = { key: S.key, n0: S.n0, rev0: S.rev0, hist: S.hist, current: S.current, runner: rn, states: S.states, win: S.win, saved: S.n0 }; } }
      if (!R) R = { key: d.code, n0: 1, rev0: null, hist: [], current: null, runner: C.makeRunner(cfg), states: {}, win: [], saved: 0 };
      var tML = (Date.now() - tML0) / 1000, resumedFrom = R.n0, tR = Date.now();
      var out = C.replay(st, d.kho, cfg, ml, { from: R.n0, to: n - 1, hist: R.hist, current: R.current, predictFn: pf,
        onRow: function (r) {
          R.states[r.state] = (R.states[r.state] || 0) + 1;
          if (r.t < cfg.init_rows) return;
          var now = {}; for (var i = 0; i < C.IDS.length; i++) now[C.IDS[i]] = r.models[C.IDS[i]].p;
          var o = R.runner.decide(now, r.t);
          if (r.actual != null) {
            R.win.push({ t: r.t, target: r.target, y: r.actual, p: now, sel: r.sel && r.sel.status === 'ok' ? [r.sel.selected, r.sel.p] : null, maj: r.base.MAJ600, v3: r.v3 ? r.v3.p : null,
              s: { B3: o.B3.p, B7: o.B7.p, C1: o.C1.p, C6: o.C6.p }, agree: o._agree });
            if (R.win.length > 1000) R.win.shift();
            R.runner.learn(now, o, r.actual);
          }
        } });
      R.current = out.current; R.n0 = Math.max(R.n0, n); R.rev0 = R.n0 === n ? d.revision : C.revision(rows.slice(0, R.n0));
      var states = Object.assign({}, R.states), win = R.win, last = null, lastOut = null, runner = R.runner;
      C.replay(st, d.kho, cfg, ml, { from: n, to: n, hist: R.hist, current: R.current, predictFn: pf,
        onRow: function (r) {
          states[r.state] = (states[r.state] || 0) + 1; last = r;
          if (r.t < cfg.init_rows) return;
          var now = {}; for (var i = 0; i < C.IDS.length; i++) now[C.IDS[i]] = r.models[C.IDS[i]].p;
          lastOut = R.runner.peek(now, r.t);
        } });
      RS[d.kho] = R;
      var rstate = null;
      if (!d.noPersist && (resumedFrom === 1 || !R.saved || n - R.saved >= 100)) { rstate = { key: R.key, n0: R.n0, rev0: R.rev0, hist: R.hist, current: R.current, runner: R.runner.snapshot(), states: R.states, win: R.win }; R.saved = R.n0; }
      var replaySecs = (Date.now() - tR) / 1000;
      var latest = C.predictTarget(st, n, cfg, ml, true);
      mem[d.kho] = { revision: d.revision, rows: rows, st: st };
      var models = {}; for (var k in latest.models) { var x = latest.models[k]; models[k] = { status: x.status, p: x.p, n: x.n, a: x.a, raw: x.raw, L: x.L, K: x.K, reason: x.reason, before: x.before, after: x.after, trained_rows: x.trained_rows }; }
      var strat = null;
      if (lastOut) { strat = { agree: lastOut._agree, n_dis: lastOut._ndis, switches: runner.state().switches }; ['B3', 'B7', 'C1', 'C6'].forEach(function (k) { var v = lastOut[k]; strat[k] = { p: v.p, id: v.id || null, w: v.w == null ? null : v.w, warmup: !!v.warmup, reason: v.reason || null }; });
        // V4.3 · E2 (thử nghiệm): nhận B7 chỉ khi B7 chọn KNN/DTW, đủ ≥ min_n mẫu và trung vị khoảng cách ≤ ngưỡng đã khóa theo kho; còn lại dùng B3
        if (d.e2) { var ED = C.e2Decide(lastOut.B7, lastOut.B3, function (id) { var z = C.searchMethods(st, n, cfg, true, [id])[id] || {}; return (id === 'DTW' ? z.dtw : (z.samples || []).map(function (q) { return q.d.knn; })) || []; }, d.e2.th, d.e2.min_n);
          ED.e2.rule = d.e2.id; strat.E2 = { p: ED.p, id: ED.id, w: null, warmup: false, reason: ED.reason, e2: ED.e2 }; } }
      postMessage({ id: d.id, type: 'predict', kho: d.kho, revision: d.revision, request_id: d.request_id, target: latest.target, last_id: rows[n - 1][0],
        status: last.state, sel: last.sel, models: models, v3: last.v3, base: last.base, states: states, win: win, strat: strat, ml_reason: ml.reason || null, ml_from: ml.from, ml_missing: ml.missing || [],
        reused: reused, computed: todo, diag: { fd: fd, fdId: cache && fd < cache.rows.length && fd < n ? rows[fd][0] : null, hadCache: !!cache, cacheRows: cache ? cache.rows.length : 0, smSecs: tSM / 1000, mlTot: mlTot, mlNew: Object.keys(mlAdd).length, mlSecs: tML }, seconds: (Date.now() - t0) / 1000, cache: { code: d.code, rows: rows, sm: sm }, mlAdd: mlAdd, rstate: rstate, resumed_from: resumedFrom, replay_seconds: replaySecs });
    }
    function neighbors(d) {
      var M = mem[d.kho]; if (!M || M.revision !== d.revision) throw new Error('Dữ liệu đã đổi, đang tính lại – thử lại sau giây lát.');
      var end = M.rows.length; if (d.end_id != null) { end = -1; for (var i = 0; i < M.rows.length; i++) if (M.rows[i][0] === d.end_id) { end = i + 1; break; } if (end < 0) throw new Error('Không có mã #' + d.end_id + ' trong kho.'); }
      var st = end === M.rows.length ? M.st : C.buildState(M.rows.slice(0, end)); // cắt lịch sử tại mốc trước khi tìm
      var cfg = JSON.parse(JSON.stringify(d.cfg)); cfg.methods[d.method] = { L: d.L, K: d.K };
      var r = C.searchMethods(st, end, cfg, true, [d.method])[d.method], L = d.L, rowAt = function (j) { var x = st.rows[j]; return [x[0], x[1], x[2], x[3]]; };
      var q = []; if (r.status !== 'no_context') for (i = end - L; i < end; i++) q.push(rowAt(i));
      if (r.samples) r.samples.forEach(function (s) { s.rows = []; for (var u = s.j; u <= s.j + L; u++) s.rows.push(rowAt(u)); });
      postMessage({ id: d.id, type: 'neighbors', kho: d.kho, revision: d.revision, end_id: st.rows[end - 1][0], target: st.rows[end - 1][0] + 1, L: L, K: d.K, method: d.method, res: r, query: q });
    }
    // Phòng kiểm thử: chạy tuần tự theo khối, tạm dừng/tiếp tục/hủy giữ điểm lưu
    function backtest(d) {
      var rows = d.rows, cfg = d.cfg, st = C.buildState(rows), n = rows.length, dev = Math.floor(n * 0.8);
      postMessage({ id: d.id, type: 'progress', stage: 'RF/XGB', done: 0, total: 1 });
      var ml = C.mlPredictions(st, d.kho, null, function (a, b) { postMessage({ id: d.id, type: 'progress', stage: 'RF/XGB (khối 200 dòng)', done: a, total: b }); }, cfg);
      jobs[d.id] = { st: st, ml: ml, cfg: cfg, kho: d.kho, n: n, dev: dev, t: 1, hist: [], current: null, recs: [], paused: false, cancelled: false, t0: Date.now(), runner: C.makeRunner(cfg) };
      step(d.id);
    }
    function step(id) {
      var J = jobs[id]; if (!J || J.paused || J.cancelled) return;
      var to = Math.min(J.n, J.t + 99);
      var r = C.replay(J.st, J.kho, J.cfg, J.ml, { from: J.t, to: to, hist: J.hist, current: J.current, onRow: function (rec) {
        var now = {}; C.IDS.forEach(function (k) { now[k] = rec.models[k].p; });
        var pre = J.runner.state().n_hist, o = rec.t >= J.cfg.init_rows ? J.runner.decide(now, rec.t) : null, info = C.targetInfo(J.st, rec.t);
        J.recs.push({ t: rec.t, target: rec.target, last: rec.last_observed, y: rec.actual, state: rec.state, split: rec.t < J.dev ? 'dev' : 'eval', common: info.valid && rec.t >= J.cfg.min_rows_selector && pre >= J.cfg.window ? 1 : 0,
          sel: rec.sel && rec.sel.status === 'ok' ? [rec.sel.selected, rec.sel.p, rec.sel.reason] : null, m: C.IDS.map(function (k) { var x = rec.models[k]; return [x.status, x.p, x.n, x.a, x.L, x.K]; }),
          maj: rec.base.MAJ600, v3: rec.v3 ? [rec.v3.side, rec.v3.p] : null, s: o ? { B3: o.B3.p, B7: o.B7.p, C1: o.C1.p, C6: o.C6.p } : null });
        if (o && info.valid) J.runner.learn(now, o, info.actual); } });
      J.hist = r.hist; J.current = r.current; J.t = to + 1;
      postMessage({ id: id, type: 'progress', stage: 'Chạy tuần tự', done: to, total: J.n, scored: J.hist.length, secs: (Date.now() - J.t0) / 1000 });
      if (J.t > J.n) { finish(id); return; }
      setTimeout(function () { step(id); }, 0);
    }
    function finish(id) {
      var J = jobs[id], R = J.recs, out = { states: {}, splits: {} };
      R.forEach(function (r) { out.states[r.state] = (out.states[r.state] || 0) + 1; });
      ['dev', 'eval', 'common'].forEach(function (sp) {
        var rs = R.filter(function (r) { return r.y != null && r.t >= J.cfg.init_rows && (sp === 'common' ? r.common : r.split === sp); }), M = {};
        var sw = function (f) { return C.scoreWindow(rs.map(function (r) { return { p: f(r), y: r.y }; })); };
        M.A2 = sw(function (r) { return r.sel ? r.sel[1] : null; });
        C.IDS.forEach(function (k, i) { M[k] = sw(function (r) { return r.m[i][1]; }); });
        ['B3', 'B7', 'C1', 'C6'].forEach(function (k) { M[k] = sw(function (r) { return r.s ? r.s[k] : null; }); });
        var side = function (f) { var h = 0, d = 0; rs.forEach(function (r) { var s = f(r); if (s === 0 || s === 1) { d++; if (s === r.y) h++; } }); return { N: rs.length, nProb: 0, nDecided: d, hits: h, decision_coverage: rs.length ? d / rs.length : null, accuracy: d ? h / d : null, hits_over_all: rs.length ? h / rs.length : null, brier_real: null, brier_rank: null }; };
        M.MAJ = side(function (r) { return r.maj; }); M.V3 = side(function (r) { return r.v3 ? r.v3[0] : null; });
        var seg = [], s = 0, prev = null; rs.forEach(function (r) { if (prev != null && r.target !== prev + 1) s++; prev = r.target; seg.push(s); });
        var hitOf = function (p, y) { var c = C.classifyP(p); return c.side === y ? 1 : 0; };
        var dd = rs.map(function (r) { return hitOf(r.sel ? r.sel[1] : null, r.y) - (r.maj === r.y ? 1 : 0); });
        M.boot = rs.length ? { b20: C.blockBootstrap(dd, seg, 20, 2000, 20261220), b10: C.blockBootstrap(dd, seg, 10, 2000, 20261220), b50: C.blockBootstrap(dd, seg, 50, 2000, 20261220) } : null;
        out.splits[sp] = M;
      });
      out.seconds = (Date.now() - J.t0) / 1000; out.n = J.n; out.ml_reason = J.ml.reason || null; out.switches = J.runner.state().switches;
      postMessage({ id: id, type: 'backtest', summary: out, recs: R }); delete jobs[id];
    }
    onmessage = function (e) {
      var d = e.data;
      try {
        if (d.type === 'predict') predict(d);
        else if (d.type === 'neighbors') neighbors(d);
        else if (d.type === 'backtest') backtest(d);
        else if (d.type === 'pause') { if (jobs[d.id]) { jobs[d.id].paused = true; postMessage({ id: d.id, type: 'paused', at: jobs[d.id].t }); } }
        else if (d.type === 'resume') { if (jobs[d.id]) { jobs[d.id].paused = false; jobs[d.id].cancelled = false; step(d.id); } }
        else if (d.type === 'cancel') { if (jobs[d.id]) { jobs[d.id].cancelled = true; postMessage({ id: d.id, type: 'cancelled', at: jobs[d.id].t }); } }
      } catch (x) { postMessage({ id: d.id, type: 'error', of: d.type, err: String(x && x.message || x) }); }
    };
  }
  const SRC = 'var V3F=(' + V3Factory.toString() + ');var V4F=(' + V4Factory.toString() + ');(' + workerMain.toString() + ')(V4F(V3F));';
  const mkWorker = () => new Worker(URL.createObjectURL(new Blob([SRC], { type: 'text/javascript' })));
  let wP = null, wJ = null, busyK = null, again = false; const rHave = new Set(); // kho nào worker hiện tại đã giữ trạng thái chạy nối tiếp

  /* ---------- trạng thái giao diện ---------- */
  let lastDiag = '', gen = 0, cur = { k: 1, rows: [], rev: '' }, res = null, busy = false, timer = null, lastSig = '', tab = 'ov', rkWin = 600, mySeq = 0, logErr = '';
  const setSum = h => { const el = document.getElementById('tsum-v4'); if (el) el.innerHTML = h; };
  const stateEl = $('#v4state'); function say(t) { stateEl.textContent = t; }
  L4.onBlocked(() => { logErr = 'Nhật ký V4 đang chờ nâng cấp: hãy đóng các tab app cũ rồi tải lại.'; drawLogBanner(); });
  L4.onVersionChange(() => { logErr = 'Một tab khác đang nâng cấp nhật ký V4 – tải lại trang để dùng bản mới.'; drawLogBanner(); });
  function drawLogBanner() { const el = $('#v4lgerr'); if (el) { el.textContent = logErr; el.hidden = !logErr; } }
  root.querySelectorAll('.v4tabs button').forEach(b => b.addEventListener('click', () => { tab = b.dataset.tab; root.querySelectorAll('.v4tabs button').forEach(x => x.setAttribute('aria-selected', x === b)); root.querySelectorAll('.v4pane').forEach(p => p.hidden = p.dataset.pane !== tab); if (tab === 'lg') drawLog(); if (tab === 'rk') drawRank(); if (tab === 'ex') drawPar(); }));

  /* ---------- bằng chứng: lấy từ evidence (sinh sau khi chạy), xét hai cận ---------- */
  function evidenceText(k) {
    const E = LOCK.evidence && LOCK.evidence[k]; if (!E) return { head: 'Chưa xác nhận lợi thế', note: 'Kho này chưa có kết quả kiểm thử đã khóa.' };
    const where = E.lo_pp > 0 ? 'cận dưới > 0' : E.hi_pp < 0 ? 'cận trên < 0' : 'khoảng chứa 0', ok = E.lo_pp > 0 && E.holm_p < 0.05;
    const same = res && res.revision === E.revision;
    return { head: ok ? 'Có tín hiệu hồi cứu – chờ kiểm chứng trên phiên mới' : 'Chưa xác nhận lợi thế',
      note: `Bằng chứng lịch sử ${E.date} (${E.kind}), dữ liệu ${vi(E.rows)} dòng, phiên bản ${E.revision}${same ? '' : ' – khác dữ liệu hiện tại, chỉ là mốc cũ'}: A2 đúng ${E.a2[0]}/${E.a2[1]}, đa số 600 đúng ${E.maj[0]}/${E.maj[1]} trên 20% cuối; chênh ${E.diff_pp.toFixed(2).replace('.', ',')} điểm %, khoảng 95% [${E.lo_pp.toFixed(2).replace('.', ',')}; ${E.hi_pp.toFixed(2).replace('.', ',')}] (${where}), p Holm ${E.holm_p.toFixed(3).replace('.', ',')}.` };
  }
  const winScore = (W, f) => C0.scoreWindow(W.map(w => ({ p: f(w), y: w.y })));

  /* ---------- A. Thẻ tổng quan ---------- */
  function drawOverview() {
    const el = $('#v4ov'), k = cur.k;
    if (!res) { el.innerHTML = ''; return; }
    const sel = res.sel, m = sel && sel.status === 'ok' ? res.models[sel.selected] : null, side = m ? C0.sideOf(sel.p) : null;
    const row = sel && sel.table ? sel.table.find(r => r.id === sel.selected) : null, W = res.win.slice(-600), majHits = W.filter(w => w.maj === w.y).length, E = evidenceText(k);
    el.innerHTML = `<div class="v4head"><strong>${esc(E.head === 'Chưa xác nhận lợi thế' ? 'Không đủ tín hiệu' : E.head)}</strong><span>${esc(E.head)}</span></div>
<dl class="v4kv"><dt>Kho</dt><dd>Kho ${k}</dd><dt>Mã đích</dt><dd>#${res.target}</dd><dt>Mã mới nhất</dt><dd>#${res.last_id}</dd><dt>Phiên bản dữ liệu</dt><dd><code>${esc(res.revision)}</code></dd>
<dt>Trạng thái tính</dt><dd>${esc(sel && sel.status === 'ok' ? 'đã tính xong, có lựa chọn' : 'không đủ dữ liệu cho bộ chọn')} · ${res.seconds.toFixed(1).replace('.', ',')} giây (dùng lại ${vi(res.reused)}, tính mới ${vi(res.computed)} mục tiêu)</dd>
<dt>Phương pháp dẫn đầu (A2)</dt><dd>${m ? esc(NAMES[sel.selected]) + ' (' + sel.selected + ')' : '–'}</dd>
<dt>Số đúng / 600 lượt</dt><dd>${row ? `${row.hits}/600 · đã chọn phía ${row.decided} · phủ quyết định ${pc1(row.decision_cover)}` : '–'}</dd>
<dt>Mốc đa số 600 (cùng 600 lượt)</dt><dd>${W.length === 600 ? majHits + '/600' : '–'}</dd>
<dt>Lý do chọn</dt><dd>${esc(sel ? sel.reason : '–')}</dd><dt>Cấu hình</dt><dd><code>${esc(LOCK.config_id)}</code></dd></dl>
<details class="v4sim"><summary>Xem kết quả mô phỏng (không phải khuyến nghị)</summary>
<p>${m ? `Điểm ước tính Tài ${f4(sel.p)} · Xỉu ${f4(1 - sel.p)} → nghiêng <b>${sideTxt(side)}</b>.` : esc(sel ? sel.reason : 'Chưa có lựa chọn')}</p>
<p>${esc(E.note)}</p><p>Độ phủ xác suất ${row ? pc1(row.prob_cover) : '–'} (lượt có điểm, kể cả hòa) khác độ phủ quyết định (lượt có chọn phía). Điểm (a+1)/(n+2) là phép làm trơn, chưa chứng minh là xác suất đúng. Không suy ra lợi nhuận từ tỷ lệ đúng.</p></details>`;
    setSum(cur.rows.length < 1000 ? 'cần ≥ 1.000 phiên' : (E.head === 'Chưa xác nhận lợi thế' ? 'Không đủ tín hiệu' : 'Chờ kiểm chứng'));
  }

  /* ---------- C. Bảng xếp hạng (một hàm chấm chung) ---------- */
  function drawRank() {
    const el = $('#v4rk'); if (!res) { el.innerHTML = '<p>Chưa có kết quả.</p>'; return; }
    const W = res.win.slice(-rkWin), N = W.length, maj = W.filter(w => w.maj === w.y).length, T = new Map((res.sel && res.sel.table || []).map(r => [r.id, r]));
    const line = (name, cfgTxt, f, st, extra) => { const s = winScore(W, f);
      return `<tr><td>${esc(name)}</td><td>${esc(cfgTxt)}</td><td>${s.hits}/${s.N}</td><td>${s.nDecided}</td><td title="Độ phủ xác suất ${pc1(s.prob_coverage)}">${pc1(s.decision_coverage)}</td><td>${f4(s.brier_real)}</td><td>${s.hits - maj > 0 ? '+' : ''}${s.hits - maj}</td><td>${esc(extra || '')}</td><td>${esc(st)}</td></tr>`; };
    let rowsH = IDS.map(id => { const m = res.models[id], c = LOCK.kho[cur.k][id] || {}, t = T.get(id);
      return line(NAMES[id] + ' (' + id + ')', c.L ? 'L=' + c.L + (c.K ? ', K=' + c.K : '') : id === 'ENS' ? 'TB RF, XGB, KNN' : 'cấu hình V3, lịch 400/200', w => w.p[id], t && t.why ? 'bị loại: ' + t.why : m.status === 'ok' ? 'sẵn sàng' : (m.reason || m.status), m.trained_rows ? 'học đến dòng ' + vi(m.trained_rows) : (c.L ? 'chỉ mục cập nhật mỗi phiên' : '')); }).join('');
    rowsH += line('V3 gốc (RF/XGB/Ensemble)', 'quy tắc V3', w => w.v3, 'đối chứng riêng', '0,5 tính là Tài');
    rowsH += line('Bộ tự chọn A2 (mặc định)', 'mục 8 + sửa độ phủ', w => w.sel ? w.sel[1] : null, 'kết quả chính', '');
    el.innerHTML = `<p class="v4note">${N} mục tiêu gần nhất đã có kết quả. Mốc đa số 600 đúng ${maj}/${N}. "Đã chọn" là số lượt có chọn phía; "Phủ" là độ phủ quyết định (rê chuột/ấn giữ để xem độ phủ xác suất). Brier chỉ tính lượt có điểm. Đổi cửa sổ xem không làm đổi bộ chọn (luôn dùng 600).</p>
<div class="v4tw"><table class="v4t"><thead><tr><th>Phương pháp</th><th>Cấu hình</th><th>Đúng/lượt</th><th>Đã chọn</th><th>Phủ</th><th>Brier</th><th>± mốc</th><th>Lần học</th><th>Trạng thái</th></tr></thead><tbody>${rowsH}</tbody></table></div>`;
  }
  $('#v4rkw').addEventListener('change', e => { rkWin = +e.target.value; drawRank(); });

  /* ---------- F. Thử nghiệm chạy song song (B3, B7, C1, C6) ---------- */
  $('#v4par').checked = parOn();
  $('#v4par').addEventListener('change', e => { try { localStorage.setItem('xucxac.v42.parallel', e.target.checked ? '1' : '0'); } catch (_) {} drawPar(); });
  async function drawPar() {
    const el = $('#v4ex'); if (!res || !res.strat) { el.innerHTML = '<p class="v4note">Chưa có kết quả (cần ≥ 1.000 phiên và 600 mục tiêu đã chấm).</p>'; return; }
    const S = res.strat, W = res.win.slice(-600), on = parOn();
    const k0 = cur.k, H = await L4.history(k0); if (k0 !== cur.k) return; // đổi kho giữa lúc đọc → bỏ
    const last = cur.rows.length ? cur.rows[cur.rows.length - 1][0] : null, live = {};
    PAR.forEach(k => live[k] = window.V4Sum.summarize(H, { kho: k0, strategy: k, model_version: CODE_VER, config_id: LOCK.config_id, label: 'first', lastId: last }));
    const r = (k, p, extra) => { const L = live[k]; if (k === 'E2') return `<tr><td>${esc(PNAME[k])}</td><td>${p == null ? '–' : f4(p)}</td><td>${sideTxt(C0.sideOf(p))}</td><td colspan="3">hồi cứu 2 kho (báo cáo 21/12): 4.853/9.668 toàn kỳ, 1.206/2.334 ở 20% cuối</td><td>${L.N ? L.hits + '/' + L.decided + (L.decided < L.N ? ' (' + L.N + ' có nhãn)' : '') : 'chưa có dữ liệu'}</td><td>${esc(extra || '')}</td></tr>`;
      const s = winScore(W, w => k === 'A2' ? (w.sel ? w.sel[1] : null) : w.s[k]);
      return `<tr><td>${esc(PNAME[k])}</td><td>${p == null ? '–' : f4(p)}</td><td>${sideTxt(C0.sideOf(p))}</td><td>${s.hits}/${s.N}</td><td>${pc1(s.decision_coverage)}</td><td>${f4(s.brier_real)}</td><td>${L.N ? L.hits + '/' + L.decided + (L.decided < L.N ? ' (' + L.N + ' có nhãn)' : '') : 'chưa có dữ liệu'}</td><td>${esc(extra || '')}</td></tr>`; };
    const dis = W.filter(w => w.agree === false).length;
    el.innerHTML = `<p class="v4head2">Chờ kiểm chứng · chưa thay mặc định. ${on ? 'Đang ghi dự báo của 5 luồng thử nghiệm (B3, B7, C1, C6, E2) trước mỗi phiên.' : 'Đã tắt ghi thử nghiệm (nhật ký cũ vẫn giữ).'}</p>
<div class="v4tw"><table class="v4t"><thead><tr><th>Luồng</th><th>Điểm Tài</th><th>Nghiêng</th><th>Hồi cứu 600</th><th>Phủ</th><th>Brier</th><th>Trực tiếp (chấm lần đầu)</th><th>Ghi chú</th></tr></thead><tbody>
${r('A2', res.sel && res.sel.status === 'ok' ? res.sel.p : null, 'mặc định')}${r('B3', S.B3.p, S.B3.id || S.B3.reason)}${r('B7', S.B7.p, S.B7.id || S.B7.reason)}${r('C1', S.C1.p, 'w = 0,5')}${r('C6', S.C6.p, S.C6.warmup ? `đang dùng C1 (mới có ${S.n_dis} bất đồng, cần 100)` : `w = ${S.C6.w}`)}${S.E2 ? r('E2', S.E2.p, S.E2.e2.passed ? `nhận B7 (${S.E2.e2.b7}, ${S.E2.e2.n} mẫu, trung vị ${S.E2.e2.median.toFixed(4)} ≤ ${S.E2.e2.q25.toFixed(4)})` : S.E2.reason) : ''}</tbody></table></div>
<p class="v4note">B3 và B7 ${S.agree ? 'cùng phía' : 'khác phía'} ở phiên tới. Trong 600 mục tiêu gần nhất có ${dis} lượt bất đồng; tổng số bất đồng đã biết ${vi(S.n_dis)}. Kiểm thử hồi cứu (đã xem 20% cuối) không cho thấy luồng nào hơn rõ rệt; chỉ đề xuất đổi mặc định khi có cải thiện ổn định trên phiên mới so với cả hai đối chứng, kiểm soát độ phủ và Brier.</p>`;
  }

  /* ---------- D. Nhật ký (live, chỉ ghi thêm) ---------- */
  /* ---------- V4.2.1 · P1-B: phiên bản nguồn theo THAO TÁC, hàng đợi tuần tự theo kho ---------- */
  const APP_BUILD = 'v4.2.1', known = {}, Q = {}, reconciled = {}, OPQ = 'xucxac.v421.opq';
  const enqueue = (k, fn) => (Q[k] = (Q[k] || Promise.resolve()).then(fn).catch(e => { logErr = 'Nhật ký chưa lưu: ' + (e && e.message || e); drawLogBanner(); }));
  const uuid = () => { try { if (crypto.randomUUID) return crypto.randomUUID(); } catch (e) {} return 'op-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 12); };
  const staleMsg = () => { logErr = 'Tab này đang giữ dữ liệu cũ hơn tab khác – không ghi chấm điểm. Tải lại trang để dùng dữ liệu mới nhất.'; drawLogBanner(); };
  const opqGet = () => { try { return JSON.parse(localStorage.getItem(OPQ) || '[]'); } catch (e) { return []; } };
  const opqSet = a => { try { localStorage.setItem(OPQ, JSON.stringify(a)); return true; } catch (e) { return false; } };
  const afterLog = () => { if (tab === 'lg') drawLog(); if (tab === 'ex') drawPar(); if (window.drawKC34) window.drawKC34(); if (window.v3SigRefresh) window.v3SigRefresh(); };
  async function sendOp(k, op) { // gửi (hoặc gửi lại) đúng một thao tác; lỗi tạm thời: giữ trong hàng đợi bền vững, lần sau gửi lại cùng mã thao tác
    const r = await L4.applyOp(k, op);
    if (r && r.error) { logErr = 'Chấm nhật ký chưa lưu (' + r.error + '): ' + r.msg + ' – sẽ gửi lại cùng thao tác.'; drawLogBanner(); return r; }
    opqSet(opqGet().filter(x => x.op.id !== op.id));
    if (r.stale) { staleMsg(); return r; }
    known[k] = r.seq; reconciled[k] = op.revAfter; mySeq = r.seq; return r;
  }
  // gọi từ index.html sau khi writeRolls LƯU THÀNH CÔNG: chấm ngay, không chờ worker, không phụ thuộc công tắc thử nghiệm hay số dòng
  window.v4OnWrite = (k, put, dels, allAfter, source) => {
    const rows = allAfter.map(([p, d]) => [p, d[0], d[1], d[2]]);
    const op = { id: uuid(), revAfter: C0.revision(rows), source: source || 'app', createdAtUTC: new Date().toISOString(),
      changes: put.map(([p, d]) => ({ target: p, y: d[0] + d[1] + d[2] >= 11 ? 1 : 0, dice: d.join('-') })).concat(dels.map(p => ({ target: p, del: true }))) };
    return enqueue(k, async () => { op.expectedSeq = known[k] == null ? null : known[k]; const q = opqGet(); q.push({ k, op }); opqSet(q); const r = await sendOp(k, op); afterLog(); return r; });
  };
  // khởi động: gửi lại các thao tác dở dang theo đúng thứ tự (cùng mã thao tác → không nhân đôi; tab đã cũ → bị từ chối, phần đối soát sẽ ghi)
  opqGet().forEach(({ k, op }) => enqueue(k, () => sendOp(k, op)));
  // dữ liệu đổi KHÔNG qua thao tác của tab này (tải trang, đồng bộ Sheet, xung đột, tab khác): đồng bộ số rồi đối soát toàn kho
  function reconcile(k, rows, rev) {
    return enqueue(k, async () => {
      const r = await L4.syncRev(k, rev, known[k] == null ? null : known[k]);
      if (r && r.error) { logErr = 'Nhật ký chưa lưu: ' + r.msg; drawLogBanner(); return; }
      if (r.stale) { staleMsg(); return; }
      known[k] = r.seq; mySeq = r.seq; if (reconciled[k] === rev || !rows.length) return;
      const map = new Map(rows.map(x => [x[0], { y: x[1] + x[2] + x[3] >= 11 ? 1 : 0, dice: x[1] + '-' + x[2] + '-' + x[3] }]));
      const sc = await L4.score(k, map, [rows[0][0], rows[rows.length - 1][0]], r.seq, rev);
      if (sc && sc.error) { logErr = 'Chấm nhật ký chưa lưu (' + sc.error + '): ' + sc.msg; drawLogBanner(); return; }
      if (sc && sc.skippedStale === -1) { staleMsg(); return; }
      reconciled[k] = rev; if (sc && sc.added) afterLog();
    });
  }
  // ghi dự báo trực tiếp: chỉ khi kết quả khớp dữ liệu MỚI NHẤT và mã đích chưa có kết quả; 5 luồng ghi trong MỘT giao dịch
  async function journal(k, rows, r) {
    if (r.status !== 'pending') return;
    return enqueue(k, async () => {
      if (cur.k !== k || cur.rev !== r.revision || cur.rows.some(x => x[0] === r.target)) return; // dữ liệu đã đổi / đích đã có kết quả → không ghi dự báo muộn
      const base = { mode: 'live', kho: k, target: r.target, created_at_utc: new Date().toISOString(), last_observed_id: r.last_id, data_revision: r.revision, config_id: LOCK.config_id, model_version: CODE_VER, app_build: APP_BUILD, src_seq: known[k] == null ? null : known[k], time_status: 'ghi_truoc_luc_nhap' };
      const list = [['A2', r.sel && r.sel.status === 'ok' ? { p: r.sel.p, sub: r.sel.selected, reason: r.sel.reason } : { p: null, sub: null, reason: r.sel && r.sel.reason }]];
      if (parOn() && r.strat) ['B3', 'B7', 'C1', 'C6', 'E2'].forEach(s => { const v = r.strat[s]; if (!v) return; list.push([s, { p: v.p, sub: v.id, w: v.w, reason: v.reason || (v.warmup ? 'chưa đủ lịch sử – dùng C1' : null), a: r.strat.B3.p, b: r.strat.B7.p, agree: r.strat.agree, n_dis: r.strat.n_dis, e2: v.e2 || null }]); });
      const items = list.map(([s, v]) => { const fk = k + '|' + r.target + '|' + s + '|' + CODE_VER, side = C0.sideOf(v.p);
        return [fk, Object.assign({}, base, { strategy: s, sub_model: v.sub, p_tai: v.p, predicted_side: sideTxt(side), w: v.w == null ? null : v.w, a: v.a == null ? null : v.a, b: v.b == null ? null : v.b, agree: v.agree, n_dis: v.n_dis, reason: v.reason || null,
          L: s === 'A2' && v.sub && LOCK.kho[k][v.sub] ? LOCK.kho[k][v.sub].L || null : null, K: s === 'A2' && v.sub && LOCK.kho[k][v.sub] ? LOCK.kho[k][v.sub].K || null : null }, v.e2 ? { e2: v.e2 } : {})]; });
      const out = await L4.addForecasts(items);
      if (out && out.error) { logErr = 'Nhật ký chưa lưu (' + out.error + '): ' + out.msg; drawLogBanner(); return; }
      afterLog();
    });
  }
  let logGen = 0;
  const logScope = () => { const v = ($('#v4lgv') || {}).value || 'cur';
    return v === 'old' ? { strategy: 'A2', includeLegacy: true, legacyOnly: true } : v === 'all' ? { strategy: 'A2', includeLegacy: true, all: true } : { strategy: 'A2', model_version: CODE_VER, config_id: LOCK.config_id }; };
  async function drawLog() {
    const el = $('#v4lg'), id = ++logGen, k0 = cur.k, sc = logScope(), H0 = await L4.history(k0);
    if (id !== logGen || k0 !== cur.k) return; // đổi kho / bộ lọc giữa lúc đọc → bỏ kết quả cũ
    const last = cur.rows.length ? cur.rows[cur.rows.length - 1][0] : null, N = window.V4Sum.norm;
    const H = H0.filter(x => { const n = N(x); return n.strategy === 'A2' && (sc.all ? true : sc.legacyOnly ? n.legacy : !n.legacy && n.model_version === CODE_VER && n.config_id === LOCK.config_id); });
    // điểm: từng nhóm phiên bản riêng, KHÔNG gộp
    const vers = [...new Set(H.map(x => (N(x).legacy ? 'legacy|' : '') + (N(x).model_version || '?')))];
    const sumTxt = vers.map(v => { const lg = v.startsWith('legacy|'), mv = lg ? v.slice(7) : v;
      const a = window.V4Sum.summarize(H.filter(x => (N(x).legacy ? 'legacy|' : '') + (N(x).model_version || '?') === v), { kho: k0, strategy: 'A2', includeLegacy: lg, label: 'first', lastId: last }),
        b = window.V4Sum.summarize(H.filter(x => (N(x).legacy ? 'legacy|' : '') + (N(x).model_version || '?') === v), { kho: k0, strategy: 'A2', includeLegacy: lg, label: 'effective', lastId: last });
      return `<b>${esc(lg ? 'Bản cũ ' + mv : mv)}</b>: ${a.decided ? `lần đầu ${a.hits}/${a.decided} (${pct(a.hits, a.decided)}) · hiệu lực ${b.hits}/${b.decided}` : 'chưa có lượt đã chấm'} · ${a.pending} chờ · ${a.missing} thiếu kết quả · ${b.withdrawn} thu hồi${a.conflicts ? ` · ${a.conflicts} xung đột (${a.quarantined} cách ly)` : ''}`; }).join('<br>') || 'Chưa có dữ liệu cho bộ lọc này.';
    let rowsH = '';
    H.sort((a, b) => b.f.target - a.f.target).forEach(({ f, head, events }) => {
      const s = C0.sideOf(f.p_tai), dec = s === 0 || s === 1, ok1 = head && dec && head.first != null ? s === head.first : null;
      const nCorr = events.filter(e => e.type === 'correction').length, other = events.filter(e => /withdraw|restore|data_change/.test(e.type)).length;
      if (rowsH.length < 60000) rowsH += `<tr><td>#${f.target}</td><td>${esc(String(f.created_at_utc || '').replace('T', ' ').slice(0, 19))}</td><td>${esc(f.sub_model || f.selected || '–')}</td><td>${f.p_tai == null ? '–' : f4(f.p_tai)}</td><td>${esc(f.predicted_side)}</td><td>${head ? sideTxt(head.first) : 'chờ'}</td><td>${head ? sideTxt(head.label) : 'chờ'}</td><td>${ok1 == null ? '–' : ok1 ? 'đúng' : 'sai'}${nCorr ? ' · ' + nCorr + ' đính chính' : ''}${other ? ' · ' + other + ' thay đổi khác' : ''}${f.legacy ? ' · bản V4.0' : ''}${events.some(e => e.reconcile) ? ' · cần đối soát' : ''}</td></tr>`; });
    el.innerHTML = `<p class="v4note" id="v4lgerr" ${logErr ? '' : 'hidden'}>${esc(logErr)}</p><p class="v4note">Nhật ký trực tiếp Kho ${k0} (bộ chọn A2) trên máy này – chỉ ghi dự báo trước lúc kết quả được NHẬP vào app (không chứng minh được trước giờ công bố ngoài app). Mỗi phiên bản được chấm riêng, không gộp:<br>${sumTxt}<br>"Lần đầu" chỉ theo kết quả nhập lần đầu; "hiệu lực" theo nhãn hiện tại (thu hồi thì tạm loại). Mỗi lần kết quả đổi là một sự kiện đính chính riêng; dự báo gốc không bị sửa.</p>
<div class="v4tw"><table class="v4t"><thead><tr><th>Mã đích</th><th>Ghi lúc (UTC)</th><th>Phương pháp</th><th>Điểm Tài</th><th>Nghiêng</th><th>Chấm lần đầu</th><th>Nhãn hiệu lực</th><th>Ghi chú</th></tr></thead><tbody>${rowsH || '<tr><td colspan="8">Chưa có dữ liệu cho bộ lọc này.</td></tr>'}</tbody></table></div>`;
  }
  $('#v4lgv') && $('#v4lgv').addEventListener('change', drawLog);
  // CSV tổng hợp theo bộ lọc (cùng hàm tổng hợp với giao diện)
  $('#v4lgs') && $('#v4lgs').addEventListener('click', async () => {
    const k0 = cur.k, H = await L4.history(k0), last = cur.rows.length ? cur.rows[cur.rows.length - 1][0] : null, N = window.V4Sum.norm, rowsOut = [['kho', 'chien_luoc', 'model_version', 'config_id', 'ban_cu', 'loai_nhan', 'co_nhan', 'chon_phia', 'dung', 'ty_le', 'do_phu', 'brier', 'so_diem', 'cho', 'thieu', 'thu_hoi', 'xung_dot', 'cach_ly'].join(',')];
    const groups = new Map(); H.forEach(x => { const n = N(x); const key = [n.strategy, n.model_version, n.config_id, n.legacy].join('|'); if (!groups.has(key)) groups.set(key, n); });
    for (const n of groups.values()) for (const lb of ['first', 'effective']) {
      const S = window.V4Sum.summarize(H, { kho: k0, strategy: n.strategy, model_version: n.model_version, config_id: n.config_id, includeLegacy: n.legacy, label: lb, lastId: last });
      const S2 = S;
      rowsOut.push([k0, n.strategy, n.model_version, n.config_id, n.legacy ? 1 : 0, lb === 'first' ? 'lan_dau' : 'hieu_luc', S2.N, S2.decided, S2.hits, S2.acc == null ? '' : S2.acc.toFixed(6), S2.coverage == null ? '' : S2.coverage.toFixed(6), S2.brier == null ? '' : S2.brier.toFixed(6), S2.nProb, S2.pending, S2.missing, S2.withdrawn, S2.conflicts, S2.quarantined].map(csv).join(','));
    }
    download('V4.2.1-tong-hop-kho' + k0 + '.csv', '\ufeff' + rowsOut.join('\n'), 'text/csv');
  });
  $('#v4lgx').addEventListener('click', async () => {
    const H = await L4.history(cur.k), C1s = ['fk', 'strategy', 'sub_model', 'mode', 'kho', 'target', 'created_at_utc', 'last_observed_id', 'data_revision', 'config_id', 'model_version', 'L', 'K', 'p_tai', 'predicted_side', 'w', 'a', 'b', 'agree', 'n_dis', 'reason', 'legacy', 'app_build', 'src_seq', 'time_status'];
    const L = [[...C1s, 'cham_lan_dau', 'nhan_hieu_luc', 'dung_lan_dau', 'dung_hieu_luc', 'so_dinh_chinh', 'lich_su_su_kien'].join(',')];
    H.forEach(({ f, head, events }) => { const s = C0.sideOf(f.p_tai), d = s === 0 || s === 1;
      L.push([...C1s.map(c => f[c]), head ? sideTxt(head.first) : '', head ? sideTxt(head.label) : '', head && d && head.first != null ? (s === head.first ? 1 : 0) : '', head && d && head.label != null ? (s === head.label ? 1 : 0) : '', events.filter(e => e.type === 'correction').length,
        events.map(e => e.seq + ':' + e.type + ':' + sideTxt(e.before) + '>' + sideTxt(e.after) + '@' + e.createdAtUTC).join(' ')].map(csv).join(',')); });
    download('V4.2-nhat-ky-kho' + cur.k + '.csv', '\ufeff' + L.join('\n'), 'text/csv');
  });
  const csv = v => v == null ? '' : /[",\n]/.test(String(v)) ? '"' + String(v).replace(/"/g, '""') + '"' : String(v);
  function download(name, text, type) { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type })); a.download = name; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 2000); }

  /* ---------- B. Tra biểu đồ tương đồng ---------- */
  let nb = null, nbGen = 0, nbPick = 0, nbShape = false;
  const LS = LOCK.kho[1].TX ? C0.DEFAULT_CFG.Ls : [5], KS = C0.DEFAULT_CFG.Ks;
  $('#v4L').innerHTML = LS.map(L => `<option ${L === 5 ? 'selected' : ''}>${L}</option>`).join('');
  $('#v4K').innerHTML = KS.map(K => `<option ${K === 50 ? 'selected' : ''}>${K}</option>`).join('');
  $('#v4M').innerHTML = C0.SEARCH_IDS.map(id => `<option value="${id}" ${id === 'KNN' ? 'selected' : ''}>${esc(NAMES[id])}</option>`).join('');
  $('#v4nbgo').addEventListener('click', () => searchNb());
  $('#v4nbx').addEventListener('click', () => { nbGen++; nbStatus('Đã hủy.'); });
  $('#v4shape').addEventListener('change', e => { nbShape = e.target.checked; drawNb(); });
  $('#v4nbcsv').addEventListener('click', () => { if (!nb || !nb.res.samples) return;
    const H = ['stt', 'ma_dau', 'ma_cuoi', 'diem_gan', 'd_shape', 'd_delta', 'd_dice', 'd_tx', 'd_peak', 'd_vol', 'd_sum', 'ma_theo_sau', 'tong_theo_sau', 'ket_qua_theo_sau'];
    download('V4-mau-kho' + nb.kho + '-' + nb.method + '-L' + nb.L + '.csv', '\ufeff' + [H.join(',')].concat(nb.res.samples.map((s, i) => [i + 1, s.start, s.end, s.score.toFixed(2), s.d.shape, s.d.delta, s.d.dice, s.d.tx, s.d.peak, s.d.vol, s.d.sum, s.next_id, s.next_sum, s.next ? 'Tai' : 'Xiu'].join(','))).join('\n'), 'text/csv'); });
  function nbStatus(t) { $('#v4nbst').textContent = t; }
  function searchNb() {
    if (!cur.rows.length) { nbStatus('Chưa có dữ liệu.'); return; }
    if (!res || res.revision !== cur.rev) { nbStatus('Đang tính lại dữ liệu mới – thử lại khi thẻ tổng quan đã có kết quả.'); return; }
    const endTxt = $('#v4end').value.trim(), end_id = endTxt ? Number(endTxt.replace(/[^0-9]/g, '')) : null, id = ++nbGen;
    nbStatus('Đang tính…'); $('#v4nbout').hidden = true;
    if (!wP) { wP = mkWorker(); rHave.clear(); } const w = wP;
    const on = e => { const d = e.data; if (d.id !== 'nb' + id) return; w.removeEventListener('message', on);
      if (id !== nbGen) return; // đã hủy hoặc có yêu cầu mới
      if (d.type === 'error') { nbStatus('Lỗi: ' + d.err); return; }
      if (d.kho !== cur.k || d.revision !== cur.rev) { nbStatus('Kết quả không khớp kho/dữ liệu hiện tại – đã bỏ.'); return; }
      nb = d; nbPick = 0; drawNb(); };
    w.addEventListener('message', on);
    w.postMessage({ id: 'nb' + id, type: 'neighbors', kho: cur.k, revision: cur.rev, end_id, L: +$('#v4L').value, K: +$('#v4K').value, method: $('#v4M').value, cfg: cfgOf(cur.k) });
  }
  function drawNb() {
    if (!nb) return; const r = nb.res, out = $('#v4nbout');
    const msg = { no_context: 'Không đủ phiên liền mã cho truy vấn: ' + (r.reason || ''), no_match: 'Không có mẫu.', few_samples: 'Chưa đủ 10 mẫu (có ' + r.n + ').', ok: '' }[r.status];
    nbStatus(`Kho ${nb.kho} · tìm cho mã #${nb.target} (lịch sử cắt tại #${nb.end_id}) · ${NAMES[nb.method]} L=${nb.L}${nb.method === 'TX' ? '' : ' K=' + nb.K} · ${r.before != null ? 'trước lọc ' + vi(r.before) + ' → sau lọc ' + vi(r.after) + ' mẫu' : ''}${r.approx ? ' · DTW tìm gần đúng (lọc trước ' + r.prefilter + ' ứng viên bằng KNN)' : ''}${msg ? ' · ' + msg : ''}`);
    out.hidden = !(r.samples && r.samples.length && nb.query.length);
    if (out.hidden) return;
    $('#v4nbsum').innerHTML = `Theo sau ${r.n} mẫu: <b>${r.a} Tài / ${r.n - r.a} Xỉu</b> (thô ${pct(r.a, r.n)})${r.p != null ? ' · điểm ước tính Tài ' + f4(r.p) : ''}. Điểm gần chỉ mô tả độ giống của hai cửa sổ, <b>không phải khả năng đúng</b>. Các mẫu đã lọc giao nhau nhưng không độc lập thống kê.`;
    const s = r.samples[nbPick] || r.samples[0];
    $('#v4chart').innerHTML = chartSums(nb.query, s, nb.L); $('#v4dice').innerHTML = chartDice(nb.query, s, nb.L);
    $('#v4list').innerHTML = `<table class="v4t"><thead><tr><th>#</th><th>Mã đầu–cuối</th><th>Điểm gần</th><th>Theo sau</th><th></th></tr></thead><tbody>${r.samples.map((x, i) => `<tr class="${i === nbPick ? 'on' : ''}"><td>${i + 1}</td><td>#${x.start}–#${x.end}</td><td>${x.score.toFixed(1).replace('.', ',')}/100</td><td>#${x.next_id} · ${x.next_sum} · <b class="${x.next ? 'tt' : 'tx'}">${x.next ? 'Tài' : 'Xỉu'}</b></td><td><button data-i="${i}">Xem</button></td></tr>`).join('')}</tbody></table>`;
    $('#v4list').querySelectorAll('button[data-i]').forEach(b => b.onclick = () => { nbPick = +b.dataset.i; drawNb(); });
  }
  // SVG: hai đường tổng chồng nhau (liền: hiện tại, đứt: mẫu) theo vị trí 1…L; cột L+1 riêng cho kết quả theo sau
  function chartSums(q, s, L) {
    const W = 620, H = 220, pl = 34, pr = 50, pt = 14, pb = 26, xs = i => pl + (W - pl - pr - 30) * (L === 1 ? 0 : i / (L - 1)), xf = W - pr + 10;
    const val = (rows, i) => { const t = rows[i][1] + rows[i][2] + rows[i][3]; return nbShape ? t - (rows[0][1] + rows[0][2] + rows[0][3]) : t; };
    const qv = q.map((_, i) => val(q, i)), sv = s.rows.slice(0, L).map((_, i) => val(s.rows, i)), fv = val(s.rows, L);
    const lo = nbShape ? Math.min(-6, ...qv, ...sv, fv) : 3, hi = nbShape ? Math.max(6, ...qv, ...sv, fv) : 18, ys = v => pt + (H - pt - pb) * (1 - (v - lo) / (hi - lo));
    const pts = (vs) => vs.map((v, i) => xs(i).toFixed(1) + ',' + ys(v).toFixed(1)).join(' ');
    const tip = (rows, i, other) => { const r = rows[i], t = r[1] + r[2] + r[3]; return `#${r[0]} · ${r[1]}-${r[2]}-${r[3]} · tổng ${t} · ${t >= 11 ? 'Tài' : 'Xỉu'}${other != null ? ' · lệch ' + (t - other) : ''}`; };
    let g = `<line x1="${pl}" x2="${W - pr - 20}" y1="${ys(nbShape ? 0 : 10.5)}" y2="${ys(nbShape ? 0 : 10.5)}" class="v4mid"/>`;
    for (const v of nbShape ? [lo, 0, hi] : [3, 10.5, 18]) g += `<text x="${pl - 4}" y="${ys(v) + 4}" text-anchor="end" class="v4ax">${String(v).replace('.', ',')}</text>`;
    g += `<polyline points="${pts(sv)}" class="v4ls"/><polyline points="${pts(qv)}" class="v4lq"/>`;
    qv.forEach((v, i) => { g += `<circle cx="${xs(i)}" cy="${ys(v)}" r="4" class="v4pq"><title>Hiện tại ${esc(tip(q, i, s.rows[i][1] + s.rows[i][2] + s.rows[i][3]))}</title></circle>`; });
    sv.forEach((v, i) => { g += `<circle cx="${xs(i)}" cy="${ys(v)}" r="3.5" class="v4ps"><title>Mẫu ${esc(tip(s.rows, i, q[i][1] + q[i][2] + q[i][3]))}</title></circle>`; });
    g += `<line x1="${W - pr - 8}" x2="${W - pr - 8}" y1="${pt}" y2="${H - pb}" class="v4sep"/><circle cx="${xf}" cy="${ys(fv)}" r="5" class="v4pf"><title>Theo sau mẫu ${esc(tip(s.rows, L))}</title></circle><text x="${xf}" y="${H - 8}" text-anchor="middle" class="v4ax">L+1</text>`;
    for (let i = 0; i < L; i += Math.max(1, Math.ceil(L / 10))) g += `<text x="${xs(i)}" y="${H - 8}" text-anchor="middle" class="v4ax">${i + 1}</text>`;
    return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Đường tổng hiện tại và mẫu"><title>Tổng điểm: nét liền hiện tại, nét đứt mẫu</title>${g}</svg><p class="v4leg"><span class="lq">━ hiện tại #${q[0][0]}–#${q[L - 1][0]}</span> <span class="ls">┅ mẫu #${s.start}–#${s.end}</span> · cột L+1: kết quả theo sau mẫu (không tính vào độ gần)</p>`;
  }
  function chartDice(q, s, L) {
    const W = 620, H = 170, pl = 34, pr = 50, pt = 10, pb = 22, xs = i => pl + (W - pl - pr - 30) * (L === 1 ? 0 : i / (L - 1)), ys = v => pt + (H - pt - pb) * (1 - (v - 1) / 5);
    let g = ''; for (const v of [1, 6]) g += `<text x="${pl - 4}" y="${ys(v) + 4}" text-anchor="end" class="v4ax">${v}</text>`;
    for (let c = 0; c < 3; c++) {
      g += `<polyline points="${s.rows.slice(0, L).map((r, i) => xs(i) + ',' + ys(r[c + 1])).join(' ')}" style="stroke:${COL[c]}" class="v4ds"/>`;
      g += `<polyline points="${q.map((r, i) => xs(i) + ',' + ys(r[c + 1])).join(' ')}" style="stroke:${COL[c]}" class="v4dq"/>`;
      q.forEach((r, i) => { g += `<circle cx="${xs(i)}" cy="${ys(r[c + 1])}" r="3" style="fill:${COL[c]}"><title>Hiện tại #${r[0]} viên ${c + 1} = ${r[c + 1]} (mẫu ${s.rows[i][c + 1]})</title></circle>`; });
    }
    return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Ba viên xúc xắc"><title>Ba viên (tím, đỏ, xanh): nét liền hiện tại, nét đứt mẫu</title>${g}</svg>`;
  }


  /* ---------- E. Phòng kiểm thử ---------- */
  let job = null, jobSeq = 0, labRows = null, labName = '', lastBT = null;
  $('#v4labsrc').addEventListener('change', e => { $('#v4labfile').hidden = e.target.value !== 'file'; });
  $('#v4labfile').addEventListener('change', async e => { const f = e.target.files[0]; if (!f) return; const r = C0.parseCSV(await f.text());
    if (r.error) { labMsg('Lỗi CSV: ' + r.error); labRows = null; return; }
    labRows = r.rows; labName = f.name; const s = C0.summary(r.rows);
    labMsg(`Xem trước ${f.name}: ${vi(s.rows)} dòng hợp lệ, #${s.first} → #${s.last}, Tài ${vi(s.tai)} / Xỉu ${vi(s.xiu)}, ${s.segments} đoạn; gộp ${r.dupExact} dòng trùng hoàn toàn; cách ly ${r.quarantine.length} dòng${r.quarantine.length ? ' (' + r.quarantine.slice(0, 3).map(q => 'dòng ' + q.line + ': ' + q.reason).join('; ') + ')' : ''}. Tệp chỉ dùng cho kiểm thử, không ghi vào kho.`); });
  const labMsg = t => { $('#v4labst').textContent = t; };
  const btn = (id, on) => { $(id).disabled = !on; };
  function labButtons(state) { btn('#v4run', state !== 'running' && state !== 'paused'); btn('#v4pause', state === 'running'); btn('#v4resume', state === 'paused' || state === 'cancelled'); btn('#v4cancel', state === 'running' || state === 'paused'); }
  labButtons('idle');
  $('#v4run').addEventListener('click', () => {
    const src = $('#v4labsrc').value, k = +$('#v4labkho').value, rows = src === 'file' ? labRows : (k === cur.k ? cur.rows : null);
    if (!rows) { labMsg(src === 'file' ? 'Chọn tệp CSV trước.' : 'Chuyển sang Kho ' + k + ' trong app để kiểm thử dữ liệu kho đó.'); return; }
    if (rows.length < 1000) { labMsg('Cần ít nhất 1.000 dòng.'); return; }
    if (wJ) wJ.terminate(); wJ = mkWorker(); const id = 'bt' + (++jobSeq), t0 = performance.now();
    job = { id, k, rows, name: src === 'file' ? labName : 'Kho ' + k + ' trong app', rev: C0.revision(rows), state: 'running', t0 };
    labButtons('running'); labMsg('Đang chuẩn bị…'); $('#v4labres').innerHTML = '';
    wJ.onmessage = e => { const d = e.data; if (!job || d.id !== job.id) return;
      if (d.type === 'progress') { $('#v4labbar').value = d.total ? d.done / d.total : 0; labMsg(`${d.stage}: ${vi(d.done)}/${vi(d.total)}${d.scored != null ? ' · mục tiêu đã chấm ' + vi(d.scored) : ''} · ${((performance.now() - t0) / 1000).toFixed(0)} giây`); }
      else if (d.type === 'paused') { job.state = 'paused'; labButtons('paused'); labMsg('Đã tạm dừng ở dòng ' + vi(d.at) + '. Bấm Tiếp tục.'); }
      else if (d.type === 'cancelled') { job.state = 'cancelled'; labButtons('cancelled'); labMsg('Đã hủy ở dòng ' + vi(d.at) + '. Kết quả dở không được ghi là hoàn tất; điểm lưu vẫn giữ, bấm Tiếp tục để chạy nốt.'); }
      else if (d.type === 'error') { job.state = 'error'; labButtons('idle'); labMsg('Lỗi: ' + d.err + '. Dữ liệu trong app không bị ảnh hưởng; có thể chạy lại.'); }
      else if (d.type === 'backtest') { job.state = 'done'; labButtons('idle'); lastBT = { job, summary: d.summary, recs: d.recs }; drawBT(); } };
    wJ.postMessage({ id, type: 'backtest', kho: k, rows, cfg: cfgOf(k) });
  });
  $('#v4pause').addEventListener('click', () => job && wJ.postMessage({ id: job.id, type: 'pause' }));
  $('#v4resume').addEventListener('click', () => { if (!job) return; job.state = 'running'; labButtons('running'); wJ.postMessage({ id: job.id, type: 'resume' }); });
  $('#v4cancel').addEventListener('click', () => job && wJ.postMessage({ id: job.id, type: 'cancel' }));
  const LAB_ROWS = [['A2', 'Bộ tự chọn A2 (mặc định)'], ['MAJ', 'Mốc đa số 600'], ['V3', 'V3 gốc'], ['B3', 'B3 · chọn RF/XGB (thử nghiệm)'], ['B7', 'B7 · RF/XGB/KNN/DTW (thử nghiệm)'], ['C1', 'C1 · 50/50 (thử nghiệm)'], ['C6', 'C6 · theo 100 bất đồng (thử nghiệm)'], ...IDS.map(k => [k, NAMES[k]])];
  const verdict = b => !b ? '' : b.lo > 0 ? 'cận dưới > 0' : b.hi < 0 ? 'cận trên < 0' : 'khoảng chứa 0';
  function drawBT() {
    const { job: J, summary: S } = lastBT, E = S.splits.eval, D = S.splits.dev, b = E.boot && E.boot.b20;
    const row = (n, m) => `<tr><td>${esc(n)}</td><td>${m.hits}/${m.N}</td><td>${m.nDecided}</td><td>${pc1(m.accuracy)}</td><td>${pc1(m.decision_coverage)}</td><td>${f4(m.brier_real)}</td></tr>`;
    const st = Object.entries(S.states).map(([k, v]) => k + ' ' + vi(v)).join(' · ');
    const msg = !b ? '' : b.lo > 0 ? 'A2 hơn mốc đa số 600 trên tập này (cận dưới > 0) – vẫn là hồi cứu, cần theo dõi phiên mới và hiệu chỉnh đa kiểm định.' : 'Chưa xác nhận lợi thế (' + verdict(b) + ').';
    $('#v4labres').innerHTML = `<p class="v4note"><b>${esc(J.name)}</b> · ${vi(S.n)} dòng · ${S.seconds.toFixed(0)} giây · ${esc(st)} (tổng ${vi(Object.values(S.states).reduce((a, c) => a + c, 0))} = số dòng)</p>
<p class="v4head2">${esc(msg)} ${b ? `Chênh lệch A2 − đa số 600 (20% cuối): ${(100 * b.mean).toFixed(2).replace('.', ',')} điểm %, khoảng 95% [${(100 * b.lo).toFixed(2).replace('.', ',')}; ${(100 * b.hi).toFixed(2).replace('.', ',')}] (khối 20; khối 10 [${(100 * E.boot.b10.lo).toFixed(1)}; ${(100 * E.boot.b10.hi).toFixed(1)}], khối 50 [${(100 * E.boot.b50.lo).toFixed(1)}; ${(100 * E.boot.b50.hi).toFixed(1)}]).` : ''}</p>
<div class="v4tw"><table class="v4t"><thead><tr><th>20% cuối</th><th>Đúng/mục tiêu</th><th>Đã chọn phía</th><th>Accuracy</th><th>Phủ quyết định</th><th>Brier</th></tr></thead><tbody>${LAB_ROWS.map(([k, n]) => row(n, E[k])).join('')}</tbody></table></div>
<p class="v4note">80% đầu: A2 ${D.A2.hits}/${D.A2.N}, mốc ${D.MAJ.hits}/${D.MAJ.N}. Mục tiêu chung (từ t ≥ 1.000 và đủ 600 nhãn): A2 ${S.splits.common.A2.hits}/${S.splits.common.A2.N}, B3 ${S.splits.common.B3.hits}, B7 ${S.splits.common.B7.hits}, C1 ${S.splits.common.C1.hits}, C6 ${S.splits.common.C6.hits}. Cấu hình đã khóa từ trước, không chỉnh theo kết quả này.</p>`;
  }
  const SH = ['kho', 'split', 'common', 't', 'target', 'last_observed_id', 'data_revision', 'config_id', 'model_id', 'L', 'K', 'n_used', 'a_tai', 'p_tai', 'predicted_side', 'selected', 'state', 'actual'];
  $('#v4btcsv').addEventListener('click', () => { if (!lastBT) return; const { job: J, recs } = lastBT, L = [SH.join(',')];
    recs.forEach(r => { const com = [J.k, r.split, r.common, r.t, r.target, r.last, J.rev, LOCK.config_id], y = r.y == null ? '' : r.y ? 'Tai' : 'Xiu';
      IDS.forEach((id, i) => { const m = r.m[i]; L.push([...com, id, m[4], m[5], m[2], m[3], m[1], sideTxt(C0.sideOf(m[1])), r.sel && r.sel[0] === id ? 1 : 0, m[0], y].map(csv).join(',')); });
      L.push([...com, 'A2', '', '', '', '', r.sel ? r.sel[1] : '', sideTxt(r.sel ? C0.sideOf(r.sel[1]) : null), r.sel ? r.sel[0] : '', r.state, y].map(csv).join(','));
      if (r.s) ['B3', 'B7', 'C1', 'C6'].forEach(k => L.push([...com, k, '', '', '', '', r.s[k], sideTxt(C0.sideOf(r.s[k])), '', 'thu_nghiem', y].map(csv).join(',')));
      L.push([...com, 'MOC_DA_SO_600', '', '', '', '', '', sideTxt(r.maj), '', 'ok', y].map(csv).join(',')); });
    download('V4.2-kiem-thu-kho' + J.k + '.csv', '\ufeff' + L.join('\n'), 'text/csv'); });
  $('#v4btxls').addEventListener('click', () => { if (!lastBT) return; const { job: J, summary: S } = lastBT;
    const cell = v => typeof v === 'number' ? `<Cell><Data ss:Type="Number">${v}</Data></Cell>` : `<Cell><Data ss:Type="String">${esc(v == null ? '' : v)}</Data></Cell>`;
    const sheet = (name, rows) => `<Worksheet ss:Name="${esc(name)}"><Table>${rows.map(r => '<Row>' + r.map(cell).join('') + '</Row>').join('')}</Table></Worksheet>`;
    const mt = sp => [['Chiến lược / phương pháp', 'Đúng', 'Mục tiêu', 'Đã chọn phía', 'Accuracy', 'Độ phủ quyết định', 'Độ phủ xác suất', 'Brier thực', 'Brier xếp hạng']].concat(LAB_ROWS.map(([k, n]) => { const m = S.splits[sp][k]; return [n, m.hits, m.N, m.nDecided, m.accuracy ?? '', m.decision_coverage ?? '', m.nProb != null && m.N ? m.nProb / m.N : '', m.brier_real ?? '', m.brier_rank ?? '']; }));
    const b = S.splits.eval.boot;
    const xml = `<?xml version="1.0"?><?mso-application progid="Excel.Sheet"?><Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">${sheet('Tong hop', [['Dữ liệu', J.name], ['Kho', J.k], ['Số dòng', S.n], ['Phiên bản dữ liệu', J.rev], ['Cấu hình', LOCK.config_id], ['Giây', S.seconds], ...Object.entries(S.states).map(([k, v]) => ['Trạng thái ' + k, v]), ['Chênh lệch A2 − mốc (20% cuối)', b ? b.b20.mean : ''], ['Khoảng 95% thấp', b ? b.b20.lo : ''], ['Khoảng 95% cao', b ? b.b20.hi : ''], ['Nhận định', verdict(b && b.b20)]])}${sheet('20% cuoi', mt('eval'))}${sheet('80% dau', mt('dev'))}${sheet('Muc tieu chung', mt('common'))}</Workbook>`;
    download('V4.2-tong-hop-kho' + J.k + '.xls', xml, 'application/vnd.ms-excel'); });
  $('#v4btmd').addEventListener('click', () => { if (!lastBT) return; const { job: J, summary: S } = lastBT, E = S.splits.eval, b = E.boot && E.boot.b20;
    const md = `# Kết quả Phòng kiểm thử V4.2\n\n- Dữ liệu: ${J.name}, Kho ${J.k}, ${S.n} dòng, phiên bản ${J.rev}\n- Cấu hình đã khóa: ${LOCK.config_id}\n- Trạng thái: ${Object.entries(S.states).map(([k, v]) => k + ' ' + v).join(', ')}\n\n## Kết luận\n\n${b && b.lo > 0 ? 'A2 hơn mốc đa số 600 trên tập này (cận dưới > 0); vẫn là hồi cứu, cần theo dõi phiên mới.' : 'Chưa xác nhận lợi thế (' + verdict(b) + ').'} Chênh lệch số đúng A2 − đa số 600 trên 20% cuối: ${b ? (100 * b.mean).toFixed(2) + ' điểm %, khoảng 95% [' + (100 * b.lo).toFixed(2) + '; ' + (100 * b.hi).toFixed(2) + ']' : '–'}.\n\n| Chiến lược / phương pháp | Đúng/mục tiêu | Đã chọn phía | Độ phủ quyết định | Brier thực |\n|---|---:|---:|---:|---:|\n${LAB_ROWS.map(([k, n]) => { const m = E[k]; return `| ${n} | ${m.hits}/${m.N} | ${m.nDecided} | ${m.decision_coverage == null ? '–' : (100 * m.decision_coverage).toFixed(1) + '%'} | ${m.brier_real == null ? '–' : m.brier_real.toFixed(4)} |`; }).join('\n')}\n\n## Giới hạn\n\nĐánh giá hồi cứu. Độ phủ quyết định = lượt có chọn phía / mục tiêu hợp lệ; hòa 0,5 không tính là quyết định. Không suy ra lợi nhuận từ tỷ lệ đúng.\n\n## Chạy lại\n\nMở app → V4 → Phòng kiểm thử → chọn cùng tệp/kho → Chạy. Hoặc: \`npm run replay -- --locked --both\` rồi \`npm run compare -- --both\`.\n`;
    download('V4.2-kiem-thu-kho' + J.k + '.md', md, 'text/markdown'); });

  /* ---------- cập nhật khi dữ liệu đổi ---------- */
  $('#v4retry').addEventListener('click', () => { lastSig = ''; if (cur.all) update(cur.k, cur.all); });
  async function mlCacheGet(k) { const all = await L4.all('mlcache'), o = {}; all.forEach(([key, v]) => { if (key.indexOf('|k' + k + '|') > 0) o[key] = v; }); return o; }
  function update(k, all) {
    const rows = all.map(([p, d]) => [p, d[0], d[1], d[2]]), rev = C0.revision(rows), sig = k + ':' + rev;
    cur.all = all; if (sig === lastSig) return; lastSig = sig;
    const kChanged = k !== cur.k; cur = { k, rows, rev, all };
    reconcile(k, rows, rev); // V4.2.1: chấm/đính chính không phụ thuộc worker, số dòng hay công tắc thử nghiệm
    const id = ++gen; clearTimeout(timer);
    if (res && (res.kho !== k || res.revision !== rev)) res = null; // xóa kết quả cũ khỏi màn hình ngay
    drawOverview(); if (kChanged) { nb = null; $('#v4nbout').hidden = true; nbStatus(''); nbGen++; }
    if (tab === 'rk') drawRank(); if (tab === 'lg') drawLog(); if (tab === 'ex') drawPar();
    if (rows.length < 1000) { say(`Kho ${k} · có ${vi(rows.length)} phiên, cần ≥ 1.000 phiên để bật bộ tự chọn.`); setSum('cần ≥ 1.000 phiên'); return; }
    if (typeof Worker !== 'function') { say('Trình duyệt không hỗ trợ chạy nền (Web Worker) – V4 không tính được.'); setSum('không hỗ trợ'); return; }
    say(`Kho ${k} · Đang tính lại…`); setSum('đang tính lại…');
    const target = rows[rows.length - 1][0] + 1;
    const start = async () => {
      if (id !== gen) return;
      // Đang tính cùng kho: KHÔNG hủy (trước đây hủy làm mất công RF/XGB khi phiên mới về liên tục) – tính xong sẽ tính tiếp phần mới.
      if (busy && wP) { if (busyK === k) { again = true; return; } wP.terminate(); wP = null; busy = false; } // đổi kho: hủy yêu cầu cũ
      if (!wP) { wP = mkWorker(); rHave.clear(); }
      const cache = await L4.get('cache', 'k' + k), mlc = await mlCacheGet(k), rstate = rHave.has(k) ? null : await L4.get('cache', 'r' + k); if (id !== gen) return;
      if (busy && wP && busyK === k) { again = true; return; }
      const first = !rstate && !rHave.has(k);
      const w = wP; busy = true; busyK = k; again = false; const reqId = 'p' + id;
      const on = e => { const d = e.data; if (d.id !== reqId) return;
        if (d.type === 'progress') { if (id === gen || again) say(`Kho ${k} · Đang tính lại… ${d.stage} ${vi(d.done)}/${vi(d.total)}${first ? ' · lần đầu trên máy này, phần đã tính được lưu lại' : ''}`); return; }
        if (d.type === 'checkpoint') { L4.put('cache', 'k' + k, d.cache); return; }
        if (d.type === 'mlsave') { L4.put('mlcache', d.key, d.v); return; } // lưu từng khối RF/XGB ngay khi học xong
        w.removeEventListener('message', on); busy = false; busyK = null;
        if (d.type === 'predict') { // bộ nhớ đệm luôn đúng cho chính dữ liệu đã tính → lưu kể cả khi dữ liệu vừa đổi
          L4.put('cache', 'k' + k, d.cache); if (d.rstate) L4.put('cache', 'r' + k, d.rstate); rHave.add(k); }
        if (again || id !== gen) { const a = again; again = false; if (a) { lastSig = ''; update(cur.k, cur.all); } return; } // có phiên mới trong lúc tính: tính tiếp phần mới (nhanh)
        if (d.type === 'error') { lastSig = ''; say('Chưa tính được V4 · ' + d.err + ' · bấm Tính lại.'); setSum('lỗi – bấm Tính lại'); return; }
        if (d.kho !== cur.k || d.revision !== cur.rev || d.request_id !== reqId || d.target !== target) { say('Kết quả V4 không khớp kho/dữ liệu – đã bỏ, đang tính lại.'); lastSig = ''; update(cur.k, cur.all); return; }
        delete d.cache; delete d.mlAdd; delete d.rstate; res = d;
        say(`Kho ${k} · Phiên tới #${d.target} · ${d.sel && d.sel.status === 'ok' ? 'đã tính xong' : 'không đủ dữ liệu cho bộ chọn'}${d.ml_missing && d.ml_missing.length ? ' · ' + d.ml_missing.length + ' khối RF/XGB thiếu (một lớp)' : ''}`);
        lastDiag = diagText(d); const dg = $('#v4diag'); if (dg) dg.textContent = lastDiag;
        drawOverview(); if (tab === 'rk') drawRank(); if (tab === 'ex') drawPar();
        journal(k, rows, d).then(afterLog).catch(() => {}); };
      w.addEventListener('message', on);
      w.postMessage({ id: reqId, type: 'predict', kho: k, revision: rev, request_id: reqId, rows, cfg: cfgOf(k), code: CODE_VER, cache, mlcache: mlc, rstate, e2: window.V43_E2 && window.V43_E2.kho[k] ? { id: window.V43_E2.id, min_n: window.V43_E2.min_n, th: window.V43_E2.kho[k] } : null });
    };
    timer = setTimeout(start, 500);
  }
  // Vì sao lần tính này nhanh/chậm: dùng lại bao nhiêu, tính mới bao nhiêu, tính lại từ phiên nào
  function diagText(d) {
    const g = d.diag || {}, sec = x => (x == null ? 0 : x).toFixed(1).replace('.', ',') + ' s', tot = (d.reused || 0) + (d.computed || 0);
    let why;
    if (!g.hadCache) why = 'chưa có bộ nhớ đệm trên máy này → tính toàn bộ';
    else if (g.fdId != null) why = `dữ liệu cũ thay đổi từ phiên #${g.fdId} (thêm/sửa/xóa dòng giữa kho) → tính lại từ đó`;
    else if (d.computed) why = `có ${vi(d.computed)} phiên mới`;
    else why = 'không có phiên mới';
    return `Kho ${d.kho} · lần tính gần nhất: ${sec(d.seconds)} · ${why} · tìm mẫu: dùng lại ${vi(d.reused || 0)}/${vi(tot)}, tính mới ${vi(d.computed || 0)} (${sec(g.smSecs)}) · RF/XGB: học mới ${vi(g.mlNew || 0)}/${vi(g.mlTot || 0)} khối (${sec(g.mlSecs)}) · bộ chọn: ${d.resumed_from > 1 ? 'chạy nối tiếp từ mục tiêu ' + vi(d.resumed_from) : 'chạy lại từ đầu'} (${sec(d.replay_seconds)})`;
  }
  window.__v4 = () => ({ gen, lastSig, res, cur: { k: cur.k, n: cur.rows.length, rev: cur.rev }, lastBT, mySeq, logErr, lastDiag, known: Object.assign({}, known), drain: k => Q[k] || Promise.resolve() });
  return update;
})();
