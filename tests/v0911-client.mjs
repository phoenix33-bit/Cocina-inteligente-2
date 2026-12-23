// Exercise navigation, drafts and daily totals with the offline Test adapter.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {boot} from './client-fixture.mjs';

const day='2026-12-20';

test('Resumen and Stock count distinct active products by local day, including zero', async()=>{
  const {db,run,el}=await boot({size:5});
  db.products[4].is_active=false;
  db.snapshots=[
    {id:'a',date:day,savedAt:day+'T08:00:00-04:00',values:{p0:1,p1:0,p2:null,p4:1}},
    {id:'b',date:day,savedAt:day+'T10:00:00-04:00',values:{p0:9,p3:1}},
    {id:'c',date:'2026-12-21',savedAt:'2026-12-21T08:00:00-04:00',values:{p2:3}}
  ];
  el('stockDate').value=el('dashDate').value=day;
  await run('refreshCloud()');
  run("showTab('dashboard')");
  assert.equal(el('kProducts').textContent,4);
  assert.equal(el('kCounted').textContent,3);
  assert.equal(el('dayRate').textContent,'75%');
  assert.equal(el('kOut').textContent,1);
  assert.equal(el('kLow').textContent,1);
  assert.doesNotMatch(el('alertList').innerHTML,/Producto [024]/);
  el('goStock').click();
  assert.match(el('ckProg').innerHTML,/3 de 4/);
  el('dashDate').value='2026-12-21';
  el('dashDate').onchange();
  assert.equal(el('dayRate').textContent,'25%');
  el('dashDate').value='2026-12-22';
  el('dashDate').onchange();
  assert.equal(el('dayRate').textContent,'0%');
  assert.match(el('kDate').textContent,/Sin conteos/);
  assert.equal(db.writes.length,0);
});

test('Completion never rounds up to 100% while an item remains uncounted',async()=>{
  const {run}=await boot();
  assert.equal(run('dayCoverage([],{}).rate'),0);
  assert.equal(run("dayCoverage([{id:'p'}],{p:''}).counted"),0);
  assert.equal(run("dayCoverage([{id:'p'}],{p:0}).rate"),100);
  assert.equal(run("dayCoverage(Array.from({length:250},(_,id)=>({id})),Array(249).fill(1)).rate"),99);
});

test('Account, More, and navigation close each other and keep the pending badge admin-only',async()=>{
  const {run,el,doc}=await boot({role:'admin'});
  run('setUserBadge(3)');
  assert.equal(el('accessBadge').textContent,'3');
  assert.equal(el('moreBadge').textContent,'3');
  assert.equal(el('moreBadge').hidden,false);
  assert.equal(el('usersNav').hidden,false);
  assert.equal(el('backupNav').hidden,false);
  el('account').open=true;
  el('moreToggle').click();
  assert.equal(el('account').open,false);
  assert.ok(el('kitchenNav').classList.contains('expanded'));
  doc.events.keydown({key:'Escape'});
  assert.ok(!el('kitchenNav').classList.contains('expanded'));
  el('moreToggle').click();
  run("showTab('backup')");
  assert.ok(!el('kitchenNav').classList.contains('expanded'));
  assert.ok(el('moreToggle').classList.contains('active'));
  el('productSearch').value='privado';
  run('toggleAddPanel(true);resetKitchenCloudSession()');
  assert.equal(el('productSearch').value,'');
  assert.equal(el('addPanel').hidden,true);
  assert.equal(el('moreBadge').hidden,true);
  assert.equal(el('moreBadge').textContent,'');
  assert.equal(el('accessBadge').textContent,'');
  assert.equal(el('usersNav').hidden,true);
  assert.equal(el('backupNav').hidden,true);
});

test('Editor navigation skips protected pages and never shows an approval badge',async()=>{
  const {run,el,doc}=await boot();
  const pages=['stock','users','backup'].map(el);
  doc.querySelectorAll=s=>s==='.page'?pages:[];
  run("showTab('stock');setUserBadge(1);showTab('users');showTab('backup')");
  assert.equal(el('moreBadge').hidden,true);
  assert.equal(el('accessBadge').textContent,'');
  assert.ok(el('stock').classList.contains('active'));
  assert.ok(!el('moreToggle').classList.contains('active'));
  assert.equal(el('backupNav').hidden,true);
  assert.equal(el('usersNav').hidden,true);
});

test('Product filter matches accented names, categories and aliases, retaining role-specific actions',async()=>{
  for(const role of ['admin','editor']){
    const {el,run,db}=await boot({role});
    Object.assign(db.products[0],{name:'Limón & ajo',aliases:'Cítrico'});
    await run('refreshCloud()');
    run("showTab('products')");
    const filter=q=>{
      el('productSearch').value=q;
      el('productSearch').oninput();
      return el('productList').innerHTML;
    };
    for(const q of ['  LIMON ','CITRICO']){
      const list=filter(q);
      assert.match(list,/Limón &amp; ajo/);
      assert.doesNotMatch(list,/Producto 1/);
      assert.equal(list.includes('data-archive-product'),role==='admin');
    }
    assert.match(filter('carnes'),/Producto 2/);
    assert.match(filter('menta'),/Sin coincidencias/);
    el('addPanel').hidden=true;
    el('productToggle').click();
    assert.equal(el('addPanel').hidden,false);
    el('productToggle').click();
    assert.equal(el('addPanel').hidden,true);
    assert.equal(db.writes.length,0);
  }
});

test('Switching tabs keeps a zero draft separate from progress and only enables one save',async()=>{
  const {el,run,db}=await boot();
  el('stockDate').value=el('dashDate').value=day;
  run("showTab('stock');setStock('p0',0);showTab('products');showTab('dashboard')");
  assert.equal(el('dayRate').textContent,'0%');
  el('goStock').click();
  assert.equal(db.writes.length,0);
  assert.match(el('stockItems').innerHTML,/data-value="p0" value="0"/);
  assert.equal(el('saveStock').disabled,false);
  assert.match(el('ckProg').innerHTML,/0 de 3/);
  await el('saveStock').click();
  assert.equal(db.writes.length,1);
  assert.equal(db.writes[0].p_values.p0,0);
  assert.equal(el('saveStock').hidden,true);
  assert.equal(el('newCount').disabled,false);
  run("showTab('recipes');showTab('stock')");
  assert.equal(el('saveStock').hidden,true);
  el('newCount').click();
  assert.equal(el('saveStock').hidden,false);
  assert.equal(el('saveStock').disabled,true);
  assert.equal(db.writes.length,1);
});
