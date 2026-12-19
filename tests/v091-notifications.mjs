// Node 22.13+. Run the TypeScript handler with isolated Auth, database and mail adapters.
import {stripTypeScriptTypes} from 'node:module';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
const source=readFileSync(new URL('../supabase/functions/kitchen-v09-access/index.ts',import.meta.url),'utf8');
const js=stripTypeScriptTypes(source.replace(/^import .+;\n/,''));
const requestId='00000000-0000-4000-8000-000000000001';
const messageId='00000000-0000-4000-8000-000000000002';
function fixture({allowed=true,lookup=200}={}){
  const calls=[],http=[];
  let handler;
  const server={
    auth:{getUser:async()=>({data:{user:{id:'fixture'}}})},
    async rpc(fn,args){
      calls.push({fn,args});
      if(fn==='kitchen_v09_submit')return {data:requestId};
      if(fn==='kitchen_v09_admin_list')return allowed?{data:{requests:[{id:requestId,provider_id:messageId}]}}:{error:{code:'42501'}};
      if(fn==='kitchen_v091_delivery')return {error:null};
      throw Error('unexpected operation');
    }
  };
  const context=vm.createContext({
    createClient:()=>server,Deno:{env:{get:()=> 'fixture'},serve:fn=>{handler=fn}},
    fetch:async(url,options)=>{
      const method=options.method||'GET';http.push({method,url});
      return Response.json({id:messageId,last_event:'delivered'},{status:method==='GET'?lookup:200});
    },Response,TextDecoder,AbortSignal
  });
  vm.runInContext(js,context);
  return {calls,http,run:body=>handler(new Request('https://example.invalid/',{
    method:'POST',headers:{Authorization:'Bearer fixture'},body:JSON.stringify(body)
  }))};
}
test('acceptance records provider ID and only an explicit status lookup records delivery',async()=>{
  const {calls,http,run}=fixture();
  assert.equal((await run({action:'request',name:'Fixture',email:'test@example.invalid'})).status,200);
  assert.equal(calls.at(-1).args.p_event,'sent');assert.equal(calls.at(-1).args.p_provider_id,messageId);
  assert.equal((await run({action:'delivery',id:requestId})).status,200);
  assert.equal(calls.at(-1).args.p_event,'delivered');
  assert.deepEqual(http.map(h=>h.method),['POST','GET']);
  assert.equal(http[1].url,'https://api.resend.com/emails/'+messageId);
});
test('non-admin lookup is denied before contacting provider',async()=>{
  const {http,run}=fixture({allowed:false});
  assert.equal((await run({action:'delivery',id:requestId})).status,403);assert.equal(http.length,0);
});
test('missing provider permission preserves the last known state',async()=>{
  const {http,calls,run}=fixture({lookup:403});
  const res=await run({action:'delivery',id:requestId});
  assert.equal(res.status,502);assert.match((await res.json()).error,/último estado/);
  assert.equal(calls.length,1);assert.equal(http.length,1);
});
test('old requests without a matching tracked ID cannot trigger email or lookup',async()=>{
  const {http,run}=fixture();
  assert.equal((await run({action:'delivery',id:'00000000-0000-4000-8000-000000000003'})).status,409);
  assert.equal(http.length,0);
});
