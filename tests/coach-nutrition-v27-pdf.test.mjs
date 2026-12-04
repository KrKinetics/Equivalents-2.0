import test from 'node:test';
import assert from 'node:assert/strict';
import { captureLegacyPdfPortions, prepareLegacyPdfExport } from '../src/coach/workspace/nutrition-pdf-integrity.mjs';
import { validatePdfRequestBody } from '../src/coach/server/validation/pdf-request.mjs';
import { assertPlanReadyForPdf } from '../src/coach/server/pdf/assert-plan-ready.mjs';
import { buildPlanSnapshot } from '../src/coach/server/pdf/build-plan-snapshot.mjs';
import { buildPdfDocumentHtml } from '../src/coach/server/pdf/build-pdf-html.mjs';
import { computePlannedTotalsFromRepartition } from '../src/lib/coach-calculator-engine.mjs';
import { buildSavedDossierPublication } from '../src/coach/publication/saved-dossier-publication.mjs';
import fs from 'node:fs';

const id='11111111-1111-4111-8111-111111111111';
const source={loaded:true,model:'legacy-a'};
const context={clientId:id,organizationSlug:'kr-kinetics'};
const targets={kcal:3000,pro:200,glu:325,lip:100};
function fixture(){
  const cells=Array(49).fill('0');
  cells[0]='2';cells[12]='1,5';cells[48]='1';
  return {locale:'fr',athlete_name:'Fixture RC4',goal_label:'Maintien',macro_ratio_label:'25 / 45 / 30',
    coach_notes:'Note test',goal_multiplier:1,include_rest:true,
    training:{banque:{pro:'8',whey:'0'},repartition:cells,plannedTotals:{kcal:9999},__plannedTotalsFp:'old',
      eauManuel:true,eauLitres:2.4,eauAjout:0.4,timing:{active:true,preIdx:5,postIdx:6}},
    rest:{banque:{fec:2},repartition:Array(49).fill(0)}};
}
const calc=async()=>({targets});
const args=(prepared=fixture())=>({prepared,macroInput:{weightKg:80,tdee:3000},source,context,pdfBrand:'kr',calculate:calc});
const snapshot=(day,locale='fr',jourKey='entrainement')=>buildPlanSnapshot({day,targets:day.targets,locale,jourKey});
function html(s,locale='fr',brandId='kr',restSnapshot=null){
  return buildPdfDocumentHtml({locale,brandId,athleteName:'Fixture RC4',dateStr:'2026-12-04',
    goalLabel:'Maintien',ratioLabel:'25 / 45 / 30',trainingSnapshot:s,restSnapshot,notes:'Note test'});
}

test('legacy PDF captures partial meals, whey outside bank, fractional values and manual hydration',async()=>{
  const p=fixture(),before=JSON.stringify(p),body=await prepareLegacyPdfExport(args(p));
  assert.equal(JSON.stringify(p),before);
  assert.equal(body.calculation_model_version,'legacy-a');
  assert.equal(body.training.repartition[12],1.5);
  assert.equal(body.training.repartition[48],1);
  assert.equal(body.training.banque.whey,0);
  assert.equal(body.training.eauLitres,2.4);
  assert.equal(body.training.eauManuel,true);
  assert.equal('plannedTotals' in body.training,false);
  assert.equal('__plannedTotalsFp' in body.training,false);
  assert.equal(body.rest,null);
  assert.equal(body.include_rest,false);
  assert.equal(validatePdfRequestBody(body).ok,true);
  assert.equal(assertPlanReadyForPdf(body).ok,true);
});
test('zero bank with allocated meals remains exportable',async()=>{
  const p=fixture();p.training.banque={};const body=await prepareLegacyPdfExport(args(p));
  assert.equal(assertPlanReadyForPdf(body).ok,true);
  const s=snapshot(body.training);
  assert.equal(s.banqueTotals.kcal,0);
  assert.ok(s.plannedTotals.kcal>0);
});
test('click-time snapshot cannot be changed by later edits while targets are calculated',async()=>{
  const p=fixture();let resolve;const pending=new Promise(r=>resolve=r);
  const result=prepareLegacyPdfExport({...args(p),calculate:()=>pending});
  p.training.repartition[0]='10';p.coach_notes='Later change';
  resolve({targets});
  const body=await result;
  assert.equal(body.training.repartition[0],2);assert.equal(body.coach_notes,'Note test');
});
test('only configured enabled rest day requests its own targets',async()=>{
  const p=fixture();let calls=[];
  const a={...args(p),calculate:async input=>{calls.push(input.isRestDay);return {targets};}};
  await prepareLegacyPdfExport(a);assert.deepEqual(calls,[false]);
  p.rest.repartition[48]=2;calls=[];
  const body=await prepareLegacyPdfExport(a);assert.deepEqual(calls,[false,true]);
  assert.equal(body.rest.repartition[48],2);assert.equal(body.include_rest,true);
  p.include_rest=false;calls=[];
  assert.equal((await prepareLegacyPdfExport(a)).rest,null);assert.deepEqual(calls,[false]);
});
test('rejects an empty training day without calling presets',async()=>{
  const p=fixture();p.training.repartition.fill(0);let calls=0;
  await assert.rejects(prepareLegacyPdfExport({...args(p),calculate:()=>{calls++;}}),/au moins une portion/);
  assert.equal(calls,0);
});
test('rejects unsupported or unloaded source, and malformed portions',async()=>{
  for(const model of [{loaded:false,model:'legacy-a'},{loaded:true,model:'kr-v27-rc1'},{loaded:true,model:'hybrid-da-rc'}]){
    await assert.rejects(prepareLegacyPdfExport({...args(),source:model}),/source non confirmé/);
  }
  for(const v of ['1x',-1,true,501,null]){
    const p=fixture();p.training.repartition[0]=v;assert.throws(()=>captureLegacyPdfPortions(p.training));
  }
});
test('supports 42-cell plans without inventing a seventh meal',()=>{
  const p=fixture();p.training.repartition=p.training.repartition.slice(0,42);
  const d=captureLegacyPdfPortions(p.training);assert.equal(d.repartition.length,49);assert.ok(d.repartition.slice(42).every(v=>v===0));
});
test('target service errors never invent zero targets',async()=>{
  await assert.rejects(prepareLegacyPdfExport({...args(),calculate:async()=>({})}),/indisponibles/);
  await assert.rejects(prepareLegacyPdfExport({...args(),calculate:async()=>{throw Error('offline');}}),/offline/);
});
test('server request rejects unapproved model and raw cached totals',async()=>{
  const body=await prepareLegacyPdfExport(args());
  assert.equal(validatePdfRequestBody({...body,calculation_model_version:'kr-v27-rc1'}).ok,false);
  assert.equal(validatePdfRequestBody({...body,training:{...body.training,plannedTotals:{kcal:9999}}}).ok,false);
  const {calculation_model_version,...legacy}=body;assert.equal(validatePdfRequestBody(legacy).ok,true);
});
test('KR PDF uses exactly server-computed planned macros, not targets or cache',async()=>{
  const body=await prepareLegacyPdfExport(args()),s=snapshot(body.training);
  assert.deepEqual(s.totals,computePlannedTotalsFromRepartition(body.training.repartition));
  assert.deepEqual(s.reconciliation.planned,s.totals);
  assert.notEqual(s.totals.kcal,targets.kcal);
  assert.equal(s.calculationModelVersion,'legacy-a');
  assert.equal(s.eau.total,2.4);
  assert.equal(s.meals.at(-1).mealIndex,6);
  for(const locale of ['fr','en']){
    const page=snapshot(body.training,locale),doc=html(page,locale);
    const prescribed=locale==='fr'?'Total prescrit':'Prescribed total';
    const target=locale==='fr'?'Cible indicative':'Indicative target';
    assert.ok(doc.indexOf(prescribed)<doc.indexOf(target));
    assert.ok(doc.includes(prescribed+'</td><td><strong>'+s.totals.kcal+' kcal'));
    assert.ok(doc.includes([page.macroPercentages.pro,page.macroPercentages.glu,page.macroPercentages.lip].map(x=>x+' %').join(' / ')));
    assert.ok(doc.includes(locale==='fr'?'Référentiel historique':'Historical reference'));
    assert.ok(!doc.includes('legacy-a'));
    assert.ok(!doc.includes('25 / 45 / 30'));
    assert.ok(!doc.includes('9999'));
  }
});
test('partner brand retains its existing labels and ratio',async()=>{
  const body=await prepareLegacyPdfExport(args()),doc=html(snapshot(body.training),'fr','elevate');
  assert.match(doc,/Total planifié/);assert.match(doc,/25 \/ 45 \/ 30/);assert.doesNotMatch(doc,/Total prescrit|legacy-a/);
});
test('official publication refuses candidate models and keeps historical fingerprint contract',()=>{
  const p={calculationModelVersion:'kr-v27-rc1'};
  const res=buildSavedDossierPublication({savedPayload:p,clientId:id,organizationSlug:'kr-kinetics',athleteName:'Fixture',effectiveDate:'2026-12-04'});
  assert.equal(res.ok,false);assert.equal(res.releasesAthlete,false);
});
test('guarded export captures the form before awaiting targets and does not refresh old caches',()=>{
  const s=fs.readFileSync(new URL('../src/coach/client/server-nutrition-bridge.mjs',import.meta.url),'utf8');
  const start=s.indexOf('if (useGuardedNutritionSave(ctx, globalThis.COACH_FEATURES))',s.indexOf('async function exporterPDFServer'));
  const end=s.indexOf('} else {',start);
  assert.ok(start>=0&&end>start);
  const guarded=s.slice(start,end);
  assert.match(guarded,/prepare\(\{ strict: true \}\)/);
  assert.match(guarded,/await prepareLegacyPdfExport/);
  assert.doesNotMatch(guarded,/refreshPlannedTotalsFromServer\(|genererPlanTextuelServer\(/);
});
