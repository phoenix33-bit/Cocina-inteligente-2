import {test} from 'node:test';
import assert from 'node:assert/strict';
import {boot} from './client-fixture.mjs';

const ready = {configured:true,channel:'Gmail',destination:'cab…@gmail.com'};
async function setup(role='admin'){
  const a=await boot({role}),calls=[];
  a.run('cloudClient').functions={invoke:async(name,{body})=>{
    calls.push({name,body});return {data:ready};
  }};
  return {...a,calls};
}

test('only an administrator can inspect the notice destination and send an explicit test',async()=>{
  const editor=await setup('editor');
  assert.equal(editor.el('noticePanel').hidden,true);
  await editor.el('noticeCheck').click();await editor.el('noticeTest').click();
  assert.equal(editor.calls.length,0);
  const a=await setup();
  assert.equal(a.el('noticePanel').hidden,false);
  await a.el('noticeTest').click();assert.equal(a.calls.length,0);
  await a.el('noticeCheck').click();
  assert.match(a.el('noticeResult').textContent,/cab…@gmail.com/);
  a.run('confirm=()=>false');await a.el('noticeTest').click();assert.equal(a.calls.length,1);
  a.run('confirm=()=>true');await Promise.all([a.el('noticeTest').click(),a.el('noticeTest').click()]);
  assert.equal(a.calls.length,2);
  assert.deepEqual(a.calls.map(c=>c.body.action),['notification_config','notification_test']);
  assert.equal(a.calls[1].body.expected.destination,ready.destination);
  assert.match(a.el('noticeResult').textContent,/aceptada/);
  assert.equal(a.db.writes.length,0);
});

test('configuration errors clear the destination and hide the send button',async()=>{
  const a=await setup();
  await a.el('noticeCheck').click();
  a.run('cloudClient').functions.invoke=async()=>({error:{context:{json:async()=>({error:'Destino pendiente'})}}});
  await a.el('noticeTest').click();
  assert.equal(a.el('noticeResult').textContent,'Destino pendiente');
  assert.equal(a.el('noticeTest').hidden,true);
  a.run('cloudClient').functions.invoke=async()=>({data:{configured:false}});
  await a.el('noticeCheck').click();
  assert.match(a.el('noticeResult').textContent,/Supabase Test/);
  assert.equal(a.el('noticeTest').hidden,true);
});

test('logout removes the masked address and ignores a late response',async()=>{
  const a=await setup();
  await a.el('noticeCheck').click();
  let finish;
  a.run('cloudClient').functions.invoke=()=>new Promise(resolve=>{finish=resolve});
  const pending=a.el('noticeTest').click();await a.el('logoutButton').click();
  finish({data:ready});await pending;
  assert.equal(a.el('noticeResult').textContent,'');assert.equal(a.el('noticePanel').hidden,true);
  assert.equal(a.run('noticeRoute'),null);
});
