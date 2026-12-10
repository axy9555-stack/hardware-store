(() => {
  'use strict';
  const DAY='2026-12-09',types=['切割','配钥匙','维修','焊接','其他'],flow=['待处理','处理中','已完成','已取走'];
  const fail=reason=>({ok:false,reason});
  const cents=n=>Number.isSafeInteger(n) && n>=0;
  const seq=(rows,prefix)=>rows.reduce((n,r)=>Math.max(n,Number(r.id.slice(prefix.length))),0);
  const list=()=>HSStore.state.services.slice(),getById=id=>list().find(s=>s.id===id);
  function add(input={}){
    if(typeof HSRoles!=='undefined'){const perm=HSRoles.require('services.edit');if(!perm.ok)return perm;}
    const state=HSStore.state,errors=[];
    const type=String(input.type??'').trim();
    if(!types.includes(type))errors.push('请选择有效加工类型');
    const item=String(input.item??'').trim();
    if(!item)errors.push('请填写物品或需求描述');
    const fee=Number(input.fee??0);
    if(!cents(fee))errors.push('收费须为非负整数分');
    if(errors.length)return {ok:false,errors};
    const ticket={id:'SV'+String(seq(state.services,'SV')+1).padStart(3,'0'),date:DAY,customerName:String(input.customerName??'').trim()||'散客',type,item,fee,paid:0,status:'待处理',note:String(input.note??'').trim()};
    HSStore.save({...state,services:state.services.concat(ticket)});
    if(typeof HSAudit!=='undefined')HSAudit.log('加工登记',`${ticket.id} · ${ticket.type} · ${ticket.item} · 收费 ${ticket.fee} 分`);
    return {ok:true,service:ticket};
  }
  // 只允许按 待处理 → 处理中 → 已完成 → 已取走 单步推进。
  function updateStatus(id,status){
    const ticket=list().find(s=>s.id===id);if(!ticket)return fail('加工单不存在');
    const from=flow.indexOf(ticket.status),to=flow.indexOf(status);
    if(to<0)return fail('未知的加工状态');
    if(to!==from+1)return fail(from>=flow.length-1?'该加工单已完结':`只能推进到「${flow[from+1]}」`);
    const state=HSStore.state;
    HSStore.save({...state,services:state.services.map(s=>s.id===id?{...s,status}:s)});
    return {ok:true,service:{...ticket,status}};
  }
  // 收加工费：累计已收不得超过收费。
  function collect(id,amount){
    const ticket=list().find(s=>s.id===id);if(!ticket)return fail('加工单不存在');
    if(!cents(amount) || amount===0)return fail('收款金额须为正整数分');
    if(ticket.paid+amount>ticket.fee)return fail(`收款超过应收加工费（已收 ${ticket.paid}，收费 ${ticket.fee}）`);
    const state=HSStore.state;
    HSStore.save({...state,services:state.services.map(s=>s.id===id?{...s,paid:s.paid+amount}:s)});
    return {ok:true,service:{...ticket,paid:ticket.paid+amount}};
  }
  function todaySummary(){return list().filter(s=>s.date===DAY).reduce((sum,s)=>({orders:sum.orders+1,income:sum.income+s.paid}),{orders:0,income:0});}

  function render(el){
    const {esc,money}=HSView,$=q=>el.querySelector(q);
    const header=labels=>`<thead><tr>${labels.map(l=>`<th>${l}</th>`).join('')}</tr></thead>`;
    const t=HSServices.todaySummary();
    el.innerHTML=`<div class="eyebrow">门店工作台 / 加工维修</div><div class="title"><div><h1>加工维修</h1><p>登记切割、配钥匙、维修等加工单，按流程推进并收取加工费。</p></div></div>
      <section><div class="section-head"><h2>登记加工单</h2></div><form class="section-head" id="ticket"><div class="fields"><label>客户名称<input name="customer" placeholder="散客"></label><label>加工类型<select name="type">${types.map(v=>`<option>${v}</option>`).join('')}</select></label><label>物品 / 需求描述<input name="item" required placeholder="如：防盗门钥匙 ×2"></label><label>收费（元）<input name="fee" type="number" min="0" step="0.01" placeholder="0.00"></label><label>备注<input name="note"></label></div><div class="toolbar"><b>今日 ${t.orders} 单 · 已收 ${money(t.income)}</b><button class="primary">登记加工单</button></div></form><p class="footnote" role="status" id="msg"></p></section>
      <section><div class="section-head"><h2>加工单列表</h2><small>状态只能单步推进：待处理 → 处理中 → 已完成 → 已取走。</small></div><div class="scroll"><table>${header(['单号 / 日期','客户','类型 / 描述','收费','已收','状态','操作'])}<tbody id="rows"></tbody></table></div></section>
      <dialog aria-labelledby="svTitle"><form id="payForm"><h2 id="svTitle">收取加工费</h2><p id="payInfo"></p><label>收款金额（元）<input name="amount" type="number" min="0" step="0.01" required></label><p role="alert"></p><div class="actions"><button type="button" id="payCancel">取消</button><button class="primary">确认收款</button></div></form></dialog>`;
    const form=$('#ticket'),payDlg=$('dialog'),payForm=$('#payForm');let paying;
    const badge=s=>`<span class="badge ${s==='已取走'?'good':s==='待处理'?'low':'good'}">${esc(s)}</span>`;
    function refresh(){
      $('#rows').innerHTML=list().reverse().map(s=>`<tr><td>${esc(s.id)}<small>${esc(s.date)}</small></td><td>${esc(s.customerName)}</td><td>${esc(s.type)}<small>${esc(s.item)}</small></td><td>${money(s.fee)}</td><td>${money(s.paid)}</td><td>${badge(s.status)}</td><td>${s.status!=='已取走'?`<button data-advance="${esc(s.id)}">推进</button> `:''}${s.paid<s.fee?`<button data-collect="${esc(s.id)}">收款</button>`:''}</td></tr>`).join('')||'<tr><td colspan="7">暂无加工单</td></tr>';}
    function report(text){$('#msg').textContent=text;}
    form.onsubmit=e=>{e.preventDefault();const f=form.elements;try{const r=add({customerName:f.customer.value,type:f.type.value,item:f.item.value,fee:f.fee.value===''?0:Math.round(f.fee.valueAsNumber*100),note:f.note.value});if(!r.ok){report(r.errors.join('；'));return;}form.reset();refresh();report(`${r.service.id} 已登记，状态待处理。`);}catch{report('登记失败，请检查浏览器本地存储。');}};
    $('#rows').onclick=e=>{const advance=e.target.dataset.advance,pay=e.target.dataset.collect;
      if(advance){const next=flow[flow.indexOf(getById(advance).status)+1];try{const r=updateStatus(advance,next);if(!r.ok){report(r.reason);return;}refresh();report(`${advance} 已推进到「${next}」。`);}catch{report('保存失败，请检查本地存储。');}return;}
      if(pay){const s=getById(pay);paying=pay;$('#payInfo').textContent=`${s.customerName} · ${s.item}｜收费 ${money(s.fee)}，已收 ${money(s.paid)}`;payForm.elements.amount.max=((s.fee-s.paid)/100).toFixed(2);payForm.reset();payForm.querySelector('[role=alert]').textContent='';payDlg.showModal();}};
    $('#payCancel').onclick=()=>payDlg.close();
    payForm.onsubmit=e=>{e.preventDefault();const amount=Math.round((payForm.elements.amount.valueAsNumber||0)*100);try{const r=collect(paying,amount);if(!r.ok){payForm.querySelector('[role=alert]').textContent=r.reason;return;}payDlg.close();refresh();report(`${paying} 已收款 ${money(amount)}。`);}catch{payForm.querySelector('[role=alert]').textContent='收款保存失败，请检查本地存储。';}};
    refresh();
  }
  globalThis.HSServices={list,getById,add,updateStatus,collect,todaySummary,render};
})();
