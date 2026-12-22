import {test} from 'node:test';
import assert from 'node:assert/strict';
import {boot} from './client-fixture.mjs';
async function setup(){
  const a=await boot();
  Object.assign(a.db.products[0],{name:'Pollo'});
  Object.assign(a.db.products[1],{name:'Salsa de limón',category:'Salsas',control_type:'percent',unit:'%',min_value:20});
  Object.assign(a.db.products[2],{name:'Atún'});
  a.db.snapshots=[['14',{p0:20}],['15',{p0:3,p1:35}],['15',{p0:4}],['21',{p0:0,p2:5,p1:50}]]
    .map(([day,values],i)=>({id:'s'+i,date:'2026-12-'+day,savedAt:'2026-12-'+day+'T10:0'+i+':00Z',values}));
  await a.run('refreshCloud()');a.run('saveBlob=b=>window.reportBlob=b');
  return a;
}
test('seven days inclusive, last saved value per product and day, percentage points and zero',async()=>{
  const a=await setup();
  assert.equal(a.run("analysisDates('7','2026-12-21').join()"),'2026-12-15,2026-12-21');
  a.el('anA').value='2026-12-15';a.el('anA').onchange();
  assert.equal(a.run('anData.counts'),3);assert.equal(a.run('anData.compared'),2);
  const html=a.el('analysisContent').innerHTML;
  for(const v of ['4 kg','0 kg','-4 kg','+15 pp','Sin dato','Sin comparar','Agotado'])assert.ok(html.includes(v),v);
  await a.el('anPdf').click();
  const pdf=Buffer.from(await a.run('reportBlob.arrayBuffer()')).toString('latin1');
  for(const v of ['-4 kg','+15 pp','Sin comparar','Atún','Agotado'])assert.ok(pdf.includes(v),v);
  assert.equal(a.db.writes.length,0);
});
test('daily sheet, category filtered PDF and empty result blocking',async()=>{
  const a=await setup();
  a.el('analysisPeriod').value='day';a.el('analysisPeriod').onchange();
  a.el('anCategory').value='Salsas';a.el('anCategory').onchange();
  assert.equal(a.run('anData.daily'),true);
  await a.el('anPdf').click();
  const pdf=Buffer.from(await a.run('reportBlob.arrayBuffer()')).toString('latin1');
  assert.match(pdf,/Salsa de limón/);assert.match(pdf,/50 %/);assert.doesNotMatch(pdf,/Pollo/);
  a.el('anFilter').value='low';a.el('anFilter').onchange();
  assert.equal(a.el('anPdf').disabled,true);assert.equal(a.run('anData'),null);
});
test('reversed dates normalize, filters and multi-page layout',async()=>{
  const a=await setup();
  a.el('anA').value='2026-12-21';a.el('anB').value='2026-12-15';a.el('anB').onchange();
  assert.equal(a.el('anA').value,'2026-12-15');
  a.el('anFilter').value='down';a.el('anFilter').onchange();
  assert.equal(a.run('anData.rows.length'),1);
  const pdf=Buffer.from(await a.run('analysisPDF({...anData,rows:Array(85).fill(anData.rows[0])}).arrayBuffer()')).toString('latin1');
  assert.equal(pdf.match(/Pollo/g).length,85);assert.ok(pdf.match(/Estado final/g).length>1);
});
