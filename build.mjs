import { readFile, mkdir, writeFile } from 'node:fs/promises';

const env = process.env;
const origin = env.KSC_ORIGIN ?? '';
const key = env.KSC_PUBLISHABLE_KEY ?? '';
const isNetlify = env.NETLIFY === 'true';
const isVercel = env.VERCEL === '1';

// El proveedor establece estos indicadores. Nunca inferir producción a partir del dominio.
if (isNetlify === isVercel) throw Error('Se requiere exactamente un proveedor de alojamiento.');
if (isNetlify) {
  if (env.CONTEXT !== 'production' || env.VERCEL_ENV || env.VERCEL_TARGET_ENV) {
    throw Error('Solo se admite producción de Netlify.');
  }
} else if (env.VERCEL_ENV !== 'production' || env.CONTEXT ||
           (env.VERCEL_TARGET_ENV && env.VERCEL_TARGET_ENV !== 'production')) {
  throw Error('Solo se admite producción de Vercel.');
}

const httpsOrigin = /^https:\/\/(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
if (!httpsOrigin.test(origin) || /test|preview|-git-/.test(origin) || new URL(origin).origin !== origin) {
  throw Error('Usar el origen HTTPS de producción en KSC_ORIGIN, sin puerto, ruta ni barra final.');
}
const host = new URL(origin).hostname;
if (isNetlify) {
  // URL corresponde al sitio estable. DEPLOY_URL identifica una publicación individual.
  if (![origin, origin + '/'].includes(env.URL) || host.endsWith('.vercel.app') ||
      (host.endsWith('.netlify.app') && host.includes('--'))) {
    throw Error('KSC_ORIGIN debe coincidir con el dominio principal de Netlify.');
  }
} else if (host.endsWith('.netlify.app')) {
  throw Error('Revisar el dominio de producción de Vercel en KSC_ORIGIN.');
}
if (!/^sb_publishable_[A-Za-z0-9_-]{16,160}$/.test(key)) {
  throw Error('KSC_PUBLISHABLE_KEY debe ser la clave publicable de producción.');
}

const template = await readFile(new URL('./inventory-v09.html.in', import.meta.url), 'utf8');
if (!template.includes("PROD v0.9.18") ||
    /\b(?:starters|DEFCATS|EXTRA|sauceNames)\b|\binitial\s*:\s*\d|function (?:migrate|fresh)\(/.test(template) ||
    !template.includes("action:'ticket'") || !template.includes("ticket:token.id") ||
    !template.includes("const SUPABASE_URL='https://kbahtxxidtyyrtuduokw.supabase.co'") ||
    !template.includes("window.location.origin!=='@@KSC_ORIGIN@@'") ||
    !template.includes("const SUPABASE_ANON_KEY='@@KSC_PUBLISHABLE_KEY@@'") ||
    !template.includes("redirectTo:window.location.origin+'/inventory-v09.html'") ||
    /sxuqnyyapsuwdsmkuxli|sb_secret_|service_role/i.test(template)) {
  throw Error('Revisar la plantilla web, el proyecto de producción y las rutas de acceso.');
}
const app = template.replaceAll('@@KSC_ORIGIN@@', origin).replaceAll('@@KSC_PUBLISHABLE_KEY@@', key);
if (app.includes('@@KSC_')) throw Error('La plantilla tiene valores pendientes.');

// Fallar si public ya existe. No mezclar archivos de otra compilación ni sobrescribirlos.
const output = new URL('./public/', import.meta.url);
await mkdir(output);
await writeFile(new URL('inventory-v09.html', output), app, {flag:'wx'});
console.log('Kitchen Stock Control v0.9.18 · ' + (isNetlify ? 'Netlify' : 'Vercel') + ' · public/inventory-v09.html');
