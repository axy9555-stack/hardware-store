(() => {
  'use strict';
  const list=()=>HSStore.state.products.slice(), getById=id=>list().find(p=>p.id===id), byCategory=id=>list().filter(p=>p.categoryId===id);
  function search(keyword='') {
    const q=String(keyword).trim().toLowerCase(); return list().filter(p=>[p.name,p.spec,p.brand,p.barcode].some(v=>String(v??'').toLowerCase().includes(q)));
  }
  const lowStock=()=>list().filter(p=>p.stock<p.safetyStock);
  const measures=['件','米','公斤','箱','袋'];
  function submit(input={},old) {
    if(typeof HSRoles!=='undefined'){const perm=HSRoles.require('catalog.edit');if(!perm.ok)return perm;}
    const p={name:'',categoryId:'',spec:'',unit:'个',measure:'件',barcode:'',brand:'',costPrice:0,price:null,wholesalePrice:0,stock:0,safetyStock:0,location:''};
    for(const key of Object.keys(p)) p[key]=input[key]!==undefined?input[key]:(old?.[key]??p[key]);
    const errors=[];
    for(const k of ['name','categoryId','spec','unit','measure','barcode','brand','location']) p[k]=String(p[k]??'').trim();
    if(!p.name) errors.push('请填写商品名称');
    if(!HSStore.state.categories.some(c=>c.id===p.categoryId)) errors.push('请选择有效分类');
    if(!p.unit || !measures.includes(p.measure)) errors.push('请填写单位并选择计量方式');
    for(const [key,label] of [['price','零售价'],['costPrice','进价'],['wholesalePrice','批发价'],['stock','库存'],['safetyStock','安全库存']]) {
      if(key==='stock' && old && p.stock===old.stock && ['米','公斤'].includes(p.measure)) continue;
      if(!Number.isSafeInteger(p[key]) || p[key]<0) errors.push(label+'必须为非负整数'+(key.toLowerCase().includes('price')?'（分）':''));
    }
    if(old && p.stock!==old.stock) errors.push('请在库存管理中调整库存');
    if(errors.length) return {ok:false,errors};
    const products=list(); if(p.barcode && products.some(x=>x.id!==old?.id && x.barcode===p.barcode)) return {ok:false,reason:'条码已被其他商品使用'};
    p.id=old?.id || 'G'+String(Math.max(0,...products.map(x=>Number(x.id.slice(1))||0))+1).padStart(3,'0');
    if(old) products[products.findIndex(x=>x.id===old.id)]=p; else products.push(p);
    HSStore.save({...HSStore.state,products}); return {ok:true,product:p};
  }
  const add=p=>submit(p),update=(id,patch)=>{const old=getById(id);return old?submit(patch,old):{ok:false,reason:'商品不存在'};};
  const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const money=n=>'¥'+(n/100).toLocaleString('zh-CN',{minimumFractionDigits:2,maximumFractionDigits:2});
  function render(el) {
    const cats=HSStore.state.categories,options=cats.map(c=>`<option value="${esc(c.id)}">${esc(c.name)}</option>`).join('');
    el.innerHTML=`<div class="eyebrow">门店工作台 / 商品目录</div><div class="title"><div><h1>商品管理</h1><p>按名称、规格、品牌或条码查找门店商品。</p></div><button class="primary" id="newItem">＋ 新增商品</button></div><section><div class="toolbar"><input id="query" type="search" aria-label="搜索商品" placeholder="搜索名称、规格、品牌、条码"><select id="cat" aria-label="筛选分类"><option value="">全部分类</option>${options}</select><small id="count"></small></div><div class="scroll"><table><thead><tr>${['商品 / 品牌','规格型号','货位','库存','进价','零售价','批发价','操作'].map(x=>`<th>${x}</th>`).join('')}</tr></thead><tbody></tbody></table></div></section><dialog><form><h2></h2><div class="fields"></div><p role="alert"></p><div class="actions"><button type="button" id="cancel">取消</button><button class="primary">保存商品</button></div></form></dialog>`;
    const $=q=>el.querySelector(q),dialog=$('dialog'),form=$('form'); let editing;
    function refresh(){const result=search($('#query').value).filter(x=>!$('#cat').value || x.categoryId===$('#cat').value);$('#count').textContent=`共 ${result.length} 件商品`;
      $('tbody').innerHTML=result.map(x=>`<tr><td><b>${esc(x.name)}</b><small>${esc(x.id)} · ${esc(x.brand)}</small></td><td>${esc(x.spec)}</td><td>${esc(x.location)}</td><td><span class="badge ${x.stock===0?'out':x.stock<x.safetyStock?'low':'good'}">${esc(x.stock)} ${esc(x.unit)}</span></td><td>${money(x.costPrice)}</td><td>${money(x.price)}</td><td>${money(x.wholesalePrice)}</td><td><button data-edit="${esc(x.id)}">编辑</button></td></tr>`).join('') || '<tr><td colspan="8">没有匹配的商品</td></tr>';}
    const fields=[['name','商品名称'],['categoryId','所属分类'],['spec','规格型号'],['brand','品牌'],['barcode','条码'],['location','货位'],['unit','单位'],['measure','计量方式'],['costPrice','进价（元）'],['price','零售价（元）'],['wholesalePrice','批发价（元）'],['stock','库存数量'],['safetyStock','安全库存']];
    const prices=['costPrice','price','wholesalePrice'];
    function open(item){editing=item;form.querySelector('h2').textContent=item?'编辑商品 · '+item.id:'新增商品'; $('[role=alert]').textContent='';
      $('.fields').innerHTML=fields.map(([k,label])=>{let control;
        if(k==='categoryId'||k==='measure') control=`<select name="${k}" required>${k==='categoryId'?'<option value="">请选择分类</option>'+options:measures.map(m=>`<option>${m}</option>`).join('')}</select>`;
        else {const n=prices.includes(k)||['stock','safetyStock'].includes(k);control=`<input name="${k}" ${n?`type="number" min="0" step="${prices.includes(k)?'0.01':'1'}"`:''} ${['price','name','unit'].includes(k)?'required':''} ${item&&k==='stock'?'readonly title="请在库存管理中调整"':''}>`;}
        return `<label>${label}${control}</label>`;}).join('');
      for(const [k] of fields) form.elements[k].value=item?(prices.includes(k)?(item[k]/100).toFixed(2):item[k]):({measure:'件',unit:'个'}[k]??'');dialog.showModal();}
    $('#query').oninput=refresh;$('#cat').onchange=refresh;$('#newItem').onclick=()=>open();$('#cancel').onclick=()=>dialog.close();$('tbody').onclick=e=>{const id=e.target.closest('[data-edit]')?.dataset.edit;if(id)open(getById(id));};
    form.onsubmit=e=>{e.preventDefault();const p=Object.fromEntries(new FormData(form)); for(const k of prices)p[k]=Math.round(Number(p[k])*100);for(const k of ['stock','safetyStock'])p[k]=Number(p[k]);try{const r=editing?update(editing.id,p):add(p);if(!r.ok){$('[role=alert]').textContent=r.reason||r.errors.join('；');return;}dialog.close();refresh();}catch{$('[role=alert]').textContent='无法保存，请检查浏览器本地存储是否可用。';}};refresh();
  }
  globalThis.HSCatalog={list,getById,byCategory,search,lowStock,add,update,render};globalThis.HSView={esc,money};
})();
