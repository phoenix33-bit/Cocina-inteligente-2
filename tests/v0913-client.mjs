import {test} from 'node:test';
import assert from 'node:assert/strict';
import {boot,event,wait} from './client-fixture.mjs';

test('role change with unchanged inventory removes admin views and keeps both drafts',async()=>{
  const a=await boot({role:'admin'});
  a.el('stockDate').value='2026-12-20';a.run("setStock('p0',0)");
  a.el('stockDate').value='2026-12-21';a.run("setStock('p1','1.5');protectScreen()");
  a.el('accessUsers').innerHTML='old list';a.el('restorePreview').innerHTML='old preview';
  a.run('restorePlan={};setUserBadge(1)');
  a.db.role='editor';await a.run('checkRemote()');
  assert.equal(a.run('window.kitchenUserRole'),'editor');
  assert.equal(a.run('cloudReady'),true);
  assert.equal(a.el('usersNav').hidden,true);assert.equal(a.el('backupNav').hidden,true);
  assert.equal(a.el('accessUsers').innerHTML,'');assert.equal(a.el('restorePreview').innerHTML,'');
  assert.equal(a.el('moreBadge').hidden,true);assert.equal(a.run('restorePlan'),null);
  assert.equal(a.el('stockDate').value,'2026-12-21');
  assert.equal(a.run("stockDrafts['2026-12-20'].p0"),'0');
  assert.equal(a.run("stockDrafts['2026-12-21'].p1"),'1.5');
  assert.equal(a.doc.body.classList.contains('checking-access'),false);
  a.db.role='admin';await a.run('checkRemote()');
  assert.equal(a.el('usersNav').hidden,false);assert.equal(a.el('backupNav').hidden,false);
  assert.equal(a.db.writes.length,0);
});

test('a failed role check keeps the curtain up even with a valid inventory revision',async()=>{
  const a=await boot();
  a.run("setStock('p0',0);protectScreen()");a.db.failLoad=true;await a.run('checkRemote()');
  assert.equal(a.doc.body.classList.contains('checking-access'),true);
  assert.equal(a.run('hasDraft()'),true);
  a.db.failLoad=false;await a.run('checkRemote()');
  assert.equal(a.doc.body.classList.contains('checking-access'),false);
  assert.equal(a.run('hasDraft()'),true);
});

test('role change retains the exact pending request when tab storage is full',async()=>{
  const a=await boot();
  a.run("sessionStorage.setItem=()=>{throw Error('no space')};setStock('p0',3)");
  a.db.offline=true;await a.run('saveCloudCount()');
  a.db.offline=false;a.db.role='admin';await a.run('checkRemote()');
  assert.equal(a.run('window.kitchenUserRole'),'admin');
  assert.equal(a.db.writes.length,1);await a.run('saveCloudCount()');
  assert.equal(a.db.writes.length,2);
  assert.equal(JSON.stringify(a.db.writes[0]),JSON.stringify(a.db.writes[1]));
});

test('failed logout blocks stale auth callbacks and cached sessions until explicit login',async()=>{
  const a=await boot({role:'admin'});
  a.run("setStock('p0',2);kitchenSupabase.auth.signOut=async()=>({error:Error('offline')})");
  await a.el('logoutButton').click();
  a.db.emit('SIGNED_IN',a.db.session);await wait();
  assert.equal(a.run('cloudReady'),false);
  assert.equal(a.el('usersNav').hidden,true);
  const b=await boot({storage:a.storage});
  assert.equal(b.db.reads.length,0);assert.ok(!b.el('loginForm').hidden);
  await b.el('loginForm').events.submit(event);await wait();
  assert.equal(b.run('cloudReady'),true);assert.equal(b.run('hasDraft()'),false);
  const c=await boot({storage:a.storage});assert.equal(c.run('cloudReady'),true);
});

test('suspension with a failed sign-out cannot auto-open after subsequent reapproval',async()=>{
  const a=await boot();
  a.run("setStock('p0',5);kitchenSupabase.auth.signOut=async()=>{throw Error('offline')}");
  a.db.status='suspended';await a.run('checkRemote()');
  assert.equal(a.run('cloudReady'),false);assert.equal(a.run('hasDraft()'),false);
  const b=await boot({storage:a.storage});assert.equal(b.run('cloudReady'),false);
  const c=await boot({storage:a.storage,hash:'#type=invite&access_token=fake'});
  assert.equal(c.el('authNewPassword').hidden,false);assert.equal(c.run('cloudReady'),false);
});

test('admin list refresh failure removes stale personal data and actions',async()=>{
  const a=await boot({role:'admin'});
  a.el('accessUsers').innerHTML='private';a.el('accessRequests').innerHTML='private';
  a.run("setUserBadge(3);cloudClient.rpc=async()=>({error:Error('offline')})");
  await a.run('loadAccessPanel()');
  assert.equal(a.el('accessUsers').innerHTML,'');assert.equal(a.el('accessRequests').innerHTML,'');
  assert.equal(a.el('moreBadge').hidden,true);
});

test('large sparse history, nulls, zero, same-day ties and changing dates use latest actual values',async()=>{
  const a=await boot({size:500});
  const day='2026-12-20';
  a.db.snapshots=Array.from({length:1000},(_,i)=>({id:'s'+i,date:day,savedAt:day+'T10:00:00Z',values:{['p'+i%500]:i}}));
  a.db.snapshots.push({id:'later',date:day,savedAt:day+'T11:00:00Z',values:{p0:0,p1:null}},
    {id:'older',date:'2026-12-19',savedAt:day+'T12:00:00Z',values:{p0:9}});
  assert.equal(await a.run('refreshCloud()'),true);
  assert.equal(a.run("lastVal('p0').v"),0);
  assert.equal(a.run("lastVal('p1').source.id"),'s501');
  assert.equal(a.run("lastVal('p499').v"),999);
  assert.equal(a.run("lastCtl('p1')"),day);
  a.run("data.checks={'2026-12-22':{p1:1}}");
  assert.equal(a.run("lastCtl('p1')"),'2026-12-22');
  a.db.snapshots=[];await a.run('refreshCloud()');
  assert.equal(a.run("lastVal('p0')"),null);assert.equal(a.run("lastCtl('p1')"),null);
  assert.equal(a.db.writes.length,0);
});

test('retrying an offline logout ends the local session without another inventory read',async()=>{
  const a=await boot();
  a.run("const realLogout=kitchenSupabase.auth.signOut;kitchenSupabase.auth.signOut=async()=>{throw Error('offline')}");
  await a.el('logoutButton').click();
  assert.equal(a.el('retryLogout').hidden,false);
  assert.match(a.el('authError').textContent,/bloqueado/);
  assert.equal(a.run('cloudReady'),false);assert.ok(a.db.session);
  a.run('kitchenSupabase.auth.signOut=realLogout');
  await a.el('retryLogout').click();
  assert.equal(a.db.session,null);assert.equal(a.el('retryLogout').hidden,true);
  assert.equal(a.db.reads.length,1);assert.equal(a.run('cloudReady'),false);
  assert.match(a.el('authNotice').textContent,/Sesión cerrada/);
});

test('late admin response after a role change cannot redraw the old list',async()=>{
  const a=await boot({role:'admin'});
  a.run("const rpc=cloudClient.rpc;cloudClient.rpc=(name,args)=>name==='kitchen_v09_admin_list'?new Promise(done=>window.answer=done):rpc(name,args)");
  const load=a.run('loadAccessPanel()');
  a.db.role='editor';await a.run('checkRemote()');
  a.run("answer({data:{users:[{email:'private@example.invalid'}],requests:[]}})");await load;
  assert.equal(a.el('accessUsers').innerHTML,'');assert.equal(a.el('usersNav').hidden,true);
  assert.equal(a.run('accessBusy'),false);
});

test('a delayed permissions check cannot reopen inventory after logout',async()=>{
  const a=await boot();
  a.run("const source=cloudClient.from;cloudClient.from=()=>{const b=source();b.single=()=>new Promise(done=>window.reply=done);return b}");
  const before=a.run('checkRemote()');await a.el('logoutButton').click();
  a.run("reply({data:{role:'admin',access_status:'approved'}})");await before;
  assert.equal(a.run('cloudReady'),false);
  assert.equal(a.run('window.kitchenUserRole'),null);
  assert.equal(a.el('usersNav').hidden,true);assert.equal(a.db.reads.length,1);
});

test('a lost connection after setting a password offers logout retry, not a second update',async()=>{
  const a=await boot({hash:'#type=recovery&access_token=fake'});
  a.run("kitchenSupabase.auth.signOut=async()=>({error:Error('offline')})");
  a.el('newPassword').value=a.el('confirmNewPassword').value='test-fixture';
  await a.el('newPasswordForm').events.submit(event);
  assert.equal(a.el('retryLogout').hidden,false);
  assert.match(a.el('authError').textContent,/Contraseña guardada/);
  assert.equal(a.el('authNewPassword').hidden,true);assert.equal(a.run('cloudReady'),false);
  assert.equal(a.db.reads.length,0);
});
