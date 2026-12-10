(() => {
  'use strict';
  // 员工档案与提成。提成口径与看板一致：订单净销售额（total − 退货退款）× commissionRate，取整分。
  const roles=['店长','店员','收银','库管'],statuses=['在职','离职'];
  const fail=reason=>({ok:false,reason});
  const seq=(rows,prefix)=>rows.reduce((n,r)=>Math.max(n,Number(r.id.slice(prefix.length))),0);
  const list=()=>HSStore.state.staff.slice(),getById=id=>list().find(s=>s.id===id);
  function validate(input,old){
    const errors=[];
    const name=String(input.name??old?.name??'').trim();
    if(!name)errors.push('请填写员工姓名');
    const role=String(input.role??old?.role??'').trim();
    if(!roles.includes(role))errors.push('请选择有效岗位');
    const status=String(input.status??old?.status??'在职').trim();
    if(!statuses.includes(status))errors.push('请选择有效状态');
    const rate=Number(input.commissionRate??old?.commissionRate??0);
    if(!Number.isFinite(rate) || rate<0 || rate>1)errors.push('提成比例须在 0 到 1 之间（如 0.02 表示 2%）');
    return {ok:true,name,role,status,rate,errors};
  }
  function add(input){
    const state=HSStore.state,v=validate(input);
    if(v.errors.length)return {ok:false,errors:v.errors};
    const staff={id:'S'+String(seq(state.staff,'S')+1).padStart(3,'0'),name:v.name,role:v.role,phone:String(input.phone??'').trim(),commissionRate:v.rate,status:v.status,note:String(input.note??'').trim()};
    HSStore.save({...state,staff:state.staff.concat(staff)});
    return {ok:true,staff};
  }
  function update(id,patch){
    const old=list().find(s=>s.id===id);if(!old)return fail('员工不存在');
    const v=validate(patch,old);if(v.errors.length)return {ok:false,errors:v.errors};
    const staff={...old,name:v.name,role:v.role,phone:String(patch.phone??old.phone??'').trim(),commissionRate:v.rate,status:v.status,note:String(patch.note??old.note??'').trim()};
    const state=HSStore.state;
    HSStore.save({...state,staff:state.staff.map(s=>s.id===id?staff:s)});
    return {ok:true,staff};
  }
  // 单员工提成：netSales = Σ 该员工订单 (total − 退货退款)；amount = round(netSales × rate)。
  function commission(staffId){
    const staff=getById(staffId);if(!staff)return fail('员工不存在');
    const refunds=o=>o.items.reduce((s,l)=>s+Math.round(l.price*l.returnedQty),0);
    const mine=HSStore.state.orders.filter(o=>o.staffId===staffId);
    const netSales=mine.reduce((s,o)=>s+o.total-refunds(o),0);
    return {staffId,name:staff.name,orders:mine.length,netSales,rate:staff.commissionRate,amount:Math.round(netSales*staff.commissionRate)};
  }

  function render(el){
    const {esc,money}=HSView,$=q=>el.querySelector(q);
    el.innerHTML=`<div class="section-head"><div class="eyebrow">员工与提成</div><h2>员工管理</h2><button id="newStaff" class="primary">＋ 新增员工</button></div><div class="scroll"><table><thead><tr>${['员工 / 岗位','电话','提成比例','状态','经手订单','净销售额','提成','操作'].map(l=>`<th>${l}</th>`).join('')}</tr></thead><tbody id="rows"></tbody></table></div>
      <dialog aria-labelledby="stTitle"><form id="stForm"><h2 id="stTitle">员工档案</h2><div class="fields"><label>姓名 <input name="name" required></label><label>岗位 <select name="role">${roles.map(v=>`<option>${v}</option>`).join('')}</select></label><label>电话 <input name="phone"></label><label>提成比例（如 0.02）<input name="commissionRate" type="number" min="0" max="1" step="0.005"></label><label>状态 <select name="status">${statuses.map(v=>`<option>${v}</option>`).join('')}</select></label><label>备注 <input name="note"></label></div><p role="alert"></p><div class="actions"><button type="button" id="stCancel">取消</button><button class="primary">保存员工</button></div></form></dialog>`;
    const dlg=$('dialog'),form=$('#stForm');
    function refresh(){
      $('#rows').innerHTML=list().map(s=>{const c=commission(s.id);return `<tr><td><b>${esc(s.name)}</b><small>${esc(s.id)} · ${esc(s.role)}</small></td><td>${esc(s.phone||'—')}</td><td>${(s.commissionRate*100).toLocaleString('zh-CN')}%</td><td>${esc(s.status)}</td><td>${c.orders}</td><td>${money(c.netSales)}</td><td>${money(c.amount)}</td><td><button data-edit="${esc(s.id)}">编辑</button></td></tr>`;}).join('');}
    $('#newStaff').onclick=()=>{delete form.dataset.edit;form.reset();form.querySelector('[role=alert]').textContent='';dlg.showModal();};
    $('#stCancel').onclick=()=>dlg.close();
    $('#rows').onclick=e=>{const id=e.target.dataset.edit;if(!id)return;const s=getById(id);form.dataset.edit=id;form.reset();
      form.elements.name.value=s.name;form.elements.role.value=s.role;form.elements.phone.value=s.phone;form.elements.commissionRate.value=s.commissionRate;form.elements.status.value=s.status;form.elements.note.value=s.note;
      form.querySelector('[role=alert]').textContent='';dlg.showModal();};
    form.onsubmit=e=>{e.preventDefault();const f=form.elements;const patch={name:f.name.value,role:f.role.value,phone:f.phone.value,commissionRate:f.commissionRate.value===''?0:f.commissionRate.valueAsNumber,status:f.status.value,note:f.note.value};
      try{const r=form.dataset.edit?update(form.dataset.edit,patch):add(patch);if(!r.ok){form.querySelector('[role=alert]').textContent=(r.reason||r.errors.join('；'));return;}dlg.close();refresh();}catch{form.querySelector('[role=alert]').textContent='保存失败，请检查本地存储。';}};
    refresh();
  }
  globalThis.HSStaff={list,getById,add,update,commission,render};
})();
