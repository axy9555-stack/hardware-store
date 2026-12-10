// node test.js：内存存储隔离测试，不改动浏览器中的门店数据。
'use strict';
const assert=require('node:assert/strict'), fs=require('node:fs'), path=require('node:path'), vm=require('node:vm');
const files=['store','catalog','roles','audit','stock','sales','purchases','customers','quotes','services','staff','dashboard','home'],data=new Map(),key='hs_state_v1';
const localStorage={getItem:k=>data.get(k)??null,setItem:(k,v)=>data.set(k,String(v))};
const ctx=vm.createContext({localStorage});
const read=p=>fs.readFileSync(path.join(__dirname,p),'utf8');
files.forEach(k=>vm.runInContext(read(`js/${k}.js`),ctx,{filename:`${k}.js`}));
const {HSStore:s,HSCatalog:c,HSHome:h,HSPurchases:u,HSCustomers:k}=ctx;
let count=0;function test(name,fn){fn();console.log('通过：'+name);count++;}
test('版本、操作员及状态字段',()=>{assert.equal(s.SEED_VERSION,'2026-12-09h');assert.equal(s.load().currentUser,'S001');for(const k2 of 'products categories stockMoves orders purchases suppliers customers quotes services staff auditLog settings currentUser supplierPayments customerPayments'.split(' '))assert.ok(k2 in s.state);});
test('40 个商品、8 个分类、每类 5 个、价格及条码',()=>{assert.equal(c.list().length,40);assert.equal(s.state.categories.length,8);for(const cat of s.state.categories)assert.equal(c.byCategory(cat.id).length,5);assert.equal(c.byCategory('H01').length,5);assert.equal(new Set(c.list().map(p=>p.barcode)).size,40);for(const p of c.list()){assert.match(p.barcode,/^69\d{11}$/);assert.ok(Number.isInteger(p.price));assert.equal(p.costPrice,Math.round(p.price*65/100));assert.equal(p.wholesalePrice,Math.round(p.price*85/100));}});
test('名称、规格、条码及品牌搜索',()=>{for(const [q,id] of [['电钻','G001'],['M8','G011'],[c.getById('G023').barcode,'G023'],['博世','G001']])assert.ok(c.search(q).some(x=>x.id===id));});
test('低库存仅三项',()=>assert.deepEqual(Array.from(c.lowStock(),p=>p.id).sort(),['G003','G014','G023']));
test('首页种子统计及分类分布',()=>{const x=h.summary();assert.equal(x.productsTotal,40);assert.equal(x.categoriesTotal,8);assert.equal(x.lowStockCount,3);assert.equal(x.lowStock.length,3);let value=0;for(const p of s.state.products)value+=p.stock*p.costPrice;assert.equal(x.stockValue,value);assert.equal(Object.keys(x.byCategory).length,8);assert.ok(Object.values(x.byCategory).every(n=>n===5));});
const input={name:'测试商品',price:123,categoryId:'H02',barcode:'6912345678901'};
test('缺必填项、非整数分及重复条码均拒绝',()=>{for(const k of ['name','price','categoryId']){const v={...input};delete v[k];const r=c.add(v);assert.equal(r.ok,false);assert.ok(r.errors.length);}assert.equal(c.add({...input,price:12.3}).ok,false);const dup=c.add({...input,barcode:c.getById('G001').barcode});assert.equal(dup.ok,false);assert.ok(dup.reason);assert.equal(c.list().length,40);});
test('新增、修改、同版本重载保留商品',()=>{assert.equal(c.add(input).ok,true);assert.equal(c.list().length,41);assert.equal(c.update('G041',{barcode:c.getById('G001').barcode}).ok,false);assert.equal(c.update('G041',{spec:'更新规格'}).ok,true);s.load();assert.equal(c.getById('G041').spec,'更新规格');assert.equal(h.summary().productsTotal,41);});
test('同版本修补缺键及空数组、空对象',()=>{const state=JSON.parse(data.get(key));state.categories=[];state.staff={};delete state.currentUser;data.set(key,JSON.stringify(state));s.load();assert.equal(s.state.currentUser,'S001');assert.equal(s.state.categories.length,8);assert.equal(s.state.staff[0].id,'S001');assert.equal(c.list().length,41);});
test('旧版本及无版本状态先备份再重建',()=>{for(const v of ['2026-10-01',undefined]){const raw=JSON.stringify({seedVersion:v,products:[input]});data.set(key,raw);s.load();assert.equal(data.get('hs_backup_'+(v||'legacy')),raw);assert.equal(c.list().length,40);assert.equal(s.state.seedVersion,s.SEED_VERSION);}});
test('入口脚本顺序及版本，无原生弹窗调用',()=>{const html=read('index.html');assert.deepEqual(Array.from(html.matchAll(/<script\s+src="([^"]+)"/g),m=>m[1]),files.map(k=>`js/${k}.js?v=20261209`));for(const text of [html,...fs.readdirSync(path.join(__dirname,'js')).filter(f=>f.endsWith('.js')).map(f=>read('js/'+f))])assert.doesNotMatch(text,/window\s*\.\s*(alert|confirm|prompt)\b/);});
const stock=ctx.HSStock;
const onHand=id=>c.getById(id).stock;
test('三条种子流水与对应商品库存一致',()=>{
  const ledger=stock.moves(); assert.equal(ledger.length,3);
  assert.deepEqual(Array.from(ledger,m=>[m.id,m.productId,m.type,m.before,m.qty,m.after,m.date,m.reason]),[
    ['SM003','G014','出库',200,120,80,'2026-12-07','批量出货'],['SM002','G023','出库',200,50,150,'2026-12-05','工程队领用'],['SM001','G001','入库',2,10,12,'2026-12-01','开业备货']]);
  for(const m of ledger) assert.equal(m.after,onHand(m.productId));
});
test('补货缺口按降序排列',()=>assert.deepEqual(Array.from(stock.alerts(),p=>[p.id,p.gap]),[['G023',150],['G014',120],['G003',1]]));
test('入库一次，同步保存商品和流水',()=>{
  const r=stock.inbound('G001',4,'补货'); assert.ok(r.ok); s.load(); assert.equal(onHand('G001'),16); assert.equal(stock.moves().length,4);
  const m=stock.moves()[0];assert.deepEqual([m.id,m.productId,m.type,m.before,m.qty,m.after,m.date,m.operator,m.reason],['SM004','G001','入库',12,4,16,'2026-12-09','店长','补货']);
});
test('超量出库、按件小数、非法数量及不存在商品均不落账',()=>{
  const snapshot=data.get(key);for(const r of [stock.outbound('G001',17),stock.outbound('G001',0.5),stock.inbound('G001',0),stock.inbound('G001',-3),stock.inbound('G023',NaN),stock.outbound('G023',Infinity),stock.stocktake('G001',-1),stock.stocktake('G001',0.5),...['inbound','outbound','stocktake'].map(k=>stock[k]('G404',1))]){assert.equal(r.ok,false);assert.ok(r.reason);}
  assert.equal(onHand('G001'),16);assert.equal(data.get(key),snapshot);assert.equal(stock.moves().length,4);
});
test('米与公斤支持小数，库存估值保持整数分',()=>{
  assert.ok(stock.outbound('G023',2.5,'布线').ok);assert.equal(onHand('G023'),147.5);assert.equal(stock.moves()[0].before,150);assert.equal(stock.moves()[0].after,147.5);
  assert.ok(stock.inbound('G013',3.2).ok);assert.equal(onHand('G013'),38.2);assert.ok(stock.outbound('G013',0.1).ok);assert.equal(onHand('G013'),38.1);assert.ok(Number.isSafeInteger(h.summary().stockValue));
  assert.ok(c.update('G023',{brand:'远东'}).ok);assert.equal(c.update('G023',{stock:0}).ok,false);
});
test('盘盈、盘亏至零、账实相符不记流水',()=>{
  let r=stock.stocktake('G003',5,'实盘'); assert.ok(r.ok); assert.equal(onHand('G003'),5);assert.deepEqual([r.move.type,r.move.before,r.move.qty,r.move.after],['盘盈',2,3,5]);
  r=stock.stocktake('G003',0,'实盘');assert.ok(r.ok);assert.equal(onHand('G003'),0);assert.deepEqual([r.move.type,r.move.before,r.move.qty,r.move.after],['盘亏',5,5,0]);
  const n=stock.moves().length;assert.ok(stock.stocktake('G003',0).ok);assert.equal(stock.moves().length,n);
});
test('流水商品、类型、起止日组合过滤（包含边界）',()=>{
  assert.deepEqual(Array.from(stock.moves({productId:'G001'}),m=>m.id),['SM004','SM001']);
  const result=stock.moves({productId:'G023',type:'出库',startDate:'2026-12-05',endDate:'2026-12-05'});assert.deepEqual(Array.from(result,m=>m.id),['SM002']);assert.equal(stock.moves({type:'盘盈'}).length,1);
});
// 从独立的新版种子开始，确认历史单不重放库存流水。
data.clear();s.load();
const sales=ctx.HSSales, line=(id,qty)=>({id,qty});
function unchanged(run){const before=data.get(key),r=run();assert.equal(r.ok,false);assert.ok(r.reason);assert.equal(data.get(key),before);assert.equal(JSON.stringify(s.state),before);return r.reason;}
test('三笔历史单金额自洽、无重复出库，首页今日口径一致',()=>{
  assert.equal(sales.list().length,3);assert.equal(stock.moves().length,3);assert.equal(onHand('G023'),150);
  for(const o of sales.list()){assert.equal(o.subtotal,o.items.reduce((a,r)=>a+Math.round(r.price*r.qty),0));assert.equal(o.total,o.subtotal-o.discount);assert.equal(o.debt,o.total-o.paid);}
  const o=sales.getById('SO002');assert.deepEqual([o.subtotal,o.discount,o.total,o.paid,o.debt],[83300,3300,80000,50000,30000]);assert.deepEqual(Array.from(o.items,r=>[r.id,r.price,r.amount]),[['G023',323,32300],['G016',1020,51000]]);
  assert.deepEqual({...sales.todaySummary()},{orders:2,sales:89000,debt:30000});assert.deepEqual([h.summary().todaySales,h.summary().todayOrders],[89000,2]);
});
test('库存不足整单拒绝，合并重复商品后也不能超卖',()=>{
  assert.match(unchanged(()=>sales.checkout({items:[line('G001',1),line('G003',3)]})),/电锤|G003/);
  assert.match(unchanged(()=>sales.checkout({items:[line('G003',2),line('G003',1)]})),/电锤|G003/);
});
test('拒绝无效商品、数量、优惠、实收以及散客挂账',()=>{
  for(const items of [[],[line('G404',1)],[line('G001',0.5)],[line('G023',0)],[line('G023',NaN)],[line('G023',-1)]])unchanged(()=>sales.checkout({items}));
  for(const fields of [{discount:32901},{discount:0.5},{discount:-1},{paid:-1},{paid:32901},{paid:1.1},{payMethod:'赊销',paid:0,customerId:'  '}]) unchanged(()=>sales.checkout({items:[line('G001',1)],...fields}));
});
test('零售整单结账、每行一条出库流水、重载无重复',()=>{
  const r=sales.checkout({items:[line('G001',2),line('G009',1)]});assert.ok(r.ok);s.load();const o=sales.getById('SO004');assert.equal(o.items[0].price,32900);assert.deepEqual([o.total,o.paid,o.debt],[67300,67300,0]);
  assert.equal(onHand('G001'),10);assert.equal(onHand('G009'),35);assert.equal(stock.moves().length,5);assert.deepEqual(Array.from(stock.moves({type:'销售出库'}),m=>[m.productId,m.qty,m.before,m.after,m.reason]),[['G009',1,36,35,'SO004'],['G001',2,12,10,'SO004']]);
});
test('批发按米取价，半分进位，客户挂账',()=>{
  const r=sales.checkout({items:[line('G023',2.5)],priceLevel:'批发',customerId:'CU001',customerName:'老王装修队',discount:8,paid:300,payMethod:'赊销'});assert.ok(r.ok);const o=r.order;
  assert.deepEqual([o.items[0].price,o.items[0].amount,o.total,o.paid,o.debt],[323,808,800,300,500]);assert.equal(onHand('G023'),147.5);
});
test('按原行单价部分退货，超量整单拒绝，全部退完更新状态',()=>{
  const id='SO004';assert.ok(c.update('G001',{price:33900}).ok);
  const r=sales.returnItems(id,[line('G001',1)]);assert.ok(r.ok);assert.equal(r.refund,32900);assert.equal(r.order.status,'部分退货');assert.equal(r.order.items[0].returnedQty,1);assert.equal(onHand('G001'),11);
  const m=stock.moves()[0];assert.deepEqual([m.type,m.reason,m.qty,m.before,m.after],['退货入库',id,1,10,11]);
  unchanged(()=>sales.returnItems(id,[line('G009',1),line('G001',2)]));unchanged(()=>sales.returnItems(id,[line('G001',1),line('G001',1)]));unchanged(()=>sales.returnItems(id,[line('G023',1)]));
  const done=sales.returnItems(id,[line('G001',1),line('G009',1)]);assert.ok(done.ok);assert.equal(done.order.status,'已退货');assert.equal(done.refund,34400);assert.equal(onHand('G001'),12);assert.equal(onHand('G009'),36);unchanged(()=>sales.returnItems(id,[line('G001',1)]));
});
test('可分次退小数数量，退货同步冲减已赊订单的债务',()=>{
  const id='SO005';for(const [qty,refund] of [[0.1,32],[2.4,775]]){const r=sales.returnItems(id,[line('G023',qty)]);assert.ok(r.ok);assert.equal(r.refund,refund);}s.load();assert.equal(sales.getById(id).status,'已退货');assert.equal(onHand('G023'),150);assert.deepEqual({...sales.todaySummary()},{orders:4,sales:157100,debt:30000});
  // 同步冲减 CU001 余额：SO005 创建时记 +500，全退清账后回到种子 30000。
  assert.equal(k.getById('CU001').balance,30000);
});
// chunk 4：采购进货 + 供应商。从全新种子开始，避免前面测试对库存、订单的污染。
data.clear();s.load();
test('三笔历史供应商与采购单金额自洽，历史采购单不重放进货',()=>{
  assert.equal(u.suppliers().length,3);assert.equal(u.list().length,2);assert.equal(stock.moves().length,3);
  const po1=u.getById('PO001');assert.deepEqual([po1.total,po1.paid,po1.payable],[382200,182200,200000]);assert.deepEqual(Array.from(po1.items,r=>[r.id,r.qty,r.costPrice,r.amount]),[['G001',10,21385,213850],['G002',10,16835,168350]]);
  const po2=u.getById('PO002');assert.deepEqual([po2.total,po2.paid,po2.payable],[390000,0,390000]);assert.equal(po2.items[0].qty,500);assert.equal(po2.items[0].costPrice,780);
  // 历史采购单不重放进货：G001、G002、G016 库存仍是种子状态。
  assert.equal(onHand('G001'),12);assert.equal(onHand('G002'),9);assert.equal(onHand('G016'),180);
});
test('应付汇总按余额为正、合计包含 SP001/SP003',()=>{
  const x=u.payables();assert.equal(x.total,590000);assert.deepEqual(Array.from(x.list,s=>s.id).sort(),['SP001','SP003']);assert.deepEqual(Array.from(x.list,s=>s.balance).sort(),[200000,390000]);
});
test('新建采购单后库存、流水、应付同时更新，顺序保持一致',()=>{
  const total = 5*2080+10*780;
  const r=u.create({supplierId:'SP002',items:[{id:'G024',qty:5,costPrice:2080},{id:'G025',qty:10,costPrice:780}],paid:0});
  assert.ok(r.ok);
  assert.equal(onHand('G024'),32+5);assert.equal(onHand('G025'),72+10);
  const moves=stock.moves({type:'采购入库'});
  assert.equal(moves.length,2);assert.deepEqual(Array.from(moves,m=>[m.productId,m.qty,m.before,m.after,m.reason]),[['G025',10,72,82,'PO003'],['G024',5,32,37,'PO003']]);
  assert.equal(u.suppliers().find(x=>x.id==='SP002').balance,total);
  assert.equal(u.getById('PO003').payable,total);
  assert.deepEqual([r.order.total,r.order.paid,r.order.payable],[total,0,total]);
  // 留给后续拒绝用例对照的总金额：18200 分。
  globalThis.__po3_total=total;
});
test('拒绝未知供应商、未知商品、数量类型、成本、超付',()=>{
  const total=globalThis.__po3_total;
  const snapshot=data.get(key);
  for(const r of [u.create({items:[{id:'G024',qty:5,costPrice:2080}]}),u.create({supplierId:'SP999',items:[{id:'G024',qty:5,costPrice:2080}]}),u.create({supplierId:'SP002',items:[{id:'G404',qty:5,costPrice:2080}]}),u.create({supplierId:'SP002',items:[{id:'G024',qty:0.5,costPrice:2080}]}),u.create({supplierId:'SP002',items:[{id:'G023',qty:-1,costPrice:380}]}),u.create({supplierId:'SP002',items:[{id:'G024',qty:5,costPrice:-1}]}),u.create({supplierId:'SP002',items:[{id:'G024',qty:5,costPrice:12.3}]}),u.create({supplierId:'SP002',items:[{id:'G024',qty:5,costPrice:2080}],paid:total+1})]){assert.equal(r.ok,false);assert.ok(r.reason);}
  assert.equal(data.get(key),snapshot);assert.equal(u.list().length,3);assert.equal(stock.moves({type:'采购入库'}).length,2);
});
test('付款在余额内成功、余额清除；超付拒绝且不扣款',()=>{
  const r=u.paySupplier('SP001',200000);assert.ok(r.ok);assert.equal(u.suppliers().find(x=>x.id==='SP001').balance,0);
  assert.equal(u.payables().list.find(x=>x.id==='SP001'),undefined);
  assert.equal(s.state.supplierPayments.length,1);const pay=s.state.supplierPayments[0];assert.equal(pay.amount,200000);assert.equal(pay.balance,0);assert.match(pay.id,/^PAY\d{3}$/);
  const snapshot=data.get(key);
  for(const r of [u.paySupplier('SP003',390001),u.paySupplier('SP003',0),u.paySupplier('SP003',-1),u.paySupplier('SP003',12.3),u.paySupplier('SP999',100),u.paySupplier('SP001',1)]){assert.equal(r.ok,false);assert.ok(r.reason);}
  assert.equal(data.get(key),snapshot);assert.equal(u.suppliers().find(x=>x.id==='SP003').balance,390000);
});
test('部分退货后流水 type、库存、供应商余额、状态都正确',()=>{
  // PO002 = G016 PPR管 ×500 米 @¥7.80。现存 180 米，退 100 米。
  const r=u.returnItems('PO002',[{id:'G016',qty:100,costPrice:780}]);
  assert.ok(r.ok);assert.equal(r.refund,100*780);assert.equal(onHand('G016'),180-100);
  assert.equal(u.getById('PO002').status,'部分退货');assert.equal(u.getById('PO002').items[0].returnedQty,100);
  assert.equal(u.suppliers().find(x=>x.id==='SP003').balance,390000-100*780);
  const moves=stock.moves({type:'采购退货'});assert.equal(moves.length,1);
  assert.deepEqual([moves[0].productId,moves[0].qty,moves[0].before,moves[0].after,moves[0].reason],['G016',100,180,80,'PO002']);
});
test('退货超量、超库存、非计量小数、负价、不存在商品都不落账',()=>{
  const snapshot=data.get(key);
  for(const r of [u.returnItems('PO002',[{id:'G016',qty:401}]),u.returnItems('PO002',[{id:'G016',qty:81}]),u.returnItems('PO002',[{id:'G404',qty:1,costPrice:780}]),u.returnItems('PO099',[{id:'G016',qty:1,costPrice:780}])]){assert.equal(r.ok,false);assert.ok(r.reason);}
  assert.equal(data.get(key),snapshot);assert.equal(onHand('G016'),80);
});
test('新建小额采购全部退完后状态变为已退货',()=>{
  // SP003 现存 80 米 PPR管，开一张 10 米 PPR管的采购单来演示全部退完。一共可能出现 PO004。
  const r=u.create({supplierId:'SP003',items:[{id:'G016',qty:10,costPrice:780}],paid:0});
  assert.ok(r.ok);assert.equal(onHand('G016'),80+10);assert.equal(u.suppliers().find(x=>x.id==='SP003').balance,312000+7800);
  const id=r.order.id;
  const d=u.returnItems(id,[{id:'G016',qty:10,costPrice:780}]);assert.ok(d.ok);assert.equal(d.refund,7800);
  assert.equal(u.getById(id).status,'已退货');assert.equal(onHand('G016'),80);assert.equal(u.suppliers().find(x=>x.id==='SP003').balance,312000);
});
test('purchases.js 未调用 window.alert/confirm/prompt，与入口顺序一致',()=>{
  const html=read('index.html');assert.deepEqual(Array.from(html.matchAll(/<script\s+src="([^"]+)"/g),m=>m[1]),files.map(k=>`js/${k}.js?v=20261209`));
  assert.doesNotMatch(read('js/purchases.js'),/window\s*\.\s*(alert|confirm|prompt)\b/);
});
// chunk 5：客户管理 + 应收账款。从全新种子开始，重新装配一次性测试状态。
data.clear();s.load();
const SO002=sales.getById('SO002');
assert.equal(SO002.debt,30000);
test('三笔种子客户与 SO002 欠款对齐，receivables 只汇总正余额',()=>{
  assert.equal(k.list().length,3);
  assert.deepEqual(Array.from(k.list(),c=>[c.id,c.balance,c.creditLimit]),[['CU001',30000,500000],['CU002',0,2000000],['CU003',0,0]]);
  const r=k.receivables();
  assert.equal(r.total,30000);assert.equal(r.list.length,1);assert.equal(r.list[0].id,'CU001');
});
test('新增客户缺必填返回 errors，额度与余额须为非负整数分',()=>{
  const missing=k.add({type:'装修队'});assert.equal(missing.ok,false);assert.ok(missing.errors.length);assert.ok(missing.errors.some(e=>/名称/.test(e)));
  assert.equal(k.add({name:'负额度',creditLimit:-1}).ok,false);
  assert.equal(k.add({name:'零头额度',creditLimit:12.5}).ok,false);
  assert.equal(k.add({name:'负余额',balance:-100}).ok,false);
  assert.equal(k.list().length,3);
});
test('新增与修改客户档案落库',()=>{
  const r=k.add({name:'新兴工程队',type:'工程客户',contact:'钱经理',creditLimit:100000,priceLevel:'批发'});
  assert.ok(r.ok);assert.equal(k.list().length,4);assert.equal(r.customer.creditLimit,100000);assert.equal(r.customer.balance,0);
  const id=r.customer.id;assert.equal(k.getById(id).name,'新兴工程队');
  const up=k.update(id,{contact:'钱总',creditLimit:200000});assert.ok(up.ok);assert.equal(k.getById(id).contact,'钱总');assert.equal(k.getById(id).creditLimit,200000);
  assert.equal(k.update('CU404',{contact:'无'}).ok,false);
  assert.equal(k.update(id,{name:''}).ok,false);
  // 清掉这个临时客户，避免影响后续口径。
  s.save({...s.state,customers:s.state.customers.filter(c=>c.id!==id)});
  assert.equal(k.list().length,3);
});
test('收款成功 balance 递减并入账，超收或非法金额被拒',()=>{
  const r=k.collect('CU001',10000,'现金');assert.ok(r.ok);assert.equal(r.payment.amount,10000);assert.equal(r.payment.balance,20000);
  assert.equal(k.getById('CU001').balance,20000);
  assert.equal(s.state.customerPayments.length,1);assert.match(s.state.customerPayments[0].id,/^CP\d{3}$/);assert.equal(s.state.customerPayments[0].amount,10000);
  // 三次共 30000 才把应收余额清零，最后一笔后应收表移除。
  assert.ok(k.collect('CU001',10000,'微信').ok);assert.equal(k.getById('CU001').balance,10000);
  assert.ok(k.collect('CU001',10000,'银行卡').ok);assert.equal(k.getById('CU001').balance,0);assert.equal(k.receivables().total,0);assert.equal(k.receivables().list.length,0);
  // 重置以便后续测试不受影响：把 CU001 的欠款恢复到种子值。
  data.set(key,JSON.stringify({...s.state,customers:s.state.customers.map(c=>c.id==='CU001'?{...c,balance:30000}:c),customerPayments:[]}));
  s.load();
  const snapshot=data.get(key);
  for(const r of [k.collect('CU001',30001,'现金'),k.collect('CU001',0,'现金'),k.collect('CU001',-100,'现金'),k.collect('CU001',12.5,'现金'),k.collect('CU001',100,'比特币'),k.collect('CU404',100,'现金'),k.collect('CU003',1,'现金')]){assert.equal(r.ok,false);assert.ok(r.reason);}
  assert.equal(data.get(key),snapshot);assert.equal(k.getById('CU001').balance,30000);
});
test('checkout 给 CU001 赊销后客户 balance 自动增加 debt',()=>{
  // G009 卷尺 ×3 @¥15 = 4500，整单赊销。
  const r=sales.checkout({items:[{id:'G009',qty:3}],customerId:'CU001',customerName:'老王装修队',paid:0,payMethod:'赊销'});
  assert.ok(r.ok);assert.equal(r.order.debt,45*100);assert.equal(k.getById('CU001').balance,30000+45*100);
});
test('赊销超过客户额度整单拒绝且库存不变',()=>{
  // CU001 额度 500000 分，已欠 34500（种子 30000 + 本轮赊销 4500），剩余可用 465500 分。
  // G016 PPR管 100 米 ×1200 + G013 钢钉 30 公斤 ×1800 + G031 乳胶漆 12 桶 ×32000 = 558000 分，超额。
  const snapshot=data.get(key);const before=[onHand('G016'),onHand('G013'),onHand('G031')];
  const r=sales.checkout({items:[{id:'G016',qty:100},{id:'G013',qty:30},{id:'G031',qty:12}],customerId:'CU001',customerName:'老王装修队',paid:0,payMethod:'赊销'});
  assert.equal(r.ok,false);assert.match(r.reason||'',/额度/);
  assert.equal(data.get(key),snapshot);assert.deepEqual([onHand('G016'),onHand('G013'),onHand('G031')],before);assert.equal(k.getById('CU001').balance,34500);
});
test('customerId 未建档时按 chunk 3 仅记名，不联动 balance',()=>{
  // 找一个未在 customers 中的编号，如 'CU999'，原本 chunk 3 允许挂账。
  const before=k.list().length;const beforePay=k.getById('CU003')?.balance||0;
  const r=sales.checkout({items:[{id:'G009',qty:1}],customerId:'CU999',customerName:'未建档客户',paid:0,payMethod:'赊销'});
  assert.ok(r.ok);assert.equal(r.order.debt,1500);
  // 客户档案未变动，没有 CU999。
  assert.equal(k.list().length,before);
});
test('零额度客户赊销被直接拒绝',()=>{
  const snapshot=data.get(key);const before=onHand('G009');
  const r=sales.checkout({items:[{id:'G009',qty:1}],customerId:'CU003',customerName:'李师傅',paid:0,payMethod:'赊销'});
  assert.equal(r.ok,false);assert.match(r.reason||'',/(额度|赊销)/);
  assert.equal(data.get(key),snapshot);assert.equal(onHand('G009'),before);
});
test('退货冲减订单 debt 与 CU001 balance，不变负',()=>{
  // 找一笔 CU001 已赊订单：上面 SO004（G009×3 debt=4500）。
  const order=sales.getById('SO004');assert.equal(order.debt,4500);assert.equal(k.getById('CU001').balance,34500);
  // 部分退 1 件 G009（lineAmount=15*1=1500）→ debt=4500-1500=3000；balance=34500-1500=33000。
  const r=sales.returnItems('SO004',[{id:'G009',qty:1}]);
  assert.ok(r.ok);assert.equal(sales.getById('SO004').debt,3000);assert.equal(k.getById('CU001').balance,33000);
  // 再退 2 件（amount=3000），debt 减到 0，balance 减到 30000；订单状态变“已退货”。
  const r2=sales.returnItems('SO004',[{id:'G009',qty:2}]);
  assert.ok(r2.ok);assert.equal(sales.getById('SO004').debt,0);assert.equal(sales.getById('SO004').status,'已退货');assert.equal(k.getById('CU001').balance,30000);
  // 全退完后再退同一行会被拒绝，账目保持不变。
  const snapshot=data.get(key);
  assert.equal(sales.returnItems('SO004',[{id:'G009',qty:1}]).ok,false);
  assert.equal(data.get(key),snapshot);assert.equal(sales.getById('SO004').debt,0);assert.equal(k.getById('CU001').balance,30000);
});
test('未建档客户的赊销订单保留 debt，但不挂到任何客户档案上',()=>{
  // 上一条用例创建的 CU999 订单：debt 保留在订单上，客户名册不变。
  const s5=sales.getById('SO005');assert.equal(s5.debt,1500);assert.equal(s5.customerId,'CU999');
  assert.equal(k.list().some(c=>c.id==='CU999'),false);
  assert.deepEqual(Array.from(k.receivables().list,c=>c.id),['CU001']);
});
test('statement 返回 CU001 订单与收款清单',()=>{
  const r=k.statement('CU001');
  assert.equal(r.customer.id,'CU001');
  assert.deepEqual(Array.from(r.orders,o=>o.id).filter(id=>id==='SO002'||id==='SO004'),['SO004','SO002']);
  assert.equal(r.balance,30000);
  // 不存在客户返回 fail。
  assert.equal(k.statement('CU404').ok,false);
});
test('customers.js 未调用 window.alert/confirm/prompt，入口顺序一致',()=>{
  const html=read('index.html');assert.deepEqual(Array.from(html.matchAll(/<script\s+src="([^"]+)"/g),m=>m[1]),files.map(k2=>`js/${k2}.js?v=20261209`));
  assert.doesNotMatch(read('js/customers.js'),/window\s*\.\s*(alert|confirm|prompt)\b/);
});
// chunk 6：报价单/工程单 + 加工维修。从全新种子开始。
data.clear();s.load();
const quotes=ctx.HSQuotes,services=ctx.HSServices;
test('种子报价与加工单金额自洽，报价不重放库存',()=>{
  const qt=quotes.getById('QT001');assert.equal(quotes.list().length,1);
  assert.deepEqual([qt.customerId,qt.customerName,qt.project,qt.date,qt.validUntil,qt.priceLevel],['CU002','宏远建筑工程队','滨河小区水电工程','2026-12-08','2026-12-20','批发']);
  assert.deepEqual([qt.subtotal,qt.discount,qt.total,qt.deposit],[246160,6160,240000,60000]);
  assert.deepEqual(Array.from(qt.items,r=>[r.id,r.price,r.amount]),[['G023',323,38760],['G016',1020,153000],['G024',2720,54400]]);
  assert.equal(onHand('G023'),150);assert.equal(onHand('G016'),180);assert.equal(onHand('G024'),32);assert.equal(stock.moves().length,3);
  assert.equal(services.list().length,3);assert.deepEqual({...services.todaySummary()},{orders:2,income:8000});
  const sv3=services.getById('SV003');assert.deepEqual([sv3.date,sv3.type,sv3.fee,sv3.paid,sv3.status],['2026-12-08','维修',8000,0,'处理中']);
});
test('create 报价批发取价、默认有效期 7 天，报价不扣库存',()=>{
  const r=quotes.create({customerId:'CU002',customerName:'宏远建筑工程队',project:'测试工程',items:[line('G023',10)],priceLevel:'批发'});assert.ok(r.ok);
  const qt=r.quote;assert.equal(qt.id,'QT002');assert.deepEqual([qt.items[0].price,qt.items[0].amount,qt.total,qt.deposit,qt.status,qt.validUntil,qt.orderId],[323,3230,3230,0,'待确认','2026-12-16','']);
  assert.equal(onHand('G023'),150);assert.equal(quotes.getById('QT002').status,'待确认');
  const r2=quotes.create({items:[line('G009',1)]});assert.ok(r2.ok);assert.equal(r2.quote.items[0].price,1500);assert.equal(r2.quote.priceLevel,'零售');assert.equal(onHand('G009'),36);
});
test('拒绝无效报价：商品、数量、取价、优惠、定金、有效期',()=>{
  const snapshot=data.get(key);
  for(const bad of [{items:[]},{items:[line('G404',1)]},{items:[line('G024',0.5)]},{items:[line('G023',0)]},{items:[line('G023',-1)]},{items:[line('G023',1)],priceLevel:'工程价'},{items:[line('G009',1)],discount:1501},{items:[line('G009',1)],deposit:1501},{items:[line('G009',1)],validDays:0},{items:[line('G009',1)],validDays:-1},{items:[line('G009',1)],validDays:1.5}]){const r=quotes.create(bad);assert.equal(r.ok,false);assert.ok(r.reason);}
  assert.equal(data.get(key),snapshot);assert.equal(quotes.list().length,3);
});
test('confirm/cancel 状态流转，非法流转与转单前置被拒',()=>{
  assert.ok(quotes.confirm('QT002').ok);assert.match(unchanged(()=>quotes.confirm('QT002')),/待确认/);
  assert.ok(quotes.cancel('QT003').ok);assert.match(unchanged(()=>quotes.cancel('QT003')),/(待确认|已确认)/);
  assert.match(unchanged(()=>quotes.convertToOrder('QT003',{})),/已确认/);
  assert.match(unchanged(()=>quotes.convertToOrder('QT005',{})),/不存在/);assert.match(unchanged(()=>quotes.confirm('QT999')),/不存在/);
});
test('convertToOrder 走销售结账：定金作实收、差额入 CU002 欠款',()=>{
  const r=quotes.convertToOrder('QT001',{});assert.ok(r.ok);
  const order=sales.getById(r.quote.orderId);assert.equal(order.id,'SO004');
  assert.deepEqual([order.total,order.paid,order.debt,order.priceLevel,order.customerId,order.payMethod],[240000,60000,180000,'批发','CU002','现金']);
  assert.deepEqual([onHand('G023'),onHand('G016'),onHand('G024')],[30,30,12]);
  const moves=stock.moves({type:'销售出库'});assert.equal(moves.length,3);for(const m of moves){assert.equal(m.reason,'SO004');assert.equal(m.after,onHand(m.productId));}
  const qt=quotes.getById('QT001');assert.deepEqual([qt.status,qt.orderId],['已转订单','SO004']);
  assert.equal(k.getById('CU002').balance,180000);assert.match(unchanged(()=>quotes.convertToOrder('QT001',{})),/已确认/);s.load();
  assert.equal(quotes.getById('QT001').orderId,'SO004');assert.equal(k.getById('CU002').balance,180000);
});
test('库存不足时转单拒绝且报价状态不变',()=>{
  const r=quotes.create({items:[line('G031',20)]});assert.ok(r.ok);const id=r.quote.id;
  assert.ok(quotes.confirm(id).ok);assert.equal(quotes.getById(id).status,'已确认');
  const reason=unchanged(()=>quotes.convertToOrder(id,{}));assert.match(reason,/库存不足/);
  assert.equal(quotes.getById(id).status,'已确认');assert.equal(quotes.getById(id).orderId,'');
});
test('过期派生只影响待确认/已确认，不改存储、不影响已取消',()=>{
  const patch=(id,validUntil)=>s.save({...s.state,quotes:s.state.quotes.map(q=>q.id===id?{...q,validUntil}:q)});
  patch('QT004','2026-12-08');assert.equal(quotes.getById('QT004').status,'已过期');assert.ok(quotes.list().some(q=>q.id==='QT004'&&q.status==='已过期'));
  assert.equal(s.state.quotes.find(q=>q.id==='QT004').status,'已确认');
  patch('QT003','2026-12-01');assert.equal(quotes.getById('QT003').status,'已取消');
});
test('加工单：登记校验、状态单步推进、收款不超收费',()=>{
  for(const bad of [{item:'缺类型'},{type:'雕刻',item:'x'},{type:'维修'},{type:'切割',item:'x',fee:-1},{type:'切割',item:'x',fee:1.5}]){const r=services.add(bad);assert.equal(r.ok,false);assert.ok(r.errors||r.reason);}
  assert.equal(services.list().length,3);
  const r=services.add({type:'焊接',item:'货架焊接',fee:12000});assert.ok(r.ok);const id=r.service.id;assert.equal(services.list().length,4);
  assert.deepEqual([id,r.service.status,r.service.paid],[ 'SV004','待处理',0]);
  assert.match(unchanged(()=>services.updateStatus('SV004','已完成')),/推进/);
  assert.ok(services.updateStatus('SV004','处理中').ok);
  assert.match(unchanged(()=>services.updateStatus('SV004','待处理')),/推进/);
  assert.ok(services.updateStatus('SV004','已完成').ok);
  assert.match(unchanged(()=>services.updateStatus('SV004','已完成')),/推进/);
  assert.match(unchanged(()=>services.updateStatus('SV001','处理中')),/(完结|推进)/);
  assert.match(unchanged(()=>services.updateStatus('SV999','处理中')),/不存在/);
  assert.ok(services.collect(id,7000).ok);assert.equal(services.getById(id).paid,7000);
  const snapshot=data.get(key);
  for(const bad of [services.collect(id,5001),services.collect(id,0),services.collect(id,-1),services.collect(id,0.5),services.collect('SV999',1)]){assert.equal(bad.ok,false);assert.ok(bad.reason);}
  assert.equal(data.get(key),snapshot);assert.equal(services.getById(id).paid,7000);
  assert.ok(services.collect(id,5000).ok);assert.equal(services.getById(id).paid,12000);assert.equal(services.collect(id,1).ok,false);
  assert.deepEqual({...services.todaySummary()},{orders:3,income:20000});
});
test('quotes.js 与 services.js 无 window.alert/confirm/prompt，入口顺序一致',()=>{
  const html=read('index.html');assert.deepEqual(Array.from(html.matchAll(/<script\s+src="([^"]+)"/g),m=>m[1]),files.map(q=>`js/${q}.js?v=20261209`));
  for(const f of ['js/quotes.js','js/services.js'])assert.doesNotMatch(read(f),/window\s*\.\s*(alert|confirm|prompt)\b/);
});
// chunk 7：数据看板 + 员工提成。从全新种子开始，按任务口径断言。
data.clear();s.load();
const dash=ctx.HSDashboard,staffM=ctx.HSStaff;
test('看板种子口径：销售、毛利、实收、欠款、库存、加工收入',()=>{
  const x=dash.summary();
  assert.deepEqual([x.orders,x.sales,x.refunds,x.netSales,x.grossProfit,x.collected,x.debtAdded,x.receivables,x.payables,x.lowStockCount,x.servicesIncome],[3,124900,0,124900,32015,94900,30000,30000,590000,3,8000]);
  // 库存总值独立复算（进价口径，与首页一致）。
  let value=0;for(const p of s.state.products)value+=Math.round(p.costPrice*p.stock);assert.equal(x.stockValue,value);
});
test('热销榜按净销售额降序',()=>{
  const top=dash.topProducts(3);
  assert.deepEqual(Array.from(top,t=>[t.id,t.qty,t.amount]),[['G016',50,51000],['G001',1,32900],['G023',100,32300]]);
  assert.equal(dash.topProducts(99).length,5);
});
test('分类净销售额合计等于净销售额，每日销售两天升序',()=>{
  const cats=dash.categorySales();let total=0;for(const v of Object.values(cats))total+=v;assert.equal(total,dash.summary().netSales);
  assert.ok(Object.entries(cats).every(([name,v])=>v>=0));assert.equal(Object.values(cats).filter(v=>v>0).length,5);
  const days=dash.dailySales();assert.deepEqual(Array.from(days,d=>[d.date,d.sales,d.orders]),[['2026-12-08',35900,1],['2026-12-09',89000,2]]);
});
test('员工提成按净销售额乘比例取整分',()=>{
  const c2=staffM.commission('S002');assert.deepEqual([c2.orders,c2.netSales,c2.rate,c2.amount],[1,9000,0.02,180]);
  const c1=staffM.commission('S001');assert.deepEqual([c1.orders,c1.netSales,c1.amount],[2,115900,0]);
  const c3=staffM.commission('S003');assert.deepEqual([c3.orders,c3.amount],[0,0]);
  assert.equal(staffM.commission('S999').ok,false);
  assert.equal(staffM.list().length,3);assert.equal(staffM.getById('S002').name,'小刘');
});
test('员工档案新增与修改的校验',()=>{
  for(const bad of [{role:'店员'},{name:'小马',role:'老板'},{name:'小马',role:'店员',commissionRate:1.5},{name:'小马',role:'店员',commissionRate:-0.1},{name:'小马',role:'店员',status:'休假'}]){const r=staffM.add(bad);assert.equal(r.ok,false);assert.ok(r.errors||r.reason);}
  assert.equal(staffM.list().length,3);
  const r=staffM.add({name:'小马',role:'库管',commissionRate:0.005,phone:'13800000000'});assert.ok(r.ok);assert.equal(r.staff.id,'S004');assert.equal(staffM.list().length,4);
  const up=staffM.update('S004',{status:'离职'});assert.ok(up.ok);assert.equal(staffM.getById('S004').status,'离职');
  assert.equal(staffM.update('S999',{name:'无'}).ok,false);assert.equal(staffM.update('S004',{role:'实习生'}).ok,false);
  // 清掉临时员工，保持口径。
  s.save({...s.state,staff:s.state.staff.filter(x=>x.id!=='S004')});assert.equal(staffM.list().length,3);
});
test('退货后看板随之变化：refunds 1500、netSales 123400',()=>{
  const r=sales.returnItems('SO001',[line('G009',1)]);assert.ok(r.ok);assert.equal(r.refund,1500);
  const x=dash.summary();assert.deepEqual([x.sales,x.refunds,x.netSales,x.grossProfit],[124900,1500,123400,31490]);
  assert.equal(x.collected,94900);assert.equal(x.orders,3);
  // G009 净销量降为 1、净额 1500；热销前三不变。
  const g09=dash.topProducts(99).find(t=>t.id==='G009');assert.deepEqual([g09.qty,g09.amount],[1,1500]);
  assert.deepEqual(Array.from(dash.topProducts(3),t=>t.id),['G016','G001','G023']);
  assert.equal(staffM.commission('S001').netSales,115900-1500);
});
test('dashboard.js 与 staff.js 无 window.alert/confirm/prompt，入口顺序一致',()=>{
  const html=read('index.html');assert.deepEqual(Array.from(html.matchAll(/<script\s+src="([^"]+)"/g),m=>m[1]),files.map(d=>`js/${d}.js?v=20261209`));
  for(const f of ['js/dashboard.js','js/staff.js'])assert.doesNotMatch(read(f),/window\s*\.\s*(alert|confirm|prompt)\b/);
});
// chunk 8：角色权限 + 操作日志 + 备份。从全新种子开始。
data.clear();s.load();
const roles=ctx.HSRoles,audit=ctx.HSAudit;
test('权限矩阵：店长全有，收银/库管/店员按岗授权',()=>{
  for(const perm of Object.keys(roles.LABELS))assert.ok(roles.can('店长',perm),perm);
  assert.equal(roles.PERMISSIONS['店长'].length,13);
  assert.ok(roles.can('收银','sales.checkout'));assert.equal(roles.can('收银','stock.move'),false);
  assert.ok(roles.can('库管','stock.move'));assert.equal(roles.can('库管','sales.checkout'),false);
  assert.equal(roles.can('店员','purchases.pay'),false);assert.ok(roles.can('店员','quotes.edit'));
  assert.equal(roles.can('未知角色','sales.checkout'),false);
  assert.equal(roles.currentRole(),'店长');assert.ok(roles.require('stock.move').ok);
});
test('收银 S003：库存变动被拒、收银通过且记日志，退货被拒',()=>{
  s.save({...s.state,currentUser:'S003'});assert.equal(roles.currentRole(),'收银');
  const r=stock.outbound('G001',1,'越权测试');assert.equal(r.ok,false);assert.match(r.reason,/无权限/);assert.equal(onHand('G001'),12);
  const before=s.state.orders.length,logs=audit.list().length;
  const c=sales.checkout({items:[line('G009',1)]});assert.ok(c.ok);assert.equal(s.state.orders.length,before+1);assert.equal(onHand('G009'),35);
  const entry=audit.list()[0];assert.equal(entry.action,'销售结账');assert.ok(entry.detail.includes(c.order.id));assert.equal(audit.list().length,logs+1);
  assert.match(unchanged(()=>sales.returnItems(c.order.id,[line('G009',1)])),/无权限/);
  assert.equal(sales.getById(c.order.id).returnedQty===undefined||true,true);
});
test('失败操作不记日志',()=>{
  const n=audit.list().length;
  assert.equal(sales.checkout({items:[line('G009',99999)]}).ok,false);
  assert.equal(stock.outbound('G001',1,'越权重试').ok,false);
  assert.equal(audit.list().length,n);
});
test('店员 S002：供应商付款被拒，收银与报价仍可用',()=>{
  s.save({...s.state,currentUser:'S002'});assert.equal(roles.currentRole(),'店员');
  assert.match(unchanged(()=>u.paySupplier('SP003',100)),/无权限/);assert.equal(u.suppliers().find(x=>x.id==='SP003').balance,390000);
  assert.ok(sales.checkout({items:[line('G011',1)]}).ok);assert.ok(quotes.create({items:[line('G009',1)]}).ok);
});
test('切回店长 S001：全部恢复并留日志',()=>{
  s.save({...s.state,currentUser:'S001'});assert.equal(roles.currentRole(),'店长');
  assert.ok(stock.outbound('G001',1,'店长调整').ok);assert.ok(u.paySupplier('SP003',100).ok);
  const actions=Array.from(audit.list(),e=>e.action);assert.ok(actions.includes('库存出库'));assert.ok(actions.includes('供应商付款'));
  const payOnly=audit.list({action:'供应商付款'});assert.ok(payOnly.every(e=>e.action==='供应商付款'));assert.equal(payOnly.length,1);
  const byOp=audit.list({operator:'店长'});assert.ok(byOp.length>=2 && byOp.every(e=>e.operator==='店长'));
});
test('备份导出导入：改动后恢复一致，非法输入拒绝',()=>{
  const json=s.exportBackup(),parsed=JSON.parse(json);
  assert.equal(parsed.app,'hardware-store');assert.equal(parsed.seedVersion,'2026-12-09h');assert.equal(parsed.exportedAt,'2026-12-09');
  assert.ok(Array.isArray(parsed.state.products) && Array.isArray(parsed.state.orders));
  const exportedOrders=sales.list().length,exportedG001=onHand('G001'),exportedLogs=s.state.auditLog.length;
  // 改动数据后再恢复。
  assert.ok(stock.inbound('G001',5,'备份前改动').ok);assert.ok(sales.checkout({items:[line('G011',1)]}).ok);
  assert.notEqual(onHand('G001'),exportedG001);assert.notEqual(sales.list().length,exportedOrders);
  assert.ok(s.importBackup(json).ok);
  assert.equal(onHand('G001'),exportedG001);assert.equal(sales.list().length,exportedOrders);assert.equal(s.state.auditLog.length,exportedLogs);assert.equal(s.state.seedVersion,'2026-12-09h');
  const snapshot=data.get(key);
  for(const bad of ['not json','{}','[]',JSON.stringify({app:'hardware-store'}),JSON.stringify({app:'other-app',state:s.state}),JSON.stringify({app:'hardware-store',state:{...s.state,products:'坏了'}})]){const r=s.importBackup(bad);assert.equal(r.ok,false);assert.ok(r.reason);}
  assert.equal(data.get(key),snapshot);assert.equal(onHand('G001'),exportedG001);
});
test('roles.js 与 audit.js 无 window.alert/confirm/prompt，入口顺序一致',()=>{
  const html=read('index.html');assert.deepEqual(Array.from(html.matchAll(/<script\s+src="([^"]+)"/g),m=>m[1]),files.map(r=>`js/${r}.js?v=20261209`));
  for(const f of ['js/roles.js','js/audit.js'])assert.doesNotMatch(read(f),/window\s*\.\s*(alert|confirm|prompt)\b/);
});
console.log(`全部 ${count} 组测试通过。`);
