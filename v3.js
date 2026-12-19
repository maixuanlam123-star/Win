'use strict';
window.v3Update=(()=>{
  const panel=document.getElementById('v3body'), txt=document.getElementById('v3state');
  const pct=p=>(100*p).toFixed(2).replace('.',',')+'%';
  const side=p=>p>=.5?'Tài':'Xỉu';
  const key=k=>'xucxac.v3.1.log.'+k;
  let generation=0,timer,last='',retry;
  const read=k=>JSON.parse(localStorage.getItem(key(k))||'[]');
  function journal(k,rows,result){
    const log=read(k), outcomes=new Map(rows.map(([p,a,b,c])=>[p,Number(a+b+c>=11)]));
    let edits=0;
    for(const entry of log){
      if(!outcomes.has(entry.target))continue;
      const y=outcomes.get(entry.target);
      if(entry.y==null)entry.y=y;
      else if(entry.y!==y)edits++;
    }
    const previous=log.find(e=>e.target===result.target);
    if(!previous)log.push({target:result.target,time:new Date().toISOString(),best:result.best,probs:result.models.map(m=>m.p),y:null});
    localStorage.setItem(key(k),JSON.stringify(log));
    const done=log.filter(e=>e.y!=null);
    const hits=done.filter(e=>Number(e.probs[e.best]>=.5)===e.y).length;
    const changed=previous&&(previous.best!==result.best||previous.probs.some((p,i)=>Math.abs(p-result.models[i].p)>1e-7));
    return 'Nhật ký V3 trên máy · '+(done.length?hits+'/'+done.length+' đúng ('+pct(hits/done.length)+')':'Chưa có dự báo đã chấm')+
      (edits?' · '+edits+' kết quả đã sửa, vẫn chấm theo lần đầu.':'')+
      (changed?' · Đã tính lại, nhật ký giữ dự báo đầu tiên.':'');
  }
  function show(k,rows,r){
    const model=r.models[r.best],ref=Math.max(r.tai,r.window-r.tai);
    const edge=model.hits-ref;
    txt.textContent='Kho '+k+' · Phiên #'+r.target+' · Học đến dòng '+r.trained.toLocaleString('vi-VN');
    panel.innerHTML='<div class="aiLead"><strong></strong><span></span></div><div class="aiGrid"><b>Mô hình</b><b>P(Tài)</b><b>Đúng / 600</b><b>Brier</b></div><p class="aiRef"></p><p class="aiFwd"></p><p class="aiLog"></p>';
    panel.querySelector('strong').textContent=model.name+' · '+(model.p===.5?'Hòa':side(model.p));
    panel.querySelector('.aiLead span').textContent='Thử nghiệm · Chưa xác nhận lợi thế';
    const grid=panel.querySelector('.aiGrid');
    r.models.forEach((m,i)=>{
      for(const x of [m.name,pct(m.p),m.hits+' · '+pct(m.hits/r.window),m.brier.toFixed(4)]){
        const cell=document.createElement('span');cell.textContent=x;
        if(i===r.best)cell.className='aiBest';
        grid.append(cell);
      }
    });
    panel.querySelector('.aiRef').textContent='Kiểm tra hồi cứu từ #'+r.first+'. Luôn Tài đúng '+r.tai+'/600, luôn Xỉu đúng '+(600-r.tai)+'/600. Mô hình dẫn đầu '+(edge===0?'ngang':edge>0?'hơn '+edge+' phiên so với':'kém '+(-edge)+' phiên so với')+' mốc tốt hơn. Brier càng thấp càng tốt.';
    const f=r.forward||{},fe=panel.querySelector('.aiFwd');
    if(f.times){const z=(f.next_hits-f.next_total/2)/Math.sqrt(f.next_total/4);
      fe.textContent='Kiểm lại trên toàn lịch sử ('+f.times+' lần chọn, từ #'+f.first+'): mô hình được chọn đúng '+pct(f.win_hits/f.win_total)+' trong 600 phiên dùng để chọn, nhưng ở 200 phiên kế tiếp chỉ đúng '+pct(f.next_hits/f.next_total)+' ('+f.next_hits.toLocaleString('vi-VN')+'/'+f.next_total.toLocaleString('vi-VN')+(Math.abs(z)<1.96?', ≈ đoán bừa':z>0?', cao hơn 50% rõ rệt – cần theo dõi tiếp':', thấp hơn 50% rõ rệt')+'). Số lần chọn RF/XGB/Ensemble: '+f.picks.join('/')+'.'}
    else fe.textContent='Kiểm lại "200 phiên kế tiếp": cần ít nhất 1.601 phiên liền dữ liệu.';
    try{panel.querySelector('.aiLog').textContent=journal(k,rows,r)}
    catch(e){panel.querySelector('.aiLog').textContent='Không lưu được nhật ký V3. Kiểm tra dung lượng trình duyệt.'}
  }
  document.getElementById('v3retry').onclick=()=>{last='';retry?.()};
  document.getElementById('v3csv').onclick=()=>document.getElementById('csvin').click();
  let current=1;
  document.getElementById('v3log').onclick=()=>{
    try{
      const log=read(current);
      if(!log.length){alert('Kho này chưa có nhật ký V3.');return}
      const data=['phien,ghi_luc_utc,mo_hinh,p_rf,p_xgb,p_ensemble,ket_qua',...log.map(e=>[e.target,e.time,['Random Forest','XGBoost','Ensemble'][e.best],...e.probs,e.y==null?'':e.y?'Tai':'Xiu'].join(','))].join('\n');
      const link=document.createElement('a');link.href=URL.createObjectURL(new Blob([data],{type:'text/csv'}));link.download='V3-kho'+current+'.csv';link.click();setTimeout(()=>URL.revokeObjectURL(link.href),2000)
    }catch(e){alert('Không đọc được nhật ký.')}
  };
  return function update(k,all){
    const rows=all.map(([p,d])=>[p,...d]),body=JSON.stringify({kho:k,rows});
    if(last===body)return;
    current=k;last=body;retry=()=>update(k,all);
    const id=++generation;clearTimeout(timer);panel.replaceChildren();
    if(location.origin!=='http://127.0.0.1:8793'){txt.textContent='V3 chỉ chạy trên máy tính: mở CHAY-V3.bat (Python cục bộ). Trên GitHub/điện thoại bảng này không tính.';return}
    if(rows.length<1000){txt.textContent='Kho '+k+' · Có '+rows.length+' phiên. Nhập thêm '+(1000-rows.length)+' phiên để bắt đầu.';return}
    txt.textContent='Kho '+k+' · Đang học và so sánh 3 mô hình… (lần đầu sau khi mở có thể mất khoảng 1 phút)';
    timer=setTimeout(async()=>{
      const ctl=new AbortController(),timeout=setTimeout(()=>ctl.abort(),180000);
      try{
        const res=await fetch('/v3',{method:'POST',headers:{'Content-Type':'application/json'},body,signal:ctl.signal});
        const r=await res.json();
        if(id!==generation)return;
        if(!res.ok||r.kho!==k||r.target!==rows.at(-1)[0]+1)throw Error(r.error||'Dữ liệu phản hồi không khớp.');
        show(k,rows,r);
      }catch(e){if(id===generation){last='';txt.textContent='Chưa tính được · '+e.message+' · Kiểm tra cửa sổ Python và bấm Tính lại.'}}
      finally{clearTimeout(timeout)}
    },450);
  };
})();
