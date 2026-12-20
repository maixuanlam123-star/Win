/* V3 · Tự chọn mô hình – chạy ngay trong app (19/12 · w; 20/12 V4.2: thêm predictBlocksV4, run giữ nguyên) */
/* V3 · bộ học chạy trong trình duyệt (viết lại từ engine.py của V3 Python).
   Cùng quy tắc: 77 biến (chỉ dùng phiên trước, đặt lại ở chỗ thiếu), khối 200 phiên học dần, chấm 600 phiên cuối,
   chọn mô hình đúng nhiều nhất (hoà thì Brier thấp hơn, rồi thứ tự RF → XGB → Ensemble),
   và kiểm lại bộ tự chọn ở 200 phiên kế tiếp trên toàn lịch sử.
   Mô hình: Random Forest (400 cây, lá ≥ 100 mẫu, 8 biến mỗi nút), XGBoost (100 vòng, độ sâu 1, eta 0,04, lấy dòng/cột 0,8),
   hồi quy logistic chuẩn hoá C = 0,1, Markov bậc 5 và Bayes phân cấp trọng số 200 (hai mô hình cuối chỉ dùng trong Ensemble).
   Ngẫu nhiên có hạt giống cố định nên chạy lại cho cùng kết quả. */
function V3Factory() {
  'use strict';
  var STEP = 200, WINDOW = 600, FIRST_TRAIN = 1000, NAMES = ['Random Forest', 'XGBoost', 'Ensemble'];
  var RF_TREES = 400, RF_LEAF = 100, RF_MTRY = 8, RF_BINS = 64;
  var XGB_ROUNDS = 100, XGB_ETA = 0.04, XGB_SUB = 0.8, XGB_COL = 0.8, XGB_LAMBDA = 1, XGB_MCW = 1, XGB_BINS = 256;
  var LR_C = 0.1, BAYES_W = 200, NF = 77;

  function rng(seed) { var a = seed >>> 0; return function () { a = (a + 0x6D2B79F5) >>> 0; var t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

  // ---------- 77 biến: hàng i chỉ dùng các phiên [0, i); hàng n là phiên tới ----------
  function features(rows) {
    var n = rows.length, N = n + 1, X = new Float64Array(N * NF), y = new Uint8Array(n), s = new Int32Array(n), i, j, h, w;
    for (i = 0; i < n; i++) { s[i] = rows[i][1] + rows[i][2] + rows[i][3]; y[i] = s[i] >= 11 ? 1 : 0; }
    var start = new Int32Array(N), cur = 0;
    for (i = 0; i < N; i++) { if (i >= 1 && i < n && rows[i][0] - rows[i - 1][0] !== 1) cur = i; start[i] = Math.max(cur, i === n ? cur : 0); }
    var len = new Int32Array(N), streak = new Float64Array(N), keys = new Array(N);
    for (i = 0; i < N; i++) {
      len[i] = i - start[i];
      if (len[i]) { var sg = 2 * y[i - 1] - 1; streak[i] = sg * (1 + Math.max(0, sg * streak[i - 1])); }
      var k = ''; for (j = Math.max(start[i], i - 5); j < i; j++) k += y[j]; keys[i] = k;
    }
    // tổng dồn: y, s, eq==1, eq==3, đếm mặt 1..6
    var C = new Float64Array(N * 10);
    for (i = 0; i < n; i++) {
      var d = rows[i], eq = (d[1] === d[2]) + (d[1] === d[3]) + (d[2] === d[3]), v = [y[i], s[i], eq === 1 ? 1 : 0, eq === 3 ? 1 : 0, 0, 0, 0, 0, 0, 0];
      for (j = 1; j <= 3; j++) v[3 + d[j]]++;
      for (j = 0; j < 10; j++) C[(i + 1) * 10 + j] = C[i * 10 + j] + v[j];
    }
    var WS = [10, 20, 50, 100, 500];
    for (i = 0; i < N; i++) {
      var o = i * NF, c = 0;
      X[o + c++] = Math.min(len[i], 500); X[o + c++] = streak[i];
      for (h = 1; h <= 5; h++) {
        if (len[i] >= h) { var r = rows[i - h]; X[o + c] = r[1]; X[o + c + 1] = r[2]; X[o + c + 2] = r[3]; X[o + c + 3] = s[i - h]; X[o + c + 4] = y[i - h]; }
        c += 5;
      }
      for (w = 0; w < 5; w++) {
        var sz = Math.min(WS[w], len[i]), dv = Math.max(1, sz);
        for (j = 0; j < 10; j++) { var val = (C[i * 10 + j] - C[(i - sz) * 10 + j]) / dv; if (j >= 4) val /= 3; X[o + c++] = val; }
      }
    }
    return { X: X, y: y, keys: keys, n: n };
  }

  // ---------- chia bin cho cây ----------
  function makeBins(X, n, maxBins) {
    var edges = [], B = new Uint8Array(n * NF), col = new Float64Array(n), f, i;
    for (f = 0; f < NF; f++) {
      for (i = 0; i < n; i++) col[i] = X[i * NF + f];
      var sv = Float64Array.from(col).sort(), uniq = [];
      for (i = 0; i < n; i++) if (!uniq.length || sv[i] !== uniq[uniq.length - 1]) uniq.push(sv[i]);
      var cuts = [];
      if (uniq.length <= maxBins) { for (i = 1; i < uniq.length; i++) cuts.push((uniq[i - 1] + uniq[i]) / 2); }
      else { for (i = 1; i < maxBins; i++) { var q = sv[Math.floor(i * n / maxBins)], q0 = sv[Math.floor(i * n / maxBins) - 1]; if (q !== q0) { var c2 = (q + q0) / 2; if (!cuts.length || c2 > cuts[cuts.length - 1]) cuts.push(c2); } } }
      edges.push(cuts);
      for (i = 0; i < n; i++) { var x = col[i], lo = 0, hi = cuts.length; while (lo < hi) { var m = (lo + hi) >> 1; if (x > cuts[m]) lo = m + 1; else hi = m; } B[i * NF + f] = lo; }
    }
    return { B: B, edges: edges };
  }
  function binOf(cuts, x) { var lo = 0, hi = cuts.length; while (lo < hi) { var m = (lo + hi) >> 1; if (x > cuts[m]) lo = m + 1; else hi = m; } return lo; }

  // ---------- Random Forest ----------
  function rfFit(Bn, y, n, seed) {
    var B = Bn.B, edges = Bn.edges, R = rng(seed), trees = [], t;
    var cnt = new Float64Array(RF_BINS + 1), pos = new Float64Array(RF_BINS + 1);
    for (t = 0; t < RF_TREES; t++) {
      var idx = new Int32Array(n), i; for (i = 0; i < n; i++) idx[i] = Math.floor(R() * n);
      var nodes = [], stack = [[idx, 0]];
      nodes.push(null);
      while (stack.length) {
        var it = stack.pop(), S = it[0], id = it[1], m = S.length, p1 = 0;
        for (i = 0; i < m; i++) p1 += y[S[i]];
        var best = null;
        if (m >= 2 * RF_LEAF && p1 > 0 && p1 < m) {
          var feats = [], tried = 0, perm = []; for (i = 0; i < NF; i++) perm.push(i);
          var bestGain = 1e-12, parentG = m - (p1 * p1 + (m - p1) * (m - p1)) / m;
          // như sklearn: lấy ngẫu nhiên RF_MTRY biến; nếu cả RF_MTRY biến đều hằng số thì lấy tiếp
          var k = 0, nonConst = 0;
          while (k < NF && (nonConst < RF_MTRY)) {
            var r = k + Math.floor(R() * (NF - k)), f = perm[r]; perm[r] = perm[k]; perm[k] = f; k++;
            var nb = edges[f].length + 1; if (nb < 2) continue;
            for (i = 0; i < nb; i++) { cnt[i] = 0; pos[i] = 0; }
            for (i = 0; i < m; i++) { var b = B[S[i] * NF + f]; cnt[b]++; pos[b] += y[S[i]]; }
            var used = 0; for (i = 0; i < nb; i++) if (cnt[i]) used++;
            if (used < 2) continue; nonConst++;
            var cl = 0, pl = 0;
            for (i = 0; i < nb - 1; i++) {
              cl += cnt[i]; pl += pos[i]; if (!cnt[i]) continue;
              var cr = m - cl, pr = p1 - pl; if (cl < RF_LEAF) continue; if (cr < RF_LEAF) break;
              var G = (pl * pl + (cl - pl) * (cl - pl)) / cl + (pr * pr + (cr - pr) * (cr - pr)) / cr, gain = G - (p1 * p1 + (m - p1) * (m - p1)) / m;
              if (gain > bestGain) { bestGain = gain; best = [f, i]; }
            }
          }
        }
        if (!best) { nodes[id] = { v: p1 / m }; continue; }
        var L = [], Rr = []; for (i = 0; i < m; i++) { if (B[S[i] * NF + best[0]] <= best[1]) L.push(S[i]); else Rr.push(S[i]); }
        var li = nodes.length, ri = li + 1; nodes.push(null, null);
        nodes[id] = { f: best[0], th: edges[best[0]][best[1]], l: li, r: ri };
        stack.push([Int32Array.from(Rr), ri], [Int32Array.from(L), li]);
      }
      trees.push(nodes);
    }
    return trees;
  }
  function rfPredict(trees, X, o) {
    var s = 0, t; for (t = 0; t < trees.length; t++) { var nd = trees[t], k = 0; while (nd[k].v === undefined) k = X[o + nd[k].f] <= nd[k].th ? nd[k].l : nd[k].r; s += nd[k].v; }
    return s / trees.length;
  }

  // ---------- XGBoost (gốc cây độ sâu 1) ----------
  function xgbFit(Bn, y, n, seed) {
    var B = Bn.B, edges = Bn.edges, R = rng(seed + 7), mean = 0, i, f;
    for (i = 0; i < n; i++) mean += y[i]; mean /= n; mean = Math.min(1 - 1e-6, Math.max(1e-6, mean));
    var base = Math.log(mean / (1 - mean)), F = new Float64Array(n).fill(base), stumps = [];
    var G = new Float64Array(XGB_BINS + 1), H = new Float64Array(XGB_BINS + 1), g = new Float64Array(n), hh = new Float64Array(n), use = new Uint8Array(n);
    for (var t = 0; t < XGB_ROUNDS; t++) {
      var GT = 0, HT = 0;
      for (i = 0; i < n; i++) { var p = 1 / (1 + Math.exp(-F[i])); g[i] = p - y[i]; hh[i] = p * (1 - p); use[i] = R() < XGB_SUB ? 1 : 0; if (use[i]) { GT += g[i]; HT += hh[i]; } }
      var cols = []; for (f = 0; f < NF; f++) cols.push(f);
      for (f = NF - 1; f > 0; f--) { var r = Math.floor(R() * (f + 1)), tmp = cols[f]; cols[f] = cols[r]; cols[r] = tmp; }
      cols = cols.slice(0, Math.max(1, Math.floor(NF * XGB_COL)));
      var best = null, bestGain = 0, parent = GT * GT / (HT + XGB_LAMBDA);
      for (var c = 0; c < cols.length; c++) {
        f = cols[c]; var nb = edges[f].length + 1; if (nb < 2) continue;
        for (i = 0; i < nb; i++) { G[i] = 0; H[i] = 0; }
        for (i = 0; i < n; i++) if (use[i]) { var b = B[i * NF + f]; G[b] += g[i]; H[b] += hh[i]; }
        var gl = 0, hl = 0;
        for (i = 0; i < nb - 1; i++) {
          gl += G[i]; hl += H[i]; var gr = GT - gl, hr = HT - hl;
          if (hl < XGB_MCW || hr < XGB_MCW) continue;
          var gain = gl * gl / (hl + XGB_LAMBDA) + gr * gr / (hr + XGB_LAMBDA) - parent;
          if (gain > bestGain) { bestGain = gain; best = [f, i, -gl / (hl + XGB_LAMBDA) * XGB_ETA, -gr / (hr + XGB_LAMBDA) * XGB_ETA]; }
        }
      }
      var st = best ? { f: best[0], th: edges[best[0]][best[1]], wl: best[2], wr: best[3] } : { f: 0, th: Infinity, wl: -GT / (HT + XGB_LAMBDA) * XGB_ETA, wr: 0 };
      stumps.push(st);
      for (i = 0; i < n; i++) F[i] += B[i * NF + st.f] <= (best ? best[1] : 1e9) ? st.wl : st.wr;
    }
    return { base: base, stumps: stumps };
  }
  function xgbPredict(m, X, o) { var z = m.base; for (var t = 0; t < m.stumps.length; t++) { var s = m.stumps[t]; z += X[o + s.f] <= s.th ? s.wl : s.wr; } return 1 / (1 + Math.exp(-z)); }

  // ---------- hồi quy logistic chuẩn hoá (L2, C) – Newton ----------
  function solve(A, b, k) { // Gauss có chọn trục
    var M = [], i, j, r; for (i = 0; i < k; i++) { M.push(Array.prototype.slice.call(A, i * k, i * k + k)); M[i].push(b[i]); }
    for (i = 0; i < k; i++) { var p = i; for (r = i + 1; r < k; r++) if (Math.abs(M[r][i]) > Math.abs(M[p][i])) p = r; var tmp = M[i]; M[i] = M[p]; M[p] = tmp;
      var d = M[i][i]; if (Math.abs(d) < 1e-14) continue; for (j = i; j <= k; j++) M[i][j] /= d;
      for (r = 0; r < k; r++) if (r !== i && M[r][i]) { var f = M[r][i]; for (j = i; j <= k; j++) M[r][j] -= f * M[i][j]; } }
    var x = new Float64Array(k); for (i = 0; i < k; i++) x[i] = M[i][k]; return x;
  }
  function lrFit(X, y, n) {
    var mu = new Float64Array(NF), sd = new Float64Array(NF), i, f, g;
    for (i = 0; i < n; i++) for (f = 0; f < NF; f++) mu[f] += X[i * NF + f];
    for (f = 0; f < NF; f++) mu[f] /= n;
    for (i = 0; i < n; i++) for (f = 0; f < NF; f++) { var dd = X[i * NF + f] - mu[f]; sd[f] += dd * dd; }
    for (f = 0; f < NF; f++) { sd[f] = Math.sqrt(sd[f] / n); if (sd[f] < 1e-12) sd[f] = 1; }
    var K = NF + 1, w = new Float64Array(K), Z = new Float64Array(n * K);
    for (i = 0; i < n; i++) { for (f = 0; f < NF; f++) Z[i * K + f] = (X[i * NF + f] - mu[f]) / sd[f]; Z[i * K + NF] = 1; }
    for (var it = 0; it < 30; it++) {
      var grad = new Float64Array(K), Hs = new Float64Array(K * K);
      for (i = 0; i < n; i++) {
        var o = i * K, z = 0; for (f = 0; f < K; f++) z += Z[o + f] * w[f];
        var p = 1 / (1 + Math.exp(-z)), r = LR_C * (p - y[i]), q = LR_C * p * (1 - p);
        for (f = 0; f < K; f++) { var zf = Z[o + f]; grad[f] += r * zf; if (!zf) continue; var qf = q * zf, row = f * K; for (g = f; g < K; g++) Hs[row + g] += qf * Z[o + g]; }
      }
      for (f = 0; f < K; f++) for (g = 0; g < f; g++) Hs[f * K + g] = Hs[g * K + f];
      for (f = 0; f < NF; f++) { grad[f] += w[f]; Hs[f * K + f] += 1; } // phạt L2, không phạt hệ số chặn
      var step = solve(Hs, grad, K), mx = 0; for (f = 0; f < K; f++) { w[f] -= step[f]; mx = Math.max(mx, Math.abs(step[f])); }
      if (mx < 1e-8) break;
    }
    return { mu: mu, sd: sd, w: w };
  }
  function lrPredict(m, X, o) { var z = m.w[NF]; for (var f = 0; f < NF; f++) z += m.w[f] * (X[o + f] - m.mu[f]) / m.sd[f]; return 1 / (1 + Math.exp(-z)); }

  // ---------- Markov bậc 5 + Bayes phân cấp ----------
  function countsFit(keys, y, n) { var c = new Map(); for (var i = 0; i < n; i++) { var k = keys[i]; for (var h = 1; h <= k.length; h++) { var kk = k.slice(-h) + '|' + y[i]; c.set(kk, (c.get(kk) || 0) + 1); } } return c; }
  function extraPredict(c, key) {
    var markov = 0.5, bayes = 0.5;
    for (var h = 1; h <= key.length; h++) { var s = key.slice(-h), t = c.get(s + '|1') || 0, nn = t + (c.get(s + '|0') || 0); bayes = (t + BAYES_W * bayes) / (nn + BAYES_W); if (h === 5) markov = (t + 1) / (nn + 2); }
    return markov + bayes;
  }

  // ---------- học trên prefix (a phiên đầu) ----------
  function fit(F, a, seed) {
    var y = F.y, ones = 0; for (var i = 0; i < a; i++) ones += y[i];
    if (!ones || ones === a) throw new Error('Phần học cần có cả Tài và Xỉu.');
    var Xa = F.X.subarray(0, a * NF), bins = makeBins(Xa, a, RF_BINS), binsX = makeBins(Xa, a, XGB_BINS);
    return { rf: rfFit(bins, y, a, seed), xgb: xgbFit(binsX, y, a, seed), lr: lrFit(Xa, y, a), c: countsFit(F.keys, y, a) };
  }
  function predictRows(M, F, lo, hi) {
    var out = [];
    for (var i = lo; i < hi; i++) {
      var o = i * NF, rf = rfPredict(M.rf, F.X, o), xg = xgbPredict(M.xgb, F.X, o), lr = lrPredict(M.lr, F.X, o), ex = extraPredict(M.c, F.keys[i]);
      out.push([rf, xg, (rf + xg + lr + ex) / 5]);
    }
    return out;
  }
  function rank(Q, y, lo, hi) {
    var hits = [0, 0, 0], br = [0, 0, 0], m = hi - lo;
    for (var i = lo; i < hi; i++) for (var j = 0; j < 3; j++) { var q = Q[i][j]; if ((q >= 0.5 ? 1 : 0) === y[i]) hits[j]++; br[j] += (q - y[i]) * (q - y[i]); }
    for (var j2 = 0; j2 < 3; j2++) br[j2] /= m;
    var best = 0; for (var k = 1; k < 3; k++) if (hits[k] > hits[best] || (hits[k] === hits[best] && br[k] < br[best])) best = k;
    return { best: best, hits: hits, br: br };
  }
  function hashRows(rows, end) { var h1 = 0x811c9dc5, h2 = 0x1234567; for (var i = 0; i < end; i++) { var r = rows[i]; for (var j = 0; j < 4; j++) { h1 = Math.imul(h1 ^ r[j], 16777619) >>> 0; h2 = Math.imul(h2 ^ (r[j] + i), 2246822519) >>> 0; } } return h1.toString(36) + h2.toString(36); }

  // run: rows = [[phien,a,b,c],...] tăng dần. cache: đối tượng {get(k),set(k,v)} lưu dự báo từng khối. onProgress(done,total)
  function run(kho, rows, cache, onProgress) {
    if ((kho !== 1 && kho !== 2) || !Array.isArray(rows) || rows.length < 1000 || rows.length > 100000) throw new Error('Cần từ 1.000 đến 100.000 phiên.');
    var prev = 0; for (var i = 0; i < rows.length; i++) { var r = rows[i]; if (!Array.isArray(r) || r.length !== 4 || !(r[0] > prev) || !Number.isSafeInteger(r[0]) || [r[1], r[2], r[3]].some(function (x) { return !Number.isInteger(x) || x < 1 || x > 6; })) throw new Error('Cần mã phiên tăng dần, không trùng và ba mặt từ 1 đến 6.'); prev = r[0]; }
    var n = rows.length, F = features(rows), first = n - WINDOW, Q = new Array(n + 1);
    var a0 = Math.min(Math.floor(first / STEP) * STEP, FIRST_TRAIN), blocks = [];
    for (var a = a0; a <= n; a += STEP) blocks.push(a);
    var done = 0;
    for (var b = 0; b < blocks.length; b++) {
      var A = blocks[b], hi = Math.min(n + 1, A + STEP), key = 'k' + kho + ':' + A + ':' + hi + ':' + hashRows(rows, Math.min(n, hi)), got = cache && cache.get(key);
      if (!got || got.length !== hi - A) { got = predictRows(fit(F, A, 19 + A), F, A, hi); if (cache) cache.set(key, got); }
      for (var t = A; t < hi; t++) Q[t] = got[t - A];
      done++; if (onProgress) onProgress(done, blocks.length);
    }
    var rk = rank(Q, F.y, first, n), tai = 0; for (i = first; i < n; i++) tai += F.y[i];
    var fw = { times: 0 };
    if (n >= FIRST_TRAIN + WINDOW + 1) {
      var hit = 0, m = 0, win = 0, picks = [0, 0, 0], times = 0;
      for (var a2 = FIRST_TRAIN + WINDOW; a2 < n; a2 += STEP) {
        var r2 = rank(Q, F.y, a2 - WINDOW, a2), bb = r2.best; picks[bb]++; win += r2.hits[bb]; times++;
        var h2 = Math.min(n, a2 + STEP); for (var u = a2; u < h2; u++) { if ((Q[u][bb] >= 0.5 ? 1 : 0) === F.y[u]) hit++; m++; }
      }
      fw = { times: times, win_hits: win, win_total: times * WINDOW, next_hits: hit, next_total: m, picks: picks, first: rows[FIRST_TRAIN + WINDOW][0] };
    }
    return { kho: kho, target: prev + 1, trained: Math.floor(n / STEP) * STEP, window: WINDOW, first: rows[first][0], tai: tai, best: rk.best,
      models: NAMES.map(function (nm, j) { return { name: nm, hits: rk.hits[j], brier: rk.br[j], p: Q[n][j] }; }), forward: fw, oos: Q };
  }
  // V4.2 · lịch học CỐ ĐỊNH, không phụ thuộc độ dài lịch sử: mốc A = start, start+step, … ≤ n.
  // Khối [A, min(A+step, n+1)) dùng mô hình học trên đúng A dòng đầu (seed 19+A). Khối chỉ có một lớp → đánh dấu thiếu riêng khối đó.
  // cache {get(k),set(k,v)}: khóa gồm kho, phiên bản đặc trưng, mốc A, dấu kiểm tiền tố học; kiểm tra thêm dấu kiểm dữ liệu đầu vào của các dự báo đã lưu.
  function predictBlocksV4(kho, rows, cache, onProgress, opt) {
    opt = opt || {}; var start = opt.start || 400, step = opt.step || STEP, n = rows.length, Q = new Array(n + 1), missing = [];
    if (n < start) return { Q: Q, from: Infinity, missing: missing, reason: 'cần ≥ ' + start + ' dòng' };
    var F = features(rows), blocks = []; for (var A = start; A <= n; A += step) blocks.push(A);
    var models = predictBlocksV4.mem || (predictBlocksV4.mem = new Map());
    for (var b = 0; b < blocks.length; b++) {
      var A2 = blocks[b], hi = Math.min(n + 1, A2 + step), trainKey = 'v42|k' + kho + '|f' + NF + '|s' + (19 + A2) + '|A' + A2 + '|' + hashRows(rows, A2);
      var inHash = hashRows(rows, Math.min(n, hi - 1)), got = cache && cache.get(trainKey), preds = null;
      if (got && got.inHash === inHash && got.len === hi - A2) preds = got.p;
      else {
        var reuse = got && got.p && got.len < hi - A2 && got.inHash === hashRows(rows, A2 + got.len - 1) ? got.p : null;
        var M = models.get(trainKey);
        if (!M) { try { M = fit(F, A2, 19 + A2); } catch (e) { M = { err: String(e && e.message || e) }; } models.set(trainKey, M); if (models.size > 80) models.delete(models.keys().next().value); }
        if (M.err) { missing.push({ A: A2, reason: M.err }); preds = null; }
        else {
          var lo = A2 + (reuse ? reuse.length : 0), add = predictRows(M, F, lo, hi).map(function (q) { return q.map(function (x) { return Math.round(x * 1e6) / 1e6; }); });
          preds = (reuse || []).concat(add);
          if (cache) cache.set(trainKey, { inHash: inHash, len: hi - A2, p: preds });
        }
      }
      if (preds) for (var t = A2; t < hi; t++) Q[t] = preds[t - A2];
      if (onProgress) onProgress(b + 1, blocks.length);
    }
    var from = Infinity; for (var u = 0; u <= n; u++) if (Q[u]) { from = u; break; }
    return { Q: Q, from: from, missing: missing, start: start, step: step };
  }
  return { run: run, features: features, predictBlocksV4: predictBlocksV4, NAMES: NAMES, NF: NF };
}

'use strict';
/* Giao diện V3 trong app: lấy thẳng dữ liệu kho đang mở, tính trong Web Worker (không đơ app), lưu đệm dự báo từng khối. */
window.v3Update=(()=>{
  const panel=document.getElementById('v3body'),txt=document.getElementById('v3state');
  if(!panel||!txt)return null;
  const pct=p=>(100*p).toFixed(2).replace('.',',')+'%';
  const side=p=>p>=.5?'Tài':'Xỉu';
  const key=k=>'xucxac.v3.1.log.'+k,CKEY=k=>'xucxac.v3.cache.'+k;
  const read=k=>{try{return JSON.parse(localStorage.getItem(key(k))||'[]')}catch(e){return []}};
  function journal(k,rows,result){
    const log=read(k),outcomes=new Map(rows.map(([p,a,b,c])=>[p,Number(a+b+c>=11)]));let edits=0;
    for(const e of log){if(!outcomes.has(e.target))continue;const y=outcomes.get(e.target);if(e.y==null)e.y=y;else if(e.y!==y)edits++}
    const previous=log.find(e=>e.target===result.target);
    if(!previous)log.push({target:result.target,time:new Date().toISOString(),best:result.best,probs:result.models.map(m=>m.p),y:null});
    localStorage.setItem(key(k),JSON.stringify(log));
    const done=log.filter(e=>e.y!=null),hits=done.filter(e=>Number(e.probs[e.best]>=.5)===e.y).length;
    return 'Nhật ký V3 trên máy này (ghi trước khi có kết quả) · '+(done.length?hits+'/'+done.length+' đúng ('+pct(hits/done.length)+')':'chưa có dự báo đã chấm')+(edits?' · '+edits+' kết quả đã sửa, vẫn chấm theo lần đầu.':'')}
  function show(k,rows,r,secs){
    const model=r.models[r.best],ref=Math.max(r.tai,r.window-r.tai),edge=model.hits-ref;
    txt.textContent='Kho '+k+' · Phiên tới #'+r.target+' · Học đến dòng '+r.trained.toLocaleString('vi-VN')+(secs!=null?' · tính trong '+secs.toFixed(1).replace('.',',')+' giây':'');
    panel.innerHTML='<div class="aiLead"><strong></strong><span></span></div><div class="aiGrid"><b>Mô hình</b><b>P(Tài)</b><b>Đúng / 600</b><b>Brier</b></div><p class="aiRef"></p><p class="aiFwd"></p><p class="aiLog"></p>';
    panel.querySelector('strong').textContent=model.name+' · '+(model.p===.5?'Hòa':side(model.p));
    panel.querySelector('.aiLead span').textContent='Thử nghiệm · Chưa xác nhận lợi thế';
    const grid=panel.querySelector('.aiGrid');
    r.models.forEach((m,i)=>{for(const x of [m.name,pct(m.p),m.hits+' · '+pct(m.hits/r.window),m.brier.toFixed(4)]){const c=document.createElement('span');c.textContent=x;if(i===r.best)c.className='aiBest';grid.append(c)}});
    panel.querySelector('.aiRef').textContent='Chấm hồi cứu 600 phiên từ #'+r.first+'. Luôn Tài đúng '+r.tai+'/600, luôn Xỉu đúng '+(600-r.tai)+'/600. Mô hình dẫn đầu '+(edge===0?'ngang':edge>0?'hơn '+edge+' phiên so với':'kém '+(-edge)+' phiên so với')+' mốc tốt hơn. Brier càng thấp càng tốt.';
    const f=r.forward||{},fe=panel.querySelector('.aiFwd');
    if(f.times){const z=(f.next_hits-f.next_total/2)/Math.sqrt(f.next_total/4);
      fe.textContent='Kiểm lại trên toàn lịch sử ('+f.times+' lần chọn, từ #'+f.first+'): mô hình được chọn đúng '+pct(f.win_hits/f.win_total)+' trong 600 phiên dùng để chọn, nhưng ở 200 phiên kế tiếp chỉ đúng '+pct(f.next_hits/f.next_total)+' ('+f.next_hits.toLocaleString('vi-VN')+'/'+f.next_total.toLocaleString('vi-VN')+(Math.abs(z)<1.96?', ≈ đoán bừa':z>0?', cao hơn 50% rõ rệt – cần theo dõi tiếp':', thấp hơn 50% rõ rệt')+'). Số lần chọn RF/XGB/Ensemble: '+f.picks.join('/')+'.'}
    else fe.textContent='Kiểm lại "200 phiên kế tiếp": cần ít nhất 1.601 phiên liền dữ liệu.';
    try{panel.querySelector('.aiLog').textContent=journal(k,rows,r)}catch(e){panel.querySelector('.aiLog').textContent='Không lưu được nhật ký V3 (bộ nhớ trình duyệt đầy).'}
    window.V3LAST={k,r};if(window.v3SigRefresh)window.v3SigRefresh();
  }
  // Web Worker dựng từ chính mã bộ học (chạy được cả trên GitHub, claude.ai và khi mở file trực tiếp)
  let worker=null;
  function getWorker(){if(worker)return worker;
    const src='var V3E=('+V3Factory.toString()+')();onmessage=function(e){var d=e.data,mem=new Map(Object.entries(d.cache||{})),add={};try{var r=V3E.run(d.kho,d.rows,{get:function(k){return mem.get(k)},set:function(k,v){var w=v.map(function(q){return q.map(function(x){return Math.round(x*1e6)/1e6})});mem.set(k,w);add[k]=w}},function(a,b){postMessage({id:d.id,prog:[a,b]})});delete r.oos;postMessage({id:d.id,res:r,add:add,used:Array.from(mem.keys())})}catch(x){postMessage({id:d.id,err:String(x&&x.message||x)})}}';
    worker=new Worker(URL.createObjectURL(new Blob([src],{type:'text/javascript'})));return worker}
  const loadCache=k=>{try{return JSON.parse(localStorage.getItem(CKEY(k))||'{}')}catch(e){return {}}};
  function saveCache(k,old,add,used){const keep=new Set(used),o={};for(const x of keep){if(add[x])o[x]=add[x];else if(old[x])o[x]=old[x]}
    try{localStorage.setItem(CKEY(k),JSON.stringify(o))}catch(e){try{localStorage.removeItem(CKEY(k))}catch(_){}}}
  let gen=0,last='',timer=null,current=1,lastArgs=null,busy=false;
  document.getElementById('v3retry').onclick=()=>{last='';if(lastArgs)update(...lastArgs)};
  document.getElementById('v3log').onclick=()=>{
    const log=read(current);if(!log.length){alert('Kho này chưa có nhật ký V3.');return}
    const data=['phien,ghi_luc_utc,mo_hinh,p_rf,p_xgb,p_ensemble,ket_qua',...log.map(e=>[e.target,e.time,['Random Forest','XGBoost','Ensemble'][e.best],...e.probs,e.y==null?'':e.y?'Tai':'Xiu'].join(','))].join('\n');
    const a=document.createElement('a');a.href=URL.createObjectURL(new Blob(['\ufeff'+data],{type:'text/csv'}));a.download='V3-kho'+current+'.csv';document.body.appendChild(a);a.click();setTimeout(()=>{URL.revokeObjectURL(a.href);a.remove()},2000)};
  function update(k,all){
    const rows=all.map(([p,d])=>[p,...d]),sig=k+':'+rows.length+':'+(rows.length?rows[rows.length-1].join('-'):'');
    lastArgs=[k,all];if(sig===last)return;last=sig;current=k;const id=++gen;clearTimeout(timer);
    if(rows.length<1000){panel.replaceChildren();txt.textContent='Kho '+k+' · Có '+rows.length.toLocaleString('vi-VN')+' phiên. Cần thêm '+(1000-rows.length).toLocaleString('vi-VN')+' phiên để V3 bắt đầu học.';return}
    if(typeof Worker!=='function'){txt.textContent='Trình duyệt này không hỗ trợ chạy nền (Web Worker) – không tính được V3.';return}
    txt.textContent='Kho '+k+' · Đang học 3 mô hình… (lần đầu có thể mất 30 giây trên máy tính, lâu hơn trên điện thoại; app vẫn dùng bình thường)';
    timer=setTimeout(()=>{
      if(busy&&worker){worker.terminate();worker=null}
      const old=loadCache(k),t0=performance.now(),w=getWorker();busy=true;
      const onMsg=e=>{const d=e.data;if(d.id!==id)return;
        if(id!==gen){if(d.res||d.err)w.removeEventListener('message',onMsg);return}
        if(d.prog){const [a,b]=d.prog;if(b>3)txt.textContent='Kho '+k+' · Đang học… khối '+a+'/'+b+' (app vẫn dùng bình thường)';return}
        w.removeEventListener('message',onMsg);busy=false;
        if(d.err){last='';txt.textContent='Chưa tính được V3 · '+d.err+' · bấm Tính lại.';return}
        saveCache(k,old,d.add,d.used);
        if(d.res.kho!==k||d.res.target!==rows[rows.length-1][0]+1){last='';txt.textContent='Kết quả V3 không khớp kho/phiên – bấm Tính lại.';return}
        show(k,rows,d.res,(performance.now()-t0)/1000)};
      w.addEventListener('message',onMsg);
      w.postMessage({id,kho:k,rows,cache:old});
    },600);
  }
  window.__v3=()=>({last,gen});
  return update;
})();
