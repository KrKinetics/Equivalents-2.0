import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { V27_MANIFEST } from '../src/coach/calculations/nutrition-v27-manifest.mjs';
import { V27, CATEGORIES, PREVIEW_MODEL } from '../src/coach/calculations/nutrition-v27-preview.mjs';
import { loadV27Registry, createV27ProductPreview } from '../src/coach/server/data/nutrition-v27-registry.mjs';

test('candidate uses the exact V2.7 manifest while retaining unapproved historical fallback',()=>{
  assert.deepEqual(V27,CATEGORIES.map(k=>V27_MANIFEST.categories[k].coefficientTenths));
  assert.equal(PREVIEW_MODEL.registrySha256,V27_MANIFEST.registrySha256);
  assert.equal(V27_MANIFEST.approvedForAutomaticPrescriptions,false);
  assert.deepEqual(PREVIEW_MODEL.provisionalLegacyCategories,['lai','whey']);
  assert.equal(V27_MANIFEST.categories.lai.standardCount,0);
  assert.equal(V27_MANIFEST.categories.whey.standardCount,0);
  assert.throws(()=>{V27_MANIFEST.categories.lai.coefficientTenths[0]=5;},TypeError);
});
test('manifest coverage exactly matches guide totals and separates incomplete entries',()=>{
  const c=V27_MANIFEST.counts;
  assert.equal(c.entries,c.numericEntries+c.incompleteEntries);
  assert.equal(c.entries,c.uniqueFoods+1);
  assert.deepEqual(c.status,{S:165,M:97,R:26});
  assert.equal(Object.values(V27_MANIFEST.categories).reduce((a,b)=>a+b.standardCount,0),165);
  assert.match(V27_MANIFEST.registrySha256,/^[a-f0-9]{64}$/);
});
test('private registry fails closed when absent, malformed or modified',()=>{
  for(const bad of [null,{},undefined]) assert.throws(()=>loadV27Registry(bad),/REGISTRY_INPUT_INVALID/);
  for(const bad of ['', '{}','{"guideVersion":"2.7"}']) assert.throws(()=>createV27ProductPreview(bad),/REGISTRY_HASH_MISMATCH/);
});
const path=process.env.KR_V27_PRIVATE_REGISTRY;
test('private exact-source integration — full guide, product lookup, blocked labels and unit safety',{skip:!path},()=>{
  const raw=fs.readFileSync(path,'utf8'),r=loadV27Registry(raw),p=createV27ProductPreview(raw);
  assert.equal(r.entries.length,288);assert.equal(p.counts.numericEntries,279);
  assert.throws(()=>loadV27Registry(raw+' '),/HASH_MISMATCH/);
  assert.equal(r.entries.filter(e=>e.quantity===null&&e.nutrients===null).length,9);
  assert.equal(r.entries.filter(e=>e.nutrients?.fiber===null).length,4);
  const cottage=r.entries.find(e=>e.nameFr==='Fromage cottage 1 % M.G.');
  const a={entryId:cottage.id,category:'lai',quantity:cottage.quantity.amount,unit:cottage.quantity.unit,coachConfirmed:true,safetyConfirmed:true};
  const out=p.estimate(a);assert.equal(out.nutrients.p,10.532);assert.equal(out.nutrients.g,2.312);assert.equal(out.canPublish,false);assert.equal(out.canApply,false);
  assert.throws(()=>p.estimate({...a,coachConfirmed:false}),/COACH_CONFIRMATION_REQUIRED/);
  assert.throws(()=>p.estimate({...a,category:'whey'}),/MISMATCHED/);
  assert.throws(()=>p.estimate({...a,unit:'ml'}),/UNIT_INVALID/);
  const u=r.entries.find(e=>e.status==='M'&&e.evidence.market==='US');
  const b={entryId:u.id,category:u.category,quantity:u.quantity.amount,unit:u.quantity.unit,coachConfirmed:true,safetyConfirmed:true};
  assert.throws(()=>p.estimate(b),/LOCAL_LABEL_CONFIRMATION_REQUIRED/);
  assert.ok(p.estimate({...b,localLabelConfirmed:true}).modeledKcal>0);
  for(const e of r.entries.filter(e=>e.status==='R')) assert.throws(()=>p.estimate({entryId:e.id,category:e.category,coachConfirmed:true}),/REFERENCE_NOT_SUBSTITUTABLE/);
  const mf=r.entries.find(e=>e.status!=='R'&&e.nutrients?.fiber===null);
  assert.equal(p.estimate({entryId:mf.id,category:mf.category,quantity:mf.quantity.amount,unit:mf.quantity.unit,coachConfirmed:true,localLabelConfirmed:true,safetyConfirmed:true}).nutrients.fiber,null);
});
