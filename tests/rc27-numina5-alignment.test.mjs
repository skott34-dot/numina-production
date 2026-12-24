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
test('current docs mobile plugin and manifests align to Numina 5 RC27',()=>{
 for(const f of ['AGENTS.md','docs/Numina-Security.md','integrations/numina/API-CONTRACT.md','integrations/numina/COMPATIBILITY.md','integrations/numina/VALIDATION.md','integrations/codex/numina/skills/numina/SKILL.md']){
  assert.match(read(f),/5\.0\.0|Numina 5/,f);
  assert.doesNotMatch(read(f),/Numina OS 4|Numina 4\.0|Numina 4 application|Numina 4 source|hosted application 4\.0\.0|maintained app source is 4\.0\.0|Release 4\.0\.0\)/,f);
 }
 const plugin=JSON.parse(read('integrations/codex/numina/.codex-plugin/plugin.json'));
 assert.equal(plugin.version,'5.0.0');
 assert.match(plugin.interface.longDescription,/Numina OS 5 \(runtime 2\.0\.0-rc27\)/);
 assert.match(read('mobile/android/app/build.gradle'),/versionName '5\.0\.0'/);
 assert.match(read('mobile/ios/Configuration/Numina.xcconfig'),/MARKETING_VERSION = 5\.0\.0/);
 assert.match(read('mobile/ios/Configuration/NuminaRelease.xcconfig'),/NUMINA_RUNTIME_VERSION = 2\.0\.0-rc27/);
 const signing=JSON.parse(read('mobile/ios/Signing/signing-inputs.json'));
 assert.equal(signing.applicationVersion,'5.0.0');
 assert.equal(signing.sourceBuildNumber,7);
 assert.match(read('public/app.webmanifest'),/Numina OS 5/);
 assert.match(read('verify_release.py'),/numina-site-v5\.0\.0\.tar\.gz/);
 assert.doesNotMatch(read('verify_release.py'),/numina-site-v4\.0\.0\.tar\.gz/);
});
