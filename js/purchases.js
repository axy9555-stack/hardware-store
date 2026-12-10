(() => {
  'use strict';
  const DAY = '2026-12-09';
  const fail = reason => ({ ok: false, reason });
  const cents = n => Number.isSafeInteger(n) && n >= 0;
  const fractional = p => ['米', '公斤'].includes(p.measure);
  const validQty = (p, n) => Number.isFinite(n) && n > 0 && (fractional(p) || Number.isSafeInteger(n));
  const seq = (rows, prefix) => rows.reduce((n, r) => Math.max(n, Number(r.id.slice(prefix.length))), 0);
  const code = (prefix, n) => prefix + String(n).padStart(3, '0');
  const suppliers = () => HSStore.state.suppliers.slice();
  const getSupplier = id => suppliers().find(s => s.id === id);
  const list = () => HSStore.state.purchases.slice();
  const getById = id => list().find(p => p.id === id);
  // 十进制小数加减，避免 0.1 + 0.2 留下尾差。
  function places(n) { const [v, e] = String(n).split('e'); return Math.max(0, (v.split('.')[1] || '').length - Number(e || 0)); }
  function addQty(a, b) {
    const scale = 10 ** Math.max(places(a), places(b));
    const x = Math.round(a * scale), y = Math.round(b * scale);
    return [x, y, x + y].every(Number.isSafeInteger) ? (x + y) / scale : NaN;
  }
  // 进价 × 数量按十进制表示计算半分进位，结果是整数分。
  function lineAmount(price, qty) {
    const [v, e] = String(qty).split('e'), power = Number(e || 0) - (v.split('.')[1] || '').length;
    const raw = BigInt(price) * BigInt(v.replace('.', ''));
    if (power >= 0) return Number(raw * 10n ** BigInt(power));
    const d = 10n ** BigInt(-power);
    return Number((raw + d / 2n) / d);
  }
  function quant(items, needCost = true) {
    if (!Array.isArray(items) || !items.length) return fail('请至少选择一件商品');
    const lines = new Map();
    for (const row of items) {
      const p = HSCatalog.getById(row?.id);
      if (!p) return fail(`商品不存在：${row?.id ?? ''}`);
      if (!validQty(p, row.qty)) return fail(`${p.name}：数量须为${fractional(p) ? '正数' : '正整数'}`);
      // 退货按原采购单行进价结算，调用方不必（也不应）再传 costPrice
      const cost = needCost ? Number(row.costPrice) : 0;
      if (needCost && !cents(cost)) return fail(`${p.name}：进价须为非负整数分`);
      const qty = addQty(lines.get(p.id)?.qty ?? 0, row.qty);
      if (!Number.isFinite(qty)) return fail(`${p.name}：数量超出可记录范围`);
      lines.set(p.id, { qty, costPrice: cost });
    }
    return { ok: true, lines };
  }
  // 采购的库存草稿。type 直接是流水的 type：采购入库 / 采购退货。
  function movement(reason, lines, isReturn) {
    const state = HSStore.state, balances = new Map(), moves = [];
    let serial = seq(state.stockMoves, 'SM');
    const operator = state.staff.find(s => s.id === state.currentUser)?.name || state.currentUser;
    for (const [productId, { qty }] of lines) {
      const p = HSCatalog.getById(productId), before = p.stock;
      if (isReturn && qty > before) return fail(`${p.name}（${p.id}）库存不足，无法退货`);
      const after = addQty(before, isReturn ? -qty : qty);
      if (!Number.isFinite(after) || after === before) return fail(`${p.name}：库存变动超出可记录范围`);
      balances.set(productId, after);
      moves.push({ id: code('SM', ++serial), productId, type: isReturn ? '采购退货' : '采购入库', qty, before, after, reason, date: DAY, operator });
    }
    return { ok: true, products: state.products.map(p => balances.has(p.id) ? { ...p, stock: balances.get(p.id) } : p), stockMoves: state.stockMoves.concat(moves) };
  }
  function create(input) {
    if(typeof HSRoles!=='undefined'){const perm=HSRoles.require('purchases.create');if(!perm.ok)return perm;}
    const state = HSStore.state;
    const supplier = getSupplier(String(input?.supplierId ?? '').trim());
    if (!supplier) return fail('请选择有效供应商');
    const q = quant(input?.items);
    if (!q.ok) return q;
    const id = code('PO', seq(state.purchases, 'PO') + 1);
    const draft = movement(id, q.lines, false);
    if (!draft.ok) return draft;
    const rows = Array.from(q.lines, ([id, { qty, costPrice }]) => {
      const p = HSCatalog.getById(id);
      return { id, name: p.name, spec: p.spec, unit: p.unit, qty, costPrice, amount: lineAmount(costPrice, qty), returnedQty: 0 };
    });
    const total = rows.reduce((s, r) => s + r.amount, 0);
    if (!Number.isSafeInteger(total)) return fail('订单金额超出可记录范围');
    const paid = input.paid ?? 0;
    if (!cents(paid) || paid > total) return fail('付款须为非负整数分，且不能超过应付');
    const payable = total - paid;
    const po = { id, supplierId: supplier.id, date: DAY, items: rows, total, paid, payable, status: '已入库', note: String(input?.note ?? '').trim() };
    const nextSuppliers = state.suppliers.map(s => s.id === supplier.id ? { ...s, balance: s.balance + payable } : s);
    HSStore.save({ ...state, products: draft.products, stockMoves: draft.stockMoves, purchases: state.purchases.concat(po), suppliers: nextSuppliers });
    if(typeof HSAudit!=='undefined')HSAudit.log('采购入库',`${id} · ${supplier.name} · 应付 ${total} 分`);
    return { ok: true, order: po };
  }
  function returnItems(poId, items) {
    const old = getById(poId);
    if (!old) return fail('采购单不存在');
    const q = quant(items, false);
    if (!q.ok) return q;
    const rows = old.items.map(r => ({ ...r }));
    let refund = 0;
    for (const [id, { qty }] of q.lines) {
      const r = rows.find(l => l.id === id);
      if (!r) return fail(`原采购单没有商品 ${id}`);
      const returned = addQty(r.returnedQty, qty);
      if (!Number.isFinite(returned) || returned > r.qty) return fail(`${r.name}：超过剩余可退数量`);
      r.returnedQty = returned;
      refund += lineAmount(r.costPrice, qty);
    }
    const draft = movement(poId, q.lines, true);
    if (!draft.ok) return draft;
    const supplier = getSupplier(old.supplierId);
    if (!supplier) return fail('供应商不存在');
    const state = HSStore.state;
    const po = { ...old, items: rows, status: rows.every(r => r.qty === r.returnedQty) ? '已退货' : '部分退货' };
    const nextSuppliers = state.suppliers.map(s => s.id === supplier.id ? { ...s, balance: s.balance - refund } : s);
    HSStore.save({ ...state, products: draft.products, stockMoves: draft.stockMoves, purchases: state.purchases.map(p => p.id === poId ? po : p), suppliers: nextSuppliers });
    if(typeof HSAudit!=='undefined')HSAudit.log('采购退货',`${poId} · 退款 ${refund} 分`);
    return { ok: true, order: po, refund };
  }
  function paySupplier(supplierId, amount) {
    if(typeof HSRoles!=='undefined'){const perm=HSRoles.require('purchases.pay');if(!perm.ok)return perm;}
    const supplier = getSupplier(String(supplierId ?? '').trim());
    if (!supplier) return fail('供应商不存在');
    if (!cents(amount) || amount === 0) return fail('付款金额须为正整数分');
    if (amount > supplier.balance) return fail('付款金额超过应付余额');
    const state = HSStore.state;
    const operator = state.staff.find(s => s.id === state.currentUser)?.name || state.currentUser;
    const next = (state.supplierPayments || []).reduce((n, r) => Math.max(n, Number(r.id.slice(3))), 0) + 1;
    const payment = { id: code('PAY', next), supplierId: supplier.id, amount, balance: supplier.balance - amount, date: DAY, operator, note: '' };
    const payments = (state.supplierPayments || []).concat(payment);
    const nextSuppliers = state.suppliers.map(s => s.id === supplier.id ? { ...s, balance: s.balance - amount } : s);
    HSStore.save({ ...state, suppliers: nextSuppliers, supplierPayments: payments });
    if(typeof HSAudit!=='undefined')HSAudit.log('供应商付款',`${supplier.id} ${supplier.name} · 付款 ${amount} 分`);
    return { ok: true, payment };
  }
  function payables() {
    const rows = suppliers().filter(s => s.balance > 0);
    return { total: rows.reduce((s, r) => s + r.balance, 0), list: rows };
  }
  function addSupplier(input) {
    const state = HSStore.state;
    const id = String(input.id ?? '').trim() || code('SP', seq(suppliers(), 'SP') + 1);
    if (suppliers().some(s => s.id === id)) return fail('供应商编号已存在');
    const s = { id, name: String(input.name ?? '').trim(), contact: String(input.contact ?? '').trim(), phone: String(input.phone ?? '').trim(), address: String(input.address ?? '').trim(), categories: String(input.categories ?? '').trim(), balance: cents(input.balance) ? input.balance : 0, note: String(input.note ?? '').trim() };
    if (!s.name) return fail('请填写供应商名称');
    HSStore.save({ ...state, suppliers: state.suppliers.concat(s) });
    return { ok: true, supplier: s };
  }
  function render(el) {
    const { esc, money } = HSView, $ = q => el.querySelector(q);
    const opts = HSCatalog.list().map(p => `<option value="${esc(p.id)}">${esc(`${p.id} · ${p.name} ${p.spec}`)}</option>`).join('');
    const supOpts = suppliers().map(s => `<option value="${esc(s.id)}">${esc(`${s.id} · ${s.name}`)}</option>`).join('');
    const header = labels => `<thead><tr>${labels.map(l => `<th>${l}</th>`).join('')}</tr></thead>`;
    el.innerHTML = `<div class="eyebrow">门店工作台 / 采购</div><div class="title"><div><h1>采购进货</h1><p>登记采购单、按原进价退货，并向供应商付款。付清即从应付表移除。</p></div><button class="primary" id="newPO">＋ 新建采购单</button></div>
      <section><div class="section-head"><h2>应付汇总</h2><small>正余额为门店应付，付清即从表中移除。</small></div><div class="cards compact"><article><div class="card-label">应付合计</div><strong id="payableTotal">—</strong><small>元，正余额合计</small></article></div><div class="scroll"><table>${header(['供应商 / 联系人', '供货品类', '应付余额', '操作'])}<tbody id="appendix"></tbody></table></div></section>
      <section><div class="section-head"><h2>采购单</h2><small>查看历史进货并按原进价退货。</small></div><div class="scroll"><table>${header(['采购单 / 日期', '供应商', '应付', '已付', '未付', '状态', '操作'])}<tbody id="history"></tbody></table></div></section>
      <dialog aria-labelledby="poTitle"><h2 id="poTitle">新建采购单</h2><form id="poForm"><label>供应商 <select name="supplier" required>${supOpts}</select></label><div class="toolbar"><label>商品 <select id="poItem">${opts}</select></label><label>数量 <input id="poQty" type="number" min="0" required></label><label>进价（元） <input id="poPrice" type="number" min="0" step="0.01" required></label><button type="button" id="poAdd">加入采购单</button></div><div class="scroll"><table>${header(['商品 / 规格', '数量', '进价', '金额', '操作'])}<tbody id="poLines"></tbody></table></div><label>备注 <input name="note"></label><p id="poSummary"></p><p role="alert"></p><div class="actions"><button type="button" id="poCancel">取消</button><button class="primary">确认入库</button></div></form></dialog>
      <dialog aria-labelledby="prTitle"><h2 id="prTitle">登记付款</h2><form id="prForm"><p id="prSupplier"></p><label>付款金额（元） <input name="amount" type="number" min="0" step="0.01" required></label><p role="alert"></p><div class="actions"><button type="button" id="prCancel">取消</button><button class="primary">确认付款</button></div></form></dialog>
      <dialog aria-labelledby="rtTitle"><h2 id="rtTitle">采购退货</h2><form id="rtForm"><p id="rtOrder"></p><div id="rtLines"></div><p role="alert"></p><div class="actions"><button type="button" id="rtCancel">取消</button><button class="primary">确认退货</button></div></form></dialog>`;
    const poDlg = $('#poTitle').parentElement, poForm = $('#poForm'), poLines = new Map();
    const prDlg = $('#prTitle').parentElement, prForm = $('#prForm');
    const rtDlg = $('#rtTitle').parentElement, rtForm = $('#rtForm');
    function payablesView() {
      const { total, list } = payables();
      $('#payableTotal').textContent = money(total);
      $('#appendix').innerHTML = list.map(s => `<tr><td><b>${esc(s.name)}</b><small>${esc(s.id)} · ${esc(s.contact || '—')}</small></td><td>${esc(s.categories || '—')}</td><td><span class="badge ${s.balance === 0 ? 'good' : 'low'}">${money(s.balance)}</span></td><td><button data-pay="${esc(s.id)}">付款</button></td></tr>`).join('') || '<tr><td colspan="4">暂无应付</td></tr>';
    }
    function historyView() {
      $('#history').innerHTML = list().slice().reverse().map(o => `<tr><td>${esc(o.id)}<small>${esc(o.date)}</small></td><td>${esc(getSupplier(o.supplierId)?.name || o.supplierId)}</td><td>${money(o.total)}</td><td>${money(o.paid)}</td><td><span class="badge ${o.payable === 0 ? 'good' : 'low'}">${money(o.payable)}</span></td><td>${esc(o.status)}</td><td><button data-return="${esc(o.id)}">退货</button></td></tr>`).join('') || '<tr><td colspan="7">暂无采购单</td></tr>';
    }
    function poRecalc() {
      let total = 0;
      $('#poLines').innerHTML = Array.from(poLines, ([id, line]) => {
        const p = HSCatalog.getById(id);
        const amount = lineAmount(line.costPrice, line.qty);
        total += amount;
        return `<tr><td>${esc(p.name)}<small>${esc(p.spec)}</small></td><td>${line.qty} ${esc(p.unit)}</td><td>${money(line.costPrice)}</td><td>${money(amount)}</td><td><button data-remove="${esc(id)}">移除</button></td></tr>`;
      }).join('') || '<tr><td colspan="5">尚未添加明细</td></tr>';
      $('#poSummary').textContent = `共 ${poLines.size} 行，应付 ${money(total)}`;
    }
    function hintQty() {
      const p = HSCatalog.getById($('#poItem').value);
      $('#poQty').step = fractional(p) ? 'any' : '1';
      if (p) $('#poPrice').value = (p.costPrice / 100).toFixed(2);
    }
    $('#poItem').onchange = hintQty;
    $('#poAdd').onclick = () => {
      const id = $('#poItem').value, qty = $('#poQty').valueAsNumber;
      const costPrice = Math.round((Number($('#poPrice').value) || 0) * 100);
      if (!Number.isFinite(qty) || qty <= 0 || !cents(costPrice)) { poForm.querySelector('[role=alert]').textContent = '请填写正确的数量和进价。'; return; }
      const p = HSCatalog.getById(id);
      if (!validQty(p, qty)) { poForm.querySelector('[role=alert]').textContent = `${p.name}：数量须为${fractional(p) ? '正数' : '正整数'}。`; return; }
      poForm.querySelector('[role=alert]').textContent = '';
      poLines.set(id, { qty, costPrice });
      poRecalc();
    };
    $('#poLines').onclick = e => { if (e.target.dataset.remove) { poLines.delete(e.target.dataset.remove); poRecalc(); } };
    $('#newPO').onclick = () => { poLines.clear(); poForm.reset(); poForm.querySelector('[role=alert]').textContent = ''; hintQty(); poRecalc(); poDlg.showModal(); };
    $('#poCancel').onclick = () => poDlg.close();
    poForm.onsubmit = e => {
      e.preventDefault();
      if (!poLines.size) { poForm.querySelector('[role=alert]').textContent = '请至少加入一件商品。'; return; }
      const items = Array.from(poLines, ([id, line]) => ({ id, qty: line.qty, costPrice: line.costPrice }));
      const r = create({ supplierId: poForm.elements.supplier.value, items, paid: 0 });
      if (!r.ok) { poForm.querySelector('[role=alert]').textContent = r.reason; return; }
      poDlg.close();
      payablesView(); historyView();
    };
    $('#appendix').onclick = e => {
      const id = e.target.dataset.pay; if (!id) return;
      const s = getSupplier(id); if (!s) return;
      $('#prSupplier').textContent = `${s.name} · 当前应付 ${money(s.balance)}`;
      prForm.reset(); prForm.elements.amount.max = (s.balance / 100).toFixed(2); prForm.querySelector('[role=alert]').textContent = '';
      prForm.dataset.supplier = id;
      prDlg.showModal();
    };
    $('#prCancel').onclick = () => prDlg.close();
    prForm.onsubmit = e => {
      e.preventDefault();
      const amount = Math.round((prForm.elements.amount.valueAsNumber || 0) * 100);
      const r = paySupplier(prForm.dataset.supplier, amount);
      if (!r.ok) { prForm.querySelector('[role=alert]').textContent = r.reason; return; }
      prDlg.close();
      payablesView(); historyView();
    };
    $('#history').onclick = e => {
      const id = e.target.dataset.return; if (!id) return;
      const po = getById(id); if (!po) return;
      $('#rtOrder').textContent = `${po.id} · ${getSupplier(po.supplierId)?.name || po.supplierId} · 进价共 ${money(po.total)}`;
      $('#rtLines').innerHTML = po.items.map(r => {
        const left = addQty(r.qty, -r.returnedQty);
        const p = HSCatalog.getById(r.id);
        return left ? `<div class="section-head"><b>${esc(r.name)} · ${esc(r.spec)}</b><p>${money(r.costPrice)} × ${r.qty} ${esc(r.unit)} = ${money(r.amount)}</p><small>已退 ${r.returnedQty}，可退 ${left}</small><label>本次退货 <input type="number" min="0" max="${left}" step="${fractional(p) ? 'any' : '1'}" data-id="${esc(r.id)}" placeholder="0"></label></div>` : '';
      }).join('');
      rtForm.querySelector('[role=alert]').textContent = '';
      rtForm.dataset.id = id;
      rtDlg.showModal();
    };
    $('#rtCancel').onclick = () => rtDlg.close();
    rtForm.onsubmit = e => {
      e.preventDefault();
      const items = Array.from(rtDlg.querySelectorAll('[data-id]')).filter(i => i.valueAsNumber > 0)
        .map(i => ({ id: i.dataset.id, qty: i.valueAsNumber, costPrice: getById(rtForm.dataset.id).items.find(r => r.id === i.dataset.id).costPrice }));
      const r = returnItems(rtForm.dataset.id, items);
      if (!r.ok) { rtForm.querySelector('[role=alert]').textContent = r.reason; return; }
      rtDlg.close();
      payablesView(); historyView();
    };
    payablesView(); historyView();
  }
  globalThis.HSPurchases = { suppliers, list, getById, create, returnItems, paySupplier, payables, addSupplier, render };
})();
