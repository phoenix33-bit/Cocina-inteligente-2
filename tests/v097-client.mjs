import {test} from 'node:test';
import assert from 'node:assert/strict';
import {boot} from './client-fixture.mjs';
async function setup(){
  const a=await boot();
  const names=['Ajo','Mayonesa','Limón'];
  a.db.products.forEach((p,i)=>Object.assign(p,{name:names[i],unit:i===2?'L':'kg'}));
  a.db.snapshots=[
    {id:'old',date:'2026-12-19',savedAt:'2026-12-19T15:00:00Z',values:{p0:.2,p1:6,p2:.5}},
    {id:'new',date:'2026-12-21',savedAt:'2026-12-21T15:00:00Z',values:{p1:2}}
  ];
  a.db.recipes=[{id:'s',name:'Salsa de ajo',yq:1,yu:'L',items:names.map((n,i)=>({
    n,pid:'p'+i,q:[50,800,100][i],u:i===2?'ml':'g'
  }))}];
  await a.run('refreshCloud()');
  a.run("const salsa=data.recipes[0];rcOpen('s');window.open=url=>window.shared=decodeURIComponent(url);saveBlob=b=>window.pdf=b");
  return a;
}
test('three batches use last count per product, agree in PDF and message, never deduct',async()=>{
  const a=await setup(),before=a.run('JSON.stringify(data.snapshots)');
  a.el('rcN').value='3';a.el('rcN').oninput();
  const rows=a.el('rcRows').innerHTML;
  for(const text of ['150 g','200 g','2.4 kg','2 kg','Faltan 400 g','300 ml','500 ml','19/12/2026','21/12/2026'])assert.ok(rows.includes(text),text);
  assert.equal(rows.match(/Suficiente/g).length,2);
  a.el('rcWa').click();assert.match(a.run('shared'),/Mayonesa: 400 g/);
  await a.el('rcPdf').click();
  assert.match(await a.run('pdf.text()'),/Faltan 400 g/);
  a.el('rcQ').value='2.5';a.el('rcQ').oninput();
  assert.equal(a.el('rcRows').innerHTML.match(/Suficiente/g).length,3);
  assert.equal(a.run('JSON.stringify(data.snapshots)'),before);
  assert.equal(a.db.writes.length,0);
});
test('differentiate unknown, archived, incompatible, zero and missing counts',async()=>{
  const a=await setup();
  const state=()=>a.run('recipeStock(salsa,1)[0].state');
  a.run("salsa.items[0].pid=null");assert.equal(state(),'Sin vincular');
  a.run("salsa.items[0].pid='removed'");assert.equal(state(),'Producto archivado');
  a.run("salsa.items[0].pid='p0';salsa.items[0].u='ml'");assert.equal(state(),'Unidad incompatible');
  a.run("salsa.items[0].u='g';data.snapshots[0].values.p0=0");assert.equal(state(),'Faltan 50 g');
  a.run("data.snapshots=[]");assert.equal(state(),'Sin conteo');
});
test('two lines using one product give one combined shortage, including mixed mass units',async()=>{
  const a=await setup();
  a.run("salsa.items.push({pid:'p0',q:0.151,u:'kg'})");
  assert.equal(a.run("rcMissing(salsa,1).join()"),'Ajo: 1 g');
  assert.equal(a.run("recipeStock(salsa,1)[3].state"),'Faltan 1 g (total)');
});
test('pack size, percentages and unique accent-insensitive aliases',async()=>{
  const a=await setup();
  assert.equal(a.run("rcMatch('limon').id"),'p2');
  a.run("prod('p0').alias='Limon, garlic';Object.assign(prod('p1'),{unit:'baldes',packQty:1.5,packUnit:'kg'})");
  assert.equal(a.run("rcMatch('limon')"),null);
  assert.equal(a.run("rcMatch('Garlic').id"),'p0');
  assert.equal(a.run('recipeStock(salsa,3)[1].stock'),'3 kg');
  a.run("prod('p1').type='percent'");
  assert.equal(a.run('recipeStock(salsa,3)[1].state'),'Unidad incompatible');
});
test('explicit editor selection sends the product ID without altering stock',async()=>{
  const a=await setup();
  a.run("rcEdit('s');window.saveShared=async(m,args)=>{window.payload=args.p_record;return false}");
  const fields={'.in':{value:'Ajo'},'.iq':{value:'50',validity:{}},'.iu':{value:'g'},'.ilink':{value:'p0'},'.inote':{value:''}};
  const row={querySelector:k=>fields[k]};
  a.doc.querySelectorAll=k=>k==='#rItems .irow'?[row]:[];
  a.el('rName').value='Salsa';
  await a.el('rSave').click();
  assert.equal(a.run('payload.items[0].pid'),'p0');
  fields['.ilink'].value='';
  await a.el('rSave').click();
  assert.equal(a.run('payload.items[0].pid'),null);
  assert.equal(a.db.writes.length,0);
});
