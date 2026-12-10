(() => {
  'use strict';
  const DAY = '2026-12-09';
  const fail = reason => ({ ok: false, reason });
  const cents = n => Number.isSafeInteger(n) && n >= 0;
  const types = ['装修队', '工程客户', '企业', '散客'];
  const levels = ['零售', '批发'];
  const methods = ['现金', '微信', '支付宝', '银行卡', '赊销'];
  const seq = (rows, prefix) => rows.reduce((n, r) => Math.max(n, Number(r.id.slice(prefix.length))), 0);
  const code = (prefix, n) => prefix + String(n).padStart(3, '0');
  const list = () => HSStore.state.customers.slice();
  const getById = id => list().find(c => c.id === id);
  function add(input) {
    const state = HSStore.state;
    const errors = [];
    const name = String(input?.name ?? '').trim();
    if (!name) errors.push('请填写客户名称');
    const type = String(input?.type ?? '散客').trim();
    if (!types.includes(type)) errors.push('请选择有效客户类型');
    const priceLevel = String(input?.priceLevel ?? '零售').trim();
    if (!levels.includes(priceLevel)) errors.push('请选择有效价格等级');
    const creditLimit = Number(input?.creditLimit ?? 0);
    if (!cents(creditLimit)) errors.push('赊销额度须为非负整数分');
    const balance = Number(input?.balance ?? 0);
    if (!cents(balance)) errors.push('应收余额须为非负整数分');
    if (errors.length) return { ok: false, errors };
    const id = String(input?.id ?? '').trim() || code('CU', seq(state.customers, 'CU') + 1);
    if (state.customers.some(c => c.id === id)) return fail('客户编号已存在');
    const customer = {
      id,
      name,
      type,
      priceLevel,
      contact: String(input?.contact ?? '').trim(),
      phone: String(input?.phone ?? '').trim(),
      address: String(input?.address ?? '').trim(),
      creditLimit,
      balance,
      note: String(input?.note ?? '').trim()
    };
    HSStore.save({ ...state, customers: state.customers.concat(customer) });
    return { ok: true, customer };
  }
  function update(id, patch) {
    const state = HSStore.state;
    const old = state.customers.find(c => c.id === id);
    if (!old) return fail('客户不存在');
    const next = { ...old, ...patch };
    next.name = String(next.name ?? '').trim();
    if (!next.name) return { ok: false, errors: ['请填写客户名称'] };
    if (!types.includes(next.type)) return fail('请选择有效客户类型');
    if (!levels.includes(next.priceLevel)) return fail('请选择有效价格等级');
    const limitValue = Number(next.creditLimit);
    const balanceValue = Number(next.balance);
    if (!cents(limitValue)) return fail('赊销额度须为非负整数分');
    if (!cents(balanceValue)) return fail('应收余额须为非负整数分');
    next.creditLimit = limitValue;
    next.balance = balanceValue;
    for (const k of ['contact', 'phone', 'address', 'note']) next[k] = String(next[k] ?? '').trim();
    HSStore.save({ ...state, customers: state.customers.map(c => c.id === id ? next : c) });
    return { ok: true, customer: next };
  }
  // 收款登记：amount 须 > 0 且不超过客户当前余额；记入 state.customerPayments。
  function collect(customerId, amount, method) {
    if(typeof HSRoles!=='undefined'){const perm=HSRoles.require('customers.collect');if(!perm.ok)return perm;}
    const state = HSStore.state;
    const customer = state.customers.find(c => c.id === customerId);
    if (!customer) return fail('客户不存在');
    if (!methods.includes(method)) return fail('请选择有效收款方式');
    if (!cents(amount) || amount === 0) return fail('收款金额须为正整数分');
    if (amount > customer.balance) return fail('收款金额超过应收余额');
    const operator = state.staff.find(s => s.id === state.currentUser)?.name || state.currentUser;
    const payments = state.customerPayments || [];
    const id = code('CP', seq(payments, 'CP') + 1);
    const payment = { id, customerId: customer.id, amount, method, balance: customer.balance - amount, date: DAY, operator, note: '' };
    const customers = state.customers.map(c => c.id === customer.id ? { ...c, balance: c.balance - amount } : c);
    HSStore.save({ ...state, customers, customerPayments: payments.concat(payment) });
    if(typeof HSAudit!=='undefined')HSAudit.log('客户收款',`${customer.id} ${customer.name} · 收款 ${amount} 分`);
    return { ok: true, payment };
  }
  // 应收汇总只统计有欠款的客户（可设上限，负数一律视作已清账）。
  function receivables() {
    const rows = list().filter(c => c.balance > 0);
    return { total: rows.reduce((s, c) => s + c.balance, 0), list: rows };
  }
  function statement(customerId) {
    const customer = list().find(c => c.id === customerId);
    if (!customer) return fail('客户不存在');
    const state = HSStore.state;
    const orders = state.orders.filter(o => o.customerId === customerId).slice().sort((a, b) => b.date.localeCompare(a.date) || Number(b.id.slice(2)) - Number(a.id.slice(2)));
    const payments = (state.customerPayments || []).filter(p => p.customerId === customerId).slice().sort((a, b) => b.date.localeCompare(a.date) || Number(b.id.slice(3)) - Number(a.id.slice(3)));
    return { customer, orders, payments, balance: customer.balance };
  }
  // 给销售单使用：超额拒绝并提示具体欠额与额度。
  function debtAllowed(customerId, debt) {
    if (!debt) return { ok: true };
    const customer = list().find(c => c.id === customerId);
    if (!customer) return { ok: true };
    if (customer.creditLimit <= 0) return fail('该客户不允许赊销');
    if (customer.balance + debt > customer.creditLimit) return fail(`超过客户赊销额度（${customer.creditLimit} 分，已欠 ${customer.balance} 分）`);
    return { ok: true };
  }
  // 给销售单使用：结账成功后把赊欠金额记入客户 balance（仅存在于 customers 时联动）。
  function recordDebt(customerId, debt) {
    if (!debt) return null;
    if (!list().some(c => c.id === customerId)) return null;
    return list().map(c => c.id === customerId ? { ...c, balance: c.balance + debt } : c);
  }
  function applyRefund(customerId, refund) {
    if (!refund) return null;
    if (!list().some(c => c.id === customerId)) return null;
    return list().map(c => c.id === customerId ? { ...c, balance: Math.max(0, c.balance - refund) } : c);
  }
  function render(el) {
    const { esc, money } = HSView, $ = q => el.querySelector(q);
    const header = labels => `<thead><tr>${labels.map(l => `<th>${l}</th>`).join('')}</tr></thead>`;
    el.innerHTML = `<div class="eyebrow">门店工作台 / 客户</div><div class="title"><div><h1>客户管理</h1><p>维护装修队、工程客户、企业的赊销额度与应收余额。</p></div><button class="primary" id="newCU">＋ 新增客户</button></div>
      <section><div class="section-head"><h2>应收账款</h2><small>正余额为门店应收，付清即从列表中移除。</small></div><div class="cards compact"><article><div class="card-label">应收合计</div><strong id="recvTotal">—</strong><small>元，正余额合计</small></article></div><div class="scroll"><table>${header(['客户 / 类型', '联系人', '价格等级', '赊销额度', '应收余额', '操作'])}<tbody id="receivables"></tbody></table></div></section>
      <section><div class="section-head"><h2>客户名册</h2></div><div class="scroll"><table>${header(['客户 / 类型', '联系人', '电话', '价格等级', '赊销额度', '应收', '操作'])}<tbody id="ledger"></tbody></table></div></section>
      <dialog aria-labelledby="cuTitle"><h2 id="cuTitle">客户档案</h2><form id="cuForm"><div class="fields"><label>客户名称 <input name="name" required></label><label>客户类型 <select name="type">${types.map(v => `<option>${v}</option>`).join('')}</select></label><label>价格等级 <select name="priceLevel">${levels.map(v => `<option>${v}</option>`).join('')}</select></label><label>联系人 <input name="contact"></label><label>电话 <input name="phone"></label><label>地址 <input name="address"></label><label>赊销额度（元） <input name="creditLimit" type="number" min="0" step="0.01"></label><label>应收余额（元） <input name="balance" type="number" min="0" step="0.01"></label><label>备注 <input name="note"></label></div><p role="alert"></p><div class="actions"><button type="button" id="cuCancel">取消</button><button class="primary">保存客户</button></div></form></dialog>
      <dialog aria-labelledby="coTitle"><h2 id="coTitle">登记收款</h2><form id="coForm"><p id="coCustomer"></p><label>收款方式 <select name="method">${methods.filter(m => m !== '赊销').map(m => `<option>${m}</option>`).join('')}</select></label><label>收款金额（元） <input name="amount" type="number" min="0" step="0.01" required></label><p role="alert"></p><div class="actions"><button type="button" id="coCancel">取消</button><button class="primary">确认收款</button></div></form></dialog>
      <dialog aria-labelledby="rsTitle"><h2 id="rsTitle">对账单</h2><div id="rsBody"></div><div class="actions"><button type="button" id="rsClose">关闭</button></div></dialog>`;
    const cuDlg = $('#cuTitle').parentElement, cuForm = $('#cuForm');
    const coDlg = $('#coTitle').parentElement, coForm = $('#coForm');
    const rsDlg = $('#rsTitle').parentElement;
    function recvView() {
      const { total, list } = receivables();
      $('#recvTotal').textContent = money(total);
      $('#receivables').innerHTML = list.map(c => `<tr><td><b>${esc(c.name)}</b><small>${esc(c.id)} · ${esc(c.type)}</small></td><td>${esc(c.contact || '—')}</td><td>${esc(c.priceLevel)}</td><td>${money(c.creditLimit)}</td><td><span class="badge ${c.balance === 0 ? 'good' : 'low'}">${money(c.balance)}</span></td><td><button data-collect="${esc(c.id)}">收款</button> <button data-state="${esc(c.id)}">对账</button></td></tr>`).join('') || '<tr><td colspan="6">暂无应收</td></tr>';
    }
    function directoryView() {
      $('#ledger').innerHTML = list().map(c => `<tr><td><b>${esc(c.name)}</b><small>${esc(c.id)} · ${esc(c.type)}</small></td><td>${esc(c.contact || '—')}</td><td>${esc(c.phone || '—')}</td><td>${esc(c.priceLevel)}</td><td>${money(c.creditLimit)}</td><td><span class="badge ${c.balance === 0 ? 'good' : c.balance > c.creditLimit && c.creditLimit > 0 ? 'out' : 'low'}">${money(c.balance)}</span></td><td><button data-edit="${esc(c.id)}">编辑</button></td></tr>`).join('') || '<tr><td colspan="7">暂无客户</td></tr>';
    }
    $('#newCU').onclick = () => { delete cuForm.dataset.edit; cuForm.reset(); cuForm.querySelector('[role=alert]').textContent = ''; cuForm.elements.type.value = '装修队'; cuForm.elements.priceLevel.value = '零售'; cuDlg.showModal(); };
    $('#cuCancel').onclick = () => cuDlg.close();
    cuForm.onsubmit = e => {
      e.preventDefault();
      const f = cuForm.elements;
      const patch = { name: f.name.value, type: f.type.value, priceLevel: f.priceLevel.value, contact: f.contact.value, phone: f.phone.value, address: f.address.value, note: f.note.value, creditLimit: Math.round((f.creditLimit.valueAsNumber || 0) * 100), balance: Math.round((f.balance.valueAsNumber || 0) * 100) };
      const r = cuForm.dataset.edit ? update(cuForm.dataset.edit, patch) : add(patch);
      if (!r.ok) { cuForm.querySelector('[role=alert]').textContent = r.reason || r.errors.join('；'); return; }
      delete cuForm.dataset.edit; cuDlg.close(); recvView(); directoryView();
    };
    $('#ledger').onclick = e => {
      const id = e.target.dataset.edit; if (!id) return;
      const c = getById(id); if (!c) return;
      cuForm.dataset.edit = id;
      cuForm.reset();
      cuForm.elements.name.value = c.name; cuForm.elements.type.value = c.type; cuForm.elements.priceLevel.value = c.priceLevel;
      for (const k of ['contact', 'phone', 'address', 'note']) cuForm.elements[k].value = c[k];
      cuForm.elements.creditLimit.value = (c.creditLimit / 100).toFixed(2); cuForm.elements.balance.value = (c.balance / 100).toFixed(2);
      cuForm.querySelector('[role=alert]').textContent = '';
      cuDlg.showModal();
    };
    $('#receivables').onclick = e => {
      const id = e.target.dataset.collect; if (id) {
        const c = getById(id); if (!c) return;
        $('#coCustomer').textContent = `${c.name} · 当前应收 ${money(c.balance)}`;
        coForm.reset(); coForm.elements.amount.max = (c.balance / 100).toFixed(2); coForm.querySelector('[role=alert]').textContent = '';
        coForm.dataset.customer = id;
        coDlg.showModal();
        return;
      }
      const sid = e.target.dataset.state; if (!sid) return;
      const s = statement(sid); if (!s) return;
      $('#rsBody').innerHTML = `<p><b>${esc(s.customer.name)}</b> · ${esc(s.customer.type)} · ${esc(s.customer.priceLevel)} · 应收余额 <b>${money(s.balance)}</b></p><h3>销售订单</h3><div class="scroll"><table>${header(['订单', '日期', '应收', '实收', '赊欠', '状态'])}<tbody>${s.orders.map(o => `<tr><td>${esc(o.id)}</td><td>${esc(o.date)}</td><td>${money(o.total)}</td><td>${money(o.paid)}</td><td>${money(o.debt)}</td><td>${esc(o.status)}</td></tr>`).join('') || '<tr><td colspan="6">暂无订单</td></tr>'}</tbody></table></div><h3>收款记录</h3><div class="scroll"><table>${header(['编号', '日期', '金额', '方式', '操作员'])}<tbody>${s.payments.map(p => `<tr><td>${esc(p.id)}</td><td>${esc(p.date)}</td><td>${money(p.amount)}</td><td>${esc(p.method)}</td><td>${esc(p.operator)}</td></tr>`).join('') || '<tr><td colspan="5">暂无收款</td></tr>'}</tbody></table></div>`;
      rsDlg.showModal();
    };
    $('#coCancel').onclick = () => coDlg.close();
    coForm.onsubmit = e => {
      e.preventDefault();
      const amount = Math.round((coForm.elements.amount.valueAsNumber || 0) * 100);
      const r = collect(coForm.dataset.customer, amount, coForm.elements.method.value);
      if (!r.ok) { coForm.querySelector('[role=alert]').textContent = r.reason; return; }
      coDlg.close(); recvView(); directoryView();
    };
    $('#rsClose').onclick = () => rsDlg.close();
    recvView(); directoryView();
  }
  globalThis.HSCustomers = { list, getById, add, update, collect, receivables, statement, debtAllowed, recordDebt, applyRefund, render };
})();
