/** Private V2.7 registry contract. No network, storage, publication, or fallback. */
import { createHash } from 'node:crypto';
import { V27_MANIFEST } from '../../calculations/nutrition-v27-manifest.mjs';
const KEYS=['p','g','l','fiber','sourceKcal'];
const CATS=Object.keys(V27_MANIFEST.categories);
const fail=code=>{throw new Error(code);};
const numeric=v=>typeof v==='number'&&Number.isFinite(v)&&v>=0;
const round=(v,d=3)=>Math.round((v+Number.EPSILON)*10**d)/10**d;
const freeze=v=>{if(v&&typeof v==='object'){Object.values(v).forEach(freeze);Object.freeze(v);}return v;};

/** The real registry must be supplied from private storage and match the exact pinned bytes. */
export function loadV27Registry(raw) {
  if(typeof raw!=='string'||Buffer.byteLength(raw)>1_000_000)fail('REGISTRY_INPUT_INVALID');
  if(createHash('sha256').update(raw,'utf8').digest('hex')!==V27_MANIFEST.registrySha256)fail('REGISTRY_HASH_MISMATCH');
  const r=JSON.parse(raw);
  if(r.schemaVersion!==1||r.guideVersion!==V27_MANIFEST.guideVersion||r.editionDate!==V27_MANIFEST.editionDate||r.approvedForAutomaticPrescriptions!==false||r.status!=='supervised-preview'||!Array.isArray(r.entries))fail('REGISTRY_METADATA_INVALID');
  const counts={S:0,M:0,R:0}, ids=new Set(), foods=new Set(), groups=Object.fromEntries(CATS.map(k=>[k,0]));
  let incomplete=0,missingFiber=0;
  for(const e of r.entries){
    if(!e||!CATS.includes(e.category)||!Object.hasOwn(counts,e.status)||!/^([a-f0-9]{8})$/.test(e.foodKey)||e.id!==e.category+':'+e.foodKey||ids.has(e.id)||typeof e.nameFr!=='string'||!e.nameFr||typeof e.safetyFlag!=='boolean')fail('REGISTRY_ROW_INVALID');
    ids.add(e.id);foods.add(e.foodKey);counts[e.status]++;groups[e.category]++;
    if(!['FCEN','CA','US','unconfirmed'].includes(e.evidence?.market)||e.evidence.independentlyReverified!==false)fail('REGISTRY_EVIDENCE_INVALID');
    if(e.evidence.market==='unconfirmed'){
      if(e.status!=='R'||e.quantity!==null||e.nutrients!==null||e.display!==null)fail('INCOMPLETE_LABEL_NUMERIC');
      incomplete++;continue;
    }
    if(!numeric(e.quantity?.amount)||e.quantity.amount<=0||!['g','ml'].includes(e.quantity.unit)||!e.nutrients||!e.display||KEYS.some(k=>k==='fiber'?(e.nutrients[k]!==null&&!numeric(e.nutrients[k])):!numeric(e.nutrients[k])))fail('REGISTRY_NUTRIENTS_INVALID');
    if(e.nutrients.fiber===null)missingFiber++;
    if(e.status==='S'&&(['lai','whey'].includes(e.category)||e.evidence.market==='US'))fail('UNAPPROVED_STANDARD');
  }
  const c=V27_MANIFEST.counts;
  if(ids.size!==c.entries||foods.size!==c.uniqueFoods||incomplete!==c.incompleteEntries||missingFiber!==c.missingFiberNumeric||Object.keys(counts).some(k=>counts[k]!==c.status[k])||CATS.some(k=>groups[k]!==V27_MANIFEST.categories[k].entries))fail('REGISTRY_COUNTS_INVALID');
  return freeze(r);
}

/** Bind lookup to a verified registry; no generic dairy/powder coefficient and no hidden substitutions. */
export function createV27ProductPreview(raw) {
  const registry=loadV27Registry(raw);
  const index=new Map(registry.entries.map(e=>[e.id,e]));
  function estimate({entryId,category,quantity,unit,coachConfirmed=false,localLabelConfirmed=false,safetyConfirmed=false}={}){
    const e=index.get(entryId);
    if(!e||e.category!==category)fail('UNKNOWN_OR_MISMATCHED_PRODUCT');
    if(e.status==='R'||!e.quantity||!e.nutrients)fail('REFERENCE_NOT_SUBSTITUTABLE');
    if(coachConfirmed!==true)fail('COACH_CONFIRMATION_REQUIRED');
    // Manufacturer values were not independently refreshed. US data cannot silently become CA data.
    if(['CA','US'].includes(e.evidence.market)&&localLabelConfirmed!==true)fail('LOCAL_LABEL_CONFIRMATION_REQUIRED');
    if(e.safetyFlag&&safetyConfirmed!==true)fail('SAFETY_REVIEW_REQUIRED');
    if(!numeric(quantity)||quantity<=0||quantity>10000||unit!==e.quantity.unit)fail('QUANTITY_OR_UNIT_INVALID');
    const scale=quantity/e.quantity.amount;
    const rawN=Object.fromEntries(KEYS.map(k=>[k,e.nutrients[k]===null?null:e.nutrients[k]*scale]));
    return freeze({entryId:e.id,foodKey:e.foodKey,category:e.category,nameFr:e.nameFr,quantity,unit,
      nutrients:Object.fromEntries(KEYS.map(k=>[k,rawN[k]===null?null:round(rawN[k])])),
      modeledKcal:round(4*rawN.p+4*rawN.g+9*rawN.l),guideVersion:registry.guideVersion,
      status:e.status,market:e.evidence.market,estimated:true,requiresCoachApproval:true,canApply:false,canPublish:false});
  }
  return Object.freeze({counts:registry.counts,guideVersion:registry.guideVersion,estimate});
}
