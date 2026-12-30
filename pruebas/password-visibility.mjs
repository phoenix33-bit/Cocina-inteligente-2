// Pruebas locales de los controles, sin cuentas, claves ni conexiones reales.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const html = readFileSync(new URL('../inventory-v09.html.in', import.meta.url), 'utf8');
const fields = [
  ['loginPassword', 'toggleLoginPassword', 'contraseña'],
  ['newPassword', 'toggleNewPassword', 'contraseña nueva'],
  ['confirmNewPassword', 'toggleConfirmNewPassword', 'confirmación de contraseña']
];
const start = html.indexOf('  function bindPasswordVisibility(');
const end = html.indexOf('  let client=null,authGeneration=0;', start);
assert.ok(start > 0 && end > start);
function fixture() {
  const items = new Map();
  const el = id => {
    if (!items.has(id)) items.set(id, {
      type: 'password', value: 'fixture-only', disabled: false, attributes: {}, listeners: {},
      setAttribute(key, value) { this.attributes[key] = value },
      addEventListener(key, fn) { this.listeners[key] = fn }
    });
    return items.get(id);
  };
  const document = el('document'), window = el('window');
  const ctx = vm.createContext({$auth: el, document, window});
  vm.runInContext(html.slice(start,end),ctx);
  return {el,document,window,run: expr => vm.runInContext(expr,ctx)};
}
test('los tres botones no envían el formulario y tienen etiquetas accesibles', () => {
  for (const [field,button,label] of fields) {
    const input = html.match(new RegExp('<input id="'+field+'"[^>]*>'))?.[0];
    const control = html.match(new RegExp('<button id="'+button+'"[^>]*>'))?.[0];
    assert.ok(input && control);
    assert.ok(input.includes('type="password"') && input.includes('required'));
    assert.ok(control.includes('type="button"') && control.includes('aria-controls="'+field+'"') &&
      control.includes('aria-pressed="false"') && control.includes('aria-label="Mostrar '+label+'"'));
    if (field !== 'loginPassword') assert.ok(input.includes('minlength="8"') && input.includes('autocomplete="new-password"'));
  }
});
test('cada ojo alterna independientemente sin cambiar los valores', () => {
  const {el} = fixture();
  for (const [field,button,label] of fields) {
    assert.equal(el(field).type,'password');
    el(button).listeners.click();
    assert.equal(el(field).type,'text');
    assert.equal(el(button).attributes['aria-pressed'],'true');
    assert.equal(el(button).attributes['aria-label'],'Ocultar '+label);
    for (const [other] of fields) if(other!==field) assert.equal(el(other).type,'password');
    el(button).listeners.click();
    assert.equal(el(field).type,'password');
    assert.equal(el(field).value,'fixture-only');
  }
});
test('se ocultan al cambiar de pantalla, ir al fondo o cerrar la página', () => {
  const f = fixture();
  for (const reset of [()=>f.run('hidePasswords()'),()=>{f.document.hidden=true;f.document.listeners.visibilitychange()},()=>f.window.listeners.pagehide()]) {
    fields.forEach(([,button])=>f.el(button).listeners.click());
    fields.forEach(([field])=>assert.equal(f.el(field).type,'text'));
    reset();
    fields.forEach(([field,button])=>{assert.equal(f.el(field).type,'password');assert.equal(f.el(button).attributes['aria-pressed'],'false')});
  }
});
test('durante el guardado los dos controles se ocultan y no se activan', () => {
  const f=fixture();
  fields.slice(1).forEach(([,button])=>f.el(button).listeners.click());
  f.run('busyNewPassword(true)');
  fields.slice(1).forEach(([field,button])=>{
    assert.equal(f.el(button).disabled,true);
    f.el(button).listeners.click();
    assert.equal(f.el(field).type,'password');
  });
  f.run('busyNewPassword(false)');
  fields.slice(1).forEach(([field,button])=>{
    assert.equal(f.el(button).disabled,false);
    assert.equal(f.el(field).type,'password');
  });
});
