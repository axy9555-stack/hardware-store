(() => {
  'use strict';
  // 角色权限：PERMISSIONS 是角色 → 权限点的映射；require(perm) 供各写操作在入口处校验。
  const PERMISSIONS={
    '店长':['catalog.edit','stock.move','sales.checkout','sales.return','purchases.create','purchases.pay','customers.edit','customers.collect','quotes.edit','services.edit','dashboard.view','staff.edit','system.admin'],
    '店员':['sales.checkout','sales.return','quotes.edit','services.edit','customers.edit','dashboard.view'],
    '收银':['sales.checkout','customers.collect','dashboard.view'],
    '库管':['stock.move','purchases.create','catalog.edit','dashboard.view']
  };
  const LABELS={'catalog.edit':'商品维护','stock.move':'库存变动','sales.checkout':'收银结账','sales.return':'销售退货','purchases.create':'采购入库','purchases.pay':'供应商付款','customers.edit':'客户维护','customers.collect':'客户收款','quotes.edit':'报价维护','services.edit':'加工维修','dashboard.view':'数据看板','staff.edit':'员工维护','system.admin':'系统管理'};
  const roles=()=>Object.keys(PERMISSIONS);
  const can=(role,perm)=>(PERMISSIONS[role]||[]).includes(perm);
  // 当前用户对应的员工岗位；找不到（如演示数据缺档）按店长处理，避免静态站被锁死。
  function currentRole(){
    const state=HSStore.state;
    return state.staff.find(s=>s.id===state.currentUser)?.role || '店长';
  }
  function require(perm){
    const role=currentRole();
    return can(role,perm)?{ok:true}:{ok:false,reason:`无权限：当前角色「${role}」不能执行该操作`};
  }
  function render(el){
    const {esc}=HSView,$=q=>el.querySelector(q);
    const role=currentRole(),me=HSStore.state.staff.find(s=>s.id===HSStore.state.currentUser);
    const perms=PERMISSIONS[role]||[];
    const actions=Array.from(new Set(HSAudit.list().map(e=>e.action)));
    const operators=Array.from(new Set(HSAudit.list().map(e=>e.operator)));
    el.innerHTML=`<div class="eyebrow">门店工作台 / 系统</div><div class="title"><div><h1>系统管理</h1><p>角色权限、操作日志与数据备份。纯静态站，数据保存在本机浏览器。</p></div></div>
      <div class="cards"><article><div class="card-label">当前操作员</div><strong>${esc(me?.name||HSStore.state.currentUser)}</strong><small>${esc(HSStore.state.currentUser)} · ${esc(role)}</small></article><article><div class="card-label">角色权限数</div><strong>${perms.length}</strong><small>共 ${Object.keys(LABELS).length} 个权限点</small></article><article><div class="card-label">操作日志</div><strong>${HSStore.state.auditLog.length}</strong><small>条关键操作记录</small></article></div>
      <section><div class="section-head"><h2>角色权限矩阵</h2></div><div class="scroll"><table><thead><tr><th>权限点</th>${roles().map(r=>`<th>${esc(r)}</th>`).join('')}</tr></thead><tbody>${Object.entries(LABELS).map(([perm,label])=>`<tr><td>${esc(label)}<small>${esc(perm)}</small></td>${roles().map(r=>`<td>${can(r,perm)?'<span class="badge good">有</span>':'<span>—</span>'}</td>`).join('')}</tr>`).join('')}</tbody></table></div></section>
      <section><div class="section-head"><h2>操作日志</h2><small>只记成功的关键操作，按日期倒序。</small></div><div class="toolbar"><select id="fAction" aria-label="按操作筛选"><option value="">全部操作</option>${actions.map(a=>`<option>${esc(a)}</option>`).join('')}</select><select id="fOperator" aria-label="按操作员筛选"><option value="">全部操作员</option>${operators.map(o=>`<option>${esc(o)}</option>`).join('')}</select></div><div class="scroll"><table><thead><tr>${['日期','操作员','操作','明细'].map(l=>`<th>${l}</th>`).join('')}</tr></thead><tbody id="logRows"></tbody></table></div></section>
      <section><div class="section-head"><h2>数据备份</h2><small>导出全部业务数据为 JSON 文件，导入时整体恢复。</small></div><div class="toolbar"><button id="exportBtn" class="primary">导出备份文件</button><label class="primary" style="display:inline-block">导入备份文件<input id="importFile" type="file" accept="application/json,.json" hidden></label></div><p class="footnote" role="status" id="sysMsg"></p></section>`;
    function logView(){
      const a=$('#fAction').value,o=$('#fOperator').value,rows=HSAudit.list({action:a,operator:o});
      $('#logRows').innerHTML=rows.slice(0,200).map(e=>`<tr><td>${esc(e.date)}</td><td>${esc(e.operator)}</td><td>${esc(e.action)}</td><td>${esc(e.detail)||'—'}</td></tr>`).join('')||'<tr><td colspan="4">暂无日志</td></tr>';
    }
    $('#fAction').onchange=logView;$('#fOperator').onchange=logView;
    $('#exportBtn').onclick=()=>{try{const blob=new Blob([HSStore.exportBackup()],{type:'application/json'});const link=document.createElement('a');link.href=URL.createObjectURL(blob);link.download=`hardware-store-backup-${HSStore.state.seedVersion}.json`;link.click();URL.revokeObjectURL(link.href);$('#sysMsg').textContent='备份文件已导出，请妥善保存。';}catch{$('#sysMsg').textContent='导出失败，请检查浏览器设置。';}};
    $('#importFile').onchange=e=>{const file=e.target.files?.[0];if(!file)return;const reader=new FileReader();
      reader.onload=()=>{try{const r=HSStore.importBackup(reader.result);if(!r.ok){$('#sysMsg').textContent=r.reason;return;}$('#sysMsg').textContent='备份已导入，页面即将刷新。';setTimeout(()=>location.reload(),600);}catch{$('#sysMsg').textContent='导入失败，请重试。';}};
      reader.readAsText(file);};
    logView();
  }
  globalThis.HSRoles={PERMISSIONS,LABELS,can,currentRole,require,render};
})();
