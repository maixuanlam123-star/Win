/* Xúc Xắc V4.2.1 · nhật ký dự báo chỉ ghi thêm (IndexedDB 'xucxac-v4' phiên bản 3; v3 chỉ thêm kho 'ops').
   - fc2: dự báo gốc, khóa "kho|mã đích|chiến lược|phiên bản" (không bao giờ sửa).
   - events: mọi sự kiện chấm/đính chính/thu hồi/khôi phục/đổi mặt, khóa [fk, seq].
   - heads: trạng thái hiệu lực mỗi dự báo (seq, nhãn hiệu lực, nhãn chấm lần đầu, phiên bản nguồn).
   - srcver: số thứ tự thay đổi đã chấp nhận của từng kho {seq, rev}. V4.2.1: cùng nội dung xuất hiện lại do thao tác MỚI vẫn được số mới
     (bản 4.2 dùng lại số cũ → A→B→A→B mất đính chính). Tải lại trang / gửi lại cùng thao tác thì không cấp số mới.
   - ops (v3): khóa "kho|operationId" – mỗi thao tác thêm/sửa/xóa được chấp nhận đúng một lần (gửi lại 10 lần vẫn một lần).
   - fc, sc, cr, meta của phiên bản 1 được GIỮ NGUYÊN (chỉ đọc) làm bản sao; dữ liệu cũ được chuyển sang một lần, gắn cờ legacy. */
'use strict';
window.V4Log = (() => {
  const NAME = 'xucxac-v4', VER = 3;
  let dbp = null, status = { ok: true, kind: null, msg: '' }, onBlocked = null, onVersionChange = null;
  const kindOf = e => { const n = e && e.name || ''; return /Quota/.test(n) ? 'QuotaExceededError' : /Constraint/.test(n) ? 'ConstraintError' : /Version|Open/.test(n) ? 'OpenError' : /Abort|TransactionInactive|InvalidState/.test(n) ? 'TransactionError' : /Data/.test(n) ? 'DataError' : (n || 'UnknownError'); };
  const MSG = { QuotaExceededError: 'hết dung lượng lưu trữ của trình duyệt', ConstraintError: 'khóa đã tồn tại', OpenError: 'không mở được cơ sở dữ liệu', TransactionError: 'giao dịch bị hủy', DataError: 'dữ liệu không hợp lệ', Blocked: 'đang chờ đóng tab app cũ để nâng cấp nhật ký' };
  function fail(e) { status = { ok: false, kind: kindOf(e), msg: MSG[kindOf(e)] || String(e && e.message || e) }; return status; }
  function migrate(db, tx) { // chạy trong giao dịch nâng cấp: nguyên tử, lỗi thì trả về phiên bản 1 nguyên vẹn
    if (!db.objectStoreNames.contains('fc')) return;
    const fc = tx.objectStore('fc'), sc = db.objectStoreNames.contains('sc') ? tx.objectStore('sc') : null, cr = db.objectStoreNames.contains('cr') ? tx.objectStore('cr') : null;
    const fc2 = tx.objectStore('fc2'), ev = tx.objectStore('events'), hd = tx.objectStore('heads');
    const q1 = fc.getAllKeys(), q2 = fc.getAll();
    q2.onsuccess = () => {
      const keys = q1.result, vals = q2.result;
      const scK = sc ? sc.getAllKeys() : null, scV = sc ? sc.getAll() : null, crK = cr ? cr.getAllKeys() : null, crV = cr ? cr.getAll() : null;
      const after = () => {
        const S = new Map(scK ? scK.result.map((k, i) => [k, scV.result[i]]) : []), CR = crK ? crK.result.map((k, i) => [k, crV.result[i]]) : [];
        keys.forEach((k, i) => {
          const f = vals[i], ver = String(k).split('|').slice(2).join('|'), fk = f.kho + '|' + f.target + '|A2|' + ver;
          fc2.put(Object.assign({}, f, { fk, strategy: 'A2', legacy: true, legacy_key: k }), fk);
          const s = S.get(k); if (!s) return;
          let seq = 1; ev.put({ fk, seq, type: 'score', before: null, after: s.actual, createdAtUTC: s.scored_at_utc, legacy: true });
          let lab = s.actual;
          CR.filter(([ck]) => ck.startsWith(k + '|')).sort((a, b) => String(a[1].at_utc).localeCompare(String(b[1].at_utc))).forEach(([, c]) => { seq++; ev.put({ fk, seq, type: 'correction', before: lab, after: c.actual_new, createdAtUTC: c.at_utc, legacy: true, note: 'lần sửa đã mất của phiên bản 1 không dựng lại' }); lab = c.actual_new; });
          hd.put({ fk, seq, label: lab, first: s.actual, srcSeq: 0, legacy: true, nChanges: seq - 1 }, fk);
        });
        tx.objectStore('meta2').put({ at: new Date().toISOString(), from: 1, forecasts: keys.length, scored: S.size, corrections: CR.length }, 'migrated_v1');
      };
      if (crV) crV.onsuccess = after; else if (scV) scV.onsuccess = after; else after();
    };
  }
  function open() {
    if (dbp) return dbp;
    dbp = new Promise((res, rej) => {
      if (!window.indexedDB) return rej(fail({ name: 'OpenError', message: 'không có IndexedDB' }));
      const r = indexedDB.open(NAME, VER);
      r.onupgradeneeded = e => {
        const d = r.result, tx = r.transaction;
        for (const s of ['fc', 'sc', 'cr', 'meta', 'cache']) if (!d.objectStoreNames.contains(s)) d.createObjectStore(s);
        if (!d.objectStoreNames.contains('fc2')) d.createObjectStore('fc2');
        if (!d.objectStoreNames.contains('events')) d.createObjectStore('events', { keyPath: ['fk', 'seq'] });
        if (!d.objectStoreNames.contains('heads')) d.createObjectStore('heads');
        if (!d.objectStoreNames.contains('srcver')) d.createObjectStore('srcver');
        if (!d.objectStoreNames.contains('mlcache')) d.createObjectStore('mlcache');
        if (!d.objectStoreNames.contains('meta2')) d.createObjectStore('meta2');
        if (!d.objectStoreNames.contains('ops')) d.createObjectStore('ops');
        if (e.oldVersion === 2) tx.objectStore('meta2').put({ at: new Date().toISOString(), from: 2, to: 3, note: 'chỉ thêm kho ops, không đổi dữ liệu cũ' }, 'upgraded_v3');
        if (e.oldVersion === 1) migrate(d, tx);
      };
      r.onblocked = () => { status = { ok: false, kind: 'Blocked', msg: MSG.Blocked }; if (onBlocked) onBlocked(); };
      r.onsuccess = () => { const d = r.result; d.onversionchange = () => { d.close(); dbp = null; if (onVersionChange) onVersionChange(); }; status = { ok: true, kind: null, msg: '' }; res(d); };
      r.onerror = () => { dbp = null; rej(fail(r.error)); };
    });
    return dbp;
  }
  function run(stores, mode, fn) { // một giao dịch; fn(tx) chỉ dùng callback IDB (không chờ mạng trong giao dịch)
    return open().then(d => new Promise((res, rej) => {
      let out; const tx = d.transaction(stores, mode);
      // lỗi ném ra trong callback (vd. QuotaExceededError khi add/put) được giữ lại để báo đúng loại, rồi hủy giao dịch
      tx.guard = f => function () { try { return f.apply(this, arguments); } catch (e) { tx._err = e; try { tx.abort(); } catch (_) {} } };
      try { out = fn(tx); } catch (e) { try { tx.abort(); } catch (_) {} return rej(fail(e)); }
      tx.oncomplete = () => res(out && out.value !== undefined ? out.value : out); tx.onerror = ev => { ev.preventDefault(); }; tx.onabort = () => rej(fail(tx._err || tx.error));
    }));
  }
  const get = (store, key) => run([store], 'readonly', tx => { const o = {}; tx.objectStore(store).get(key).onsuccess = e => o.value = e.target.result === undefined ? null : e.target.result; return o; }).catch(() => null);
  const put = (store, key, v) => run([store], 'readwrite', tx => { tx.objectStore(store).put(v, key); return { value: true }; }).catch(e => false);
  const all = store => run([store], 'readonly', tx => { const o = {}, s = tx.objectStore(store), k = s.getAllKeys(), v = s.getAll(); v.onsuccess = () => o.value = k.result.map((x, i) => [x, v.result[i]]); return o; }).catch(() => []);
  // Đồng bộ phiên bản nguồn (dùng khi dữ liệu đổi KHÔNG qua thao tác ghi của tab này: tải trang, đồng bộ Sheet, tab khác).
  // known = số thứ tự tab này đang giữ (null: tab vừa mở, dữ liệu vừa đọc từ máy là mới nhất).
  //  • rev trùng bản mới nhất → giữ số cũ (tải lại / render lại không tạo số mới)
  //  • rev khác và tab đang giữ đúng số mới nhất (hoặc vừa mở) → cấp số mới (KỂ CẢ khi rev từng xuất hiện trước đây)
  //  • rev khác và tab giữ số cũ hơn → tab cũ: từ chối, không ghi gì
  function syncRev(kho, rev, known) {
    return run(['srcver'], 'readwrite', tx => { const o = {}, s = tx.objectStore('srcver');
      s.get('k' + kho).onsuccess = tx.guard(e => { const L = e.target.result || { seq: 0, rev: null };
        if (L.rev === rev) o.value = { seq: L.seq, same: true };
        else if (known != null && known !== L.seq) o.value = { seq: L.seq, stale: true };
        else { s.put({ seq: L.seq + 1, rev, at: new Date().toISOString(), via: 'sync' }, 'k' + kho); o.value = { seq: L.seq + 1 }; } });
      return o; });
  }
  // tương thích tên cũ (công cụ kiểm thử 4.2): không còn bộ nhớ myRevs
  function registerRev(kho, rev) { return syncRev(kho, rev, null).then(r => r.seq); }
  const prefixRange = p => IDBKeyRange.bound(p, p + '\uffff');
  // loại sự kiện khi nhãn/mặt của một mã đổi (dùng chung cho chấm theo thao tác và đối soát)
  function evType(h, y, dice) {
    if (!h) return y == null ? null : 'score';
    if (y == null && h.label != null) return 'withdraw';
    if (y != null && h.label == null) return 'restore';
    if (y != null && y !== h.label) return 'correction';
    if (y != null && dice && h.dice && dice !== h.dice) return 'data_change';
    return null;
  }
  // Chấm theo THAO TÁC (V4.2.1): op = {id, expectedSeq, revAfter, changes:[{target, y, dice} | {target, del:true}], source}
  // Một giao dịch: kiểm tra thao tác đã xử lý → kiểm tra phiên bản (tab cũ bị từ chối) → cấp sourceSeq mới đúng một lần →
  // đọc các dự báo của đúng các mã bị đổi → thêm sự kiện + cập nhật heads. Không chờ mạng trong giao dịch.
  function applyOp(kho, op) {
    return run(['srcver', 'ops', 'fc2', 'heads', 'events'], 'readwrite', tx => {
      const o = { value: null }, S = tx.objectStore('srcver'), O = tx.objectStore('ops'), F = tx.objectStore('fc2'), Hs = tx.objectStore('heads'), E = tx.objectStore('events'), okey = kho + '|' + op.id, now = new Date().toISOString();
      O.get(okey).onsuccess = tx.guard(e0 => {
        const done = e0.target.result;
        if (done) { o.value = { dup: true, seq: done.seq, status: done.status }; return; }
        S.get('k' + kho).onsuccess = tx.guard(e1 => {
          const L = e1.target.result || { seq: 0, rev: null };
          if (op.expectedSeq != null && op.expectedSeq !== L.seq) {
            O.put({ kho, id: op.id, status: 'rejected_stale', expectedSeq: op.expectedSeq, latestSeq: L.seq, revAfter: op.revAfter, at: now, source: op.source || null }, okey);
            o.value = { stale: true, seq: L.seq }; return;
          }
          const seq = L.seq + 1; S.put({ seq, rev: op.revAfter, at: now, via: 'op', opId: op.id }, 'k' + kho);
          O.put({ kho, id: op.id, status: 'applied', seq, expectedSeq: op.expectedSeq, revAfter: op.revAfter, n: op.changes.length, at: now, source: op.source || null }, okey);
          o.value = { seq, added: 0, corrections: 0 };
          op.changes.forEach(c => {
            const y = c.del ? null : c.y, dice = c.del ? null : c.dice;
            const kq = F.getAllKeys(prefixRange(kho + '|' + c.target + '|'));
            kq.onsuccess = tx.guard(() => kq.result.forEach(key => {
              Hs.get(key).onsuccess = tx.guard(eh => {
                const h = eh.target.result || null, type = evType(h, y, dice); if (!type) return;
                const es = (h ? h.seq : 0) + 1;
                E.add({ fk: key, seq: es, type, before: h ? h.label : null, after: y, dice, srcSeq: seq, opId: op.id, dataRevision: op.revAfter, source: op.source || null, createdAtUTC: now });
                Hs.put({ fk: key, seq: es, label: y, first: h ? h.first : y, dice, srcSeq: seq, nChanges: (h ? h.nChanges || 0 : 0) + (type === 'correction' ? 1 : 0), legacy: h ? !!h.legacy : false }, key);
                o.value.added++; if (type === 'correction') o.value.corrections++;
              });
            }));
          });
        });
      });
      return o;
    }).catch(st => ({ error: st.kind || 'UnknownError', msg: st.msg }));
  }
  // ghi dự báo gốc: add (trùng khóa → giữ bản đầu, báo 'exists'); lỗi khác → báo rõ
  function addForecast(fk, f) {
    return run(['fc2'], 'readwrite', tx => { const o = { value: 'added' }, s = tx.objectStore('fc2'); s.get(fk).onsuccess = tx.guard(e => { if (e.target.result) o.value = 'exists'; else s.add(Object.assign({ fk }, f), fk); }); return o; })
      .catch(st => ({ error: st.kind || 'UnknownError', msg: st.msg }));
  }
  // V4.2.1: ghi cả nhóm luồng (A2 + thử nghiệm) trong MỘT giao dịch – không còn ghi từng phần; khóa đã có → giữ bản đầu
  function addForecasts(items) {
    return run(['fc2'], 'readwrite', tx => { const o = { value: { added: 0, exists: 0 } }, s = tx.objectStore('fc2');
      items.forEach(([fk, f]) => { s.get(fk).onsuccess = tx.guard(e => { if (e.target.result) o.value.exists++; else { s.add(Object.assign({ fk }, f), fk); o.value.added++; } }); });
      return o; }).catch(st => ({ error: st.kind || 'UnknownError', msg: st.msg }));
  }
  // chấm/đính chính: rows = Map(target → {y, dice}), range = [mã đầu, mã cuối] đang có; mySeq = phiên bản nguồn của tab
  function score(kho, rows, range, mySeq, revision) {
    return run(['fc2', 'heads', 'events', 'srcver'], 'readwrite', tx => {
      const o = { value: { added: 0, skippedStale: 0, corrections: 0 } }, F = tx.objectStore('fc2'), Hs = tx.objectStore('heads'), E = tx.objectStore('events');
      tx.objectStore('srcver').get('k' + kho).onsuccess = tx.guard(ev0 => {
        const latest = (ev0.target.result || { seq: 0 }).seq;
        if (mySeq < latest) { o.value.skippedStale = -1; return; } // tab giữ dữ liệu cũ hơn → không ghi
        const fk = F.getAllKeys(), fv = F.getAll();
        fv.onsuccess = tx.guard(() => fk.result.forEach((key, i) => {
          const f = fv.result[i]; if (f.kho !== kho || f.target < range[0]) return;
          Hs.get(key).onsuccess = tx.guard(e => {
            const h = e.target.result || null, x = rows.get(f.target), y = x ? x.y : null, dice = x ? x.dice : null, now = new Date().toISOString();
            // chưa có dòng và chưa từng có nhãn → còn chờ; đã có nhãn mà dòng biến mất (kể cả phiên mới nhất bị xóa) → thu hồi
            if (!x && (!h || h.label == null)) return;
            if (h && h.srcSeq > mySeq) { o.value.skippedStale++; return; }
            const type = evType(h, y, dice); if (!type) return;
            const seq = (h ? h.seq : 0) + 1;
            E.add({ fk: key, seq, type, before: h ? h.label : null, after: y, dice, srcSeq: mySeq, opId: null, source: 'reconcile', dataRevision: revision, createdAtUTC: now, reconcile: !!(h && h.legacy && seq === h.seq + 1 && type === 'correction') });
            Hs.put({ fk: key, seq, label: y, first: h ? h.first : y, dice, srcSeq: mySeq, nChanges: (h ? h.nChanges || 0 : 0) + (type === 'correction' ? 1 : 0), legacy: h ? !!h.legacy : false }, key);
            o.value.added++; if (type === 'correction') o.value.corrections++;
          });
        }));
      });
      return o;
    }).catch(st => ({ error: st.kind || 'UnknownError', msg: st.msg }));
  }
  async function history(kho) {
    const fc = (await all('fc2')).filter(([, f]) => f.kho === kho), H = new Map(await all('heads')), E = await all('events'), byFk = new Map();
    E.forEach(([, e]) => { if (!byFk.has(e.fk)) byFk.set(e.fk, []); byFk.get(e.fk).push(e); });
    return fc.map(([k, f]) => ({ f, head: H.get(k) || null, events: (byFk.get(k) || []).sort((a, b) => a.seq - b.seq) }));
  }
  return { open, syncRev, applyOp, registerRev, addForecast, addForecasts, score, history, get, put, all, status: () => status, onBlocked: f => onBlocked = f, onVersionChange: f => onVersionChange = f, _reset: () => { dbp = null; } };
})();
