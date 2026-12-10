(() => {
  'use strict';
  // 看板是只读模块：所有数字由既有业务数据推导，不写任何状态。
  // 口径：sales = Σ 订单 total；refunds = Σ 订单行 returnedQty × 行单价；netSales = sales − refunds；
  // grossProfit = Σ (行单价 − 商品当前 costPrice) × (qty − returnedQty) − Σ discount；
  // collected = Σ 订单 paid + Σ 客户收款记录；debtAdded = Σ 订单 debt（退货冲账后的当前值）。
  const fail=reason=>({ok:false,reason});
  const orderRefunds=o=>o.items.reduce((s,l)=>s+Math.round(l.price*l.returnedQty),0);
  const orderNet=o=>o.total-orderRefunds(o);
  function soldLines(){
    const rows=new Map();
    for(const o of HSStore.state.orders)for(const l of o.items){
      const r=rows.get(l.id)||{id:l.id,name:l.name,qty:0,amount:0};
      r.qty+=l.qty-l.returnedQty;r.amount+=l.amount-Math.round(l.price*l.returnedQty);
      rows.set(l.id,r);
    }
    return rows;
  }
  function summary(){
    const state=HSStore.state,orders=state.orders;
    const sales=orders.reduce((s,o)=>s+o.total,0),refunds=orders.reduce((s,o)=>s+orderRefunds(o),0);
    const grossProfit=orders.reduce((sum,o)=>sum+o.items.reduce((s,l)=>{
      const cost=HSCatalog.getById(l.id)?.costPrice??0;
      return s+Math.round((l.price-cost)*(l.qty-l.returnedQty));
    },0)-o.discount,0);
    const collected=orders.reduce((s,o)=>s+o.paid,0)+(state.customerPayments||[]).reduce((s,p)=>s+p.amount,0);
    return {
      orders:orders.length,sales,refunds,netSales:sales-refunds,grossProfit,collected,
      debtAdded:orders.reduce((s,o)=>s+o.debt,0),
      receivables:HSCustomers.receivables().total,
      payables:HSPurchases.payables().total,
      stockValue:state.products.reduce((s,p)=>s+Math.round(p.costPrice*p.stock),0),
      lowStockCount:HSCatalog.lowStock().length,
      servicesIncome:state.services.reduce((s,x)=>s+x.paid,0)
    };
  }
  function topProducts(n=5){
    return Array.from(soldLines().values(),r=>({...r,amount:r.amount})).sort((a,b)=>b.amount-a.amount).slice(0,Math.max(0,n));
  }
  // 按分类汇总净销售额：订单优惠按行净额比例分摊（整数分，末行轧差），保证合计与 netSales 对齐。
  function categorySales(){
    const cats=Object.fromEntries(HSStore.state.categories.map(c=>[c.name,0]));
    const catName=id=>HSStore.state.categories.find(cat=>cat.id===HSCatalog.getById(id)?.categoryId)?.name;
    for(const o of HSStore.state.orders){
      const nets=o.items.map(l=>l.amount-Math.round(l.price*l.returnedQty)),totalNet=nets.reduce((a,b)=>a+b,0);
      let used=0;
      o.items.forEach((l,i)=>{
        let net=nets[i];
        if(o.discount && totalNet>0){const alloc=i===o.items.length-1?o.discount-used:Math.round(o.discount*net/totalNet);used+=alloc;net-=alloc;}
        const name=catName(l.id);if(name)cats[name]+=net;
      });
    }
    return cats;
  }
  function dailySales(){
    const days=new Map();
    for(const o of HSStore.state.orders){
      const d=days.get(o.date)||{date:o.date,sales:0,orders:0};
      d.sales+=orderNet(o);d.orders++;
      days.set(o.date,d);
    }
    return Array.from(days.values()).sort((a,b)=>a.date.localeCompare(b.date));
  }

  function render(el){
    const {esc,money}=HSView,$=q=>el.querySelector(q);
    const s=summary();
    const cards=[['净销售额',money(s.netSales),`销售额 ${money(s.sales)}`],['毛利',money(s.grossProfit),'按当前进价估算'],['实收',money(s.collected),'订单实收加客户回款'],['新增赊欠',money(s.debtAdded),'退货冲账后口径'],['应收合计',money(s.receivables),'客户欠款'],['应付合计',money(s.payables),'供应商欠款'],['库存总值',money(s.stockValue),'按商品进价核算'],['加工收入',money(s.servicesIncome),'加工费已收合计']];
    const bar=(v,max)=>`<meter min="0" max="${max||1}" value="${v}" aria-label="占比"></meter>`;
    const top=topProducts(5),cats=Object.entries(categorySales()).sort((a,b)=>b[1]-a[1]),days=dailySales();
    el.innerHTML=`<div class="eyebrow">门店工作台 / 看板</div><div class="title"><div><h1>数据看板</h1><p>销售、毛利、往来欠款与库存概览，全部由业务单据实时推导，只读不改动数据。</p></div></div>
      <div class="cards">${cards.map(([name,value,note],i)=>`<article ${name==='新增赊欠'?'class="warn-card"':''}><div class="card-label">${name}<span>0${i+1}</span></div><strong>${value}</strong><small>${note}</small></article>`).join('')}</div>
      <div class="panels"><section><div class="section-head"><div class="eyebrow">销量排行</div><h2>热销商品（按净销售额）</h2></div><div class="dist">${top.map((r,i)=>`<div><span>${esc(r.name)}<small>净销 ${r.qty} 件</small></span>${bar(r.amount,top[0]?.amount||1)}<b>${money(r.amount)}</b></div>`).join('')||'<p class="footnote">暂无数据</p>'}</div></section>
      <section><div class="section-head"><div class="eyebrow">商品结构</div><h2>分类净销售额</h2></div><div class="dist">${cats.map(([name,v])=>`<div><span>${esc(name)}</span>${bar(v,cats[0]?.[1]||1)}<b>${money(v)}</b></div>`).join('')||'<p class="footnote">暂无数据</p>'}</div></section></div>
      <section><div class="section-head"><div class="eyebrow">趋势</div><h2>每日销售</h2></div><div class="dist">${days.map(d=>`<div><span>${esc(d.date)}<small>${d.orders} 单</small></span>${bar(d.sales,Math.max(...days.map(x=>x.sales))||1)}<b>${money(d.sales)}</b></div>`).join('')||'<p class="footnote">暂无数据</p>'}</div><div class="footnote">当日销售额 = Σ 订单 total − 当日退货退款；低库存商品 ${s.lowStockCount} 项。</div></section>
      <section id="staffPanel"></section>`;
    HSStaff.render($('#staffPanel'));
  }
  globalThis.HSDashboard={summary,topProducts,categorySales,dailySales,render,orderRefunds,orderNet};
})();
