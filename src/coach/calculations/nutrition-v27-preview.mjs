/** KR KINETICS V2.7 RC1 - pure, non-publishable preview. No I/O. */
import { V27_MANIFEST } from './nutrition-v27-manifest.mjs';
export const CATEGORIES = Object.freeze(['pro', 'fec', 'leg', 'fru', 'lai', 'lip', 'whey']);
const MEALS = 7;
const KEYS = ['pro', 'glu', 'lip', 'kcal'];
const freezeRows = rows => Object.freeze(rows.map(row => Object.freeze(row)));
// Coefficients in tenths of a gram. Historical values pinned for parity.
export const LEGACY = freezeRows([[90,0,20],[30,180,10],[20,70,0],[10,150,20],[70,100,20],[10,20,60],[220,20,20]]);
export const V27 = freezeRows(CATEGORIES.map(k => V27_MANIFEST.categories[k].coefficientTenths.slice()));
export const PREVIEW_MODEL = Object.freeze({
  id: 'kr-v27-rc1', guideVersion: V27_MANIFEST.guideVersion, approved: false,
  registrySha256: V27_MANIFEST.registrySha256,
  status: 'preview-only', provisionalLegacyCategories: Object.freeze(['lai', 'whey']),
  provenance: 'KR KINETICS V2.6 R3/R4 candidate coefficients; V2.7 client guide',
});
export const TOLERANCES = Object.freeze({pro:5, glu:5, lip:5, kcal:50});

function halfUnits(value) {
  if (value == null || (typeof value === 'string' && value.trim() === '')) return 0;
  if (typeof value !== 'number' && (typeof value !== 'string' || !/^\d+(?:[.,]\d+)?$/.test(value.trim()))) throw new Error('INVALID_PORTION');
  const n = typeof value === 'string' ? Number(value.trim().replace(',', '.')) : value;
  if (!Number.isFinite(n) || n < 0 || n > 500 || !Number.isInteger(n * 2)) throw new Error('UNSUPPORTED_PORTION');
  return n * 2;
}

function readCells(cells) {
  if (!Array.isArray(cells) || ![42, 49].includes(cells.length)) throw new Error('UNSUPPORTED_REPARTITION');
  // Canonical 49 cells for comparison; no new nonzero cells are ever created.
  return Array.from({length:MEALS*CATEGORIES.length}, (_,i) => halfUnits(cells[i]));
}
const toPortions = units => units.map(v => v / 2);
const toMeals = units => Array.from({length:MEALS}, (_,i) => units.slice(i*7,i*7+7));
function totals(p, g, l) { return {pro:p, glu:g, lip:l, kcal:4*p+4*g+9*l}; }
function mealTotals(units, profile) {
  // half portions x tenths of gram = twentieths of gram. Exact rounding.
  const grams = [0,1,2].map(j => Math.round(units.reduce((sum,v,i) => sum+v*profile[i][j],0)/20));
  return totals(...grams);
}
function dayTotals(units, profile) {
  const sum = toMeals(units).reduce((s,row) => {const t=mealTotals(row,profile); return [s[0]+t.pro,s[1]+t.glu,s[2]+t.lip];}, [0,0,0]);
  return totals(...sum);
}
function difference(a,b) {return Object.fromEntries(KEYS.map(k=>[k,a[k]-b[k]]));}
function within(delta) {return KEYS.every(k=>Math.abs(delta[k])<=TOLERANCES[k]);}
function exact(a,b) {return !!a && !!b && KEYS.every(k=>Number.isFinite(a[k]) && a[k]===b[k]);}
function lexLess(a,b) {return a.some((x,i)=>x<b[i] && a.slice(0,i).every((y,j)=>y===b[j]));}
function fingerprint(units) {return toPortions(units).join('|');}

function inspectCache(day, units, historical) {
  const cached = day.plannedTotals;
  const fp = day.__plannedTotalsFp;
  let fpUnits = null;
  if (typeof fp === 'string' && fp.split('|').length===49) {
    try { fpUnits = readCells(fp.split('|')); } catch { /* invalid cache, never authoritative */ }
  }
  const fingerprintMatches = fpUnits !== null && fingerprint(fpUnits)===fingerprint(units);
  const totalsMatch = exact(cached,historical);
  const cacheMatchesFingerprint = fpUnits!==null && exact(cached,dayTotals(fpUnits,LEGACY));
  return {status: !cached || !fp ? 'missing' : fingerprintMatches && totalsMatch ? 'consistent' : 'stale', fingerprintMatches, totalsMatch, cacheMatchesFingerprint};
}

function readBank(bank) {
  if (bank == null) return null;
  if (typeof bank !== 'object' || Array.isArray(bank) || Object.keys(bank).some(k=>!CATEGORIES.includes(k))) throw new Error('INVALID_BANK');
  return CATEGORIES.map(k=>halfUnits(bank[k]));
}
function allocation(units) {return CATEGORIES.map((_,j)=>toMeals(units).reduce((s,m)=>s+m[j],0));}
function bankDiagnostics(bank, cells) {
  let b;
  try { b=readBank(bank); } catch { return {status:'invalid', historical:null, candidate:null, allocatedMinusBank:null}; }
  if (!b) return null;
  const a=allocation(cells);
  return {status:'available', historical:mealTotals(b,LEGACY), candidate:mealTotals(b,V27),
    allocatedMinusBank:Object.fromEntries(CATEGORIES.map((k,j)=>[k,(a[j]-b[j])/2]))};
}

function suggestConservative(units, historical) {
  const eligible = units.map((v,i)=>i%7===5 && v>0 ? i : -1).filter(i=>i>=0);
  let best=null;
  const working=units.slice();
  function visit(index, steps, spread, count) {
    if (index===eligible.length) {
      const result=dayTotals(working,V27), delta=difference(result,historical);
      const ok=within(delta);
      const error=9*(Math.abs(delta.pro)+Math.abs(delta.glu)+Math.abs(delta.lip))+Math.abs(delta.kcal);
      const score=[ok?0:1,error,steps,spread,count];
      if (!best || lexLess(score,best.score)) best={units:working.slice(),totals:result,delta,withinTolerance:ok,score};
      return;
    }
    const i=eligible[index];
    for (let add=0; add<=3 && units[i]+add<=1000; add++) {
      working[i]=units[i]+add;
      visit(index+1,steps+add,spread+add*add,count+Number(add>0));
    }
    working[i]=units[i];
  }
  visit(0,0,0,0);
  const changes=best.units.flatMap((v,i)=>v===units[i]?[]:[{meal:Math.floor(i/7)+1,category:'lip',from:units[i]/2,to:v/2}]);
  return {strategy:'existing-fat-cells-only', repartition:toPortions(best.units), totals:best.totals,
    delta:best.delta, withinTolerance:best.withinTolerance, changes};
}

/** The source of truth is the coach's saved meal cells, not presets or the bank. */
export function previewDayV27(day) {
  if (!day || typeof day!=='object' || Array.isArray(day)) throw new Error('INVALID_DAY');
  const cells=readCells(day.repartition), historical=dayTotals(cells,LEGACY), candidate=dayTotals(cells,V27);
  const cache=inspectCache(day,cells,historical), bank=bankDiagnostics(day.banque,cells);
  const configured=cells.some(v=>v>0);
  const provisionalCategories=PREVIEW_MODEL.provisionalLegacyCategories.filter(k=>allocation(cells)[CATEGORIES.indexOf(k)]>0);
  const proposal=configured?suggestConservative(cells,historical):null;
  return {configured, historical, candidate, delta:difference(candidate,historical), bank,
    reference:'personalized-meal-cells', cache, provisionalCategories, proposal,
    reviewRequired:cache.status!=='consistent'||bank?.status==='invalid'||provisionalCategories.length>0||!proposal?.withinTolerance,
    requiresCoachApproval:true, coefficientsApproved:false, canApply:false, canPublish:false};
}

/** Explicitly preview a historical dossier. Never writes, activates, or migrates. */
export function previewDossierV27(payload) {
  if (!payload || typeof payload!=='object' || Array.isArray(payload)) throw new Error('INVALID_DOSSIER');
  const sourceModel=payload.calculationModelVersion;
  if (sourceModel!=null && sourceModel!=='' && sourceModel!=='legacy-a') throw new Error('UNSUPPORTED_SOURCE_MODEL');
  const training=previewDayV27(payload.jours?.entrainement);
  const restActive=payload.jourReposActif===true;
  const rest=restActive?previewDayV27(payload.jours?.repos):null;
  return {model:PREVIEW_MODEL.id, sourceModel:'legacy-a', training, rest,
    restActive, requiresCoachApproval:true, coefficientsApproved:false,
    canApply:false, canPublish:false, writesDossier:false};
}
