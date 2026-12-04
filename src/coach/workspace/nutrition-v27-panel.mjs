/** RC2: preview-only, read-only comparison of the authenticated coach's portions. */
import { CATEGORIES, previewDayV27 } from '../calculations/nutrition-v27-preview.mjs';
import { V27_MANIFEST } from '../calculations/nutrition-v27-manifest.mjs';

export function canShowV27(ctx, features) {
  return ctx?.brandId === 'kr' && ctx?.organizationSlug === 'kr-kinetics'
    && features?.previewTools === true;
}
export function isLegacyV27Source(model) {
  return model == null || model === '' || model === 'legacy-a';
}
const DAY_LABELS = {entrainement:'Entraînement', repos:'Repos'};
const MEAL_LABELS = ['Déjeuner','Collation AM','Dîner','Collation PM','Souper','Collation','Repas de soirée'];
const METRICS = [['pro','Protéines','g'],['glu','Glucides','g'],['lip','Lipides','g'],['kcal','Énergie','kcal']];
const categoryLabel = {lai:'produits laitiers',whey:'whey et poudres'};
const fmt = (n) => Number(n).toLocaleString('fr-CA');
const signed = (n) => `${n>0?'+':''}${fmt(n)}`;

/** Read visible fields only. No capture, calculation bridge, writes or network. */
export function readVisibleDay(doc) {
  const active = doc.querySelectorAll('.jour-tab.active[data-jour]');
  if (active.length !== 1) throw new Error('INVALID_ACTIVE_DAY');
  const key = active[0].getAttribute('data-jour');
  if (!Object.hasOwn(DAY_LABELS,key)) throw new Error('INVALID_ACTIVE_DAY');
  const rows = [...doc.querySelectorAll('#repartition-tbody tr')];
  if (![6,7].includes(rows.length)) throw new Error('INVALID_MEAL_ROWS');
  const repartition = rows.flatMap(row => {
    const inputs = [...row.querySelectorAll('.rep-input')];
    if (inputs.length !== CATEGORIES.length || inputs.some((x,i)=>x.getAttribute('data-cat')!==CATEGORIES[i] || x.validity?.badInput)) throw new Error('INVALID_MEAL_CELLS');
    return inputs.map(x=>x.value);
  });
  return {key, day:{repartition}};
}

function element(doc, tag, text, attrs={}) {
  const node=doc.createElement(tag);
  if (text != null) node.textContent=text;
  for (const [key,value] of Object.entries(attrs)) node.setAttribute(key,value);
  return node;
}
function renderComparison(doc, output, day, label, live) {
  const result=previewDayV27(day);
  output.replaceChildren(element(doc,'h3',label));
  if (!result.configured) {output.append(element(doc,'p','Aucune portion attribuée à cette journée.'));return;}
  const intro=element(doc,'p','Référence : portions personnalisées des repas. Les presets et la banque ne servent pas de cible de migration.');
  output.append(intro);
  const wrap=element(doc,'div',null,{style:'overflow-x:auto;max-width:100%'});
  const table=element(doc,'table',null,{'aria-label':'Comparaison nutritionnelle V2.7',class:'kr-v27-table',style:'width:100%;font-variant-numeric:tabular-nums'});
  const head=element(doc,'thead'), hr=element(doc,'tr');
  for (const label of ['Macro','Historique','V2.7 à portions égales','Suggestion V2.7','Écart ajusté']) hr.append(element(doc,'th',label,{scope:'col'}));
  head.append(hr);table.append(head);
  const body=element(doc,'tbody');
  for(const [k,title,unit] of METRICS){
    const tr=element(doc,'tr');tr.append(element(doc,'th',title,{scope:'row'}));
    for(const [label,value] of [['Historique',result.historical[k]],['V2.7 sans ajustement',result.candidate[k]],['Suggestion V2.7',result.proposal.totals[k]]]) tr.append(element(doc,'td',`${fmt(value)} ${unit}`,{'data-label':label}));
    tr.append(element(doc,'td',`${signed(result.proposal.delta[k])} ${unit}`,{'data-label':'Écart ajusté'}));body.append(tr);
  }
  table.append(body);wrap.append(table);output.append(wrap);
  output.append(element(doc,'p',result.proposal.withinTolerance?'Suggestion dans les tolérances techniques (±5 g et ±50 kcal).':'Aucune suggestion dans les tolérances avec les contraintes actuelles. Ajustement manuel à examiner.'));
  if(!live && result.cache.status!=='consistent') output.append(element(doc,'p','Attention : les totaux mémorisés sont absents ou désynchronisés. Réconcilier le dernier plan remis avant toute migration.',{style:'color:#92400e;font-weight:600'}));
  if(result.provisionalCategories.length) output.append(element(doc,'p',`Coefficients historiques provisoires : ${result.provisionalCategories.map(k=>categoryLabel[k]).join(', ')}.`,{style:'color:#92400e'}));
  output.append(element(doc,'p','Coefficients candidats non approuvés. Équivalences théoriques, pas des mesures de consommation.'));
  if(result.proposal.changes.length){
    output.append(element(doc,'h4','Suggestion — matières grasses déjà attribuées'));
    const ul=element(doc,'ul',null,{style:'padding-left:1.5rem'});
    for(const c of result.proposal.changes) ul.append(element(doc,'li',`${MEAL_LABELS[c.meal-1]} : ${fmt(c.from)} → ${fmt(c.to)} portions (${signed(c.to-c.from)})`));
    output.append(ul);
  }else output.append(element(doc,'p','Aucun changement suggéré.'));
  output.append(element(doc,'p','Aucune portion modifiée. Aucune sauvegarde, publication ou modification du PDF.',{style:'font-weight:600'}));
}

/** Called only after authorized workspace load. Snapshot is the original saved payload. */
export function installNutritionV27Panel({doc=document,ctx,features,savedPayload}={}) {
  if (!canShowV27(ctx,features) || doc.getElementById('kr-nutrition-v27-panel')) return null;
  const anchor=doc.getElementById('recap-total-kcal')?.closest('.recap-table-wrap');
  if(!anchor) return null;
  const snapshot=savedPayload==null?null:JSON.parse(JSON.stringify(savedPayload));
  const section=element(doc,'section',null,{id:'kr-nutrition-v27-panel',class:'card','aria-labelledby':'kr-v27-title',style:'margin-top:18px;max-width:100%;box-sizing:border-box'});
  section.append(element(doc,'style',`
#kr-nutrition-v27-panel .kr-v27-table { min-width: 530px; }
@media (max-width: 680px) {
  #kr-nutrition-v27-panel .kr-v27-table { min-width: 0; display: block; }
  #kr-nutrition-v27-panel .kr-v27-table thead { position:absolute; width:1px; height:1px; overflow:hidden; clip-path:inset(50%); }
  #kr-nutrition-v27-panel .kr-v27-table tbody { display:block; }
  #kr-nutrition-v27-panel .kr-v27-table tr { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:4px; padding:8px 0; border-bottom:1px solid #cbd5e1; }
  #kr-nutrition-v27-panel .kr-v27-table th[scope=row] { grid-column:1/-1; text-align:left; font-weight:700; }
  #kr-nutrition-v27-panel .kr-v27-table td { text-align:left; white-space:normal; padding:5px 7px; border:0; background:#f8fafc; color:#0f172a; }
  #kr-nutrition-v27-panel .kr-v27-table td::before { content:attr(data-label); display:block; font-size:.72rem; line-height:1.25; color:#475569; }
}
`));
  section.append(element(doc,'h2','Comparateur nutritionnel V2.7 — aperçu',{id:'kr-v27-title'}));
  section.append(element(doc,'p','Outil de validation du coach. Le calculateur et les PDF actuels restent en mode historique. Les suggestions sont informatives.'));
  section.append(element(doc,'p',`Référentiel V${V27_MANIFEST.guideVersion} : ${V27_MANIFEST.counts.uniqueFoods} aliments, ${V27_MANIFEST.counts.entries} entrées. Laitages et poudres : aucun standard validé. La sélection par produit reste à intégrer.`,{style:'font-size:.85rem;color:#475569'}));
  const source=element(doc,'select',null,{id:'kr-v27-source',style:'max-width:100%;width:100%;margin:6px 0'});
  section.append(element(doc,'label','Source de la comparaison',{for:'kr-v27-source'}));
  if(snapshot?.jours?.entrainement) source.append(element(doc,'option','Dossier à l’ouverture — entraînement',{value:'entrainement'}));
  if((snapshot?.jourReposActif===true||snapshot?.jourReposActif==='true')&&snapshot?.jours?.repos) source.append(element(doc,'option','Dossier à l’ouverture — repos',{value:'repos'}));
  source.append(element(doc,'option','Répartition affichée — jour actif (brouillon)',{value:'live'}));
  section.append(source);
  const run=element(doc,'button','Comparer / actualiser',{type:'button',class:'btn btn-outline',id:'kr-v27-compare'});
  const output=element(doc,'div',null,{id:'kr-v27-output',role:'status','aria-live':'polite','aria-atomic':'false',style:'margin-top:14px;overflow-wrap:anywhere'});
  section.append(run,output);
  const reset=()=>output.replaceChildren(element(doc,'p','Cliquez sur Comparer / actualiser pour calculer cette source.'));
  reset();source.addEventListener('change',reset);
  run.addEventListener('click',()=>{
    output.replaceChildren();
    if(!isLegacyV27Source(snapshot?.calculationModelVersion)) {output.append(element(doc,'p','Modèle source non pris en charge. Aucune comparaison effectuée.'));return;}
    try {
      if(source.value==='live'){
        const {key,day}=readVisibleDay(doc);
        renderComparison(doc,output,day,`Répartition affichée — ${DAY_LABELS[key]} (au clic)`,true);
      }else{
        if(!Object.hasOwn(DAY_LABELS,source.value)||!snapshot?.jours?.[source.value]) throw new Error('INVALID_SOURCE');
        renderComparison(doc,output,snapshot.jours[source.value],`Dossier à l’ouverture — ${DAY_LABELS[source.value]}`,false);
      }
    } catch {output.replaceChildren(element(doc,'p','Comparaison impossible : répartition ou portions non prises en charge (demi-portions requises). Aucun changement effectué.'));}
  });
  // Clear a live result on outside interaction, including automatic redistribution and tab changes.
  for(const event of ['input','change','click']) doc.addEventListener(event,e=>{
    if(source.value==='live'&&!section.contains(e.target)) reset();
  });
  anchor.insertAdjacentElement('afterend',section);
  return section;
}
