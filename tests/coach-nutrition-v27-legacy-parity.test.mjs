import test from 'node:test';
import assert from 'node:assert/strict';
import { CATEGORIES, LEGACY, PREVIEW_MODEL, previewDayV27 } from '../src/coach/calculations/nutrition-v27-preview.mjs';
import { CATS, MEAL_COUNT } from '../src/coach/domain/plan-structure.mjs';
import { MOYENNES, computeBanqueTotals, computePlannedTotalsFromRepartition, evaluatePlanCompleteness } from '../src/coach/domain/plans.mjs';
import { resolveCalculationModelVersion } from '../src/lib/calculation-models.mjs';

test('historical coefficient and category order parity with the actual repository engine',()=>{
  assert.deepEqual(CATEGORIES,CATS);assert.equal(MEAL_COUNT,7);
  for(let i=0;i<CATS.length;i++)assert.deepEqual(LEGACY[i],[MOYENNES[CATS[i]].p,MOYENNES[CATS[i]].g,MOYENNES[CATS[i]].l].map(x=>x*10));
});
test('historical totals agree on 24 deterministic synthetic plans and banks',()=>{
  for(let k=0;k<24;k++){
    const repartition=Array.from({length:49},(_,i)=>i%7===5?(i<21?1:0):((i*13+k*7)%9)/2);
    const banque=Object.fromEntries(CATS.map((c,j)=>[c,((j*7+k*3)%25)/2]));
    const a=previewDayV27({repartition,banque});
    assert.deepEqual(a.historical,computePlannedTotalsFromRepartition(repartition));
    assert.deepEqual(a.bank.historical,computeBanqueTotals(banque));
  }
});
test('legacy and partial export behavior stay independent of preview',()=>{
  assert.equal(resolveCalculationModelVersion({}),'legacy-a');
  assert.throws(()=>resolveCalculationModelVersion(PREVIEW_MODEL.id),/Unsupported/);
  const banque={pro:3,fec:4,leg:1,fru:1,lai:0,lip:1,whey:0};
  const repartition=Array(49).fill(0);repartition[0]=1;repartition[6]=1;
  const day={banque,repartition};const a=previewDayV27(day);
  assert.equal(evaluatePlanCompleteness({jourData:day,targets:computeBanqueTotals(banque)}).canExport,true);
  assert.equal(a.canPublish,false);
  assert.equal(a.bank.allocatedMinusBank.whey,1);
});
