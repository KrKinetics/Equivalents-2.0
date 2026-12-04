/** RC3: immutable legacy save preparation. No storage, DOM, or implicit migration. */
const CATS = ['pro','fec','leg','fru','lai','lip','whey'];
const DAYS = ['entrainement','repos'];
const KEYS = ['pro','glu','lip','kcal'];
const clone = value => JSON.parse(JSON.stringify(value));

export function isLegacySaveModel(version) {
  return version == null || version === '' || version === 'legacy-a';
}
export function useGuardedNutritionSave(ctx, features) {
  return ctx?.brandId === 'kr' && ctx?.organizationSlug === 'kr-kinetics'
    && features?.previewTools === true && features?.serverNutritionEngine === true;
}
function portion(value) {
  if (typeof value === 'string') {
    const text = value.trim();
    if (!text) return 0;
    if (!/^\d+(?:[.,]\d+)?$/.test(text)) throw new Error('Portion invalide.');
    value = Number(text.replace(',', '.'));
  }
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 500) {
    throw new Error('Portion invalide.');
  }
  return value;
}
export function snapshotRepartition(cells) {
  if (!Array.isArray(cells) || ![42,49].includes(cells.length)) throw new Error('Répartition invalide.');
  return Array.from(cells, portion);
}
export function repartitionFingerprint(cells) {
  return snapshotRepartition(cells).join('|');
}
export function responseMatchesRepartition(requestCells, currentCells) {
  try { return repartitionFingerprint(requestCells) === repartitionFingerprint(currentCells); }
  catch { return false; }
}
function normalizeBank(bank) {
  if (!bank || typeof bank !== 'object' || Array.isArray(bank) || Object.keys(bank).some(k=>!CATS.includes(k))) {
    throw new Error('Banque invalide.');
  }
  return Object.fromEntries(CATS.map(k=>[k,portion(bank[k] ?? 0)]));
}
function validateTotals(result) {
  const t = result?.totals;
  if (!t || !KEYS.every(k=>Number.isSafeInteger(t[k]) && t[k]>=0)
      || t.kcal!==4*t.pro+4*t.glu+9*t.lip) throw new Error('Totaux nutritionnels non confirmés.');
  return Object.fromEntries(KEYS.map(k=>[k,t[k]]));
}
const zero = () => ({pro:0,glu:0,lip:0,kcal:0});

/** Derived caches and volatile view fields never make a prescription dirty. */
export function editableNutritionSnapshot(payload) {
  if (payload==null) return null;
  const next=clone(payload);
  delete next.savedAt;
  delete next.activeJour;
  if(isLegacySaveModel(next.calculationModelVersion)) next.calculationModelVersion='legacy-a';
  for(const key of DAYS){
    const d=next.jours?.[key];
    if(!d) continue;
    delete d.plannedTotals;
    delete d.__plannedTotalsFp;
    delete d.banqueTotals;
    // Async UI normalization may change strings to numbers without changing portions.
    try { d.repartition=snapshotRepartition(d.repartition); } catch { /* invalid input remains visible */ }
    try { d.banque=normalizeBank(d.banque); } catch { /* invalid input remains visible */ }
  }
  return next;
}

/** Only explicit save calls this. No writes until all required totals are verified. */
export async function prepareLegacyDossierSave(payload, calculate) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload) || typeof calculate !== 'function') throw new Error('Dossier invalide.');
  if (!isLegacySaveModel(payload.calculationModelVersion)) throw new Error('Modèle nutritionnel non pris en charge.');
  const next=clone(payload);
  next.calculationModelVersion='legacy-a';
  // Validate every day before starting any calculations. Preserve the original raw cells.
  const inputs=DAYS.map(key=>{
    const day=next.jours?.[key];
    if (!day || typeof day!=='object' || Array.isArray(day)) throw new Error('Journée nutritionnelle invalide.');
    return {key,cells:snapshotRepartition(day.repartition),bank:normalizeBank(day.banque)};
  });
  for(const {key,cells,bank} of inputs){
    const [plannedTotals,banqueTotals]=await Promise.all([
      cells.some(v=>v>0)?Promise.resolve(calculate({action:'planned_totals',repartition:cells.slice()})).then(validateTotals):zero(),
      Object.values(bank).some(v=>v>0)?Promise.resolve(calculate({action:'banque_totals',banque:{...bank}})).then(validateTotals):zero(),
    ]);
    const day=next.jours[key];
    day.plannedTotals=plannedTotals;
    day.banqueTotals=banqueTotals;
    day.__plannedTotalsFp=cells.join('|');
  }
  return next;
}

/** Compare only editable data; reject a changed draft before any persistence call. */
export async function saveLegacyDossierSnapshot({capture,calculate,persist}) {
  if (typeof capture!=='function'||typeof persist!=='function') throw new Error('Sauvegarde indisponible.');
  const initial=clone(capture());
  const prepared=await prepareLegacyDossierSave(initial,calculate);
  const fingerprint=JSON.stringify(editableNutritionSnapshot(initial));
  if (JSON.stringify(editableNutritionSnapshot(capture()))!==fingerprint) {
    throw new Error('Les portions ou le dossier ont changé pendant le calcul. Sauvegardez de nouveau.');
  }
  await persist(prepared);
  // Mark the submitted snapshot, never a later live draft, as the clean baseline.
  return {payload:prepared,cleanSnapshot:editableNutritionSnapshot(prepared)};
}
