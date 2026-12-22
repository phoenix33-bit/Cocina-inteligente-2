import assert from 'node:assert/strict';
import test from 'node:test';
import {boot} from './client-fixture.mjs';
const file=(b,name='test.json')=>new File([typeof b==='string'?b:JSON.stringify(b)],name);
function local(){
  return {v:3,cats:['Prueba'],products:[{id:'p12',name:'Mayo',cat:'Prueba',type:'percent',unit:'%',min:25}],
    snapshots:[{date:'2026-11-15',savedAt:1794773000000,values:{p12:null}},
      {date:'2026-11-16',savedAt:1794859400000,values:{p12:0}}],recipes:[],checks:{'2026-11-16':{p12:1794859400000}}};
}
async function setup(role='admin'){
  const a=await boot({role});
  a.doc.calls=[];a.doc.files=[];a.doc.stamp='one';
  a.run("saveBlob=b=>document.files.push(b);window.standard=cloudClient.rpc.bind(cloudClient);"+
    "cloudClient.rpc=async(n,arg)=>{if(n!=='kitchen_v0910_restore')return standard(n,arg);"+
    "document.calls.push(arg);if(document.fail)return {error:{code:document.fail}};"+
    "if(!arg.p_doc)return {data:{stamp:document.stamp}};"+
    "return {data:{key:'ok',stamp:'one',applied:!!arg.p_expected,add:{products:document.same?0:1,cats:0,snapshots:0,checks:0,values:0,recipes:0,photos:0,orders:0,events:0}}}}");
  a.preview=async (source=local())=>{
    a.el('importFile').files=[file(source)];
    await a.el('importFile').onchange();
  };
  return a;
}
test('legacy v3 preserves missing amounts, zero and checks while excluding profiles and settings',async()=>{
  const a=await setup();
  await a.preview({...local(),settings:{wa:'private'},profiles:[{role:'admin'}]});
  const doc=a.doc.calls[0].p_doc;
  assert.equal(doc.legacy,true);assert.equal(doc.snapshots[0].values.p12,null);assert.equal(doc.snapshots[1].values.p12,0);
  assert.equal(doc.checks.length,1);assert.equal(doc.products[0].active,true);assert.equal(doc.products[0].controlEvery,7);
  assert.ok(!('settings' in doc||'profiles' in doc));assert.equal(a.doc.calls[0].p_expected,null);
  assert.match(a.el('restorePreview').innerHTML,/2026-11-15/);
  await a.el('restoreCancel').click();assert.equal(a.run('restorePlan'),null);assert.equal(a.doc.calls.length,1);
});
test('bad JSON, wrong environment, duplicates, invalid dates, percent and missing links stop before any RPC',async()=>{
  const a=await setup();
  for(const edit of [d=>d.v=2,d=>d.environment='PROD',d=>d.products.push(d.products[0]),d=>d.products[0].id='__proto__',
    d=>d.snapshots.push(d.snapshots[0]),d=>d.snapshots[0].date='2026-02-30',d=>d.snapshots[0].values.p12=101,
    d=>d.snapshots[0].values.p12='0',d=>d.snapshots[0].values.p13=0,d=>d.checks=null,d=>d.products[0].cat='missing']){
    const d=local();edit(d);
    await a.preview(d);assert.equal(a.run('restorePlan'),null);
  }
  await a.preview('{"');assert.equal(a.doc.calls.length,0);
  a.doc.big={name:'test.json',size:12*1024*1024+1};
  await assert.rejects(a.run('parseBackup(document.big)'),/12 MB/);
});
test('fresh export round-trips, checksum catches a valid-looking edit',async()=>{
  const a=await setup();
  await a.el('exportData').click();
  const copy=JSON.parse(await a.doc.files[0].text());
  assert.equal(copy.checksum.length,64);assert.equal(copy.environment,'TEST');
  await a.preview(copy);assert.equal(a.doc.calls.length,1);
  copy.products[0].min=9;await a.preview(copy);
  assert.match(a.el('restoreStatus').textContent,/cambió/);assert.equal(a.doc.calls.length,1);
  assert.equal(a.run('restorePlan'),null);
});
test('only admin can preview, no restore when offline or with a stock draft',async()=>{
  const editor=await setup('editor');
  assert.equal(editor.el('restoreBox').hidden,true);
  await editor.preview();assert.equal(editor.doc.calls.length,0);
  const a=await setup();
  a.run('navigator.onLine=false');await a.preview();a.run("navigator.onLine=true;stockDrafts.day={p0:'2'}");await a.preview();
  assert.equal(a.doc.calls.length,0);
});
test('review, download and explicit confirmation are separate. No write on cancel or double tap',async()=>{
  const a=await setup();
  await a.preview();await a.el('restoreApply').click();assert.equal(a.doc.calls.length,1);
  await a.el('restoreSafety').click();
  assert.equal(a.doc.files.length,1);assert.equal(a.doc.calls[1].p_doc,null);
  const safety=JSON.parse(await a.doc.files[0].text());
  assert.equal(safety.products.length,3);assert.notEqual(safety.products[0].id,'p12');
  a.run('confirm=()=>false');await a.el('restoreApply').click();assert.equal(a.doc.calls.length,2);
  a.run('confirm=()=>true');await Promise.all([a.el('restoreApply').click(),a.el('restoreApply').click()]);
  assert.equal(a.doc.calls.length,3);assert.equal(a.doc.calls[2].p_expected,'ok');
  assert.equal(a.run('restorePlan'),null);assert.match(a.el('restoreStatus').textContent,/completada/);
});
test('stale preview, incomplete safety copy, access reset and no-op preview cannot commit',async()=>{
  const a=await setup();
  await a.preview();a.doc.stamp='two';await a.el('restoreSafety').click();assert.equal(a.run('restorePlan'),null);
  assert.equal(a.doc.files.length,0);assert.match(a.el('restoreStatus').textContent,/cambios/);
  a.doc.stamp='one';await a.preview();a.db.changesLeft=2;await a.el('restoreSafety').click();
  assert.equal(a.run('restorePlan'),null);assert.equal(a.doc.files.length,0);
  a.doc.same=true;await a.preview();assert.equal(a.run('restorePlan'),null);assert.equal(a.el('restoreActions').hidden,true);
  a.doc.same=false;await a.preview();a.run('resetKitchenCloudSession()');
  assert.equal(a.run('restorePlan'),null);assert.equal(a.el('restorePreview').innerHTML,'');
  assert.ok(a.doc.calls.every(x=>x.p_expected===null));
});
test('late conflict after safety copy requires a new preview',async()=>{
  const a=await setup();await a.preview();await a.el('restoreSafety').click();
  a.doc.fail='KC110';await a.el('restoreApply').click();
  assert.equal(a.run('restorePlan'),null);assert.match(a.el('restoreStatus').textContent,/cambios/);
  await a.el('restoreApply').click();assert.equal(a.doc.calls.length,3);
});
test('incomplete recipes, missing images or orders blocked. Buyer grants excluded',async()=>{
  const a=await setup();await a.el('exportData').click();
  const b=JSON.parse(await a.doc.files[0].text());delete b.checksum;delete b.backupFormat;
  b.bestelling.buyers=[{user_id:'user'}];b.bestelling.events=[{command:{action:'grant'},order_id:null}];
  await a.preview(b);assert.equal(a.doc.calls[0].p_doc.events.length,0);
  assert.equal(a.doc.calls[0].p_doc.buyers,undefined);
  await a.preview({...b,recipes:[{id:'r'}]});await a.preview({...b,photos:[{kind:'product',id:'p0',thumb:'AA=='}]});
  b.bestelling.orders=[{product:'missing'}];await a.preview(b);assert.equal(a.doc.calls.length,1);
});
