import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const read=(p)=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
test('current identity is Numina 5 on RC27',()=>{
 const pkg=JSON.parse(read('package.json'));
 const rel=JSON.parse(read('config/numina-release.v1.json'));
 const arch=JSON.parse(read('config/numina-architecture.json'));
 assert.equal(pkg.version,'5.0.0');
 assert.equal(rel.name,'Numina 5');
 assert.equal(rel.applicationVersion,'5.0.0');
 assert.equal(rel.runtimeVersion,'2.0.0-rc27');
 assert.equal(arch.applicationVersion,'5.0.0');
 assert.equal(arch.runtime,'2.0.0-rc27');
 for(const f of ['public/app.html','public/app.webmanifest','public/core.html','public/integrations.html']){
  assert.doesNotMatch(read(f),/Numina OS 4|Numina 4 (?:·|runtime|and the rc27)/,f);
 }
 for(const f of ['public/final-manifest.json','docs/NUMINA-FINAL-MANIFEST.json','public/final-build.json','docs/NUMINA-FINAL-BUILD.json']){
  assert.doesNotMatch(read(f),/LIVE_RC26_RUNTIME/,f);
  assert.match(read(f),/LIVE_RC27_RUNTIME/,f);
 }
});
