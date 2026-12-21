import {test} from 'node:test';
import assert from 'node:assert/strict';
import {boot} from './client-fixture.mjs';
async function openRecipe(){
  const a=await boot();
  a.db.recipes=[{id:'s',name:'Salsa de ajo',yq:1,yu:'L',items:[
    {n:'Ajo',q:50,u:'g'},{n:'Mayonesa',q:800,u:'g'},{n:'Limón',q:100,u:'ml'}
  ],steps:'Mezclar todo.'}];
  await a.run('refreshCloud()');
  a.run("saveBlob=b=>window.pdf=b;rcOpen('s',2.5)");
  return a;
}
test('recipe PDF matches selected yield, accents and quantities without photo or stock links',async()=>{
  const a=await openRecipe();
  await a.el('rcPdf').click();
  const text=Buffer.from(await a.run('pdf.arrayBuffer()')).toString('latin1');
  for(const label of ['TANDAS','RENDIMIENTO','2.5 L','125 g','2 kg','250 ml','Limón','Preparación','Mezclar todo.'])
    assert.ok(text.includes('('+label+')'),label);
  assert.doesNotMatch(text,/\(STOCK\)|RecipePhoto/);
  assert.equal(a.db.writes.length,0);
});
test('large recipes include all notes, repeat headers and embed only one image',async()=>{
  const a=await openRecipe();
  a.run(`const r=data.recipes[0];r.items=Array.from({length:75},(_,i)=>({n:'Test',note:'note '+i,q:1,u:'g',pid:'p0'}));
    r.steps='Do this. '.repeat(700);r.notes='End of recipe';
    window.pdf=recipeSheet(r,2,{width:40,height:80,bytes:'data'})`);
  const text=Buffer.from(await a.run('pdf.arrayBuffer()')).toString('latin1');
  assert.equal(text.match(/\/Subtype \/Image/g).length,1);
  assert.equal(text.match(/\/RecipePhoto Do/g).length,1);
  assert.ok(text.match(/\(STOCK\)/g).length>1);
  assert.equal(text.match(/note \d+/g).length,75);
  assert.equal(text.match(/Do this\./g).length,700);
  assert.match(text,/End of recipe/);
});
test('declining a missing photo cancels the download and unlocks the fields',async()=>{
  const a=await openRecipe();
  a.run("data.photos=[{kind:'recipe',id:'s'}];recipeImage=async()=>{throw Error('offline')};confirm=()=>false");
  await a.el('rcPdf').click();
  assert.equal(a.run('window.pdf'),undefined);
  assert.equal(a.el('rcN').readOnly,false);
  assert.equal(a.el('rcPdf').disabled,false);
});
test('logout while loading a photo cancels the download',async()=>{
  const a=await openRecipe();
  a.run("data.photos=[{kind:'recipe',id:'s'}];recipeImage=()=>new Promise(done=>window.finishPhoto=done)");
  const job=a.el('rcPdf').click();
  a.run('resetKitchenCloudSession();finishPhoto(null)');
  await job;
  assert.equal(a.run('window.pdf'),undefined);
});
