(() => {
  'use strict';
  const DAY='2026-12-09';
  const types=['入库','出库','盘盈','盘亏','销售出库','采购入库','退货入库','采购退货'];
  const fractional=p=>p.measure==='米' || p.measure==='公斤';
  const fail=reason=>({ok:false,reason});

  // 对齐十进制小数位后再加减，避免 0.3 − 0.1 留下库存尾差。
  function places(n){const [v,e]=String(n).split('e');return Math.max(0,(v.split('.')[1]||'').length-Number(e||0));}
  function sum(a,b){
    const scale=10**Math.max(places(a),places(b));
    const x=Math.round(a*scale),y=Math.round(b*scale);
    if(![x,y,x+y].every(Number.isSafeInteger) || !Number.isFinite(scale)) return NaN;
    return (x+y)/scale;
  }
  function moves({productId,type,startDate,endDate}={}) {
    return HSStore.state.stockMoves.filter(m=>(!productId || m.productId===productId) && (!type || m.type===type) && (!startDate || m.date>=startDate) && (!endDate || m.date<=endDate))
      .sort((a,b)=>b.date.localeCompare(a.date) || Number(b.id.slice(2))-Number(a.id.slice(2)));
  }
  function alerts(){return HSCatalog.lowStock().map(p=>({...p,gap:sum(p.safetyStock,-p.stock)})).sort((a,b)=>b.gap-a.gap);}
  function record(type,productId,value,reason='') {
    if(typeof HSRoles!=='undefined'){const perm=HSRoles.require('stock.move');if(!perm.ok)return perm;}
    const state=HSStore.state,p=HSCatalog.getById(productId);
    if(!p) return fail('商品不存在');
    const counting=type==='盘点';
    if(!Number.isFinite(value) || value<0 || (!counting && value===0)) return fail(counting?'实盘数量须为非负数':'变动数量须为正数');
    if(!fractional(p) && !Number.isSafeInteger(value)) return fail('该商品的数量须为整数');
    const before=p.stock;
    if(type==='出库' && value>before) return fail('出库数量超过现有库存');
    if(counting && value===before) return {ok:true,move:null};
    const after=counting?value:sum(before,type==='入库'?value:-value);
    const qty=counting?Math.abs(sum(after,-before)):value;
    if(!Number.isFinite(after) || !Number.isFinite(qty) || after===before || qty===0 || after>Number.MAX_SAFE_INTEGER) return fail('数量超出可准确记录的范围');
    const seq=state.stockMoves.reduce((n,m)=>Math.max(n,Number(m.id.slice(2))),0)+1;
    const operator=state.staff.find(s=>s.id===state.currentUser)?.name || state.currentUser;
    const move={id:'SM'+String(seq).padStart(3,'0'),productId,type:counting?(after>before?'盘盈':'盘亏'):type,qty,before,after,reason:String(reason).trim(),date:DAY,operator};
    const products=state.products.map(item=>item.id===productId?{...item,stock:after}:item);
    HSStore.save({...state,products,stockMoves:[...state.stockMoves,move]});
    if(typeof HSAudit!=='undefined')HSAudit.log({入库:'库存入库',出库:'库存出库',盘点:'库存盘点'}[type],`${move.id} · ${p.name}（${p.id}）${move.type} ${move.qty} ${p.unit}`);
    return {ok:true,move};
  }
  const inbound=(id,qty,reason)=>record('入库',id,qty,reason),outbound=(id,qty,reason)=>record('出库',id,qty,reason),stocktake=(id,countedQty,reason)=>record('盘点',id,countedQty,reason);

  function render(el){
    const {esc}=HSView,$=q=>el.querySelector(q);
    const options=HSCatalog.list().map(p=>`<option value="${esc(p.id)}">${esc([p.id,p.name,p.spec].join(' · '))}</option>`).join('');
    const head=labels=>`<thead><tr>${labels.map(v=>`<th>${v}</th>`).join('')}</tr></thead>`;
    el.innerHTML=`<div class="eyebrow">门店工作台 / 库存</div><div class="title"><div><h1>库存管理</h1><p>登记库存变动，核对实物数量与账面流水。</p></div><button class="primary" id="register">登记库存变动</button></div>
      <p role="status"></p><section><div class="section-head"><h2>低库存预警</h2><small>按补货缺口从大到小排列</small></div><div class="scroll"><table>${head(['商品','货位','现存','安全库存','缺口'])}<tbody id="gaps"></tbody></table></div></section>
      <section><div class="section-head"><h2>库存流水</h2></div><div class="toolbar"><select aria-label="筛选商品" id="pid"><option value="">全部商品</option>${options}</select><select aria-label="筛选流水类型" id="kind"><option value="">全部类型</option>${types.map(v=>`<option>${v}</option>`).join('')}</select><label>从 <input type="date" id="start"></label><label>至 <input type="date" id="end"></label></div><div class="scroll"><table>${head(['日期 / 流水号','商品 / 规格','类型','变动量','变动前','变动后','事由','操作员'])}<tbody id="ledger"></tbody></table></div></section>
      <dialog aria-labelledby="stock-title"><form><h2 id="stock-title">登记库存变动</h2><label>商品 <select name="productId">${options}</select></label><small id="onhand"></small><div class="fields"><label>操作类型<select name="type"><option>入库</option><option>出库</option><option>盘点</option></select></label><label><span id="qtyLabel"></span><input type="number" min="0" name="qty" required></label></div><label>事由 <input name="reason" placeholder="如：工程队领用"></label><p role="alert"></p><div class="actions"><button type="button" id="cancel">取消</button><button class="primary">确认登记</button></div></form></dialog>`;
    const dlg=$('dialog'),form=$('form'),f=form.elements;
    function refresh(){
      $('#gaps').innerHTML=alerts().map(p=>`<tr><td><b>${esc(p.name)}</b><small>${esc(p.id)} · ${esc(p.spec)}</small></td><td>${esc(p.location)}</td><td>${p.stock}</td><td>${p.safetyStock}</td><td><span class="badge ${p.stock===0?'out':'low'}">${p.gap} ${esc(p.unit)}</span></td></tr>`).join('') || '<tr><td colspan="5">暂无低库存商品</td></tr>';
      const result=moves({productId:$('#pid').value,type:$('#kind').value,startDate:$('#start').value,endDate:$('#end').value});
      $('#ledger').innerHTML=result.map(m=>{const p=HSCatalog.getById(m.productId);return `<tr><td>${esc(m.date)}<small>${esc(m.id)}</small></td><td>${esc(p?.name||m.productId)}<small>${esc(p?.spec)}</small></td><td>${esc(m.type)}</td><td>${esc(m.qty)} ${esc(p?.unit)}</td><td>${esc(m.before)}</td><td>${esc(m.after)}</td><td>${esc(m.reason)||'—'}</td><td>${esc(m.operator)}</td></tr>`;}).join('') || '<tr><td colspan="8">没有符合条件的流水</td></tr>';
    }
    function hint(){const p=HSCatalog.getById(f.productId.value);$('#onhand').textContent=`账面库存：${p.stock} ${p.unit}　货位：${p.location}`;$('#qtyLabel').textContent=f.type.value==='盘点'?'实盘数量':'变动数量';f.qty.step=fractional(p)?'any':'1';}
    $('.toolbar').onchange=refresh;form.onchange=hint;$('#cancel').onclick=()=>dlg.close();
    $('#register').onclick=()=>{form.reset();$('[role=alert]').textContent='';hint();dlg.showModal();};
    form.onsubmit=e=>{e.preventDefault();try{const r=record(f.type.value,f.productId.value,f.qty.valueAsNumber,f.reason.value);if(!r.ok){$('[role=alert]').textContent=r.reason;return;}dlg.close();refresh();$('[role=status]').textContent=r.move?`已登记${r.move.type}，流水号 ${r.move.id}。`:'账实相符，未新增流水。';}catch{$('[role=alert]').textContent='保存失败，请检查本地存储是否可用。';}};
    refresh();
  }
  globalThis.HSStock={moves,inbound,outbound,stocktake,alerts,render};
})();
