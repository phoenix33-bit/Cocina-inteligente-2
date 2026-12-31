// Publish the Test application alone. Legacy pages and server sources stay out of the preview.
import {mkdir, readFile, writeFile} from 'node:fs/promises';
const file='inventory-v09.html';
const html=await readFile(new URL(file,import.meta.url),'utf8');
if(!html.includes('TEST v0.9.18')||
   !html.includes("const SUPABASE_URL='https://sxuqnyyapsuwdsmkuxli.supabase.co'")||
   !html.includes("const SUPABASE_ANON_KEY='sb_publishable_")||
   /\b(?:starters|DEFCATS|EXTRA|sauceNames)\b|\binitial\s*:\s*\d|service_role|sb_secret_|@@KSC_|PROD v0\./.test(html)){
  throw Error('Revisar la plantilla y la configuración de Test.');
}
const out=new URL('./public/',import.meta.url);
await mkdir(out);
await writeFile(new URL(file,out),html,{flag:'wx'});
