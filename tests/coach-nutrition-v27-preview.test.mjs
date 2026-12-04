import test from 'node:test';
import assert from 'node:assert/strict';
import { CATEGORIES, LEGACY, V27, PREVIEW_MODEL, previewDayV27, previewDossierV27 } from '../src/coach/calculations/nutrition-v27-preview.mjs';

// Synthetic fixtures only; no production client information.
function fixture() {
  const repartition = [
    [2,2,0,1,1,1,0], [0,1,0,1,0,0,1], [5,3,1,0,0,2,0],
    [0,1,0,0,0,0,0], [5,3,1,0,0,1,0], [0,0,0,0,0,0,0], [0,1,0,0,0,1,0],
  ].flat().map(String);
  return {repartition, banque:{pro:'20',fec:'18',leg:'3',fru:'3',lai:'2',lip:'5',whey:'0'}};
}
function cached(day) {
  const d=structuredClone(day);
  d.plannedTotals=previewDayV27(d).historical;
  d.__plannedTotalsFp=d.repartition.map(Number).join('|');
  return d;
}
function single(category, value) {
  const cells=new Array(49).fill(0); cells[CATEGORIES.indexOf(category)]=value;
  return previewDayV27({repartition:cells});
}

test('preview metadata and coefficient sets are immutable and unapproved',()=>{
  assert.equal(PREVIEW_MODEL.approved,false);
  assert.deepEqual(PREVIEW_MODEL.provisionalLegacyCategories,['lai','whey']);
  assert.throws(()=>{V27[0][0]=100;},TypeError);
  assert.deepEqual(LEGACY[0],[90,0,20]);
});
test('legacy single-portion macros and 4/4/9 energy are pinned',()=>{
  [54,93,36,82,86,66,114].forEach((k,i)=>assert.equal(single(CATEGORIES[i],1).historical.kcal,k));
  assert.deepEqual(single('whey',.5).historical,{pro:11,glu:1,lip:1,kcal:57});
});
test('candidate rounding is exact at decimal half ties',()=>{
  assert.deepEqual(single('leg',1).candidate,{pro:2,glu:5,lip:0,kcal:28});
  assert.deepEqual(single('fru',5).candidate,{pro:5,glu:75,lip:2,kcal:338});
});
test('prescription ignores targets, bank and unrelated profile settings',()=>{
  const day=fixture();const a=previewDayV27(day);
  const b=previewDayV27({...day,banque:{pro:1},targets:{pro:1,glu:1,lip:1,kcal:17}});
  assert.deepEqual(a.historical,b.historical);assert.deepEqual(a.proposal,b.proposal);
  assert.notDeepEqual(a.bank,b.bank);
  assert.equal(a.bank.allocatedMinusBank.whey,1);
});
test('partial and over-allocated banks are diagnostic only',()=>{
  const a=previewDayV27(fixture());
  assert.ok(Object.values(a.bank.allocatedMinusBank).some(x=>x<0));
  assert.ok(Object.values(a.bank.allocatedMinusBank).some(x=>x>0));
  assert.ok(a.proposal);assert.equal(a.canPublish,false);
});
test('conservative suggestion preserves all zero and non-fat cells including seventh meal',()=>{
  const d=fixture(),before=JSON.stringify(d),a=previewDayV27(d),p=a.proposal;
  assert.ok(p.withinTolerance);
  assert.equal(p.repartition.length,49);
  for(let i=0;i<49;i++){
    const n=Number(d.repartition[i]);
    if(i%7!==5||n===0)assert.equal(p.repartition[i],n);
    else assert.ok(p.repartition[i]>=n&&p.repartition[i]<=n+1.5);
  }
  assert.ok(p.changes.every(c=>c.category==='lip'&&Number.isInteger((c.to-c.from)*2)));
  assert.equal(JSON.stringify(d),before);
});
test('no eligible fat cell: no insertion and failure reported if tolerance exceeded',()=>{
  const a=single('pro',30);
  assert.equal(a.proposal.withinTolerance,false);assert.deepEqual(a.proposal.changes,[]);
  assert.equal(a.reviewRequired,true);
});
test('empty plans are not given invented portions',()=>{
  const a=previewDayV27({repartition:Array(49).fill('')});
  assert.equal(a.configured,false);assert.equal(a.proposal,null);assert.equal(a.historical.kcal,0);
});
test('legacy six meals normalize without filling seventh meal',()=>{
  const d=fixture();d.repartition=d.repartition.slice(0,42);
  assert.deepEqual(previewDayV27(d).proposal.repartition.slice(42),Array(7).fill(0));
});
test('valid cache checked against both fingerprint and totals',()=>{
  const d=cached(fixture());assert.equal(previewDayV27(d).cache.status,'consistent');
  d.repartition[0]='3';const a=previewDayV27(d);
  assert.equal(a.cache.status,'stale');assert.equal(a.cache.cacheMatchesFingerprint,true);
  assert.equal(a.cache.totalsMatch,false);assert.equal(a.reviewRequired,true);
  assert.notDeepEqual(a.historical,d.plannedTotals);
});
test('wrong totals with matching fingerprint cannot become authoritative',()=>{
  const d=cached(fixture());d.plannedTotals.kcal++;
  const a=previewDayV27(d);assert.equal(a.cache.status,'stale');assert.equal(a.cache.fingerprintMatches,true);assert.equal(a.cache.cacheMatchesFingerprint,false);
});
test('missing or malformed cache is explicit',()=>{
  const d=fixture();assert.equal(previewDayV27(d).cache.status,'missing');
  d.plannedTotals={pro:1,glu:1,lip:1,kcal:17};d.__plannedTotalsFp='oops';
  assert.equal(previewDayV27(d).cache.status,'stale');
});
test('dairy and whey remain provisional when used',()=>{
  assert.deepEqual(previewDayV27(fixture()).provisionalCategories,['lai','whey']);
  assert.deepEqual(single('pro',1).provisionalCategories,[]);
});
test('historical dossier preview never enables apply, publish or writes',()=>{
  const payload={jours:{entrainement:cached(fixture())},jourReposActif:false};
  const a=previewDossierV27(payload);
  assert.equal(a.sourceModel,'legacy-a');assert.equal(a.model,'kr-v27-rc1');
  for(const key of ['canApply','canPublish','writesDossier','coefficientsApproved'])assert.equal(a[key],false);
  assert.equal(a.requiresCoachApproval,true);assert.equal(a.rest,null);
});
test('active rest day compared separately, disabled rest never activated',()=>{
  const d={calculationModelVersion:'legacy-a',jours:{entrainement:fixture(),repos:fixture()},jourReposActif:true};
  assert.ok(previewDossierV27(d).rest.configured);
  d.jourReposActif=false;assert.equal(previewDossierV27(d).rest,null);
});
test('unknown or already-preview source models fail closed',()=>{
  for(const model of ['kr-v27-rc1','hybrid-da-rc','unknown',0])assert.throws(()=>previewDossierV27({calculationModelVersion:model,jours:{entrainement:fixture()}}),/UNSUPPORTED_SOURCE_MODEL/);
});
test('invalid, negative, over-limit and non-half portions fail closed',()=>{
  for(const bad of [-1,Infinity,NaN,501,.3,true,'2bad','1e2',{}]){
    const d=fixture();d.repartition[0]=bad;assert.throws(()=>previewDayV27(d),/PORTION/);
  }
  assert.throws(()=>previewDayV27({repartition:[1]}),/UNSUPPORTED_REPARTITION/);
});
test('decimal comma accepted without editing source strings',()=>{
  const d=fixture();d.repartition[0]='1,5';const before=JSON.stringify(d);
  assert.ok(previewDayV27(d).configured);assert.equal(JSON.stringify(d),before);
});
test('deterministic proposal, including equal-score ties',()=>{
  assert.deepEqual(previewDayV27(fixture()),previewDayV27(fixture()));
});

test('invalid bank is flagged, never allowed to override valid meal cells',()=>{
  const d=fixture();const a=previewDayV27(d);
  const b=previewDayV27({...d,banque:{pro:'invalid'}});
  assert.equal(b.bank.status,'invalid');assert.equal(b.reviewRequired,true);
  assert.deepEqual(a.historical,b.historical);assert.deepEqual(a.proposal,b.proposal);
  assert.equal(b.requiresCoachApproval,true);assert.equal(b.coefficientsApproved,false);
});
