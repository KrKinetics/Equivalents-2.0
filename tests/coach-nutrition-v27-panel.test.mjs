import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {canShowV27,isLegacyV27Source,readVisibleDay,installNutritionV27Panel} from '../src/coach/workspace/nutrition-v27-panel.mjs';
import {JSDOM} from 'jsdom';

const ctx={brandId:'kr',organizationSlug:'kr-kinetics'};
const features={previewTools:true};
const cats=['pro','fec','leg','fru','lai','lip','whey'];
const portions=Array(49).fill(0);portions[0]=3;portions[1]=2;portions[5]=1;portions[42]=2;portions[47]=1;
function fixture(){
  const rows=Array.from({length:7},(_,i)=>'<tr>'+cats.map((cat,j)=>`<td><input class="rep-input" type="number" step="0.5" data-cat="${cat}" value="${portions[i*7+j]}"></td>`).join('')+'</tr>').join('');
  return new JSDOM(`<body><button class="jour-tab active" data-jour="entrainement">Entraînement</button><button class="jour-tab" data-jour="repos">Repos</button><table><tbody id="repartition-tbody">${rows}</tbody></table><div class="recap-table-wrap"><table><tfoot><tr><td id="recap-total-kcal">Historique</td></tr></tfoot></table></div><button id="save">Sauvegarder</button></body>`);
}
const saved=()=>({jourReposActif:false,jours:{entrainement:{repartition:portions.slice(),banque:{pro:1},plannedTotals:{pro:1,glu:1,lip:1,kcal:17},__plannedTotalsFp:Array(49).fill(0).join('|')}}});
function mount(doc,payload=saved()){return installNutritionV27Panel({doc,ctx,features,savedPayload:payload});}
const compare=doc=>doc.getElementById('kr-v27-compare').click();
const text=doc=>doc.getElementById('kr-v27-output').textContent;
const inputs=doc=>[...doc.querySelectorAll('.rep-input')].map(x=>x.value);
const choose=(doc,source)=>{const e=doc.getElementById('kr-v27-source');e.value=source;e.dispatchEvent(new doc.defaultView.Event('change',{bubbles:true}));};

test('preview is explicitly KR-only and opt-in by environment',()=>{
  assert.equal(canShowV27(ctx,features),true);
  for(const f of [undefined,{}, {previewTools:false},{previewTools:'true'}])assert.equal(canShowV27(ctx,f),false);
  assert.equal(canShowV27({brandId:'elevate',organizationSlug:'elevate-fitness'},features),false);
  assert.equal(canShowV27({brandId:'kr',organizationSlug:'other'},features),false);
  const doc=fixture().window.document;
  assert.equal(installNutritionV27Panel({doc,ctx,features:{previewTools:false}}),null);
  assert.equal(doc.getElementById('kr-nutrition-v27-panel'),null);
});
test('saved snapshot, stale cache and seventh meal; no mutation or save event',()=>{
  const doc=fixture().window.document,payload=saved(),original=JSON.stringify(payload),before=inputs(doc);let writes=0;
  doc.getElementById('save').addEventListener('click',()=>writes++);
  const section=mount(doc,payload);assert.ok(section);assert.equal(mount(doc,payload),null);
  compare(doc);assert.match(text(doc),/désynchronisés/);assert.match(text(doc),/Historique/);assert.match(text(doc),/Aucune portion modifiée/);
  assert.equal(doc.querySelector('#kr-v27-source option[value="repos"]'),null);
  assert.deepEqual(inputs(doc),before);assert.equal(JSON.stringify(payload),original);assert.equal(writes,0);
  const beforeText=text(doc);payload.jours.entrainement.repartition[0]=80;compare(doc);assert.equal(text(doc),beforeText);assert.match(text(doc),/Dossier à l’ouverture/);assert.deepEqual(inputs(doc),before);
  assert.equal(section.querySelectorAll('button').length,1);
});
test('live draft uses active day inputs, changes clear the old output',()=>{
  const doc=fixture().window.document;mount(doc);choose(doc,'live');
  const field=doc.querySelector('.rep-input');field.value='4';compare(doc);
  assert.match(text(doc),/Répartition affichée — Entraînement/);assert.doesNotMatch(text(doc),/désynchronisés/);
  const before=inputs(doc);field.value='4.5';field.dispatchEvent(new doc.defaultView.Event('input',{bubbles:true}));
  assert.match(text(doc),/Cliquez sur Comparer/);compare(doc);assert.notDeepEqual(inputs(doc),before);assert.equal(field.value,'4.5');
  doc.querySelector('[data-jour="entrainement"]').classList.remove('active');doc.querySelector('[data-jour="repos"]').classList.add('active');
  compare(doc);assert.match(text(doc),/Répartition affichée — Repos/);
});
test('active saved rest can be selected independently; empty day stays empty',()=>{
  const doc=fixture().window.document,payload=saved();payload.jourReposActif=true;payload.jours.repos={repartition:Array(49).fill(0)};
  mount(doc,payload);choose(doc,'repos');compare(doc);assert.match(text(doc),/Aucune portion attribuée/);
});
test('malformed cells and unsupported model fail safely',()=>{
  const doc=fixture().window.document;mount(doc);choose(doc,'live');doc.querySelector('.rep-input').value='0.25';compare(doc);assert.match(text(doc),/Comparaison impossible/);
  doc.querySelector('.rep-input').setAttribute('data-cat','bad');assert.throws(()=>readVisibleDay(doc),/INVALID_MEAL_CELLS/);
  const another=fixture().window.document;mount(another,{...saved(),calculationModelVersion:'hybrid-da-rc'});compare(another);assert.match(text(another),/Modèle source non pris en charge/);
  assert.equal(isLegacyV27Source('kr-v27-rc1'),false);
});
test('integration remains behind authorized successful load and preview gate',()=>{
  const src=readFileSync(new URL('../coach-portal/assets/workspace-bootstrap.mjs',import.meta.url),'utf8');
  const boot=src.slice(src.indexOf('async function bootWorkspace()'));
  assert.ok(boot.indexOf('assertWorkspaceClientAccess({ client, membership })')<boot.indexOf('const previewSnapshot'));
  assert.ok(boot.indexOf('workspace.markCleanFromCurrent();')<boot.indexOf('installNutritionV27Panel'));
  assert.match(boot,/previewTools === true/);
  assert.match(boot,/organizationSlug === 'kr-kinetics'/);
  const ui=readFileSync(new URL('../src/coach/workspace/nutrition-v27-panel.mjs',import.meta.url),'utf8');
  assert.doesNotMatch(ui,/\bfetch\(|\blocalStorage\b|\bsessionStorage\b|\bsaveClientDossier\b|\bgetProfilData\b/);
});
