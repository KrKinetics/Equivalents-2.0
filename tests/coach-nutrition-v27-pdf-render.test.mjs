/** Real PDF binary, synthetic fixtures, no authenticated services or writes. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildPlanSnapshot } from '../src/coach/server/pdf/build-plan-snapshot.mjs';
import { buildPdfDocumentHtml } from '../src/coach/server/pdf/build-pdf-html.mjs';
import { loadBrandLogoDataUri } from '../src/coach/server/pdf/resolve-logo.mjs';
import { renderHtmlToPdfBuffer } from '../src/coach/server/pdf/render-pdf.mjs';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';

const targets={kcal:3000,pro:200,glu:325,lip:100};
function day(index){
  const repartition=Array(49).fill(0);
  repartition[0]=2;repartition[12]=1.5;repartition[48]=index;
  return {banque:{pro:8,whey:0},repartition,targets,eauManuel:true,eauLitres:2.4};
}
for(const locale of ['fr','en']){
  test('RC4 real KR PDF '+locale+' — prescribed totals and seventh meal on both pages',async()=>{
    const training=buildPlanSnapshot({day:day(1),targets,locale,jourKey:'entrainement'});
    const rest=buildPlanSnapshot({day:day(2),targets,locale,jourKey:'repos'});
    const logo=await loadBrandLogoDataUri('kr');
    const html=buildPdfDocumentHtml({locale,brandId:'kr',athleteName:'Fixture RC4',dateStr:'2026-12-04',
      goalLabel:'Maintenance',ratioLabel:'25 / 45 / 30',trainingSnapshot:training,restSnapshot:rest,logoDataUri:logo.dataUri});
    const buffer=await renderHtmlToPdfBuffer(html);
    assert.equal(buffer.subarray(0,4).toString(),'%PDF');
    const pdf=await getDocument({data:new Uint8Array(buffer),useSystemFonts:true,isEvalSupported:false}).promise;
    try{
      assert.equal(pdf.numPages,2);
      for(const [index,s] of [[1,training],[2,rest]]){
        const page=await pdf.getPage(index);
        const content=await page.getTextContent();
        const text=content.items.map(x=>x.str??'').join(' ').replace(/\s+/g,' ');
        assert.ok(text.includes(s.totals.kcal+' kcal'),text);
        assert.ok(text.includes(locale==='fr'?'Total prescrit':'Prescribed total'),text);
        assert.ok(text.includes(locale==='fr'?'Repas de soirée':'Evening Meal'),text);
        assert.ok(text.includes(locale==='fr'?'Référentiel historique':'Historical reference'),text);
        assert.ok(!text.includes('legacy-a'),text);
        assert.ok(!text.includes('25 / 45 / 30'),text);
      }
    }finally{await pdf.destroy();}
  });
}
