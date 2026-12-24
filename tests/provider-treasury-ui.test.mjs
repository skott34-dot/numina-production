import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8');
test('app and control have no provider treasury panel, dashboard link or deleted module import',()=>{
 for(const path of ['public/app.html','public/control.html']){
  const html=read(path);
  assert.doesNotMatch(html,/stripe-treasury-panel|stripe-treasury-dashboard|Stripe account observation|Continue to Stripe checkout/i,path);
 }
 for(const path of ['public/app-ui.js','public/control.js']){
  const source=read(path);
  assert.doesNotMatch(source,/stripe-treasury\.js|loadStripeTreasury|clearStripeTreasury/i,path);
 }
 assert.match(read('public/app.html'),/Online payment unavailable/);
 assert.match(read('public/app-ui.js'),/no payment provider is connected/);
});
test('public pages carry no provider checkout links',()=>{
 for(const path of ['public/app.html','public/control.html','public/build.html','public/provenance.html','public/privacy.html']){
  assert.doesNotMatch(read(path),/https?:\/\/(?:book|buy|checkout|dashboard)\.stripe\.com/i,path);
 }
});
