(() => {
  'use strict';
  const DAY='2026-12-09',levels=['零售','批发'];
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
  // 按数量的十进制表示计算半分进位，与 sales.js 同一口径。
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
  const raw=()=>HSStore.state.quotes;
  // 过期是派生状态：只影响待确认/已确认的展示，不改存储。
  const expired=q=>['待确认','已确认'].includes(q.status) && q.validUntil<DAY;
  const view=q=>expired(q)?{...q,status:'已过期'}:q;
  const list=()=>raw().map(view),getById=id=>list().find(q=>q.id===id);
  function addDays(days){const t=new Date(`${DAY}T00:00:00Z`);t.setUTCDate(t.getUTCDate()+days);return t.toISOString().slice(0,10);}
  // 报价不扣库存；转订单时才走 HSSales.checkout 统一扣库存与记账。
  function create(input={}){
    if(typeof HSRoles!=='undefined'){const perm=HSRoles.require('quotes.edit');if(!perm.ok)return perm;}
    const {items,priceLevel='零售',discount=0,deposit=0,validDays=7}=input||{};
    if(!levels.includes(priceLevel))return fail('请选择有效价格类型');
    const q=quantities(items);if(!q.ok)return q;
    if(!Number.isSafeInteger(validDays) || validDays<=0)return fail('有效期须为正整数天');
    if(!cents(discount))return fail('优惠须为非负整数分');
    if(!cents(deposit))return fail('定金须为非负整数分');
    const rows=Array.from(q.lines,([id,qty])=>{const p=HSCatalog.getById(id),price=unitPrice(p,priceLevel);return {id,name:p.name,spec:p.spec,unit:p.unit,qty,price,amount:lineAmount(price,qty)};});
    const subtotal=rows.reduce((sum,r)=>sum+r.amount,0);
    if(!cents(subtotal))return fail('报价金额超出可记录范围');
    if(discount>subtotal)return fail('优惠不能超过小计');
    const total=subtotal-discount;
    if(deposit>total)return fail('定金不能超过合计金额');
    const state=HSStore.state;
    const quote={id:code('QT',seq(state.quotes,'QT')+1),customerId:String(input.customerId??'').trim(),customerName:String(input.customerName??'').trim()||'散客',project:String(input.project??'').trim(),date:DAY,validUntil:addDays(validDays),priceLevel,items:rows,subtotal,discount,total,deposit,status:'待确认',orderId:'',note:String(input.note??'').trim()};
    HSStore.save({...state,quotes:state.quotes.concat(quote)});
    return {ok:true,quote};
  }
  function patchQuote(id,patch){const state=HSStore.state;HSStore.save({...state,quotes:state.quotes.map(q=>q.id===id?{...q,...patch}:q)});}
  function confirm(id){
    const q=raw().find(x=>x.id===id);if(!q)return fail('报价单不存在');
    if(q.status!=='待确认')return fail('只有待确认的报价可以确认');
    patchQuote(id,{status:'已确认'});return {ok:true,quote:view({...q,status:'已确认'})};
  }
  function cancel(id){
    const q=raw().find(x=>x.id===id);if(!q)return fail('报价单不存在');
    if(!['待确认','已确认'].includes(q.status))return fail('只有待确认或已确认的报价可以取消');
    patchQuote(id,{status:'已取消'});return {ok:true,quote:view({...q,status:'已取消'})};
  }
  // 走 HSSales.checkout：库存不足或超赊销额度时整单不转、报价状态不变。
  function convertToOrder(id,opts={}){
    if(typeof HSRoles!=='undefined'){const perm=HSRoles.require('quotes.edit');if(!perm.ok)return perm;}
    const q=raw().find(x=>x.id===id);if(!q)return fail('报价单不存在');
    if(q.status!=='已确认')return fail('只有已确认的报价可以转订单');
    if(q.validUntil<DAY)return fail('报价已过期，不能转订单');
    const r=HSSales.checkout({items:q.items.map(l=>({id:l.id,qty:l.qty})),priceLevel:q.priceLevel,customerId:q.customerId,customerName:q.customerName,discount:q.discount,paid:opts.paid===undefined?q.deposit:opts.paid,payMethod:opts.payMethod||'现金',note:`报价单 ${q.id}`});
    if(!r.ok)return r;
    patchQuote(id,{status:'已转订单',orderId:r.order.id});
    if(typeof HSAudit!=='undefined')HSAudit.log('报价转订单',`${q.id} → ${r.order.id} · 金额 ${q.total} 分`);
    return {ok:true,quote:view({...q,status:'已转订单',orderId:r.order.id}),order:r.order};
  }

  function render(el){
    const {esc,money}=HSView,$=s=>el.querySelector(s),cart=new Map();
    const opts=HSCatalog.list().map(p=>`<option value="${esc(p.id)}">${esc(`${p.id} · ${p.name} ${p.spec}`)}</option>`).join('');
    const header=labels=>`<thead><tr>${labels.map(l=>`<th>${l}</th>`).join('')}</tr></thead>`;
    el.innerHTML=`<div class="eyebrow">门店工作台 / 报价</div><div class="title"><div><h1>报价工程单</h1><p>按工程户或散客制作报价，确认后一键转销售订单。报价本身不占库存。</p></div></div>
      <section><div class="section-head"><h2>新建报价单</h2></div><form class="toolbar" id="pick"><label>商品 <select name="product">${opts}</select></label><label>数量 <input name="qty" type="number" value="1" min="0" required></label><button>加入清单</button><small id="available"></small></form>
      <div class="scroll"><table>${header(['商品 / 规格','数量','单价','金额','操作'])}<tbody id="cart"></tbody></table></div>
      <form class="section-head" id="draft"><div class="fields"><label>客户编号<input name="cid" placeholder="散客留空"></label><label>客户名称<input name="customer" placeholder="散客"></label><label>工程名称<input name="project" placeholder="如：滨河小区水电工程"></label><label>取价<select name="level"><option>零售</option><option>批发</option></select></label><label>优惠（元）<input type="number" min="0" step="0.01" name="discount" placeholder="0.00"></label><label>定金（元）<input type="number" min="0" step="0.01" name="deposit" placeholder="0.00"></label><label>有效期（天）<input type="number" min="1" step="1" name="days" value="7"></label><label>备注<input name="note"></label></div><div class="toolbar"><b id="amounts"></b><button class="primary">保存报价单</button></div></form><p class="footnote" role="status" id="msg"></p></section>
      <section><div class="section-head"><h2>报价单列表</h2><small>有效期已过、仍未转单的报价自动标为已过期。</small></div><div class="scroll"><table>${header(['报价 / 日期','客户 / 工程','有效期','取价','合计','定金','状态','操作'])}<tbody id="history"></tbody></table></div></section>
      <dialog aria-labelledby="qtTitle"><div id="qtBody"></div><p role="alert"></p><div class="actions"><button type="button" id="qtClose">关闭</button><button class="primary" id="qtConfirm">确认报价</button><button class="primary" id="qtConvert">转销售订单</button><button id="qtCancel">取消报价</button></div></dialog>`;
    const pick=$('#pick'),draft=$('#draft'),f=draft.elements,dlg=$('dialog');let viewing;
    const yuan=input=>input.value===''?undefined:Math.round(input.valueAsNumber*100);
    function hint(){const p=HSCatalog.getById(pick.elements.product.value);pick.elements.qty.step=fractional(p)?'any':'1';$('#available').textContent=`现存 ${p.stock} ${p.unit} · 零售 ${money(p.price)} / 批发 ${money(p.wholesalePrice)}`;}
    function recalc(){let sub=0;
      $('#cart').innerHTML=Array.from(cart,([id,qty])=>{const p=HSCatalog.getById(id),price=unitPrice(p,f.level.value),amount=lineAmount(price,qty);sub+=amount;return `<tr><td>${esc(p.name)}<small>${esc(p.spec)}</small></td><td>${qty} ${esc(p.unit)}</td><td>${money(price)}</td><td>${money(amount)}</td><td><button data-remove="${esc(id)}">移除</button></td></tr>`;}).join('')||'<tr><td colspan="5">尚未添加商品</td></tr>';
      const total=sub-(yuan(f.discount)??0);$('#amounts').textContent=`小计 ${money(sub)} · 合计 ${money(total)} · 定金 ${money(yuan(f.deposit)??0)}`;}
    function history(){$('#history').innerHTML=list().reverse().map(q=>`<tr><td>${esc(q.id)}<small>${esc(q.date)}</small></td><td>${esc(q.customerName)}<small>${esc(q.project)||'—'}</small></td><td>${esc(q.validUntil)}</td><td>${esc(q.priceLevel)}</td><td>${money(q.total)}</td><td>${money(q.deposit)}</td><td>${esc(q.status)}</td><td><button data-view="${esc(q.id)}">明细 / 操作</button></td></tr>`).join('')||'<tr><td colspan="8">暂无报价单</td></tr>';}
    function report(text){$('#msg').textContent=text;}
    function detail(){const q=getById(viewing);if(!q)return;
      $('#qtBody').innerHTML=`<h2 id="qtTitle">报价单 ${esc(q.id)}</h2><p>${esc(q.customerName)} · ${esc(q.priceLevel)} · 有效期至 ${esc(q.validUntil)}｜小计 ${money(q.subtotal)}，优惠 ${money(q.discount)}，合计 ${money(q.total)}${q.project?'｜'+esc(q.project):''}${q.orderId?'｜已转 '+esc(q.orderId):''}${q.note?'｜'+esc(q.note):''}</p><div class="scroll"><table>${header(['商品','数量','单价','金额'])}<tbody>${q.items.map(r=>`<tr><td>${esc(r.name)}<small>${esc(r.spec)}</small></td><td>${r.qty} ${esc(r.unit)}</td><td>${money(r.price)}</td><td>${money(r.amount)}</td></tr>`).join('')}</tbody></table></div>`;
      $('#qtConfirm').hidden=q.status!=='待确认';$('#qtConvert').hidden=q.status!=='已确认';$('#qtCancel').hidden=!['待确认','已确认'].includes(q.status);
      dlg.querySelector('[role=alert]').textContent='';dlg.showModal();}
    pick.onchange=hint;pick.onsubmit=e=>{e.preventDefault();const p=HSCatalog.getById(pick.elements.product.value),n=pick.elements.qty.valueAsNumber,next=addQty(cart.get(p.id)||0,n);if(!validQty(p,n)||!Number.isFinite(next)){report(`${p.name}：数量无效`);return;}cart.set(p.id,next);report('');recalc();};
    $('#cart').onclick=e=>{if(e.target.dataset.remove){cart.delete(e.target.dataset.remove);recalc();}};draft.oninput=recalc;
    draft.onsubmit=e=>{e.preventDefault();try{const r=create({items:Array.from(cart,([id,qty])=>({id,qty})),priceLevel:f.level.value,customerId:f.cid.value,customerName:f.customer.value,project:f.project.value,note:f.note.value,discount:yuan(f.discount),deposit:yuan(f.deposit),validDays:f.days.value===''?undefined:f.days.valueAsNumber});if(!r.ok){report(r.reason);return;}cart.clear();draft.reset();f.days.value=7;pick.reset();hint();recalc();history();report(`${r.quote.id} 已保存，有效期至 ${r.quote.validUntil}。`);}catch{report('保存失败，请检查浏览器本地存储。');}};
    $('#history').onclick=e=>{const id=e.target.dataset.view;if(id){viewing=id;detail();}};
    $('#qtClose').onclick=()=>dlg.close();
    $('#qtConfirm').onclick=()=>{try{const r=confirm(viewing);if(!r.ok){dlg.querySelector('[role=alert]').textContent=r.reason;return;}dlg.close();history();report(`${viewing} 已确认，可转销售订单。`);}catch{dlg.querySelector('[role=alert]').textContent='保存失败，请检查本地存储。';}};
    $('#qtCancel').onclick=()=>{try{const r=cancel(viewing);if(!r.ok){dlg.querySelector('[role=alert]').textContent=r.reason;return;}dlg.close();history();report(`${viewing} 已取消。`);}catch{dlg.querySelector('[role=alert]').textContent='保存失败，请检查本地存储。';}};
    $('#qtConvert').onclick=()=>{try{const r=convertToOrder(viewing,{});if(!r.ok){dlg.querySelector('[role=alert]').textContent=r.reason;return;}dlg.close();history();report(`${viewing} 已转销售订单 ${r.order.id}，实收 ${money(r.order.paid)}，赊欠 ${money(r.order.debt)}。`);}catch{dlg.querySelector('[role=alert]').textContent='转单失败，请检查本地存储。';}};
    hint();recalc();history();
  }
  globalThis.HSQuotes={list,getById,create,confirm,cancel,convertToOrder,render};
})();
