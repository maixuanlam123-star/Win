/* Xúc Xắc V4 · giao diện trong app (20/12 · V4). Lõi tính toán: v4core.js (dùng chung với trình chạy tuần tự Node).
   Tính trong Web Worker: một worker cho dự báo/tìm mẫu, một worker riêng cho Phòng kiểm thử.
   Bộ nhớ đệm và nhật ký V4 lưu trong IndexedDB (khóa V3 trong localStorage giữ nguyên, không đụng tới). */
'use strict';
window.v4Update = (() => {
  const LOCK = window.V4_LOCKED, root = document.getElementById('ai4');
  if (!LOCK || !root || typeof V4Factory !== 'function' || typeof V3Factory !== 'function') return null;
  const C0 = V4Factory(null), IDS = C0.IDS, NAMES = C0.NAMES, CODE_VER = C0.VERSION + '+' + LOCK.config_id;
  const $ = s => root.querySelector(s), esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const pct = (a, b) => b ? (100 * a / b).toFixed(1).replace('.', ',') + '%' : '–', f4 = x => x == null ? '–' : x.toFixed(4).replace('.', ',');
  const vi = n => Number(n).toLocaleString('vi-VN'), sideTxt = s => s === 1 ? 'Tài' : s === 0 ? 'Xỉu' : s === -1 ? 'Hòa' : '–';
  const cfgOf = k => Object.assign({}, C0.DEFAULT_CFG, { config_id: LOCK.config_id, methods: LOCK.kho[k], disabled: [] });
  const COL = (typeof CV !== 'undefined' && CV.length === 3) ? CV : ['#9b3fd1', '#d9343a', '#1e9e57']; // tím, đỏ, xanh

  /* ---------- IndexedDB: cache + nhật ký (chỉ ghi thêm) ---------- */
  let dbp = null;
  function db() {
    if (dbp) return dbp;
    dbp = new Promise((res, rej) => { if (!window.indexedDB) return rej(new Error('Trình duyệt không có IndexedDB'));
      const r = indexedDB.open('xucxac-v4', 1);
      r.onupgradeneeded = () => { const d = r.result; for (const s of ['cache', 'fc', 'sc', 'cr', 'meta']) if (!d.objectStoreNames.contains(s)) d.createObjectStore(s); };
      r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
    return dbp;
  }
  async function idb(store, mode, fn) { const d = await db(); return new Promise((res, rej) => { const tx = d.transaction(store, mode), s = tx.objectStore(store); let out; Promise.resolve(fn(s)).then(v => out = v);
    tx.oncomplete = () => res(out); tx.onerror = () => rej(tx.error); tx.onabort = () => rej(tx.error); }); }
  const req2p = r => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = e => { e.preventDefault(); rej(r.error); }; });
  const idbGet = (store, key) => idb(store, 'readonly', s => req2p(s.get(key))).catch(() => null);
  const idbPut = (store, key, v) => idb(store, 'readwrite', s => req2p(s.put(v, key))).catch(() => null);
  const idbAdd = (store, key, v) => idb(store, 'readwrite', s => req2p(s.add(v, key)).then(() => true, () => false)).catch(() => false); // khóa trùng → false
  const idbAll = store => idb(store, 'readonly', s => Promise.all([req2p(s.getAllKeys()), req2p(s.getAll())]).then(([k, v]) => k.map((x, i) => [x, v[i]]))).catch(() => []);

  /* ---------- Web Worker dựng từ chính mã lõi (chạy cả GitHub, claude.ai, file trực tiếp) ---------- */
  function workerMain(C) {
    var mem = {}, jobs = {};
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
      var mlCache = new Map(Object.entries(d.v3cache || {}));
      var ml = C.mlPredictions(st, d.kho, { get: function (k) { return mlCache.get(k); }, set: function (k, v) { mlCache.set(k, v); } }, function (a, b) { postMessage({ id: d.id, type: 'progress', stage: 'RF/XGB (khối 200 dòng)', done: a, total: b }); });
      var states = {}, win = [], last = null, nDec = 0;
      C.replay(st, d.kho, cfg, ml, { predictFn: function (t) { return C.combine(st, t, cfg, ml, t < cfg.init_rows ? null : expandSM(sm[t])); },
        onRow: function (r) { states[r.state] = (states[r.state] || 0) + 1; last = r;
          if (r.actual != null && r.t >= cfg.init_rows) { var p = {}; for (var i = 0; i < C.IDS.length; i++) p[C.IDS[i]] = r.models[C.IDS[i]].p;
            win.push({ t: r.t, target: r.target, y: r.actual, p: p, sel: r.sel && r.sel.status === 'ok' ? [r.sel.selected, r.sel.p] : null, maj: r.base.MAJ600, v3: r.v3 ? r.v3.p : null }); if (win.length > 1000) win.shift(); } } });
      var latest = C.predictTarget(st, n, cfg, ml, true);
      mem[d.kho] = { revision: d.revision, rows: rows, st: st };
      var models = {}; for (var k in latest.models) { var x = latest.models[k]; models[k] = { status: x.status, p: x.p, n: x.n, a: x.a, raw: x.raw, L: x.L, K: x.K, reason: x.reason, before: x.before, after: x.after, trained_rows: x.trained_rows }; }
      postMessage({ id: d.id, type: 'predict', kho: d.kho, revision: d.revision, request_id: d.request_id, target: latest.target, last_id: rows[n - 1][0],
        status: last.state, sel: last.sel, models: models, v3: last.v3, base: last.base, states: states, win: win, ml_reason: ml.reason || null, ml_from: ml.from,
        reused: reused, computed: todo, seconds: (Date.now() - t0) / 1000, cache: { code: d.code, rows: rows, sm: sm }, v3add: null });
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
    // Phòng kiểm thử: chạy tuần tự theo từng khối, tạm dừng/tiếp tục/hủy giữ điểm lưu
    function backtest(d) {
      var rows = d.rows, cfg = d.cfg, st = C.buildState(rows), n = rows.length, dev = Math.floor(n * 0.8);
      postMessage({ id: d.id, type: 'progress', stage: 'RF/XGB', done: 0, total: 1 });
      var ml = C.mlPredictions(st, d.kho, null, function (a, b) { postMessage({ id: d.id, type: 'progress', stage: 'RF/XGB (khối 200 dòng)', done: a, total: b }); });
      jobs[d.id] = { st: st, ml: ml, cfg: cfg, kho: d.kho, n: n, dev: dev, t: 1, hist: [], current: null, recs: [], paused: false, cancelled: false, t0: Date.now(), errors: 0 };
      step(d.id);
    }
    function step(id) {
      var J = jobs[id]; if (!J || J.paused || J.cancelled) return;
      var to = Math.min(J.n, J.t + 99);
      var r = C.replay(J.st, J.kho, J.cfg, J.ml, { from: J.t, to: to, hist: J.hist, current: J.current, onRow: function (rec) {
        J.recs.push({ t: rec.t, target: rec.target, last: rec.last_observed, y: rec.actual, state: rec.state, split: rec.t < J.dev ? 'dev' : 'eval', sel: rec.sel && rec.sel.status === 'ok' ? [rec.sel.selected, rec.sel.p, rec.sel.reason] : null,
          m: C.IDS.map(function (k) { var x = rec.models[k]; return [x.status, x.p, x.n, x.a, x.L, x.K]; }), maj: rec.base.MAJ600, v3: rec.v3 ? [rec.v3.side, rec.v3.p] : null }); } });
      J.hist = r.hist; J.current = r.current; J.t = to + 1;
      postMessage({ id: id, type: 'progress', stage: 'Chạy tuần tự', done: to, total: J.n, scored: J.hist.length, secs: (Date.now() - J.t0) / 1000 });
      if (J.t > J.n) { finish(id); return; }
      setTimeout(function () { step(id); }, 0);
    }
    function finish(id) {
      var J = jobs[id], R = J.recs, out = { states: {}, splits: {} };
      R.forEach(function (r) { out.states[r.state] = (out.states[r.state] || 0) + 1; });
      ['dev', 'eval'].forEach(function (sp) {
        var rs = R.filter(function (r) { return r.y != null && r.split === sp && r.t >= J.cfg.init_rows; }), M = {};
        var it = function (f) { return rs.map(function (r) { var p = f(r), s = C.sideOf(p); return { p: p, side: s >= 0 ? s : null, y: r.y }; }); };
        M.SELECTOR = C.metrics(it(function (r) { return r.sel ? r.sel[1] : null; }));
        C.IDS.forEach(function (k, i) { M[k] = C.metrics(it(function (r) { return r.m[i][1]; })); });
        M.BASE_MAJ600 = C.metrics(rs.map(function (r) { return { p: null, side: r.maj, y: r.y }; }));
        M.BASE_V3 = C.metrics(rs.map(function (r) { return { p: r.v3 ? r.v3[1] : null, side: r.v3 ? r.v3[0] : null, y: r.y }; }));
        M.BASE_ALWAYS_T = C.metrics(rs.map(function (r) { return { p: null, side: 1, y: r.y }; }));
        var seg = [], s = 0, prev = null; rs.forEach(function (r) { if (prev != null && r.target !== prev + 1) s++; prev = r.target; seg.push(s); });
        var dd = rs.map(function (r) { var ps = r.sel ? C.sideOf(r.sel[1]) : null; return (ps === r.y ? 1 : 0) - (r.maj === r.y ? 1 : 0); });
        M.boot = rs.length ? { b20: C.blockBootstrap(dd, seg, 20, 2000, 20261220), b10: C.blockBootstrap(dd, seg, 10, 2000, 20261220), b50: C.blockBootstrap(dd, seg, 50, 2000, 20261220) } : null;
        out.splits[sp] = M;
      });
      out.seconds = (Date.now() - J.t0) / 1000; out.n = J.n; out.ml_reason = J.ml.reason || null;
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
  let wP = null, wJ = null; // dự báo nhanh / kiểm thử

  /* ---------- trạng thái giao diện ---------- */
  let gen = 0, cur = { k: 1, rows: [], rev: '' }, res = null, busy = false, timer = null, lastSig = '', tab = 'ov', rkWin = 600;
  const setSum = h => { const el = document.getElementById('tsum-v4'); if (el) el.innerHTML = h; };
  const stateEl = $('#v4state');
  function say(t) { stateEl.textContent = t; }
  // tab
  root.querySelectorAll('.v4tabs button').forEach(b => b.addEventListener('click', () => { tab = b.dataset.tab; root.querySelectorAll('.v4tabs button').forEach(x => x.setAttribute('aria-selected', x === b)); root.querySelectorAll('.v4pane').forEach(p => p.hidden = p.dataset.pane !== tab); if (tab === 'lg') drawLog(); if (tab === 'rk') drawRank(); }));

  /* ---------- A. Thẻ tổng quan ---------- */
  function drawOverview() {
    const el = $('#v4ov'), k = cur.k, ev = LOCK.evidence[k];
    if (!res) { el.innerHTML = ''; return; }
    const sel = res.sel, m = sel && sel.status === 'ok' ? res.models[sel.selected] : null, side = m ? C0.sideOf(sel.p) : null;
    const T = res.selTable || [], row = sel && sel.table ? sel.table.find(r => r.id === sel.selected) : null;
    const W = res.win.slice(-600), majHits = W.filter(w => w.maj === w.y).length;
    const evTxt = ev ? `Kiểm thử hồi cứu đã khóa (20% cuối, ${vi(ev.rows)} dòng): bộ tự chọn đúng ${ev.sel[0]}/${ev.sel[1]}, mốc đa số 600 đúng ${ev.maj[0]}/${ev.maj[1]}; chênh ${(100 * ev.diff).toFixed(1).replace('.', ',')} điểm %, khoảng 95% [${(100 * ev.lo).toFixed(1).replace('.', ',')}; ${(100 * ev.hi).toFixed(1).replace('.', ',')}] chứa 0.` : 'Kho này chưa có kiểm thử đã khóa.';
    el.innerHTML = `<div class="v4head"><strong>${ev && ev.confirmed ? 'Có tín hiệu (đã kiểm chứng)' : 'Không đủ tín hiệu'}</strong><span>${ev && ev.confirmed ? '' : 'Chưa xác nhận lợi thế'}</span></div>
<dl class="v4kv"><dt>Kho</dt><dd>Kho ${k}</dd><dt>Mã đích</dt><dd>#${res.target}</dd><dt>Mã mới nhất</dt><dd>#${res.last_id}</dd><dt>Phiên bản dữ liệu</dt><dd><code>${esc(res.revision)}</code></dd>
<dt>Trạng thái tính</dt><dd>${esc(sel && sel.status === 'ok' ? 'đã tính xong, có lựa chọn' : 'không đủ dữ liệu cho bộ chọn')} · ${res.seconds.toFixed(1).replace('.', ',')} giây (dùng lại ${vi(res.reused)}, tính mới ${vi(res.computed)} mục tiêu)</dd>
<dt>Phương pháp dẫn đầu</dt><dd>${m ? esc(NAMES[sel.selected]) + ' (' + sel.selected + ')' : '–'}</dd>
<dt>Số đúng / độ phủ 600 lượt</dt><dd>${row ? row.hits + '/600 · phủ ' + pct(row.cover * 600, 600) : '–'}</dd>
<dt>Mốc đa số 600 (cùng 600 lượt)</dt><dd>${W.length === 600 ? majHits + '/600' : '–'}</dd>
<dt>Lý do chọn</dt><dd>${esc(sel ? sel.reason : '–')}</dd><dt>Cấu hình</dt><dd><code>${esc(LOCK.config_id)}</code></dd></dl>
<details class="v4sim"><summary>Xem kết quả mô phỏng (không phải khuyến nghị)</summary>
<p>${m ? `Điểm ước tính Tài ${f4(sel.p)} · Xỉu ${f4(1 - sel.p)} → nghiêng <b>${sideTxt(side)}</b>${side === -1 ? ' (đúng 0,5: ghi hòa, không chọn phía)' : ''}.` : esc(sel ? sel.reason : 'Chưa có lựa chọn')}</p>
<p>${esc(evTxt)}</p><p>Điểm ước tính là phép làm trơn (a+1)/(n+2), chưa chứng minh là xác suất đúng. Không suy ra lợi nhuận từ tỷ lệ đúng.</p></details>`;
    setSum(cur.rows.length < 1000 ? 'cần ≥ 1.000 phiên' : (ev && ev.confirmed ? esc(sel.selected) : 'Không đủ tín hiệu'));
  }
  const stTxt = s => ({ predicted: 'đã có lựa chọn', tie: 'hòa (0,5) – không chọn phía', insufficient: 'không đủ dữ liệu', pending: 'chờ kết quả', missing_target: 'thiếu mã đích', init: 'đang khởi tạo' }[s] || s);

  /* ---------- C. Bảng xếp hạng ---------- */
  function drawRank() {
    const el = $('#v4rk'); if (!res) { el.innerHTML = '<p>Chưa có kết quả.</p>'; return; }
    const W = res.win.slice(-rkWin), N = W.length, maj = W.filter(w => w.maj === w.y).length;
    const line = (name, cfgTxt, f, st, extra) => { let h = 0, c = 0, br = 0; W.forEach(w => { const p = f(w); if (p == null) { br += .25; return; } c++; br += (p - w.y) ** 2; const s = C0.sideOf(p); if (s === w.y) h++; });
      return `<tr><td>${esc(name)}</td><td>${esc(cfgTxt)}</td><td>${h}/${N}</td><td>${pct(c, N)}</td><td>${N ? f4(br / N) : '–'}</td><td>${h - maj > 0 ? '+' : ''}${h - maj}</td><td>${esc(extra || '')}</td><td>${esc(st)}</td></tr>`; };
    let rowsH = IDS.map(id => { const m = res.models[id], c = LOCK.kho[cur.k][id] || {}; return line(NAMES[id] + ' (' + id + ')', c.L ? 'L=' + c.L + (c.K ? ', K=' + c.K : '') : id === 'ENS' ? 'TB RF, XGB, KNN' : 'cấu hình V3', w => w.p[id], m.status === 'ok' ? 'sẵn sàng' : (m.reason || m.status), m.trained_rows ? 'học đến dòng ' + vi(m.trained_rows) : (c.L ? 'chỉ mục cập nhật mỗi phiên' : '')); }).join('');
    rowsH += line('V3 gốc (RF/XGB/Ensemble)', 'quy tắc V3', w => w.v3 == null ? null : w.v3 === 0.5 ? 0.5000001 : w.v3, 'đối chứng riêng', 'chọn theo 600 dòng');
    rowsH += line('Bộ tự chọn V4', 'mục 8', w => w.sel ? w.sel[1] : null, 'kết quả chính', '');
    el.innerHTML = `<p class="v4note">${N} mục tiêu gần nhất đã có kết quả. Mốc đa số 600 đúng ${maj}/${N}. Đổi cửa sổ xem không làm đổi bộ chọn (bộ chọn luôn dùng 600).</p>
<div class="v4tw"><table class="v4t"><thead><tr><th>Phương pháp</th><th>Cấu hình</th><th>Đúng/lượt</th><th>Độ phủ</th><th>Brier</th><th>± mốc</th><th>Lần học</th><th>Trạng thái</th></tr></thead><tbody>${rowsH}</tbody></table></div>`;
  }
  $('#v4rkw').addEventListener('change', e => { rkWin = +e.target.value; drawRank(); });

  /* ---------- D. Nhật ký (live) ---------- */
  async function journal(k, rows, r) {
    const key = k + '|' + r.target + '|' + CODE_VER, sel = r.sel && r.sel.status === 'ok' ? r.sel : null;
    if (r.status !== 'pending' && r.status !== 'predicted' && r.status !== 'tie' && r.status !== 'insufficient') return;
    const ev = { run_id: 'live', mode: 'live', kho: k, target: r.target, created_at_utc: new Date().toISOString(), last_observed_id: r.last_id, data_revision: r.revision, config_id: LOCK.config_id,
      model_id: sel ? sel.selected : null, model_version: CODE_VER, L: sel && LOCK.kho[k][sel.selected] ? LOCK.kho[k][sel.selected].L || null : null, K: sel && LOCK.kho[k][sel.selected] ? LOCK.kho[k][sel.selected].K || null : null,
      n_used: sel && r.models[sel.selected] ? r.models[sel.selected].n || null : null, p_tai: sel ? sel.p : null, predicted_side: sel ? sideTxt(C0.sideOf(sel.p)) : '–', selected: sel ? sel.selected : null,
      reason: sel ? sel.reason : (r.sel && r.sel.reason), evidence: LOCK.evidence[k] && LOCK.evidence[k].confirmed ? 'confirmed' : 'chua_xac_nhan', probs: Object.fromEntries(IDS.map(id => [id, r.models[id].p])),
      table: r.sel && r.sel.table ? r.sel.table.map(x => [x.id, x.hits, +x.cover.toFixed(3), +x.brier.toFixed(5)]) : null };
    // chỉ ghi dự báo cho phiên chưa có kết quả (ghi trước); tab khác đã ghi cùng khóa → bỏ qua
    if (r.status === 'pending') await idbAdd('fc', key, ev);
    // chấm: thêm sự kiện kết quả, không ghi đè dự báo; sửa dữ liệu → thêm đính chính
    const out = new Map(rows.map(x => [x[0], x[1] + x[2] + x[3] >= 11 ? 1 : 0]));
    for (const [fk, f] of await idbAll('fc')) { if (f.kho !== k || !out.has(f.target)) continue; const y = out.get(f.target), sc = await idbGet('sc', fk);
      if (!sc) await idbAdd('sc', fk, { actual: y, scored_at_utc: new Date().toISOString() });
      else if (sc.actual !== y) await idbAdd('cr', fk + '|' + y, { actual_new: y, actual_first: sc.actual, at_utc: new Date().toISOString() }); }
  }
  async function drawLog() {
    const el = $('#v4lg'), fc = (await idbAll('fc')).filter(([, f]) => f.kho === cur.k), sc = new Map(await idbAll('sc')), cr = await idbAll('cr');
    let h = 0, n = 0, rowsH = '';
    fc.sort((a, b) => b[1].target - a[1].target).forEach(([k, f]) => { const s = sc.get(k), side = f.predicted_side, ok = s && (side === 'Tài' || side === 'Xỉu') ? (side === 'Tài' ? 1 : 0) === s.actual : null;
      if (ok != null) { n++; if (ok) h++; }
      const nc = cr.filter(([ck]) => ck.startsWith(k + '|')).length;
      if (rowsH.length < 60000) rowsH += `<tr><td>#${f.target}</td><td>${esc(f.created_at_utc.replace('T', ' ').slice(0, 19))}</td><td>${esc(f.selected || '–')}</td><td>${f.p_tai == null ? '–' : f4(f.p_tai)}</td><td>${esc(side)}</td><td>${s ? sideTxt(s.actual) : 'chờ'}</td><td>${ok == null ? '–' : ok ? 'đúng' : 'sai'}${nc ? ' · ' + nc + ' đính chính' : ''}</td></tr>`; });
    el.innerHTML = `<p class="v4note">Nhật ký trực tiếp Kho ${cur.k} trên máy này: chỉ ghi dự báo trước khi có kết quả, khóa (kho, mã đích, phiên bản hệ thống) nên mở hai tab không ghi trùng. ${n ? `Đã chấm ${h}/${n} (${pct(h, n)}) trên các lượt có chọn phía.` : 'Chưa có lượt đã chấm.'} Kết quả hồi cứu nằm ở Phòng kiểm thử, không trộn vào đây. Nhật ký V3 vẫn ở bảng V3.</p>
<div class="v4tw"><table class="v4t"><thead><tr><th>Mã đích</th><th>Ghi lúc (UTC)</th><th>Phương pháp</th><th>Điểm Tài</th><th>Nghiêng</th><th>Thực tế</th><th>Chấm</th></tr></thead><tbody>${rowsH || '<tr><td colspan="7">Chưa có dự báo ghi trước.</td></tr>'}</tbody></table></div>`;
  }
  $('#v4lgx').addEventListener('click', async () => {
    const fc = (await idbAll('fc')).filter(([, f]) => f.kho === cur.k), sc = new Map(await idbAll('sc')), cr = await idbAll('cr');
    const H = ['run_id', 'mode', 'kho', 'target', 'created_at_utc', 'last_observed_id', 'data_revision', 'config_id', 'model_id', 'model_version', 'L', 'K', 'n_used', 'p_tai', 'predicted_side', 'selected', 'reason', 'actual', 'scored_at_utc', 'dinh_chinh'];
    const lines = [H.join(',')].concat(fc.map(([k, f]) => { const s = sc.get(k), c = cr.filter(([ck]) => ck.startsWith(k + '|')).map(([, v]) => sideTxt(v.actual_new) + '@' + v.at_utc).join(' ');
      return H.map(h => h === 'actual' ? (s ? sideTxt(s.actual) : '') : h === 'scored_at_utc' ? (s ? s.scored_at_utc : '') : h === 'dinh_chinh' ? c : f[h]).map(csv).join(','); }));
    download('V4-nhat-ky-kho' + cur.k + '.csv', '\ufeff' + lines.join('\n'), 'text/csv');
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
    const w = wP || (wP = mkWorker());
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
  function drawBT() {
    const { job: J, summary: S } = lastBT, E = S.splits.eval, D = S.splits.dev, b = E.boot && E.boot.b20;
    const row = (n, m) => `<tr><td>${esc(n)}</td><td>${m.hits}/${m.targets}</td><td>${m.decided}</td><td>${pct(m.hits, m.decided)}</td><td>${pct(m.decided, m.targets)}</td><td>${f4(m.brier)}</td></tr>`;
    const st = Object.entries(S.states).map(([k, v]) => stTxt(k) + ' ' + vi(v)).join(' · ');
    const verdict = b && b.lo > 0 ? 'Bộ chọn hơn mốc đa số 600 với khoảng 95% không chứa 0 trên dữ liệu này – vẫn cần theo dõi phiên mới và hiệu chỉnh đa kiểm định.' : 'Chưa xác nhận lợi thế: khoảng chênh lệch chứa 0 hoặc âm.';
    $('#v4labres').innerHTML = `<p class="v4note"><b>${esc(J.name)}</b> · ${vi(S.n)} dòng · ${S.seconds.toFixed(0)} giây · ${esc(st)} (tổng ${vi(Object.values(S.states).reduce((a, c) => a + c, 0))} = số dòng)</p>
<p class="v4head2">${esc(verdict)} ${b ? `Chênh lệch số đúng so với mốc (20% cuối): ${(100 * b.mean).toFixed(2).replace('.', ',')} điểm %, khoảng 95% [${(100 * b.lo).toFixed(2).replace('.', ',')}; ${(100 * b.hi).toFixed(2).replace('.', ',')}] (khối 20; khối 10: [${(100 * E.boot.b10.lo).toFixed(1)}; ${(100 * E.boot.b10.hi).toFixed(1)}], khối 50: [${(100 * E.boot.b50.lo).toFixed(1)}; ${(100 * E.boot.b50.hi).toFixed(1)}]).` : ''}</p>
<div class="v4tw"><table class="v4t"><thead><tr><th>20% cuối</th><th>Đúng/mục tiêu</th><th>Đã chọn phía</th><th>Accuracy</th><th>Độ phủ</th><th>Brier</th></tr></thead><tbody>${row('Bộ tự chọn V4', E.SELECTOR)}${row('Mốc đa số 600', E.BASE_MAJ600)}${row('Luôn Tài', E.BASE_ALWAYS_T)}${row('V3 gốc', E.BASE_V3)}${IDS.map(k => row(NAMES[k], E[k])).join('')}</tbody></table></div>
<p class="v4note">80% đầu: bộ chọn ${D.SELECTOR.hits}/${D.SELECTOR.targets}, mốc ${D.BASE_MAJ600.hits}/${D.BASE_MAJ600.targets}. Cấu hình đã khóa từ trước, không chỉnh theo kết quả này.</p>`;
  }
  $('#v4btcsv').addEventListener('click', () => { if (!lastBT) return; const { job: J, recs } = lastBT;
    const H = ['kho', 'split', 't', 'target', 'last_observed_id', 'data_revision', 'config_id', 'model_id', 'L', 'K', 'n_used', 'a_tai', 'p_tai', 'predicted_side', 'selected', 'state', 'actual'];
    const L = [H.join(',')]; recs.forEach(r => { const com = [J.k, r.split, r.t, r.target, r.last, J.rev, LOCK.config_id], y = r.y == null ? '' : r.y ? 'Tai' : 'Xiu';
      IDS.forEach((id, i) => { const m = r.m[i]; L.push([...com, id, m[4], m[5], m[2], m[3], m[1], sideTxt(C0.sideOf(m[1])), r.sel && r.sel[0] === id ? 1 : 0, m[0], y].map(csv).join(',')); });
      L.push([...com, 'SELECTOR', '', '', '', '', r.sel ? r.sel[1] : '', sideTxt(r.sel ? C0.sideOf(r.sel[1]) : null), r.sel ? r.sel[0] : '', r.state, y].map(csv).join(','));
      L.push([...com, 'MOC_DA_SO_600', '', '', '', '', '', sideTxt(r.maj), '', 'ok', y].map(csv).join(',')); });
    download('V4-kiem-thu-kho' + J.k + '.csv', '\ufeff' + L.join('\n'), 'text/csv'); });
  $('#v4btxls').addEventListener('click', () => { if (!lastBT) return; const { job: J, summary: S } = lastBT;
    const cell = v => typeof v === 'number' ? `<Cell><Data ss:Type="Number">${v}</Data></Cell>` : `<Cell><Data ss:Type="String">${esc(v == null ? '' : v)}</Data></Cell>`;
    const sheet = (name, rows) => `<Worksheet ss:Name="${esc(name)}"><Table>${rows.map(r => '<Row>' + r.map(cell).join('') + '</Row>').join('')}</Table></Worksheet>`;
    const mt = sp => [['Phương pháp', 'Đúng', 'Mục tiêu', 'Đã chọn phía', 'Accuracy', 'Độ phủ', 'Brier', 'Log loss', 'Balanced acc', 'Chuỗi sai dài nhất']].concat(Object.entries(S.splits[sp]).filter(([k]) => k !== 'boot').map(([k, m]) => [NAMES[k] || k, m.hits, m.targets, m.decided, m.accuracy ?? '', m.coverage ?? '', m.brier ?? '', m.logloss ?? '', m.balanced ?? '', m.longest_miss]));
    const b = S.splits.eval.boot;
    const xml = `<?xml version="1.0"?><?mso-application progid="Excel.Sheet"?><Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">${sheet('Tong hop', [['Dữ liệu', J.name], ['Kho', J.k], ['Số dòng', S.n], ['Phiên bản dữ liệu', J.rev], ['Cấu hình', LOCK.config_id], ['Giây', S.seconds], ...Object.entries(S.states).map(([k, v]) => ['Trạng thái ' + k, v]), ['Chênh lệch bộ chọn − mốc (20% cuối)', b ? b.b20.mean : ''], ['Khoảng 95% thấp', b ? b.b20.lo : ''], ['Khoảng 95% cao', b ? b.b20.hi : '']])}${sheet('20% cuoi', mt('eval'))}${sheet('80% dau', mt('dev'))}</Workbook>`;
    download('V4-tong-hop-kho' + J.k + '.xls', xml, 'application/vnd.ms-excel'); });
  $('#v4btmd').addEventListener('click', () => { if (!lastBT) return; const { job: J, summary: S } = lastBT, E = S.splits.eval, b = E.boot && E.boot.b20;
    const md = `# Kết quả Phòng kiểm thử V4\n\n- Dữ liệu: ${J.name}, Kho ${J.k}, ${S.n} dòng, phiên bản ${J.rev}\n- Cấu hình đã khóa: ${LOCK.config_id}\n- Trạng thái: ${Object.entries(S.states).map(([k, v]) => k + ' ' + v).join(', ')}\n\n## Kết luận\n\n${b && b.lo > 0 ? 'Bộ chọn hơn mốc đa số 600 trên tập này, cần theo dõi thêm phiên mới.' : 'Chưa xác nhận lợi thế.'} Chênh lệch số đúng bộ chọn − mốc đa số 600 trên 20% cuối: ${b ? (100 * b.mean).toFixed(2) + ' điểm %, khoảng 95% [' + (100 * b.lo).toFixed(2) + '; ' + (100 * b.hi).toFixed(2) + ']' : '–'}.\n\n| Phương pháp | Đúng/mục tiêu | Đã chọn phía | Brier |\n|---|---:|---:|---:|\n${Object.entries(E).filter(([k]) => k !== 'boot').map(([k, m]) => `| ${NAMES[k] || k} | ${m.hits}/${m.targets} | ${m.decided} | ${m.brier == null ? '–' : m.brier.toFixed(4)} |`).join('\n')}\n\n## Giới hạn\n\nĐây là đánh giá hồi cứu. Không suy ra lợi nhuận từ tỷ lệ đúng. Muốn xác nhận độc lập, theo dõi phiên mới phát sinh sau khi khóa cấu hình.\n\n## Chạy lại\n\nMở app → V4 → Phòng kiểm thử → chọn cùng tệp/kho → Chạy. Hoặc trên máy tính: \`node tools/replay.js <kho>\` rồi \`node tools/report.js\`.\n`;
    download('V4-kiem-thu-kho' + J.k + '.md', md, 'text/markdown'); });

  /* ---------- cập nhật khi dữ liệu đổi ---------- */
  const v3cache = k => { try { return JSON.parse(localStorage.getItem('xucxac.v3.cache.' + k) || '{}'); } catch (e) { return {}; } };
  $('#v4retry').addEventListener('click', () => { lastSig = ''; if (cur.all) update(cur.k, cur.all); });
  function update(k, all) {
    const rows = all.map(([p, d]) => [p, d[0], d[1], d[2]]), rev = C0.revision(rows), sig = k + ':' + rev;
    cur.all = all; if (sig === lastSig) return; lastSig = sig;
    const kChanged = k !== cur.k; cur = { k, rows, rev, all };
    const id = ++gen; clearTimeout(timer);
    if (res && (res.kho !== k || res.revision !== rev)) { res = null; } // xóa kết quả cũ khỏi màn hình ngay
    drawOverview(); if (kChanged) { nb = null; $('#v4nbout').hidden = true; nbStatus(''); nbGen++; }
    if (tab === 'rk') drawRank(); if (tab === 'lg') drawLog();
    if (rows.length < 1000) { say(`Kho ${k} · có ${vi(rows.length)} phiên, cần ≥ 1.000 phiên để bật bộ tự chọn.`); setSum('cần ≥ 1.000 phiên'); return; }
    if (typeof Worker !== 'function') { say('Trình duyệt không hỗ trợ chạy nền (Web Worker) – V4 không tính được.'); setSum('không hỗ trợ'); return; }
    say(`Kho ${k} · Đang tính lại…`); setSum('đang tính lại…');
    const t0 = Date.now(), target = rows[rows.length - 1][0] + 1;
    const start = async () => {
      if (id !== gen) return;
      // chờ V3 học xong để dùng chung kết quả RF/XGB đã lưu (tối đa 2 phút)
      const V = window.V3LAST; if (!(V && V.k === k && V.r && V.r.target === target) && Date.now() - t0 < 120000) { say(`Kho ${k} · Chờ V3 học xong để dùng chung RF/XGB…`); timer = setTimeout(start, 1500); return; }
      if (busy && wP) { wP.terminate(); wP = null; } // hủy yêu cầu cũ
      const cache = await idbGet('cache', 'k' + k); if (id !== gen) return;
      const w = wP || (wP = mkWorker()); busy = true; const reqId = 'p' + id;
      const on = e => { const d = e.data; if (d.id !== reqId) return;
        if (id !== gen) { if (d.type === 'predict' || d.type === 'error') w.removeEventListener('message', on); return; }
        if (d.type === 'progress') { say(`Kho ${k} · Đang tính lại… ${d.stage} ${vi(d.done)}/${vi(d.total)}`); return; }
        if (d.type === 'checkpoint') { idbPut('cache', 'k' + k, d.cache); return; }
        w.removeEventListener('message', on); busy = false;
        if (d.type === 'error') { lastSig = ''; say('Chưa tính được V4 · ' + d.err + ' · bấm Tính lại.'); setSum('lỗi – bấm Tính lại'); return; }
        if (d.kho !== cur.k || d.revision !== cur.rev || d.request_id !== reqId || d.target !== target) { say('Kết quả V4 không khớp kho/dữ liệu – đã bỏ, đang tính lại.'); lastSig = ''; update(cur.k, cur.all); return; }
        idbPut('cache', 'k' + k, d.cache); delete d.cache; res = d;
        say(`Kho ${k} · Phiên tới #${d.target} · ${d.sel && d.sel.status === 'ok' ? 'đã tính xong' : 'không đủ dữ liệu cho bộ chọn'}`); drawOverview(); if (tab === 'rk') drawRank();
        journal(k, rows, d).then(() => { if (tab === 'lg') drawLog(); }).catch(() => {}); };
      w.addEventListener('message', on);
      w.postMessage({ id: reqId, type: 'predict', kho: k, revision: rev, request_id: reqId, rows, cfg: cfgOf(k), code: CODE_VER, cache, v3cache: v3cache(k) });
    };
    timer = setTimeout(start, 700);
  }
  window.__v4 = () => ({ gen, lastSig, res, cur: { k: cur.k, n: cur.rows.length, rev: cur.rev }, lastBT });
  return update;
})();
