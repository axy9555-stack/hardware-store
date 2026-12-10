(() => {
  'use strict';
  const DAY='2026-12-09',methods=['现金','微信','支付宝','银行卡','赊销'];
  const list=()=>HSStore.state.orders.slice(),getById=id=>list().find(o=>o.id===id);
  const fail=reason=>({ok:false,reason});
  const cents=n=>Number.isSafeInteger(n) && n>=0;
  const fractional=p=>['米','公斤'].includes(p.measure);
  const validQty=(p,n)=>Number.isFinite(n) && n>0 && (fractional(p)||Number.isSafeInteger(n));
  const seq=(rows,prefix)=>rows.reduce((n,r)=>Math.max(n,Number(r.id.slice(prefix.length))),0);
  const code=(prefix,n)=>prefix+String(n).padStart(3,'0');
  const unitPrice=(p,level)=>level==='批发'?p.wholesalePrice:p.price;
  function places(n){const [v,e]=String(n).split('e');return Math.max(0,(v.split('.')[1]||'').length-Number(e||0));}
  function addQty(a,b){
    const scale=10**Math.max(places(a),places(b)),x=Math.round(a*scale),y=Math.round(b*scale);
    return [x,y,x+y].every(Number.isSafeInteger)?(x+y)/scale:NaN;
  }
  // 按数量的十进制表示计算半分进位，避免二进制乘积恰好落在半分以下。
  function lineAmount(price,qty){
    const [v,e]=String(qty).split('e'),power=Number(e||0)-(v.split('.')[1]||'').length;
    const raw=BigInt(price)*BigInt(v.replace('.',''));
    if(power>=0)return Number(raw*10n**BigInt(power));
    const d=10n**BigInt(-power);return Number((raw+d/2n)/d);
  }
  function quantities(items){
    if(!Array.isArray(items)||!items.length)return fail('请至少选择一件商品');
    const lines=new Map();
    for(const row of items){
      const p=HSCatalog.getById(row?.id);if(!p)return fail(`商品不存在：${row?.id??''}`);
      if(!validQty(p,row.qty))return fail(`${p.name}：数量须为${fractional(p)?'正数':'正整数'}`);
      const qty=addQty(lines.get(p.id)||0,row.qty);if(!Number.isFinite(qty))return fail(`${p.name}：数量超出可记录范围`);
      lines.set(p.id,qty);
    }
    return {ok:true,lines};
  }
  // 只生成库存与流水草稿。所有订单校验通过后由调用方一次性保存。
  function movement(orderId,lines,isReturn){
    const state=HSStore.state,balances=new Map(),moves=[];
    let serial=seq(state.stockMoves,'SM');
    const operator=state.staff.find(s=>s.id===state.currentUser)?.name||state.currentUser;
    for(const [productId,qty] of lines){
      const p=HSCatalog.getById(productId),before=p.stock;
      if(!isReturn && qty>before)return fail(`${p.name}（${p.id}）库存不足，现存 ${before} ${p.unit}`);
      const after=addQty(before,isReturn?qty:-qty);
      if(!Number.isFinite(after)||after===before)return fail(`${p.name}：库存变动超出可记录范围`);
      balances.set(productId,after);
      moves.push({id:code('SM',++serial),productId,type:isReturn?'退货入库':'销售出库',qty,before,after,reason:orderId,date:DAY,operator});
    }
    return {ok:true,products:state.products.map(p=>balances.has(p.id)?{...p,stock:balances.get(p.id)}:p),stockMoves:state.stockMoves.concat(moves)};
  }
  function checkout(input){
    if(typeof HSRoles!=='undefined'){const perm=HSRoles.require('sales.checkout');if(!perm.ok)return perm;}
    const {items,priceLevel='零售',payMethod='现金',discount=0}=input||{};
    if(!['零售','批发'].includes(priceLevel)||!methods.includes(payMethod))return fail('请选择有效价格类型和支付方式');
    const q=quantities(items);if(!q.ok)return q;
    const state=HSStore.state,id=code('SO',seq(state.orders,'SO')+1),draft=movement(id,q.lines,false);if(!draft.ok)return draft;
    const rows=Array.from(q.lines,([id,qty])=>{const p=HSCatalog.getById(id),price=unitPrice(p,priceLevel);return {id,name:p.name,spec:p.spec,unit:p.unit,qty,price,amount:lineAmount(price,qty),returnedQty:0};});
    const subtotal=rows.reduce((s,r)=>s+r.amount,0);
    if(!cents(subtotal))return fail('订单金额超出可记录范围');
    if(!cents(discount)||discount>subtotal)return fail('优惠须为非负整数分，且不能超过小计');
    const total=subtotal-discount,paid=input.paid===undefined?total:input.paid;
    if(!cents(paid)||paid>total)return fail('实收须为非负整数分，且不能超过应收');
    const debt=total-paid,customerId=String(input.customerId??'').trim();
    if(debt && !customerId)return fail('赊欠须填写客户编号，散客不能挂账');
    // 与 HSCustomers 联动：客户已建档时按赊销额度核对并累加欠款，未建档按 chunk 3 行为仅记名。
    let customersPatch=null;
    if(typeof HSCustomers!=='undefined' && customerId){
      const allow=HSCustomers.debtAllowed(customerId,debt);if(!allow.ok)return allow;
      customersPatch=HSCustomers.recordDebt(customerId,debt);
    }
    const customerName=String(input.customerName??'').trim()||(customerId||'散客');
    const order={id,date:DAY,customerId,customerName,priceLevel,items:rows,subtotal,discount,total,paid,debt,payMethod,status:'已完成',staffId:state.currentUser,note:String(input.note??'').trim()};
    HSStore.save({...state,products:draft.products,stockMoves:draft.stockMoves,orders:state.orders.concat(order),...(customersPatch?{customers:customersPatch}:{})});
    if(typeof HSAudit!=='undefined')HSAudit.log('销售结账',`${order.id} · 应收 ${order.total} 分 · 实收 ${order.paid} 分 · 赊欠 ${order.debt} 分`);
    return {ok:true,order};
  }
  function returnItems(orderId,items){
    if(typeof HSRoles!=='undefined'){const perm=HSRoles.require('sales.return');if(!perm.ok)return perm;}
    const old=getById(orderId);if(!old)return fail('订单不存在');
    const q=quantities(items);if(!q.ok)return q;
    const rows=old.items.map(r=>({...r}));let refund=0;
    for(const [id,qty] of q.lines){
      const r=rows.find(l=>l.id===id);if(!r)return fail(`原订单没有商品 ${id}`);
      const returned=addQty(r.returnedQty,qty);
      if(!Number.isFinite(returned)||returned>r.qty)return fail(`${r.name}：超过剩余可退数量`);
      r.returnedQty=returned;refund+=lineAmount(r.price,qty);
    }
    const draft=movement(orderId,q.lines,true);if(!draft.ok)return draft;
    // 退款先冲减订单债务与客户欠款，未清账金额仍留在订单上；若 HSCustomers 未加载则保持 chunk 3 行为。
    const offset=Math.min(refund,old.debt);
    const order={...old,items:rows,debt:old.debt-offset,status:rows.every(r=>r.qty===r.returnedQty)?'已退货':'部分退货'};
    const state=HSStore.state;
    let customersPatch=null;
    if(offset && typeof HSCustomers!=='undefined' && old.customerId){
      customersPatch=HSCustomers.applyRefund(old.customerId,offset);
    }
    HSStore.save({...state,products:draft.products,stockMoves:draft.stockMoves,orders:state.orders.map(o=>o.id===orderId?order:o),...(customersPatch?{customers:customersPatch}:{})});
    if(typeof HSAudit!=='undefined')HSAudit.log('销售退货',`${orderId} · 退款 ${refund} 分`);
    return {ok:true,order,refund};
  }
  function todaySummary(){return list().filter(o=>o.date===DAY).reduce((s,o)=>({orders:s.orders+1,sales:s.sales+o.total,debt:s.debt+o.debt}),{orders:0,sales:0,debt:0});}

  function render(el){
    const {esc,money}=HSView,$=s=>el.querySelector(s),cart=new Map();
    const opts=HSCatalog.list().map(p=>`<option value="${esc(p.id)}">${esc(`${p.id} · ${p.name} ${p.spec}`)}</option>`).join('');
    const header=labels=>`<thead><tr>${labels.map(l=>`<th>${l}</th>`).join('')}</tr></thead>`;
    el.innerHTML=`<div class="eyebrow">门店工作台 / 收银</div><div class="title"><div><h1>销售收银</h1><p>添加商品后核对金额。散客可直接结账，挂账请填写客户编号。</p></div></div>
      <section><div class="section-head"><h2>当前销售单</h2></div><form class="toolbar" id="pick"><label>商品 <select name="product">${opts}</select></label><label>数量 <input name="qty" type="number" value="1" min="0" required></label><button>加入清单</button><small id="available"></small></form>
      <div class="scroll"><table>${header(['商品 / 规格','数量','单价','金额','操作'])}<tbody id="cart"></tbody></table></div>
      <form class="section-head" id="sale"><div class="fields"><label>取价<select name="level"><option>零售</option><option>批发</option></select></label><label>支付方式<select name="method">${methods.map(m=>`<option>${m}</option>`).join('')}</select></label><label>客户编号<input name="cid" placeholder="散客留空"></label><label>客户名称<input name="customer" placeholder="散客"></label><label>优惠（元）<input type="number" min="0" step="0.01" name="discount" placeholder="0.00"></label><label>实收（元）<input type="number" min="0" step="0.01" name="paid" placeholder="默认全额"></label><label>备注<input name="note"></label></div><div class="toolbar"><b id="amounts"></b><button class="primary">确认结账</button></div></form><p class="footnote" role="status" id="msg"></p></section>
      <section><div class="section-head"><h2>销售订单</h2><small>查看成交明细，按原单价退货。</small></div><div class="scroll"><table>${header(['订单 / 日期','客户','应收','实收','赊欠','状态','操作'])}<tbody id="history"></tbody></table></div></section>
      <dialog aria-labelledby="detail"><form id="returns"><h2 id="detail"></h2><p id="receipt"></p><div id="lines"></div><p role="alert"></p><div class="actions"><button type="button" id="close">关闭</button><button class="primary" id="refund">确认退货</button></div></form></dialog>`;
    const pick=$('#pick'),sale=$('#sale'),f=sale.elements,dlg=$('dialog');let viewing;
    const yuan=input=>input.value===''?undefined:Math.round(input.valueAsNumber*100);
    function hint(){const p=HSCatalog.getById(pick.elements.product.value);pick.elements.qty.step=fractional(p)?'any':'1';$('#available').textContent=`现存 ${p.stock} ${p.unit}`;}
    function recalc(){let sub=0;
      $('#cart').innerHTML=Array.from(cart,([id,qty])=>{const p=HSCatalog.getById(id),price=unitPrice(p,f.level.value),amount=lineAmount(price,qty);sub+=amount;return `<tr><td>${esc(p.name)}<small>${esc(p.spec)}</small></td><td>${qty} ${esc(p.unit)}</td><td>${money(price)}</td><td>${money(amount)}</td><td><button data-remove="${esc(id)}">移除</button></td></tr>`;}).join('')||'<tr><td colspan="5">尚未添加商品</td></tr>';
      const total=sub-(yuan(f.discount)??0);$('#amounts').textContent=`小计 ${money(sub)} · 应收 ${money(total)} · 赊欠 ${money(total-(yuan(f.paid)??total))}`;
    }
    function history(){ $('#history').innerHTML=list().reverse().map(o=>`<tr><td>${esc(o.id)}<small>${esc(o.date)}</small></td><td>${esc(o.customerName)}</td><td>${money(o.total)}</td><td>${money(o.paid)}</td><td>${money(o.debt)}</td><td>${esc(o.status)}</td><td><button data-view="${esc(o.id)}">查看明细</button></td></tr>`).join(''); }
    function report(text){$('#msg').textContent=text;}
    pick.onchange=hint;pick.onsubmit=e=>{e.preventDefault();const p=HSCatalog.getById(pick.elements.product.value),n=pick.elements.qty.valueAsNumber,next=addQty(cart.get(p.id)||0,n);if(!validQty(p,n)||!Number.isFinite(next)||next>p.stock){report(`${p.name}：数量无效或库存不足`);return;}cart.set(p.id,next);report('');recalc();};
    $('#cart').onclick=e=>{if(e.target.dataset.remove){cart.delete(e.target.dataset.remove);recalc();}};sale.oninput=recalc;
    sale.onsubmit=e=>{e.preventDefault();try{const r=checkout({items:Array.from(cart,([id,qty])=>({id,qty})),priceLevel:f.level.value,payMethod:f.method.value,customerId:f.cid.value,customerName:f.customer.value,note:f.note.value,discount:yuan(f.discount),paid:yuan(f.paid)});if(!r.ok){report(r.reason);return;}cart.clear();sale.reset();pick.reset();hint();recalc();history();report(`${r.order.id} 已结账，实收 ${money(r.order.paid)}，赊欠 ${money(r.order.debt)}。`);}catch{report('结账失败，请检查浏览器本地存储。');}};
    $('#history').onclick=e=>{const id=e.target.dataset.view;if(!id)return;const o=getById(id);viewing=id;$('#detail').textContent=`订单 ${id}`;$('#receipt').textContent=`${o.customerName} · ${o.priceLevel} · ${o.payMethod}｜小计 ${money(o.subtotal)}，优惠 ${money(o.discount)}，应收 ${money(o.total)}${o.note?'｜'+o.note:''}`;
      $('#lines').innerHTML=o.items.map(r=>{const left=addQty(r.qty,-r.returnedQty);return `<div class="section-head"><b>${esc(r.name)} · ${esc(r.spec)}</b><p>${money(r.price)} × ${r.qty} ${esc(r.unit)} = ${money(r.amount)}</p><small>已退 ${r.returnedQty}，可退 ${left}</small>${left?`<label>本次退货 <input type="number" min="0" max="${left}" step="${fractional(HSCatalog.getById(r.id))?'any':'1'}" data-id="${esc(r.id)}" placeholder="0"></label>`:''}</div>`;}).join('');$('#refund').hidden=o.status==='已退货';$('[role=alert]').textContent='';dlg.showModal();};
    $('#close').onclick=()=>dlg.close();$('#returns').onsubmit=e=>{e.preventDefault();const items=Array.from(dlg.querySelectorAll('[data-id]')).filter(i=>i.valueAsNumber>0).map(i=>({id:i.dataset.id,qty:i.valueAsNumber}));try{const r=returnItems(viewing,items);if(!r.ok){$('[role=alert]').textContent=r.reason;return;}dlg.close();history();hint();report(`${viewing} 已退货，本次应退 ${money(r.refund)}。`);}catch{$('[role=alert]').textContent='退货保存失败，请检查本地存储。';}};
    hint();recalc();history();
  }
  globalThis.HSSales={list,getById,checkout,returnItems,todaySummary,render};
})();
