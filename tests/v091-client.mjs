// Node 22+. Exercises the actual inline scripts with isolated DOM and Supabase adapters.
// No credentials, network traffic, or writes to Supabase.
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {webcrypto} from 'node:crypto';
const html=readFileSync(new URL('../inventory-v09.html',import.meta.url),'utf8');
const scripts=[...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m=>new vm.Script(m[1]));
const wait=(n=12)=>new Promise(resolve=>setTimeout(resolve,n));
const event={preventDefault(){}};
class Element {
  constructor(id){
    this.value=({filterCategory:'all',checkFilter:'all',analysisPeriod:'all',inboxFilter:'all',
      pCat:'Carnes',pType:'quantity',pUnit:'kg',pFrequency:'7'})[id]||'';
    Object.assign(this,{id,style:{},dataset:{},children:[],textContent:'',innerHTML:'',options:[],events:{}});
    const set=new Set();
    this.classList={contains:k=>set.has(k),remove:k=>set.delete(k),add:k=>set.add(k),
      toggle:(k,b)=>b?set.add(k):set.delete(k)};
  }
  addEventListener(k,f){this.events[k]=f}
  get valueAsNumber(){return Number(this.value)}
  querySelectorAll(){return []}
  querySelector(k){return new Element(k)}
  append(...els){this.children.push(...els)}
  appendChild(el){this.append(el)}
  add(o){this.options.push(o)}
  click(){return this.onclick?this.onclick():this.events.click?.(event)}
  replaceChildren(...els){this.children=els;this.innerHTML=this.textContent='';this.options=els}
  setAttribute(){} focus(){} remove(){} reset(){} scrollIntoView(){} closest(){return null}
}
async function boot({role='editor',session=true,hash='',storage=new Map(),size=3,failLoad=false}={}){
  const elements=new Map();
  const el=k=>{if(!elements.has(k))elements.set(k,new Element(k));return elements.get(k)};
  const doc=el('document');
  doc.body=el('body');doc.getElementById=el;doc.createElement=id=>new Element(id);
  doc.body.classList.add('auth-locked');el('authNewPassword').hidden=true;el('usersNav').hidden=true;
  const user={id:'fixture',email:'user@example.invalid'};
  const db={session:session?{user}:null,role,status:'approved',revision:'A',logins:0,reads:[],writes:[],failLoad,
    products:Array.from({length:size},(_,i)=>({id:'p'+i,name:'Producto '+i,category:'Carnes',control_type:'quantity',
      min_value:2,unit:'kg',revision:1,is_active:true,control_every_days:3})),snapshots:[]};
  const client={
    auth:{
      onAuthStateChange(f){db.emit=f;queueMicrotask(()=>f('INITIAL_SESSION',db.session))},
      async getSession(){return {data:{session:db.session}}},
      async signInWithPassword(){db.logins++;db.session={user};db.emit('SIGNED_IN',db.session);return {data:{session:db.session}}},
      async signOut(){db.session=null;db.emit('SIGNED_OUT',null);return {}},
      async updateUser(){db.emit('USER_UPDATED',db.session);return {}}
    },
    from(){return {select(){return this},eq(){return this},async single(){
      if(db.failLoad)return {error:{message:'connection'}};
      return {data:{role:db.role,access_status:db.status}};
    },update(){return this},async maybeSingle(){return {data:null}},
    async insert(p){db.products.push({...p,revision:1});return {}}}},
    channel(){return {on(k,v,f){db.change=f;return this},subscribe(){}}},removeChannel(){},
    async rpc(name,args){
      if(name==='kitchen_v091_save'){
        db.writes.push(args);
        if(db.reject)return {error:{code:'KC091'}};
        if(db.offline)return {error:{code:'NETWORK'}};
        return {data:'count-id'};
      }
      if(db.offline)return {error:{code:'NETWORK'}};
      if(name==='kitchen_v09_revision')return {data:db.status==='approved'?db.revision:null};
      if(name==='kitchen_v09_admin_list')return {data:{requests:[],users:[]}};
      if(name==='kitchen_v091_read'){
        db.reads.push(args);
        const data={products:structuredClone(db.products),cats:['Carnes'],checks:[],revision:db.revision,
          asOf:new Date().toISOString(),snapshots:db.snapshots.map(s=>({...s,values:args.p_cached.includes(s.id)?null:s.values})),
          valueCount:db.snapshots.reduce((n,s)=>n+Object.keys(s.values).length,0)};
        if(args.p_export&&db.changesLeft>0){db.changesLeft--;db.revision+='B'}
        return {data};
      }
      throw Error(name);
    },
  };
  const ctx=vm.createContext({document:doc,sessionStorage:{setItem:(k,v)=>storage.set(k,v),
      getItem:k=>storage.get(k),removeItem:k=>storage.delete(k)},
    TextEncoder,crypto:webcrypto,URLSearchParams,URL,Blob,AbortSignal,navigator:{language:'es'},console,Option:class{},
    location:{hash,origin:'https://fixture.invalid',pathname:'/inventory-v09.html',search:''},history:{replaceState(){}},
    addEventListener(){},confirm:()=>true,setInterval(){},clearTimeout,setTimeout:(fn,ms)=>ms>300?null:setTimeout(fn,ms),
    supabase:{createClient:()=>client}},{codeGeneration:{strings:false,wasm:false}});
  ctx.window=ctx;
  for(const script of scripts)script.runInContext(ctx);
  await wait();
  return {db,doc,el,storage,run:q=>vm.runInContext(q,ctx,{timeout:5000})};
}
test('server rejects changed unit, requires re-entry and preserves zero',async()=>{
  const {db,el,run}=await boot();
  run("setStock('p0',8);setStock('p1',0)");
  Object.assign(db.products[0],{unit:'L',revision:2});
  db.reject=true;await run('saveCloudCount()');
  assert.equal(db.writes[0].p_expected.p0.unit,'kg');
  assert.equal(el('saveStock').disabled,true);
  const row=el('draftReview').children[1];
  assert.match(row.children[0].textContent,/8 kg.*L/);
  const [input,accept]=row.children[1].children;
  assert.equal(input.value,'');accept.click();assert.equal(el('saveStock').disabled,true);
  input.value='4';accept.click();db.reject=false;
  await run('saveCloudCount()');
  assert.equal(db.writes[1].p_values.p0,4);assert.equal(db.writes[1].p_values.p1,0);
  assert.equal(db.writes[1].p_expected.p0.unit,'L');
  assert.equal(run('countLocked'),true);
});
test('archived product can be removed alone even when filtered out',async()=>{
  const {db,el,run}=await boot();
  run("setStock('p0',3);setStock('p1',5)");
  db.products[0].is_active=false;db.revision='B';
  await run('checkRemote()');assert.equal(el('syncBanner').style.display,'flex');
  await run('manualCloudRefresh()');
  assert.equal(el('saveStock').disabled,true);
  el('draftReview').children[1].children[1].children[0].click();
  await run('saveCloudCount()');
  assert.equal(JSON.stringify(db.writes[0].p_values),'{"p1":5}');
});
test('offline retry across reload reuses payload and UUID and prevents double submit',async()=>{
  const a=await boot();a.run("setStock('p0',0)");a.db.offline=true;await a.run('saveCloudCount()');
  const b=await boot({storage:a.storage});await Promise.all([b.run('saveCloudCount()'),b.run('saveCloudCount()')]);
  await b.run('saveCloudCount()');
  assert.equal(JSON.stringify(a.db.writes),JSON.stringify(b.db.writes));assert.equal(b.db.writes.length,1);
});
test('editor cannot export, unstable export retries then blocks, stable admin export includes archived rows',async()=>{
  const editor=await boot();
  assert.equal(editor.el('backupNav').hidden,true);await editor.el('exportData').click();
  assert.equal(editor.db.reads.length,1);
  const {db,el,run}=await boot({role:'admin'});
  db.products[1].is_active=false;db.snapshots=[{id:'s1',date:'2026-01-01',savedAt:'2026-01-01T10:20:00Z',values:{p1:0}}];
  run('window.files=[];saveBlob=b=>files.push(b)');db.changesLeft=2;
  await el('exportData').click();assert.equal(run('files.length'),0);
  db.changesLeft=1;await el('exportData').click();assert.equal(run('files.length'),1);
  const copy=JSON.parse(await run('files[0].text()'));
  assert.equal(copy.products[1].active,false);assert.equal(copy.snapshots[0].values.p1,0);
  assert.equal(db.reads.filter(q=>q.p_export).length,4);
});
test('login deduplication and retry after a failed profile load',async()=>{
  const {el,db,run}=await boot({session:false,failLoad:true});
  const submit=()=>el('loginForm').events.submit(event);
  await Promise.all([submit(),submit()]);await wait();
  assert.equal(db.logins,1);assert.equal(el('retryPanel').hidden,false);
  db.failLoad=false;await el('retryLoad').click();await wait();
  assert.equal(db.logins,1);assert.equal(run('cloudReady'),true);
  assert.equal(el('usersNav').hidden,true);
});
test('expired links, successful invitation and recovery',async()=>{
  const bad=await boot({session:false,hash:'#error=access_denied&error_code=otp_expired'});
  assert.match(bad.el('authError').textContent,/ya se usó/);
  for(const kind of ['invite','recovery']){
    const {el,run}=await boot({hash:'#type='+kind+'&access_token=fake'});
    assert.equal(el('authNewPassword').hidden,false);assert.equal(run('cloudReady'),false);
    el('newPassword').value=el('confirmNewPassword').value='test-fixture';
    await el('newPasswordForm').events.submit(event);await el('loginForm').events.submit(event);await wait();
    assert.equal(run('cloudReady'),true);
  }
});
test('suspension after offline background clears modal and protected data',async()=>{
  const {run,el,db,doc}=await boot();
  run("editProduct('p1')");assert.match(el('modal').innerHTML,/Producto 1/);
  doc.hidden=true;doc.events.visibilitychange();db.offline=true;doc.hidden=false;doc.events.visibilitychange();await wait();
  assert.equal(doc.body.classList.contains('checking-access'),true);
  db.offline=false;db.status='suspended';await run('checkRemote()');await wait();
  assert.equal(el('modal').innerHTML,'');assert.equal(run('data.products.length'),0);
  assert.equal(doc.body.classList.contains('auth-locked'),true);
});
test('stale realtime event cannot resurrect an acknowledged banner',async()=>{
  const {db,run,el}=await boot();
  run("setStock('p1',8)");db.revision='B';await run('checkRemote()');await run('manualCloudRefresh()');
  db.change();await wait(230);await run('checkRemote()');
  assert.equal(el('syncBanner').style.display,'none');assert.equal(run('hasDraft()'),true);
});
test('123 products, 365 counts, cached history and exact report date',async()=>{
  const {db,run,el}=await boot({size:123});
  db.snapshots=Array.from({length:365},(_,i)=>({id:'s'+i,date:new Date(Date.UTC(2025,0,i+1)).toISOString().slice(0,10),
    savedAt:new Date(Date.UTC(2025,0,i+1)).toISOString(),values:Object.fromEntries(db.products.map(p=>[p.id,5]))}));
  assert.equal(await run('refreshCloud()'),true);assert.equal(await run('refreshCloud()'),true);
  assert.equal(db.reads.at(-1).p_cached.length,365);assert.equal(run('data.snapshots[364].values.p0'),5);
  el('dashDate').value='2026-04-14';assert.equal(run("ctxDate('dash')"),null);
  el('dashDate').value='2025-01-01';assert.equal(run("ctxDate('dash')"),'2025-01-01');
});

test('legacy draft requires review on reload, without guessing a unit',async()=>{
  const a=await boot();a.run("setStock('p1',5)");
  const key='kitchen-v09-draft:fixture',saved=JSON.parse(a.storage.get(key));
  delete saved.meta;a.storage.set(key,JSON.stringify(saved));
  const b=await boot({storage:a.storage});
  assert.equal(b.el('saveStock').disabled,true);
  await b.run('saveCloudCount()');assert.equal(b.db.writes.length,0);
  const row=b.el('draftReview').children[1];
  assert.match(row.children[0].textContent,/unidad anterior sin verificar/);
  assert.equal(row.children[1].children[0].value,'');
});
test('stale product edit never overwrites the other session',async()=>{
  const a=await boot();
  a.run("editProduct('p0')");
  assert.equal(await a.run("writeProductPatch(prod('p0'),{name:'Otro'},'Guardado')"),false);
  assert.equal(a.run("prod('p0').name"),'Producto 0');
  assert.equal(a.el('syncBanner').style.display,'flex');
});
test('account change closes the product form and drops admin controls',async()=>{
  const a=await boot({role:'admin'});
  a.run("editProduct('p0')");a.el('pName').value='Private draft';
  a.db.role='editor';a.db.emit('SIGNED_IN',{user:{id:'other',email:'other@example.invalid'}});
  await wait();
  assert.equal(a.el('usersNav').hidden,true);assert.equal(a.el('backupNav').hidden,true);
  assert.equal(a.el('modal').innerHTML,'');assert.equal(a.el('pName').value,'');
  assert.equal(a.run('cloudReady'),true);
});
test('an outdated poll cannot raise a banner after a manual refresh',async()=>{
  const a=await boot();
  a.run("setStock('p0',2);const original=cloudClient.rpc;cloudClient.rpc=(name,args)=>name==='kitchen_v09_revision'?new Promise(resolve=>window.finishPoll=resolve):original(name,args)");
  const old=a.run('checkRemote()');
  a.db.revision='C';await a.run('manualCloudRefresh()');
  a.run("finishPoll({data:'B'})");await old;
  assert.equal(a.el('syncBanner').style.display,'none');assert.equal(a.run('lastRevision'),'C');
});
