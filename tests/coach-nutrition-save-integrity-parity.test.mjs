import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {calculatePortions} from '../src/coach/server/calc/portions.mjs';
import {prepareLegacyDossierSave} from '../src/coach/workspace/nutrition-save-integrity.mjs';

test('RC3 uses the real legacy server calculator and preserves partial allocation',async()=>{
  const cells=Array(49).fill(0);cells[0]=2;cells[12]=1;cells[48]=1;
  const day={repartition:cells,banque:{pro:8,whey:0},plannedTotals:{kcal:1},__plannedTotalsFp:'old'};
  const p={jourReposActif:false,jours:{entrainement:day,repos:{repartition:Array(49).fill(0),banque:{}}}};
  const next=await prepareLegacyDossierSave(p,calculatePortions);
  assert.deepEqual(next.jours.entrainement.plannedTotals,calculatePortions({action:'planned_totals',repartition:cells}).totals);
  assert.deepEqual(next.jours.entrainement.banqueTotals,calculatePortions({action:'banque_totals',banque:day.banque}).totals);
  assert.deepEqual(next.jours.entrainement.repartition,cells);
  assert.equal(p.jours.entrainement.plannedTotals.kcal,1);
});
test('workspace save uses guarded snapshot and never calls it on load or publication',()=>{
  const source=fs.readFileSync(new URL('../coach-portal/assets/workspace-bootstrap.mjs',import.meta.url),'utf8');
  assert.match(source,/const guardedSave = useGuardedNutritionSave\(ctx, window.COACH_FEATURES\)/);
  assert.equal((source.match(/await saveLegacyDossierSnapshot\(/g)||[]).length,1);
  const start=source.indexOf('window.sauvegarderProfil = async function workspaceSauvegarderProfil');
  const end=source.indexOf('  const saveBtn =',start);
  assert.ok(start>=0&&end>start);
  const save=source.slice(start,end);
  assert.match(save,/capture: getPersistedDossierPayload/);
  assert.match(save,/calculate: calcPortionsApi/);
  assert.match(save,/cleanPayload = canonicalizePersistedDossierPayload\(result.cleanSnapshot\)/);
  assert.match(save,/savePending \|\| publicationPending/);
});
test('asynchronous refresh checks the original cells before assigning cache',()=>{
  const source=fs.readFileSync(new URL('../src/coach/client/server-nutrition-bridge.mjs',import.meta.url),'utf8');
  const start=source.indexOf('async function refreshPlannedTotalsFromServer');
  const end=source.indexOf('function readBanqueFromUi',start);
  const refresh=source.slice(start,end);
  assert.match(refresh,/const requested = snapshotRepartition\(day.repartition\)/);
  assert.match(refresh,/repartition: requested.slice\(\)/);
  const guard=refresh.indexOf('!responseMatchesRepartition(requested, current?.repartition)');
  const write=refresh.indexOf('writeCanonicalDayTotals(key,');
  assert.ok(guard>=0&&write>guard);
});
