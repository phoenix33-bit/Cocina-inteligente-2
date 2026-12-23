import {test} from 'node:test';
import assert from 'node:assert/strict';
import {boot,wait} from './client-fixture.mjs';
const a='2026-12-19',b='2026-12-20';
function pick(ui,date){
  ui.el('stockDate').value=date;
  ui.el('stockDate').onchange();
}
const row=(ui,day)=>ui.el('dashDraftRows').children.find(r=>r.dataset.day===day);

test('Stock date uses the local calendar even when locale formatting varies',async()=>{
  const ui=await boot();
  assert.equal(ui.run("today(new Date(2026,0,3,23,59))"),'2026-01-03');
  pick(ui,a);
  assert.match(ui.el('saveState').textContent,/19\/12\/2026/);
});

test('Resume a zero draft after reload with another date selected, then save only its day',async()=>{
  const first=await boot();
  pick(first,a);first.run("setStock('p0',0)");
  pick(first,b);first.run("setStock('p0','1,5')");
  const ui=await boot({storage:first.storage});
  assert.equal(ui.el('dashDraftRows').children.length,2);
  assert.equal(ui.el('stockDraftRows').children.length,1);
  ui.el('stockSearch').value='sal';ui.el('filterCategory').value='otras';
  row(ui,a).click();
  assert.equal(ui.el('stockDate').value,a);
  assert.equal(ui.el('stockSearch').value,'');
  assert.equal(ui.el('filterCategory').value,'all');
  assert.match(ui.el('stockItems').innerHTML,/data-value="p0" value="0"/);
  assert.equal(ui.db.writes.length,0);
  await ui.el('saveStock').click();
  assert.equal(ui.db.writes[0].p_stock_date,a);
  assert.equal(ui.db.writes[0].p_values.p0,0);
  assert.equal(ui.el('saveStock').hidden,true);
  assert.equal(row(ui,a),undefined);
  row(ui,b).click();
  assert.equal(ui.el('stockDate').value,b);
  assert.equal(ui.el('saveStock').disabled,false);
  await ui.el('saveStock').click();
  assert.equal(ui.db.writes[1].p_values.p0,1.5);
  assert.equal(ui.db.writes[1].p_stock_date,b);
  assert.equal(ui.el('dashDrafts').hidden,true);
  assert.equal(ui.el('stockDraftDates').hidden,true);
});

test('Unconfirmed send cannot be switched to another draft, even after reload',async()=>{
  const ui=await boot();
  pick(ui,a);ui.run("setStock('p0',3)");
  pick(ui,b);ui.run("setStock('p1',5)");
  ui.db.offline=true;await ui.el('saveStock').click();
  const retry=await boot({storage:ui.storage});
  row(retry,a).click();
  assert.equal(retry.el('stockDate').value,b);
  row(retry,b).click();
  assert.equal(retry.db.writes.length,0);
  await retry.el('saveStock').click();
  assert.equal(JSON.stringify(ui.db.writes),JSON.stringify(retry.db.writes));
  assert.ok(row(retry,a));
});

test('Visible or filtered invalid quantities block the entire save until repaired',async()=>{
  const ui=await boot();
  pick(ui,b);
  ui.run("setStock('p1',7);prod('p0').type='percent'");
  for(const str of ['-1','1.2,3','1,','1e3','101',' ','<x>']){
    ui.run("setStock('p0',"+JSON.stringify(str)+")");
    ui.el('stockSearch').value='Producto 1';
    ui.run("renderStock()");
    assert.equal(ui.el('saveStock').disabled,true);
    assert.equal(ui.el('fixQuantity').hidden,false);
    await ui.run('saveCloudCount()');
    assert.equal(ui.db.writes.length,0);
    ui.el('fixQuantity').click();
    assert.equal(ui.el('stockSearch').value,'');
    assert.doesNotMatch(ui.el('stockItems').innerHTML,/<x>/);
  }
  ui.run("setStock('p0','99,5')");
  await ui.el('saveStock').click();
  assert.equal(ui.db.writes[0].p_values.p0,99.5);
  assert.equal(ui.db.writes[0].p_values.p1,7);
});

test('Returning to an older draft keeps its conflict baseline and clears links on logout',async()=>{
  const ui=await boot();
  pick(ui,a);ui.run("setStock('p0',2)");
  pick(ui,b);
  ui.db.snapshots=[{id:'newer',date:a,savedAt:a+'T10:20:30Z',values:{p0:10}}];
  await ui.run('refreshCloud()');
  row(ui,a).click();
  assert.equal(ui.el('draftReview').hidden,false);
  assert.equal(ui.el('saveStock').disabled,true);
  assert.equal(ui.db.writes.length,0);
  ui.run('resetKitchenCloudSession()');
  assert.equal(ui.el('dashDraftRows').children.length,0);
  assert.equal(ui.el('stockDraftRows').children.length,0);
});


test('reloading again while the profile is offline preserves all days and the original pending request',async()=>{
  const first=await boot();
  pick(first,a);first.run("setStock('p0',0)");
  pick(first,b);first.run("setStock('p1','1,5')");
  first.db.offline=true;
  await first.el('saveStock').click();
  const expected=JSON.stringify(first.db.writes);
  const offline=await boot({storage:first.storage,failLoad:true});
  assert.equal(offline.el('retryPanel').hidden,false);
  assert.equal(offline.run('hasDraft()'),false);
  offline.dispatch('pagehide');
  const retry=await boot({storage:first.storage});
  assert.ok(row(retry,a));assert.ok(row(retry,b));
  assert.equal(retry.db.writes.length,0);
  await retry.el('saveStock').click();
  assert.equal(JSON.stringify(retry.db.writes),expected);
  assert.equal(retry.run("stockDrafts['2026-12-19'].p0"),'0');
});

test('a failed startup followed by pagehide preserves a draft until explicit discard',async()=>{
  const first=await boot();
  pick(first,a);first.run("setStock('p0','0')");
  const offline=await boot({storage:first.storage,failLoad:true});
  offline.dispatch('pagehide');
  offline.db.failLoad=false;
  await offline.el('retryLoad').click();
  await wait();
  assert.equal(offline.run("stockDrafts['2026-12-19']?.p0"),'0');
  offline.el('newCount').click();offline.dispatch('pagehide');
  assert.equal(offline.storage.has('kitchen-v09-draft:fixture'),false);
});
