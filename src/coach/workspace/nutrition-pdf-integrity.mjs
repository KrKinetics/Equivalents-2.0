/** RC4: capture the exact legacy prescription for server PDF export. No storage or rendering. */
import { isLegacySaveModel, snapshotRepartition } from './nutrition-save-integrity.mjs';
const CATS=['pro','fec','leg','fru','lai','lip','whey'];
const copy=v=>JSON.parse(JSON.stringify(v));

function portion(value) {
  if (value == null || (typeof value==='string' && !value.trim())) return 0;
  if (typeof value==='string') {
    if (!/^\d+(?:[.,]\d+)?$/.test(value.trim())) throw new Error('Portion invalide.');
    value=Number(value.trim().replace(',','.'));
  }
  if (typeof value!=='number'||!Number.isFinite(value)||value<0||value>500) throw new Error('Portion invalide.');
  return value;
}
export function captureLegacyPdfPortions(day) {
  if (!day || typeof day!=='object') throw new Error('Journée invalide.');
  const repartition=snapshotRepartition(day.repartition);
  const banque=day.banque;
  if (!banque||typeof banque!=='object'||Array.isArray(banque)||Object.keys(banque).some(k=>!CATS.includes(k))) throw new Error('Banque invalide.');
  while(repartition.length<49) repartition.push(0);
  return {repartition,banque:Object.fromEntries(CATS.map(k=>[k,portion(banque[k])]))};
}
function targetsFrom(result) {
  const t=result?.targets;
  if (!t||!['kcal','pro','glu','lip'].every(k=>typeof t[k]==='number'&&Number.isFinite(t[k])&&t[k]>=0&&t[k]<=(k==='kcal'?20000:5000))) {
    throw new Error('Cibles indicatives indisponibles. Réessayez.');
  }
  return {kcal:t.kcal,pro:t.pro,glu:t.glu,lip:t.lip};
}
function dayForRequest(day) {
  // Explicit whitelist: derived caches and other private state never become PDF inputs.
  const {banque,repartition}=captureLegacyPdfPortions(day);
  const out={banque,repartition};
  for(const k of ['timing','eauAjout','eauManuel','eauLitres','heureEntrainement','repartitionSelonEntrainement']) {
    if(day[k]!==undefined)out[k]=copy(day[k]);
  }
  return out;
}
export function assertLegacyPdfSource(source) {
  if(source?.loaded!==true||!isLegacySaveModel(source.model))throw new Error('Dossier source non confirmé ou modèle nutritionnel non pris en charge.');
}

/** Build the request from one click-time snapshot. The server recomputes all planned totals. */
export async function prepareLegacyPdfExport({prepared,macroInput,source,context,pdfBrand,calculate}) {
  assertLegacyPdfSource(source);
  if(!prepared||!context?.clientId||context.organizationSlug!=='kr-kinetics'||!['kr','elevate'].includes(pdfBrand)||typeof calculate!=='function')throw new Error('Export indisponible.');
  const data=copy(prepared), input=copy(macroInput);
  const training=dayForRequest(data.training);
  if(!training.repartition.some(v=>v>0))throw new Error('Ajoutez au moins une portion à un repas du jour entraînement avant d’exporter le PDF.');
  let rest=null;
  if(data.include_rest===true&&data.rest){
    const r=dayForRequest(data.rest);
    if(r.repartition.some(v=>v>0))rest=r;
  }
  const org={organization_id:context.organizationId||undefined,organization_slug:context.organizationSlug};
  const clientId=context.clientId;
  const [trainingMacros,restMacros]=await Promise.all([
    calculate({...input,...org,isRestDay:false}),
    rest?calculate({...input,...org,isRestDay:true}):null,
  ]);
  return {...org,client_id:clientId,locale:data.locale,athlete_name:data.athlete_name,
    goal_label:data.goal_label,macro_ratio_label:data.macro_ratio_label,coach_notes:data.coach_notes,
    goal_multiplier:data.goal_multiplier,include_rest:!!rest,pdf_brand:pdfBrand,
    calculation_model_version:'legacy-a',training:{...training,targets:targetsFrom(trainingMacros)},
    rest:rest?{...rest,targets:targetsFrom(restMacros)}:null};
}
