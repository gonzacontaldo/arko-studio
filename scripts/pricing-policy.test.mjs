import test from 'node:test';
import assert from 'node:assert/strict';
import {completeCatalog,PACKS,SERVICES,MATTERPORT_UPGRADE,CABA_TRAVEL} from '../src/components/pricingData.js';
import {estimateProduction,defaultVideos,quoteSummary} from '../src/lib/productionQuote.js';
import {propertyPrice} from '../src/lib/propertyPricing.js';
import {validateRequest} from '../server/commercial/domain.js';
import {savedQuoteSummary} from '../src/lib/quotePresentation.js';
const catalog=completeCatalog();
const choices=[['base','fpv'],['destacado','fpv'],['destacado','cine'],['completo','cine']];
const rows={
 100:[210000,310000,345000,435000],
 101:[210250,310400,345400,435500],
 150:[222500,330000,365000,460000],
 200:[235000,350000,385000,485000],
 201:[235250,350400,385400,485500],
 300:[260000,390000,425000,535000],
 400:[285000,430000,465000,585000],
 500:[310000,470000,505000,635000],
};
const selection=(pack,variant,m2=100)=>({pack,variant,m2,propertyType:'Casa',videos:defaultVideos(pack,variant),tourPlatform:'kuula',hostingMonths:3});
for(const [m2,prices] of Object.entries(rows))test(`approved pack prices at ${m2} m²`,()=>{
 choices.forEach(([pack,variant],i)=>assert.equal(estimateProduction(selection(pack,variant,Number(m2)),catalog).productionSubtotal,prices[i]));
});
test('Matterport and CABA are each charged exactly once regardless of area or video count',()=>{
 for(const m2 of [100,101,200,201,300,500])for(const [pack,variant] of choices){
  const base=estimateProduction(selection(pack,variant,m2),catalog);
  const upgraded=estimateProduction({...selection(pack,variant,m2),tourPlatform:'matterport',locationCategory:'caba'},catalog);
  assert.equal(upgraded.total,base.productionSubtotal+75000+25000);
  assert.equal(upgraded.lineItems.filter(row=>row.description.includes('Matterport')).length,1);
  assert.equal(upgraded.lineItems.filter(row=>row.description.includes('Traslado')).length,1);
  assert.ok(upgraded.services.some(row=>row.name==='Tour Matterport'));assert.ok(!upgraded.services.some(row=>row.name==='Tour Kuula'));
 }
});
test('individual services charge $250 for each m² above 100 and reconcile with the snapshot',()=>{
 assert.deepEqual(Object.fromEntries(SERVICES.map(row=>[row.id,row.base])),{foto:110000,fpv:125000,cine:175000,reel:145000,tour:75000,matterport:150000,planos:60000});
 for(const row of SERVICES){
  assert.equal(row.per100,25000);
  for(const [m2,increment] of [[80,0],[100,0],[100.1,25],[101,250],[150,12500],[200,25000],[201,25250],[500,100000]]){
   assert.equal(propertyPrice(row,m2,'Casa'),row.base+increment);
   const e=estimateProduction({pack:'custom',services:[row.id],m2,propertyType:'Casa',locationCategory:'caba'},catalog);
   assert.equal(e.total,row.base+increment+25000);
   const q=validateRequest({...e.selection,name:'QA',email:'qa@example.com',zone:'CABA'},catalog);
   assert.equal(q.snapshot.total,e.total);
   assert.equal(q.snapshot.lineItems.reduce((sum,r)=>sum+r.total,0),e.total);
  }
 }
 const e=estimateProduction({pack:'custom',services:['matterport'],m2:100,propertyType:'Casa',locationCategory:'caba'},catalog);assert.equal(e.productionSubtotal,150000);assert.equal(e.total,175000);
});
test('extended hosting preserves a known subtotal but never implies a final total',()=>{
 for(const hostingMonths of [6,12])for(const tourPlatform of ['kuula','matterport']){
  const e=estimateProduction({...selection('base','fpv'),hostingMonths,tourPlatform,locationCategory:'caba'},catalog);
  assert.equal(e.total,null);assert.equal(e.knownSubtotal,210000+(tourPlatform==='matterport'?75000:0)+25000);
  assert.ok(quoteSummary(e).some(line=>line.includes(`${hostingMonths} meses`)&&line.includes('pendiente')));
 }
});
test('special properties and unspecified logistics require a quote',()=>{
 for(const propertyType of ['Lote / terreno','Campo / establecimiento rural','Complejo de departamentos / oficinas','Galpón / nave industrial / hangar','Otra propiedad']){const e=estimateProduction({...selection('base','fpv',500),propertyType},catalog);assert.equal(e.productionSubtotal,null);assert.equal(e.total,null);}
 const e=estimateProduction({...selection('base','fpv'),locationCategory:'other'},catalog);assert.equal(e.total,null);assert.equal(e.knownSubtotal,210000);
});
test('cine and reel are separate deliverables and unsupported combinations require a quote',()=>{
 const e=estimateProduction({pack:'custom',services:['cine','reel'],m2:100,propertyType:'Casa'},catalog);assert.equal(e.total,null);assert.equal(e.productionSubtotal,null);
 const input={name:'Test',email:'qa@example.com',zone:'CABA',locationCategory:'caba',propertyType:'Casa',m2:100,pack:'completo',videos:['cine','reel']};
 assert.throws(()=>validateRequest(input,catalog));
 assert.equal(validateRequest({...input,videos:['fpv','reel']},catalog).snapshot.total,460000);
});
test('the server snapshot, estimator and generated summary agree without trusting a client price',()=>{
 for(const [pack,variant] of choices){const input={...selection(pack,variant,201),name:'Test',email:'qa@example.com',zone:'CABA',locationCategory:'caba',tourPlatform:'matterport',hostingMonths:12,total:1};const e=estimateProduction(input,catalog),q=validateRequest(input,catalog);assert.equal(q.snapshot.total,null);assert.equal(q.snapshot.knownSubtotal,e.knownSubtotal);assert.deepEqual(q.snapshot.summary,quoteSummary(e));assert.ok(savedQuoteSummary({...q,total:null}).some(line=>line.includes('12 meses')));assert.ok(!savedQuoteSummary({...q,total:null}).some(line=>line.includes('$ 0')));}
});
test('previous catalogs receive the approved bases and area scale while keeping compatible addon prices',()=>{
 for(const pricingVersion of [undefined,2,3]){
  const saved={pricingVersion,services:[{id:'foto',base:125000,per100:50000}],packs:[{id:'base',base:225000,per100:75000}],addons:[{name:'Fotos aéreas',price:55000},{name:'Tour en Matterport',price:200000}]};
  const updated=completeCatalog(saved);
  assert.equal(updated.pricingVersion,4);
  assert.deepEqual(updated.services,SERVICES);
  assert.deepEqual(updated.packs,PACKS);
  assert.equal(updated.addons.find(a=>a.name==='Fotos aéreas').price,55000);
  assert.ok(!updated.addons.some(a=>a.name==='Tour en Matterport'));
 }
});

test('current catalog preserves admin edits and rounds the proportional charge once',()=>{
 const saved={
  ...catalog,
  services:catalog.services.map(row=>row.id==='foto'?{...row,base:111000,per100:25550}:row),
  packs:catalog.packs.map(row=>row.id==='base'?{...row,base:211000,per100:27500}:row),
 };
 const custom=estimateProduction({pack:'custom',services:['foto'],m2:101,propertyType:'Casa'},saved);
 assert.equal(custom.productionSubtotal,111256);
 assert.equal(custom.lineItems[1].total,256);
 assert.equal(estimateProduction(selection('base','fpv',101),saved).productionSubtotal,211275);
});
