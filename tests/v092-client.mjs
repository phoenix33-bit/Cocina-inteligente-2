import {test} from 'node:test';
import assert from 'node:assert/strict';
import {boot} from './client-fixture.mjs';

const date='2026-12-19';
const posted=(id='admin-count',values={p0:10},time='16:52:20')=>({
  id,values,date,createdBy:'admin',savedAt:date+'T'+time+'-04:00'
});
const fields=row=>row.children.flatMap(c=>[c,...fields(c)]);
const text=row=>[row,...fields(row)].map(n=>n.textContent).join(' ');
function find(row,label){
  const item=fields(row).find(n=>n.textContent===label&&!n.hidden);
  assert.ok(item,'Missing '+label+' in '+text(row));return item;
}
async function start(storage){
  const ui=await boot({storage});
  ui.db.authors={admin:'Administrador',editor:'Editor · Prueba'};
  ui.el('stockDate').value=date;
  ui.run("showTab('stock')");
  return {...ui,panel:ui.el('draftReview'),save:()=>ui.el('saveStock').click()};
}
function draft(ui){ui.run("setStock('p0',8);setStock('p1',5)")}
function publish(ui,snapshot=posted()){
  ui.db.snapshots.push(snapshot);ui.db.revision+='!';
}
test('10 kg vs 8 kg: saving without manual refresh blocks; keeping 10 sends just the fish',async()=>{
  const ui=await start();draft(ui);publish(ui);
  await ui.run('checkRemote()');
  assert.equal(ui.el('syncBanner').style.display,'flex');
  await ui.save();
  assert.equal(ui.db.writes.length,0);
  assert.equal(ui.el('saveStock').disabled,true);
  assert.match(text(ui.panel),/Conflicto de inventario.*Administrador.*10 kg.*8 kg.*-2 kg/);
  assert.doesNotMatch(text(ui.panel),/Producto 1/);
  find(ui.panel,'Conservar 10 kg').click();
  assert.equal(ui.panel.hidden,true);assert.equal(ui.el('saveStock').disabled,false);await ui.save();
  const args=ui.db.writes[0];assert.equal(JSON.stringify(args.p_values),'{"p1":5}');
  assert.equal(args.p_expected.p1.countId,null);
});
test('manual refresh and confirmation do not silently adopt later changes',async()=>{
  const ui=await start();draft(ui);publish(ui);await ui.run('manualCloudRefresh()');
  find(ui.panel,'Confirmar mis 8 kg').click();
  assert.equal(ui.db.writes.length,0);assert.equal(ui.el('saveStock').disabled,false);
  publish(ui,posted('second',{p0:11},'16:53:10'));
  ui.db.reject='KC092';await ui.save();
  assert.equal(ui.db.writes[0].p_expected.p0.countId,'admin-count');
  assert.equal(ui.el('saveStock').disabled,true);
  assert.match(text(ui.panel),/11 kg.*8 kg.*-3 kg/);
  find(ui.panel,'Confirmar mis 8 kg').click();ui.db.reject=false;await ui.save();
  const request=ui.db.writes[1];assert.equal(request.p_expected.p0.countId,'second');
  assert.equal(request.p_values.p0,8);assert.equal(request.p_values.p1,5);
  assert.notEqual(request.p_request_id,ui.db.writes[0].p_request_id);
});
test('race with no notification: a rejected save can be corrected to zero',async()=>{
  const ui=await start();draft(ui);publish(ui);
  ui.db.reject='KC092';await ui.save();
  assert.equal(ui.db.writes[0].p_expected.p0.countId,null);
  assert.equal(ui.run('cloudPending'),null);assert.equal(ui.run('countLocked'),false);
  find(ui.panel,'Revisar cantidad').click();
  const input=fields(ui.panel).find(x=>x.id==='input');
  input.value='-1';find(ui.panel,'Aplicar al borrador').click();
  assert.equal(ui.el('saveStock').disabled,true);
  input.value='0';find(ui.panel,'Aplicar al borrador').click();ui.db.reject=false;await ui.save();
  assert.equal(ui.db.writes[1].p_values.p0,0);assert.equal(ui.db.writes[1].p_values.p1,5);
});
test('same-tab reload preserves the draft baseline, not the newly loaded count',async()=>{
  const a=await start();draft(a);
  const b=await start(a.storage);publish(b);await b.run('refreshCloud()');
  assert.equal(b.el('saveStock').disabled,true);
  find(b.panel,'Confirmar mis 8 kg').click();
  const c=await start(b.storage);publish(c);await c.run('refreshCloud()');
  assert.equal(c.el('saveStock').disabled,false);await c.save();
  assert.equal(c.db.writes[0].p_expected.p0.countId,'admin-count');
});
test('another day or another product does not invalidate a draft',async()=>{
  const ui=await start();draft(ui);
  publish(ui,{...posted(),date:'2026-12-18'});publish(ui,posted('other-product',{p2:10}));
  await ui.run('checkRemote()');await ui.save();
  assert.equal(ui.db.writes.length,1);assert.equal(ui.db.writes[0].p_values.p0,8);
  assert.equal(ui.panel.hidden,true);
});
test('two affected items must both be reviewed; keep both creates no extra record',async()=>{
  const ui=await start();draft(ui);publish(ui,posted('together',{p0:10,p1:5}));
  await ui.run('refreshCloud()');find(ui.panel,'Conservar 10 kg').click();
  assert.equal(ui.el('saveStock').disabled,true);
  find(ui.panel,'Conservar 5 kg').click();
  assert.equal(ui.panel.hidden,true);assert.equal(ui.el('saveStock').disabled,true);
  await ui.save();assert.equal(ui.db.writes.length,0);
});
test('an older draft with catalog metadata but no count baseline must be reviewed',async()=>{
  const a=await start();draft(a);
  const key='kitchen-v09-draft:fixture',state=JSON.parse(a.storage.get(key));
  delete state.meta[date].p0.countId;a.storage.set(key,JSON.stringify(state));
  const b=await start(a.storage);
  assert.equal(b.el('saveStock').disabled,true);
  assert.match(text(b.panel),/Producto 0/);assert.doesNotMatch(text(b.panel),/Producto 1/);
});
test('a stale retry cannot bypass review when refresh is temporarily offline',async()=>{
  const ui=await start();draft(ui);publish(ui);
  ui.db.onSave=()=>{ui.db.offline=true;return {error:{code:'KC092'}}};
  await ui.save();await ui.save();assert.equal(ui.db.writes.length,1);
  ui.db.offline=false;await ui.save();assert.equal(ui.db.writes.length,1);
  assert.match(text(ui.panel),/Conservar 10 kg/);
});
test('history separates authors, uses safe labels and follows server order even within one millisecond',async()=>{
  const ui=await start();
  ui.db.authors.editor='Editor · <Ejemplo>';
  publish(ui,posted('z',{p0:10},'16:52:20.001112'));
  publish(ui,{...posted('a',{p0:8,p1:5},'16:52:20.001223'),createdBy:'editor'});
  await ui.run('refreshCloud()');
  assert.equal(ui.el('historyPick').value,'a');
  const detail=ui.el('historyDetail').innerHTML;
  assert.match(detail,/Editor · &lt;Ejemplo&gt;.*8 kg.*10.*Administrador/);
  assert.equal(ui.run("lastVal('p0').v"),8);
  assert.equal(ui.run("activeSnap('2026-12-19').values.p0"),8);
  ui.el('historyPick').value='z';ui.el('historyPick').onchange();
  assert.match(ui.el('historyDetail').innerHTML,/Administrador.*10 kg/);
  await ui.run('refreshCloud()');draft(ui);await ui.save();
  assert.equal(ui.db.writes[0].p_expected.p0.countId,'a');
});
test('approval rechecks the same product even when preceded by unrelated snapshots',async()=>{
  const ui=await start();publish(ui);publish(ui,posted('fish',{p1:4},'16:53:00'));
  await ui.run('refreshCloud()');draft(ui);
  publish(ui,posted('new-chicken',{p0:12},'16:54:00'));
  await ui.run('manualCloudRefresh()');
  find(ui.panel,'Confirmar mis 8 kg').click();await ui.save();
  const meta=ui.db.writes[0].p_expected;
  assert.equal(meta.p0.countId,'new-chicken');assert.equal(meta.p1.countId,'fish');
});

