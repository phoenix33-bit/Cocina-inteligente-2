import {test} from 'node:test';
import assert from 'node:assert/strict';
import {boot,wait} from './client-fixture.mjs';
const date='2026-12-20',at=date+'T10:00:00Z';
function product(id,value,extra={}){
  return {id,name:'Producto '+id,cat:'Cocina',unit:'kg',min:2,revision:4,
    value,date,count_id:'count',controlEvery:7,...extra};
}
function order(product,state,extra={}){
  return {id:'o'+product,product,name:'Producto '+product,state,qty:4,unit:'kg',received:0,note:'Nota privada',
    count_id:'count',version:3,updated_at:at,events:[{at,state,actor:'Cocina',qty:4,unit:'kg',received:0}],...extra};
}
async function setup(role='admin'){
  const a=await boot({role});
  a.doc.board={manager:role==='admin',team:[],products:[product('a',2),product('b',0),product('c',10)],orders:[],closed:0};
  a.doc.calls=[];
  a.run(`const prev=cloudClient.rpc;
    cloudClient.rpc=async(name,args)=>{
      if(name==='kitchen_v098_orders'&&!args.p_backup)return document.fail?{error:{code:'NETWORK'}}:{data:JSON.parse(JSON.stringify(document.board))};
      if(name==='kitchen_v098_change'){
        document.calls.push(args.p_input);
        if(document.fail)return {error:{code:document.fail}};
        return {data:'saved'};
      }
      return prev(name,args);
    };
    $('orders').classList.add('active')`);
  await a.run('buyLoad()');
  return a;
}
test('only low or zero counts, excludes open purchases, unknown stock and already received stock',async()=>{
  const a=await setup('editor'),b=a.doc.board;
  b.products.push(product('d',null,{date:null}),product('e',0,{delivered:true}),product('f',0,{unit:'%',name:'Ají <verde>',date:'2020-01-01'}));
  b.orders=[order('b','partial')];
  await a.run('buyLoad()');
  assert.equal(a.run('buySuggestions(buyBoard).map(p=>p.id).join()'),'f,a');
  a.run("buyView='low';renderBuy()");
  const html=a.el('buyContent').innerHTML;
  assert.match(html,/Ají &lt;verde&gt;/);
  assert.match(html,/Revisar conteo/);
  assert.match(html,/20\/12\/2026/);
  a.el('buySearch').value='aji';a.el('buySearch').oninput();
  assert.doesNotMatch(a.el('buyContent').innerHTML,/Producto a/);
  a.run("buyView='open';$('buySearch').value='';renderBuy()");
  assert.doesNotMatch(a.el('buyContent').innerHTML,/Registrar recepción|Preparar lista/);
  assert.equal(a.el('buyTeam').hidden,true);
  a.el('buyNew').click();
  assert.doesNotMatch(a.el('buyOptions').innerHTML,/data-key="b"/);
});
test('request supports decimal comma, disallows percent orders, retries with exactly one token, keeps stock draft',async()=>{
  const a=await setup('editor');
  a.run("setStock('p0',2);buyForm('request','a')");
  a.el('buyUnit').value='%';a.el('buyQty').value='1,25';
  await a.el('buySave').click();assert.equal(a.doc.calls.length,0);
  a.el('buyUnit').value='cajas';a.el('buyNote').value='  6 por caja ';
  a.doc.fail='NETWORK';await a.el('buySave').click();
  const c=a.doc.calls[0];
  assert.equal(c.product,'a');assert.equal(c.qty,1.25);assert.equal(c.note,'6 por caja');
  assert.equal(c.revision,4);assert.equal(c.count_id,'count');
  assert.match(a.el('buySave').textContent,/Reintentar/);
  a.doc.fail=false;await a.el('buySave').click();await wait();
  assert.equal(a.doc.calls.length,2);assert.deepEqual(a.doc.calls[1],c);
  assert.equal(a.run('hasDraft()'),true);assert.equal(a.db.writes.length,0);
  assert.equal(a.el('modal').classList.contains('on'),false);
});
test('invalid quantities and too-large receipts are blocked, only the incoming part is submitted',async()=>{
  const a=await setup();
  a.doc.board.orders=[order('a','partial',{received:3.875})];
  await a.run('buyLoad()');
  assert.match(a.el('buyContent').innerHTML,/Faltan 0.125 kg/);
  a.run("buyForm('receive','oa')");
  for(const value of ['0','-2','1e2','0.0001','0.126','','1,2,3','Infinity']){
    a.el('buyQty').value=value;await a.el('buySave').click();
  }
  assert.equal(a.doc.calls.length,0);
  a.el('buyAll').click();
  assert.equal(a.el('buyQty').value,0.125);
  assert.match(a.el('buyFeedback').textContent,/completa/);
  await Promise.all([a.el('buySave').click(),a.el('buySave').click()]);
  assert.equal(a.doc.calls.length,1);
  assert.equal(a.doc.calls[0].qty,.125);assert.equal(a.doc.calls[0].version,3);
});
test('stale review reloads and a new stock count blocks sending until reviewed again',async()=>{
  const a=await setup();
  a.doc.board.orders=[order('a','requested')];await a.run('buyLoad()');
  a.run("buyForm('review','oa')");
  a.el('buyQty').value='3';a.el('buyUnit').value='kg';
  a.doc.board.orders=[order('a','reviewed',{count_id:'older'})];
  a.doc.fail='KC099';await a.el('buySave').click();
  assert.equal(a.el('buyNew').disabled,true);
  a.doc.fail=false;await a.run('buyLoad()');
  assert.match(a.el('buyContent').innerHTML,/Volver a revisar/);
  assert.doesNotMatch(a.el('buyContent').innerHTML,/Marcar pedido|Preparar lista/);
  assert.equal(a.doc.calls[0].action,'review');assert.equal(a.doc.calls[0].qty,3);
});
test('prepare only checked reviewed products, no internal notes, no automatic sending or status change',async()=>{
  const a=await setup();
  a.doc.board.orders=[order('a','reviewed'),order('b','reviewed'),order('c','ordered')];
  a.run("window.open=url=>window.shared=decodeURIComponent(url);saveBlob=b=>window.pdf=b");
  await a.run('buyPreview()');
  assert.doesNotMatch(a.el('modal').innerHTML,/Producto c|Nota privada/);
  a.el('buyChoices').querySelectorAll=()=>[{dataset:{line:'1'}}];
  assert.equal(a.run('window.shared'),undefined);
  await a.el('buyWA').click();await a.el('buyPDF').click();
  const text=Buffer.from(await a.run('pdf.arrayBuffer()')).toString('latin1');
  for(const v of [text,a.run('shared')]){
    assert.match(v,/Producto b/);assert.match(v,/4 kg/);
    assert.doesNotMatch(v,/Producto a|Producto c|Nota privada/);
  }
  assert.equal(a.doc.calls.length,0);
});
test('multi-page ordering PDF keeps long names, headers and all quantities',async()=>{
  const a=await setup();
  const text=Buffer.from(await a.run("buyPDF(Array.from({length:65},(_,i)=>({name:'Frutas y verduras '.repeat(6)+'ID'+i,qty:1.255,unit:'kg'}))).arrayBuffer()")).toString('latin1');
  assert.equal(text.match(/1.255 kg/g).length,65);
  assert.match(text,/ID64/);assert.ok(text.match(/BESTELLING/g).length>1);
});
test('admin backup includes orders, logout clears names and actions',async()=>{
  const a=await setup();
  a.doc.board.orders=[order('a','cancelled')];a.doc.board.closed=1;
  await a.run('buyLoad()');a.run("buyView='past';renderBuy();saveBlob=b=>window.pdf=b");
  assert.match(a.el('buyContent').innerHTML,/Cancelado/);
  await a.el('exportData').click();
  const copy=JSON.parse(await a.run('pdf.text()'));
  assert.deepEqual(copy.bestelling.orders,[]);
  a.run('resetKitchenCloudSession()');
  assert.equal(a.el('buyContent').innerHTML,'');assert.equal(a.run('buyBoard'),null);
});
test('reviewed list respects the search and is rechecked before opening',async()=>{
  const a=await setup();
  a.doc.board.orders=[order('a','reviewed'),order('b','reviewed')];
  await a.run('buyLoad()');a.el('buySearch').value='Producto b';a.el('buySearch').oninput();
  assert.match(a.el('buyContent').innerHTML,/Revisados · 1/);
  a.doc.board.orders[1].state='ordered';await a.run('buyPreview()');
  assert.equal(a.el('modal').classList.contains('on'),false);
});
test('stock count changes and permission loss update available controls without changing draft quantities',async()=>{
  const a=await setup('editor');
  a.doc.board.manager=true;a.doc.board.orders=[order('a','reviewed')];
  await a.run('buyLoad()');assert.match(a.el('buyContent').innerHTML,/Marcar pedido/);
  a.run("buyForm('order','oa')");
  a.doc.board.manager=false;
  await a.run('buyLoad()');assert.equal(a.run('buyBoard.manager'),true);
  a.run('buyDismiss()');await wait();
  assert.doesNotMatch(a.el('buyContent').innerHTML,/Preparar lista|Marcar pedido/);
  assert.equal(a.el('buyTeam').hidden,true);
});
test('multi-line rows receive one background before the text is drawn',async()=>{
  const a=await setup();
  const text=Buffer.from(await a.run("buyPDF([{name:'Ají '.repeat(25),qty:20,unit:'cajas'}]).arrayBuffer()")).toString('latin1');
  const start=text.indexOf('(CANTIDAD)'),end=text.indexOf('(1 producto)');
  assert.ok(start>=0&&end>start);
  assert.equal(text.slice(start,end).match(/523 (?!1 )\d+ re f/g).length,1);
});

async function openList(){
  const a=await setup('editor');
  a.doc.board.manager=true;
  a.doc.board.orders=[order('a','reviewed'),order('b','reviewed')];
  a.doc.exports=[];
  a.run("window.open=url=>document.exports.push(decodeURIComponent(url));saveBlob=()=>document.exports.push('PDF')");
  await a.run('buyPreview()');
  a.el('buyChoices').querySelectorAll=()=>[{dataset:{line:'0'}}];
  return a;
}
test('a buyer losing permission while the preview is open cannot export',async()=>{
  const a=await openList();
  a.doc.board.manager=false;
  await a.el('buyWA').click();await wait();
  assert.deepEqual(a.doc.exports,[]);
  assert.equal(a.el('modal').classList.contains('on'),false);
  assert.doesNotMatch(a.el('buyContent').innerHTML,/Preparar lista/);
});
test('a changed selection blocks the entire order export even with the preview open',async()=>{
  for(const change of [b=>b.orders[0].state='ordered',b=>b.orders[0].version++,
    b=>b.orders[0].qty++,b=>b.orders.shift(),b=>b.products[0].count_id='later',
    b=>b.products[0].revision++,b=>b.products.shift()]){
    const a=await openList();change(a.doc.board);
    await a.el('buyPDF').click();
    assert.deepEqual(a.doc.exports,[]);
    assert.equal(a.doc.calls.length,0);
    assert.equal(a.el('modal').classList.contains('on'),false);
  }
});
test('offline preview keeps the selection and allows a single retry despite unrelated changes',async()=>{
  const a=await openList();a.doc.fail=true;
  await a.el('buyPDF').click();
  assert.deepEqual(a.doc.exports,[]);
  assert.equal(a.el('modal').classList.contains('on'),true);
  a.doc.fail=false;a.doc.board.orders[1].state='ordered';
  await Promise.all([a.el('buyWA').click(),a.el('buyPDF').click()]);
  assert.equal(a.doc.exports.length,1);
  assert.match(a.doc.exports[0],/Producto a/);
  assert.doesNotMatch(a.doc.exports[0],/Producto b/);
});
test('an export response arriving after closing, locking or signing out does nothing',async()=>{
  for(const action of ['buyDismiss()','protectScreen()','resetKitchenCloudSession()']){
    const a=await openList();
    a.run('const normalRead=cloudClient.rpc;cloudClient.rpc=()=>new Promise(resolve=>window.finishExport=resolve)');
    const checking=a.el('buyPDF').click();
    a.run('cloudClient.rpc=normalRead');
    a.run(action);
    a.run('finishExport({data:document.board})');
    await checking;assert.deepEqual(a.doc.exports,[]);
  }
});

test('a suspended session during export closes the list and clears local order data',async()=>{
  const a=await openList();
  a.run("cloudClient.rpc=async()=>({error:{code:'42501'}})");
  await a.el('buyPDF').click();
  assert.deepEqual(a.doc.exports,[]);
  assert.equal(a.run('buyBoard'),null);
  assert.equal(a.run('cloudReady'),false);
  assert.equal(a.el('modal').classList.contains('on'),false);
});
test('a slow check asks for a fresh tap if browser activation has expired',async()=>{
  const a=await openList();
  a.run('navigator.userActivation={isActive:false}');
  await a.el('buyWA').click();
  assert.deepEqual(a.doc.exports,[]);
  a.run('navigator.userActivation.isActive=true');
  await a.el('buyWA').click();
  assert.equal(a.doc.exports.length,1);
  assert.match(a.doc.exports[0],/4 kg/);
});
test('purchase unit defaults to stock, warns on differences and allows returning to kg',async()=>{
  const a=await setup('editor');
  a.run("buyForm('request','a')");
  assert.match(a.el('modal').innerHTML,/Unidad de compra[\s\S]*<option selected>kg<\/option>/);
  a.el('buyUnit').value='unid.';a.el('buyUnit').onchange();
  assert.equal(a.el('buyUnitHint').hidden,false);
  assert.match(a.el('buyUnitHint').textContent,/unid\..*kg/);
  a.el('buyUnit').value='kg';a.el('buyUnit').onchange();
  assert.equal(a.el('buyUnitHint').hidden,true);
  a.run("confirm=()=>{throw Error('unexpected prompt')}");
  a.el('buyQty').value='5';
  await a.el('buySave').click();
  assert.equal(a.doc.calls[0].unit,'kg');
});
test('fish ordered by piece and counted by weight requires explicit acknowledgement and never converts stock',async()=>{
  const a=await setup('editor');
  a.run("buyForm('request','a');confirm=msg=>{document.confirmation=msg;return false}");
  a.el('buyUnit').value='unid.';a.el('buyQty').value='5';
  await a.el('buySave').click();
  assert.equal(a.doc.calls.length,0);
  assert.match(a.doc.confirmation,/5 unid\..*kg/s);
  assert.equal(a.el('modal').classList.contains('on'),true);
  a.run("confirm=()=>true");
  await a.el('buySave').click();
  assert.equal(a.doc.calls[0].unit,'unid.');assert.equal(a.doc.calls[0].qty,5);
  assert.equal(a.db.writes.length,0);
});
test('review validates a changed unit even when switching back to the stock unit',async()=>{
  const a=await setup();
  a.doc.board.orders=[order('a','requested',{unit:'cajas'})];await a.run('buyLoad()');
  a.run("buyForm('review','oa');confirm=msg=>{document.confirmation=msg;return false}");
  assert.match(a.el('modal').innerHTML,/Cantidad a pedir/);
  a.el('buyUnit').value='kg';a.el('buyQty').value='4';
  await a.el('buySave').click();
  assert.equal(a.doc.calls.length,0);
  assert.match(a.doc.confirmation,/cajas/);
  assert.match(a.doc.confirmation,/4 kg/);
});
test('receipt uses the purchase unit, makes totals clear and submits only the quantity just delivered',async()=>{
  const a=await setup();
  a.doc.board.orders=[order('a','partial',{unit:'unid.',qty:5,received:2})];await a.run('buyLoad()');
  a.run("buyForm('receive','oa')");
  const html=a.el('modal').innerHTML;
  for(const part of ['Pedido · 5 unid.','Recibido · 2 unid.','Pendiente · 3 unid.','Llegó ahora','Último conteo','2 kg'])assert.ok(html.includes(part),part);
  assert.doesNotMatch(html,/id="buyUnit"/);
  a.el('buyQty').value='1';await a.el('buySave').click();
  assert.equal(a.doc.calls[0].qty,1);assert.equal(a.doc.calls[0].action,'receive');
  assert.equal(a.db.writes.length,0);
});
test('cancel only outstanding balance and retain history in original purchase units',async()=>{
  const a=await setup();
  const row=order('a','partial',{unit:'unid.',qty:5,received:2});
  a.doc.board.orders=[row];await a.run('buyLoad()');
  a.run("buyForm('cancel','oa')");
  assert.match(a.el('modal').innerHTML,/Saldo a cancelar · 3 unid\./);
  assert.match(a.el('modal').innerHTML,/Recibido · 2 unid\./);
  row.state='cancelled';row.events=[{at,state:'cancelled',action:'cancel',qty:5,received:2,unit:'unid.'}];
  a.run("buyDismiss()");await wait();a.run("buyView='past';renderBuy()");
  const html=a.el('buyContent').innerHTML;
  assert.match(html,/Saldo cancelado · 3 unid\./);
  assert.match(html,/Recibido · 2 unid\./);
  assert.doesNotMatch(html,/Faltan|Cancelar saldo/);
  assert.equal(a.run("buyCard({...buyBoard.orders[0],qty:1.1,received:0.9}).includes('Saldo cancelado · 0.2 unid.')"),true);
});
