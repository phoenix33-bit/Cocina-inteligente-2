import {test} from 'node:test';
import assert from 'node:assert/strict';
import {boot} from './client-fixture.mjs';

async function sauce(yq=1){
  const a=await boot();
  a.db.recipes=[{id:'s',name:'Salsa de ajo',yq,yu:'L',items:[
    {n:'Ajo',q:50,u:'g'},{n:'Mayonesa',q:800,u:'g'},{n:'Limón',q:100,u:'ml'}
  ]}];
  await a.run('refreshCloud()');
  a.run("rcOpen('s');window.open=url=>window.shared=decodeURIComponent(url)");
  const type=(id,v)=>{const field=a.el(id);field.value=v;field.oninput();return a.el('rcRows').innerHTML};
  return {...a,type};
}
test('typing updates the three ingredients, yield and sharing without rebuilding the dialog',async()=>{
  const a=await sauce(),modal=a.el('modal').innerHTML;
  const rows=a.type('rcN','3');
  for(const qty of ['150 g','2.4 kg','300 ml'])assert.ok(rows.includes(qty));
  assert.equal(a.el('rcQ').value,'3');
  assert.equal(a.el('modal').innerHTML,modal);
  a.el('rcWa').click();assert.match(a.run('shared'),/2\.4 kg/);
  assert.match(a.type('rcN','32'),/1\.6 kg/);
  assert.equal(a.run('data.recipes[0].items[0].q'),50);
  assert.equal(a.db.writes.length,0);
});
test('empty or invalid fields hide stale values and editing either field recovers immediately',async()=>{
  const a=await sauce(2);
  for(const v of ['','0','-2','1..3']){
    assert.doesNotMatch(a.type('rcN',v),/800 g/);
    assert.equal(a.el('rcQ').value,'');
    assert.ok(a.el('rcPdf').disabled&&a.el('rcWa').disabled);
  }
  assert.match(a.type('rcQ','3'),/1\.2 kg/);
  assert.equal(a.el('rcN').value,'1.5');
  assert.ok(!a.el('rcPdf').disabled&&!a.el('rcWa').disabled);
  assert.match(a.type('rcN','0,5'),/400 g/);
  assert.equal(a.el('rcN').value,'0,5');
  assert.equal(a.el('rcQ').value,'1');
});
test('batches still work without a recipe yield',async()=>{
  const a=await sauce(null);
  assert.doesNotMatch(a.el('modal').innerHTML,/id="rcQ"/);
  assert.match(a.type('rcN','1.5'),/75 g/);
});
test('scaled metric ingredients switch units in both directions, including PDF and WhatsApp',async()=>{
  const a=await sauce();
  a.run("data.recipes[0].items[2].q=800;window.saveBlob=b=>window.pdf=b;rcOpen('s')");
  const rows=a.type('rcN','2');
  for(const qty of ['100 g','1.6 kg','1.6 L'])assert.ok(rows.includes(qty));
  a.el('rcWa').click();
  a.el('rcPdf').click();
  const pdf=await a.run('pdf.text()');
  for(const qty of ['1.6 kg','1.6 L']){
    assert.ok(a.run('shared').includes(qty));
    assert.ok(pdf.includes(qty));
  }
  const one=a.type('rcN','1');
  assert.ok(one.includes('800 g')&&one.includes('800 ml'));
  assert.equal(a.run('data.recipes[0].items[1].u'),'g');
  assert.equal(a.db.writes.length,0);
});
test('metric thresholds preserve small gram differences and leave counts alone',async()=>{
  const a=await sauce();
  for(const [qty,unit,result] of [[999.99,'g','999.99 g'],[1000,'g','1 kg'],[1000,'ml','1 L'],
    [1001,'g','1.001 kg'],[1234.56,'ml','1.23456 L'],[1600,'unid.','1600 unid.']]){
    assert.equal(a.run("rcAmount("+qty+",'"+unit+"')"),result);
  }
});
