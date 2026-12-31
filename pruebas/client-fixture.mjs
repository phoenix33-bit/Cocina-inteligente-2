// Node 22+. Exercises the actual inline scripts with isolated DOM and Supabase adapters.
// No credentials, network traffic, or writes to Supabase.
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {webcrypto} from 'node:crypto';
const html=readFileSync(new URL('../inventory-v09.html.in',import.meta.url),'utf8')
  .replaceAll('@@KSC_ORIGIN@@','https://fixture.invalid')
  .replaceAll('@@KSC_PUBLISHABLE_KEY@@','sb_publishable_offline_fixture_only_1234');
const scripts=[...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m=>new vm.Script(m[1]));
export const wait=(n=12)=>new Promise(resolve=>setTimeout(resolve,n));
export const event={preventDefault(){}};
class Element {
  constructor(id){
    this.value=({filterCategory:'all',checkFilter:'all',analysisPeriod:'all',inboxFilter:'all',
      pCat:'Carnes',pType:'quantity',pUnit:'kg',pFrequency:'7'})[id]||'';
    Object.assign(this,{id,style:{},dataset:{},children:[],textContent:'',innerHTML:'',options:[],events:{}});
    const set=new Set();
    this.classList={contains:k=>set.has(k),remove:k=>set.delete(k),add:k=>set.add(k),
      toggle:(k,b)=>b?set.add(k):set.delete(k)};
  }
  addEventListener(k,f){
    // A real document keeps all listeners (session lock and password hiding).
    const prev=this.events[k];
    this.events[k]=prev?(...args)=>{prev(...args);return f(...args)}:f;
  }
  get valueAsNumber(){return Number(this.value)}
  querySelectorAll(selector){
    if(selector!=='input')return [];
    return this.children.flatMap(c=>c.id==='input'?[c]:c.querySelectorAll('input'));
  }
  querySelector(k){return new Element(k)}
  append(...els){this.children.push(...els)}
  appendChild(el){this.append(el)}
  add(o){this.options.push(o)}
  click(){return this.onclick?this.onclick():this.events.click?.(event)}
  replaceChildren(...els){this.children=els;this.innerHTML=this.textContent='';this.options=els}
  setAttribute(){} focus(){} select(){} remove(){} reset(){} scrollIntoView(){} closest(){return null}
}
export async function boot({role='editor',session=true,hash='',storage=new Map(),size=3,failLoad=false}={}){
  const elements=new Map();
  const el=k=>{if(!elements.has(k))elements.set(k,new Element(k));return elements.get(k)};
  const doc=el('document');
  const windowEvents=new Map();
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
      if(name==='kitchen_v092_save'){
        db.writes.push(args);
        if(db.reject)return {error:{code:db.reject===true?'KC091':db.reject}};
        if(db.onSave)return db.onSave(args);
        if(db.offline)return {error:{code:'NETWORK'}};
        return {data:'count-id'};
      }
      if(db.offline)return {error:{code:'NETWORK'}};
      if(name==='kitchen_v093_revision')return {data:db.status==='approved'?db.revision:null};
      if(name==='kitchen_v098_orders')return {data:args.p_backup?{orders:[],events:[],buyers:[]}:{orders:[],products:[],team:[],closed:0,manager:db.role==='admin'}};
      if(name==='kitchen_v09_admin_list')return {data:{requests:[],users:[]}};
      if(name==='kitchen_v093_read'){
        db.reads.push(args);
        const data={recipes:structuredClone(db.recipes||[]),photos:structuredClone(db.photos||[]),authors:db.authors||{},products:structuredClone(db.products),cats:['Carnes'],checks:[],revision:db.revision,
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
    addEventListener(k,fn){if(!windowEvents.has(k))windowEvents.set(k,[]);windowEvents.get(k).push(fn)},
    confirm:()=>true,setInterval(){},clearTimeout,setTimeout:(fn,ms)=>ms>300?null:setTimeout(fn,ms),
    supabase:{createClient:()=>client}},{codeGeneration:{strings:false,wasm:false}});
  ctx.window=ctx;
  for(const script of scripts)script.runInContext(ctx);
  // Flush auth microtasks before starting the timer for the scheduled initialization.
  await new Promise(resolve=>setImmediate(resolve));
  await wait();
  return {db,doc,el,storage,dispatch:(k,e={})=>windowEvents.get(k)?.forEach(fn=>fn(e)),
    run:q=>vm.runInContext(q,ctx,{timeout:5000})};
}
