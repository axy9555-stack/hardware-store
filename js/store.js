(() => {
  'use strict';
  const SEED_VERSION = '2026-12-09h', KEY = 'hs_state_v1';
  const DAY='2026-12-09';
  const names = ['电动工具','手动工具','紧固件','管材管件','电线电缆','锁具门窗','涂料化工','劳保建材'];
  // 品名、规格、单位、计量方式、品牌、零售价（分）、库存、安全库存
  const rows = [
    ['充电电钻','12V','台','件','博世',32900,12,4],['角磨机','100mm','台','件','东成',25900,9,3],['电锤','26mm','台','件','博世',59900,2,3],['型材切割机','355mm','台','件','东成',45900,5,2],['热风枪','1600W','把','件','得力',12900,8,3],
    ['螺丝刀套装','12件','套','件','得力',4900,25,8],['活动扳手','10寸','把','件','世达',3500,18,6],['钢丝钳','8寸','把','件','世达',2800,20,6],['卷尺','5m','把','件','得力',1500,36,10],['羊角锤','16oz','把','件','得力',2200,16,4],
    ['膨胀螺丝','M8×80（100只/盒）','盒','件','晋亿',4500,28,8],['自攻螺丝','4×25（500只/盒）','盒','件','晋亿',3800,26,8],['钢钉','2寸','公斤','公斤','东明',1800,35,10],['六角螺栓','M10×50','个','件','晋亿',120,80,200],['平垫片','M10','个','件','东明',30,1500,300],
    ['PPR管','DN25','米','米','伟星',1200,180,50],['PVC排水管','DN110','米','米','联塑',2800,96,30],['PPR弯头','DN25','个','件','伟星',350,120,30],['铜球阀','DN20','个','件','埃美柯',1800,48,12],['生料带','20m','卷','件','联塑',200,100,30],
    ['护套线','2×1.5平方','米','米','远东',450,400,100],['插座面板','五孔','个','件','公牛',2500,60,20],['铜芯电线','2.5平方','米','米','远东',380,150,300],['空气开关','32A','个','件','正泰',3200,32,10],['LED灯泡','12W','个','件','欧普',1200,72,24],
    ['防盗门锁芯','C级','个','件','玥玛',8900,18,5],['挂锁','40mm','个','件','梅花',1800,32,8],['不锈钢合页','4寸','个','件','坚朗',600,90,30],['门把手','不锈钢','把','件','坚朗',4500,20,6],['玻璃胶','300ml','支','件','硅宝',1500,48,12],
    ['乳胶漆','18L','桶','件','立邦',32000,12,4],['防锈漆','2kg','桶','件','三棵树',4500,18,5],['稀释剂','2L','桶','件','三棵树',2800,16,4],['密封胶','300ml','支','件','硅宝',1200,60,18],['砂纸','240目','张','件','鹰牌',150,300,100],
    ['安全帽','ABS','顶','件','梅思安',2500,30,10],['劳保手套','棉线','双','件','星宇',800,160,50],['水泥','42.5','袋','袋','海螺',2800,60,20],['瓷砖胶','20kg','袋','袋','德高',3500,42,12],['防水涂料','18kg','桶','件','雨虹',16800,15,5]
  ];
  function seed() {
    const categories = names.map((name,i) => ({id:`H0${i+1}`,name}));
    const products = rows.map(([name,spec,unit,measure,brand,price,stock,safetyStock],i) => {
      const group = Math.floor(i/5), n = String(i+1).padStart(3,'0');
      return {id:'G'+n,name,categoryId:categories[group].id,spec,unit,measure,barcode:'6900000000'+n,brand,costPrice:Math.round(price*65/100),price,wholesalePrice:Math.round(price*85/100),stock,safetyStock,location:String.fromCharCode(65+group)+'0'+(i%5+1)};
    });
    const stockMoves = [
      {id:'SM001',productId:'G001',type:'入库',qty:10,before:2,after:12,reason:'开业备货',date:'2026-12-01',operator:'店长'},
      {id:'SM002',productId:'G023',type:'出库',qty:50,before:200,after:150,reason:'工程队领用',date:'2026-12-05',operator:'店长'},
      {id:'SM003',productId:'G014',type:'出库',qty:120,before:200,after:80,reason:'批量出货',date:'2026-12-07',operator:'店长'}
    ];
    // 历史订单是成交快照，不重放出库。
    function order(id,date,priceLevel,lines,payMethod,discount=0,received,customerId='',customerName='散客',staffId='S001') {
      const items=lines.map(([id,qty])=>{
        const {name,spec,unit,price:retail,wholesalePrice}=products.find(p=>p.id===id);
        const price=priceLevel==='零售'?retail:wholesalePrice;
        return {id,name,spec,unit,qty,price,amount:Math.round(price*qty),returnedQty:0};
      });
      const subtotal=items.reduce((s,l)=>s+l.amount,0),total=subtotal-discount,paid=received??total;
      return {id,date,customerId,customerName,priceLevel,items,subtotal,discount,total,paid,debt:total-paid,payMethod,status:'已完成',staffId,note:''};
    }
    const orders=[
      order('SO001','2026-12-08','零售',[['G001',1],['G009',2]],'现金'),
      order('SO002','2026-12-09','批发',[['G023',100],['G016',50]],'赊销',3300,50000,'CU001','老王装修队'),
      order('SO003','2026-12-09','零售',[['G011',2]],'微信',0,undefined,'','散客','S002')
    ];
    // 历史采购单是入库快照，不重放库存；供应商余额等于各单未付金额之和。
    function purchase(id,date,supplierId,lines,paid,note='') {
      const items=lines.map(([id,qty])=>{
        const {name,spec,unit,costPrice}=products.find(p=>p.id===id);
        return {id,name,spec,unit,qty,costPrice,amount:Math.round(costPrice*qty),returnedQty:0};
      });
      const total=items.reduce((s,l)=>s+l.amount,0);
      return {id,supplierId,date,items,total,paid,payable:total-paid,status:'已入库',note};
    }
    const purchases=[
      purchase('PO001','2026-12-05','SP001',[['G001',10],['G002',10]],182200),
      purchase('PO002','2026-12-07','SP003',[['G016',500]],0)
    ];
    const owed=id=>purchases.filter(p=>p.supplierId===id).reduce((s,p)=>s+p.payable,0);
    const suppliers=[
      {id:'SP001',name:'华强五金批发',contact:'刘经理',phone:'',address:'',categories:'电动工具/手动工具',balance:owed('SP001'),note:''},
      {id:'SP002',name:'正泰电气代理',contact:'',phone:'',address:'',categories:'电线电缆',balance:owed('SP002'),note:''},
      {id:'SP003',name:'伟星管业经销',contact:'',phone:'',address:'',categories:'管材管件',balance:owed('SP003'),note:''}
    ];
    // 客户历史欠款与种子销售单 SO002 的 debt 对齐。
    const customers=[
      {id:'CU001',name:'老王装修队',type:'装修队',contact:'王师傅',phone:'',address:'',creditLimit:500000,balance:30000,priceLevel:'批发',note:''},
      {id:'CU002',name:'宏远建筑工程队',type:'工程客户',contact:'',phone:'',address:'',creditLimit:2000000,balance:0,priceLevel:'批发',note:''},
      {id:'CU003',name:'李师傅',type:'散客',contact:'',phone:'',address:'',creditLimit:0,balance:0,priceLevel:'零售',note:''}
    ];
    // 历史报价单是价格快照，不扣库存；转订单时才走销售结账。
    function quote(id,date,priceLevel,lines,discount,deposit,customerId,customerName,project,validUntil,status) {
      const items=lines.map(([id,qty])=>{
        const p=products.find(x=>x.id===id),price=priceLevel==='批发'?p.wholesalePrice:p.price;
        return {id,name:p.name,spec:p.spec,unit:p.unit,qty,price,amount:Math.round(price*qty)};
      });
      const subtotal=items.reduce((s,l)=>s+l.amount,0);
      return {id,customerId,customerName,project,date,validUntil,priceLevel,items,subtotal,discount,total:subtotal-discount,deposit,status,orderId:'',note:''};
    }
    const quotes=[
      quote('QT001','2026-12-08','批发',[['G023',120],['G016',150],['G024',20]],6160,60000,'CU002','宏远建筑工程队','滨河小区水电工程','2026-12-20','已确认')
    ];
    const services=[
      {id:'SV001',date:'2026-12-09',customerName:'散客',type:'配钥匙',item:'防盗门钥匙 ×2',fee:3000,paid:3000,status:'已取走',note:''},
      {id:'SV002',date:'2026-12-09',customerName:'散客',type:'切割',item:'钢管切割',fee:5000,paid:5000,status:'已完成',note:''},
      {id:'SV003',date:'2026-12-08',customerName:'散客',type:'维修',item:'电钻维修',fee:8000,paid:0,status:'处理中',note:''}
    ];
    const staff=[
      {id:'S001',name:'店长',role:'店长',phone:'',commissionRate:0,status:'在职'},
      {id:'S002',name:'小刘',role:'店员',phone:'',commissionRate:0.02,status:'在职'},
      {id:'S003',name:'小张',role:'收银',phone:'',commissionRate:0.01,status:'在职'}
    ];
    return {seedVersion:SEED_VERSION,products,categories,stockMoves,orders,purchases,suppliers,supplierPayments:[],customers,quotes,services,staff,auditLog:[],settings:{},currentUser:'S001',customerPayments:[]};
  }
  function save(next) { localStorage.setItem(KEY,JSON.stringify(next)); state=next; return next; }
  function load() {
    const raw=localStorage.getItem(KEY), defaults=seed();
    if(raw===null) return save(defaults);
    let stored; try { stored=JSON.parse(raw); } catch { stored=null; }
    if(stored?.seedVersion!==SEED_VERSION) {
      localStorage.setItem('hs_backup_'+(stored?.seedVersion || 'legacy'),raw); return save(defaults);
    }
    for(const [key,value] of Object.entries(defaults)) {
      const v=stored[key]; if(v==null || (typeof v==='object' && !Object.keys(v).length)) stored[key]=value;
    }
    return save(stored);
  }
  let state;
  // 备份：导出全量状态；导入先校验结构，通过才整体恢复，任何非法输入都不破坏现有数据。
  function exportBackup(){return JSON.stringify({app:'hardware-store',seedVersion:SEED_VERSION,exportedAt:DAY,state});}
  function importBackup(json){
    let obj;try{obj=JSON.parse(json);}catch{return {ok:false,reason:'不是有效的 JSON 文件'};}
    const valid=obj && obj.app==='hardware-store' && obj.state && ['products','orders','categories','stockMoves'].every(k=>Array.isArray(obj.state[k]));
    if(!valid)return {ok:false,reason:'备份结构不符合要求，已拒绝导入'};
    save(obj.state);return {ok:true};
  }
  globalThis.HSStore={SEED_VERSION,load,save,exportBackup,importBackup,get state(){return state || load();}};
})();
