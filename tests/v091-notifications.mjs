// Node 22.13+. Run the TypeScript handler with isolated Auth, database and mail adapters.
import {stripTypeScriptTypes} from 'node:module';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
const source=readFileSync(new URL('../supabase/functions/kitchen-v09-access/index.ts',import.meta.url),'utf8');
const js=stripTypeScriptTypes(source.replace(/^import .+;\n/,'')
  .replace(/await import\("npm:nodemailer@[^"]+"\)/,'({default:mockMailer})'));
const origin='https://fixture.invalid';
const tokenId='00000000-0000-4000-8000-000000000010';
const requestId='00000000-0000-4000-8000-000000000001';
const messageId='00000000-0000-4000-8000-000000000002';
function fixture({allowed=true,lookup=200,env={},smtpError=false,duplicate=false,noTracking=false,rpcError=null}={}){
  const calls=[],http=[],mail=[];
  const settings={KITCHEN_V09_REDIRECT_URL:origin+'/inventory-v09.html',KITCHEN_NOTIFY_RESEND_KEY:'fake-key',KITCHEN_NOTIFY_TO:'first@example.invalid',
    KITCHEN_NOTIFY_FROM:'noreply@example.invalid',...env};
  let handler;
  const server={
    auth:{getUser:async()=>({data:{user:{id:'fixture'}}})},
    async rpc(fn,args){
      calls.push({fn,args});
      if(rpcError)return {error:{code:rpcError}};
      if(fn==='kitchen_v0918_ticket')return {data:tokenId};
      if(fn==='kitchen_v0918_request')return {data:duplicate?null:requestId};
      if(fn==='kitchen_v09_email_status'){
        if(noTracking)throw Error('tracking offline');
        return {error:null};
      }
      if(fn==='kitchen_v09_admin_list')return allowed?{data:{requests:[{id:requestId,provider_id:messageId}]}}:{error:{code:'42501'}};
      if(fn==='kitchen_v091_delivery')return {error:null};
      throw Error('unexpected operation');
    }
  };
  const context=vm.createContext({
    createClient:()=>server,Deno:{env:{get:key=>settings[key]},serve:fn=>{handler=fn}},
    mockMailer:{createTransport(config){
      return {async sendMail(message){
        mail.push({config,message});
        if(smtpError)throw Object.assign(Error('sensitive details'),{code:'EAUTH'});
        return {accepted:[message.to]};
      },close(){}};
    }},
    fetch:async(url,options)=>{
      const method=options.method||'GET';http.push({method,url});
      return Response.json({id:messageId,last_event:'delivered'},{status:method==='GET'?lookup:200});
    },Response,TextDecoder,AbortSignal,URL
  });
  vm.runInContext(js,context);
  return {calls,http,mail,run:(body,token='fixture',site=origin)=>handler(new Request('https://example.invalid/',{
    method:'POST',headers:{origin:site,...(token?{Authorization:'Bearer '+token}:{})},body:JSON.stringify(body)
  }))};
}
test('acceptance records provider ID and only an explicit status lookup records delivery',async()=>{
  const {calls,http,run}=fixture();
  assert.equal((await run({action:'request',ticket:tokenId,website:'',name:'Fixture',email:'test@example.invalid'})).status,200);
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
const gmailEnv={KITCHEN_NOTIFY_GMAIL:'cabinet1@gmail.com',KITCHEN_NOTIFY_GMAIL_APP_PASSWORD:'abcd efgh ijkl mnop'};
const request={action:'request',ticket:tokenId,website:'',email:'employee@example.invalid',name:'Guest',to:'other@example.invalid'};
test('new requests notify only the configured Gmail account and never include employee information',async()=>{
  const f=fixture({env:gmailEnv});
  assert.equal((await f.run(request,null)).status,200);
  assert.equal(f.http.length,0);assert.equal(f.mail.length,1);
  const {config,message}=f.mail[0];
  assert.equal(config.host,'smtp.gmail.com');assert.equal(config.port,465);assert.equal(config.secure,true);
  assert.equal(config.auth.user,gmailEnv.KITCHEN_NOTIFY_GMAIL);assert.equal(config.auth.pass.length,16);
  assert.equal(message.to,gmailEnv.KITCHEN_NOTIFY_GMAIL);assert.equal(message.from.address,message.to);
  assert.doesNotMatch(JSON.stringify(message),/Guest|employee|other@|abcd/);
  assert.deepEqual(f.calls.map(c=>c.fn),['kitchen_v0918_request','kitchen_v09_email_status']);
  assert.equal(f.calls.at(-1).args.p_status,'sent');
});
test('duplicates never send again, and the public response is identical on provider or recording failure',async()=>{
  for(const options of [{duplicate:true},{smtpError:true},{noTracking:true}]){
    const f=fixture({env:gmailEnv,...options});
    assert.deepEqual(await (await f.run(request,null)).json(),{ok:true});
    assert.equal(f.mail.length,options.duplicate?0:1);assert.equal(f.http.length,0);
    if(options.smtpError)assert.equal(f.calls.at(-1).args.p_status,'failed');
  }
});
test('admin diagnostics mask the destination and tests send neither invitations nor real requests',async()=>{
  const f=fixture({env:gmailEnv});
  const expected=await (await f.run({action:'notification_config'})).json();
  assert.deepEqual(expected,{channel:'Gmail',destination:'cab…@gmail.com',configured:true});
  assert.equal(f.mail.length,0);
  const msg={action:'notification_test',expected,to:'other@example.invalid'};
  assert.equal((await f.run({...msg,expected:{...expected,channel:'Resend'}})).status,409);
  assert.equal(f.mail.length,0);
  assert.equal((await f.run(msg)).status,200);
  assert.equal(f.mail.length,1);
  assert.equal(f.mail[0].message.to,gmailEnv.KITCHEN_NOTIFY_GMAIL);
  assert.match(f.mail[0].message.subject,/Prueba de avisos/);
  assert.equal(f.http.length,0);assert.ok(f.calls.every(c=>c.fn==='kitchen_v09_admin_list'));
});
test('signed-out users and editors cannot inspect or send admin notice tests',async()=>{
  const f=fixture({allowed:false,env:gmailEnv});
  for(const action of ['notification_config','notification_test']){
    assert.equal((await f.run({action},null)).status,401);
    assert.equal((await f.run({action})).status,403);
  }
  assert.equal(f.mail.length+f.http.length,0);
});
test('partial Gmail configuration stops mail instead of leaking a notice to the legacy mailbox',async()=>{
  for(const env of [{KITCHEN_NOTIFY_GMAIL:gmailEnv.KITCHEN_NOTIFY_GMAIL},
    {KITCHEN_NOTIFY_GMAIL_APP_PASSWORD:'incomplete'},{...gmailEnv,KITCHEN_NOTIFY_GMAIL:'a@invalid,bc@gmail.com'}]){
    const f=fixture({env});
    const info=await (await f.run({action:'notification_config'})).json();
    assert.equal(info.configured,false);assert.equal(info.destination,'');
    await f.run(request,null);
    assert.equal(f.calls.at(-1).args.p_status,'not_configured');
    assert.equal(f.mail.length+f.http.length,0);
  }
});
test('failed SMTP diagnostics report no credentials or raw provider error',async()=>{
  const f=fixture({env:gmailEnv,smtpError:true});
  const expected=await (await f.run({action:'notification_config'})).json();
  const res=await f.run({action:'notification_test',expected});
  assert.equal(res.status,502);const err=await res.text();
  assert.match(err,/contraseña de aplicación/);assert.doesNotMatch(err,/sensitive|abcd|cabinet1/);
});

test('ticket only for the application origin and no contact data on issuance',async()=>{
  const f=fixture();
  for(const action of [{action:'ticket'},request]){
    assert.equal((await f.run(action,null,'https://unrelated.invalid')).status,403);
  }
  assert.equal(f.calls.length,0);
  const res=await f.run({action:'ticket'},null);
  assert.equal(res.headers.get('access-control-allow-origin'),origin);
  assert.equal(res.headers.get('cache-control'),'no-store');
  assert.deepEqual(await res.json(),{ticket:tokenId});
  assert.equal(f.calls.length,1);assert.equal(f.calls[0].fn,'kitchen_v0918_ticket');
  assert.equal(f.calls[0].args,undefined);
  assert.equal(f.http.length+f.mail.length,0);
});
test('missing verification, decoy or malformed details cannot reach the notification provider',async()=>{
  const f=fixture();
  for(const [patch,status] of [[{ticket:undefined},409],[{ticket:'old'},409],[{website:'spam'},200],
    [{name:'X'},400],[{name:'a\rb'},400],[{email:'bad'},400],[{email:'u@example.invalid\n'},400]]){
    assert.equal((await f.run({...request,...patch},null)).status,status);
  }
  assert.equal(f.calls.length+f.mail.length+f.http.length,0);
});
test('a used ticket, quota limit or server fault stops dispatch',async()=>{
  for(const [code,status] of [['KC918',409],['54000',429],['22023',400],['unexpected',503]]){
    const f=fixture({rpcError:code});
    const res=await f.run(request,null);
    assert.equal(res.status,status);
    assert.equal(f.calls[0].args.p_ticket,tokenId);assert.equal(f.calls.length,1);
    assert.equal(f.http.length+f.mail.length,0);
    assert.equal((await res.text()).includes(code),false);
    if(code==='54000')assert.equal((await f.run({action:'ticket'},null)).status,429);
  }
});
