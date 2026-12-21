import {test} from 'node:test';
import assert from 'node:assert/strict';
import {boot} from './client-fixture.mjs';
const thumb='/9j/AA==',image='/9j/AQ==';
const f={kind:'product',id:'p0',version:'v1',thumb};
const recipe={id:'r1',version:'v1',name:'Salsa <test>',out:'p0',yu:'L',yq:1,
  steps:'<script>alert(1)</script>',items:[{n:'Pollo',pid:'p1',q:200,u:'g'}]};
async function start(role='editor'){
  const ui=await boot({role});
  ui.db.photos=[f,{...f,kind:'recipe',id:recipe.id}];ui.db.recipes=[recipe];
  ui.run(`const oldRPC=cloudClient.rpc;
    window.calls=[];
    cloudClient.rpc=async(name,args)=>{
      calls.push({name,args});
      if(name==='kitchen_v093_photo')return {data:window.missing?null:'${image}'};
      if(name==='kitchen_v093_set_photo'||name==='kitchen_v093_recipe')
        return window.issue?{error:{code:window.issue}}:{data:'saved'};
      return oldRPC(name,args)
    }`);
  assert.ok(await ui.run('refreshCloud()'));
  return ui;
}
test('lists use only thumbnails, escape shared fields and scale linked recipes',async()=>{
  const a=await start();
  assert.match(a.el('productList').innerHTML,/data-owner="p0"/);
  assert.match(a.el('stockItems').innerHTML,/data:image\/jpeg/);
  assert.match(a.el('rcList').innerHTML,/Salsa &lt;test&gt;/);
  a.run("rcOpen('r1',3)");
  assert.match(a.el('modal').innerHTML,/600 g/);
  assert.doesNotMatch(a.el('modal').innerHTML,/<script>/);
  assert.equal(a.run("calls.some(c=>c.name==='kitchen_v093_photo')"),false);
  a.run("openPhoto('recipe','r1')");
  assert.doesNotMatch(a.el('modal').innerHTML,/photoRemove/);
  assert.equal(a.run('calls.at(-1).args.p_version'),'v1');
  a.run('resetKitchenCloudSession()');
  assert.equal(a.el('modal').innerHTML,'');
  assert.equal(a.run('data.photos.length+data.recipes.length'),0);
  assert.doesNotMatch(a.el('stockItems').innerHTML,/data:image/);
});
test('stale recipes and offline changes leave the form and stock draft intact',async()=>{
  const a=await start();
  a.run("setStock('p0',7);rcEdit('r1')");
  assert.doesNotMatch(a.el('modal').innerHTML,/rDel/);
  a.el('rName').value='Editada';a.el('rYu').value='L';
  for(const issue of ['KC093','NETWORK']){
    a.run("window.issue='"+issue+"'");
    await a.el('rSave').click();
    assert.equal(a.run('calls.at(-1).args.p_expected'),'v1');
    assert.ok(a.el('modal').classList.contains('on')&&!a.el('modal').inert);
    assert.equal(a.run('data.recipes[0].name'),recipe.name);
  }
  assert.equal(a.el('syncBanner').style.display,'flex');
  a.run("window.issue=null");
  await a.el('rSave').click();
  assert.equal(a.run("stockDrafts[$('stockDate').value].p0"),'7');
  assert.equal(a.db.writes.length,0);
});
test('admin removal is scoped to the version viewed and retains the photo on conflict',async()=>{
  const a=await start('admin');
  a.run("window.issue='KC093';openPhoto('product','p0')");
  await a.el('photoRemove').click();
  const call=a.run('calls.at(-1)');
  assert.equal(call.name,'kitchen_v093_set_photo');
  assert.equal(call.args.p_expected,'v1');
  assert.equal(call.args.p_image,null);
  assert.equal(call.args.p_id,'p0');
  assert.ok(a.el('modal').classList.contains('on'));
  assert.equal(a.run("photoFor('product','p0').version"),'v1');
});
test('admin backup includes full images, refuses an incomplete export and retries once',async()=>{
  const a=await start('admin');
  a.run('window.files=[];saveBlob=b=>files.push(b);window.missing=true');
  await a.el('exportData').click();
  assert.equal(a.run('files.length'),0);
  assert.equal(a.db.reads.filter(r=>r.p_export).length,2);
  a.run('window.missing=false');
  await a.el('exportData').click();
  const backup=JSON.parse(await a.run('files[0].text()'));
  assert.deepEqual(backup.photos.map(p=>p.image),[image,image]);
  assert.equal(backup.recipes[0].items[0].q,200);
  assert.equal(a.run('data.photos[0].image'),undefined);
});
test('reject invalid files and non-JPEG sources',async()=>{
  const a=await boot();
  await assert.rejects(a.run("preparePhoto({type:'image/svg+xml',size:2})"),/JPG/);
  await assert.rejects(a.run("preparePhoto({type:'image/jpeg',size:17000000})"),/16 MB/);
  assert.throws(()=>a.run("jpegURL('/9j/<img>')"),/inválido/);
});
