(() => {
  'use strict';
  function summary() {
    const products=HSCatalog.list(),cats=HSStore.state.categories,lowStock=HSCatalog.lowStock();
    const today=HSSales.todaySummary();
    return {todaySales:today.sales,todayOrders:today.orders,productsTotal:products.length,categoriesTotal:cats.length,stockValue:products.reduce((s,p)=>s+Math.round(p.costPrice*p.stock),0),lowStockCount:lowStock.length,lowStock,byCategory:Object.fromEntries(cats.map(c=>[c.name,products.filter(p=>p.categoryId===c.id).length]))};
  }
  function render(el) {
    const s=summary(),{esc,money}=HSView;
    const cards=[['商品总数',s.productsTotal,'个在册商品'],['库存总值',money(s.stockValue),'按商品进价核算'],['低库存商品数',s.lowStockCount,'项低于安全库存'],['分类数',s.categoriesTotal,'个商品分类'],['今日销售额',money(s.todaySales),'按订单应收合计'],['今日单数',s.todayOrders,'笔销售订单']];
    el.innerHTML=`<div class="eyebrow">门店工作台 / 首页</div><div class="title"><div><h1>门店概览</h1><p>查看在册商品、库存价值与当前补货需求。</p></div><a class="primary" href="#catalog">查看商品目录 →</a></div><div class="cards">${cards.map(([name,value,note],i)=>`<article ${i===2?'class="warn-card"':''}><div class="card-label">${name}<span>0${i+1}</span></div><strong>${value}</strong><small>${note}</small></article>`).join('')}</div><div class="panels"><section><div class="section-head"><div class="eyebrow">补货提醒</div><h2>低库存预警清单</h2></div><div class="scroll"><table><thead><tr>${['商品名','规格','库存','安全库存','货位'].map(x=>`<th>${x}</th>`).join('')}</tr></thead><tbody>${s.lowStock.map(p=>`<tr><td><b>${esc(p.name)}</b><small>${esc(p.id)}</small></td><td>${esc(p.spec)}</td><td><span class="badge ${p.stock===0?'out':'low'}">${esc(p.stock)} ${esc(p.unit)}</span></td><td>${esc(p.safetyStock)} ${esc(p.unit)}</td><td>${esc(p.location)}</td></tr>`).join('') || '<tr><td colspan="5">暂无低库存商品</td></tr>'}</tbody></table></div><div class="footnote">预警条件：当前库存低于商品安全库存。</div></section><section><div class="section-head"><div class="eyebrow">商品结构</div><h2>分类分布</h2></div><div class="dist">${Object.entries(s.byCategory).map(([name,n])=>`<div><span>${esc(name)}</span><meter min="0" max="${s.productsTotal||1}" value="${n}" aria-label="${esc(name)}占比"></meter><b>${n}</b></div>`).join('')}</div></section></div>`;
  }
  globalThis.HSHome={summary,render};
  if(typeof document!=='undefined') {
    function route(){const page=['#catalog','#stock','#sales','#purchases','#customers','#quotes','#services','#dashboard','#system'].includes(location.hash)?location.hash.slice(1):'home',app=document.querySelector('#app');document.querySelectorAll('nav a').forEach(a=>{if(a.hash==='#'+page)a.setAttribute('aria-current','page');else a.removeAttribute('aria-current');});try{({home:render,catalog:HSCatalog.render,stock:HSStock.render,sales:HSSales.render,purchases:HSPurchases.render,customers:HSCustomers.render,quotes:HSQuotes.render,services:HSServices.render,dashboard:HSDashboard.render,system:HSRoles.render})[page](app);}catch(err){app.textContent='无法读取门店数据，请检查浏览器是否允许本地存储。';console.error(err);}}
    if(matchMedia('(max-width: 700px)').matches)document.querySelector('nav details').open=false;
    addEventListener('hashchange',route);route();
  }
})();
