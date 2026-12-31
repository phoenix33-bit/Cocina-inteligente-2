import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {boot,event} from './client-fixture.mjs';
const html=readFileSync(new URL('../inventory-v09.html.in',import.meta.url),'utf8');

test('PROD v0.9.18 starts empty. Only authorized data populates the kitchen',async()=>{
  assert.match(html,/PROD v0\.9\.18/);
  assert.doesNotMatch(html,/\b(?:starters|DEFCATS|sauceNames|EXTRA)\b|\binitial\s*:\s*\d|function (?:migrate|fresh)\(|service_role|sb_secret_/);
  const ui=await boot({session:false});
  assert.equal(ui.run('data.products.length+data.cats.length+cats.length+data.snapshots.length'),0);
  assert.equal(ui.db.reads.length,0);
  const approved=await boot({size:123});
  assert.equal(approved.run('data.products.length'),123);
  approved.run('window.resetKitchenCloudSession()');
  assert.equal(approved.run('data.products.length+cats.length'),0);
});
async function form(){
  const ui=await boot({session:false});
  ui.run(`
    window.actions=[]; window.until=0; window.now=0;
    Date.now=()=>now;
    window.setTimeout=(cb,ms)=>{until=ms; now+=ms;cb()};
    kitchenSupabase.functions={invoke:async(fn,{body})=>{
      actions.push(body);
      if(body.action==='ticket')return {data:{ticket:'t'+actions.length}};
      if(window.fail)return {error:{context:{status:fail}}};
      return {data:{ok:true}};
    }}
  `);
  ui.el('accessName').value=' Test ';ui.el('loginEmail').value='test@example.invalid';
  ui.el('requestAccess').click();
  return {...ui,submit:()=>ui.el('accessRequestForm').onsubmit(event)};
}
test('rapid submit waits on a single verification. Double clicks create just one request',async()=>{
  const a=await form();
  await Promise.all([a.submit(),a.submit()]);
  assert.equal(a.run('until'),2100);
  assert.deepEqual(JSON.parse(a.run('JSON.stringify(actions)')),[{action:'ticket'},
    {action:'request',name:'Test',email:'test@example.invalid',website:'',ticket:'t1'}]);
  assert.equal(a.el('loginForm').hidden,false);
  assert.match(a.el('authNotice').textContent,/administrador/);
});
test('leaving the form cancels a pending submission and ignores late replies',async()=>{
  const a=await form();
  const sending=a.submit(); a.el('backFromAccess').click();await sending;
  assert.equal(a.run('actions.length'),1);assert.equal(a.el('loginForm').hidden,false);
  assert.equal(a.el('authNotice').style.display,'none');
});
test('quota, expired ticket and connection failures permit explicit retry without losing the form',async()=>{
  for(const [status,message] of [[429,/muchas/],[409,/venció/],[503,/conexión/]]){
    const a=await form();
    a.run('window.fail='+status);await a.submit();
    assert.match(a.el('authError').textContent,message);
    assert.equal(a.el('sendAccessRequest').disabled,false);
    assert.equal(a.el('accessRequestSection').hidden,false);
    assert.equal(a.el('accessEmail').value,'test@example.invalid');
    a.run('window.fail=0');await a.submit();
    assert.equal(a.run('actions.at(-1).ticket'),'t3');
  }
});
