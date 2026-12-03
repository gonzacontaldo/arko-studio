import test from 'node:test';
import assert from 'node:assert/strict';
import {completeCatalog,PACKS,SERVICES,ADDONS,MATTERPORT_UPGRADE,CABA_TRAVEL} from '../src/components/pricingData.js';
import {estimateProduction,defaultVideos,quoteSummary} from '../src/lib/productionQuote.js';
import {propertyPrice} from '../src/lib/propertyPricing.js';
import {validateRequest} from '../server/commercial/domain.js';
import {savedQuoteSummary} from '../src/lib/quotePresentation.js';
const catalog=completeCatalog();
const choices=[['base','fpv'],['destacado','fpv'],['destacado','cine'],['completo','cine']];
const rows={
 100:[175000,275000,310000,375000],
 101:[175250,275400,310400,375500],
 150:[187500,295000,330000,400000],
 200:[200000,315000,350000,425000],
 201:[200250,315400,350400,425500],
 300:[225000,355000,390000,475000],
 400:[250000,395000,430000,525000],
 500:[275000,435000,470000,575000],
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
  assert.equal(e.total,null);assert.equal(e.knownSubtotal,175000+(tourPlatform==='matterport'?75000:0)+25000);
  assert.ok(quoteSummary(e).some(line=>line.includes(`${hostingMonths} meses`)&&line.includes('pendiente')));
 }
});
test('special properties and unspecified logistics require a quote',()=>{
 for(const propertyType of ['Lote / terreno','Campo / establecimiento rural','Complejo de departamentos / oficinas','Galpón / nave industrial / hangar','Otra propiedad']){const e=estimateProduction({...selection('base','fpv',500),propertyType},catalog);assert.equal(e.productionSubtotal,null);assert.equal(e.total,null);}
 const e=estimateProduction({...selection('base','fpv'),locationCategory:'other'},catalog);assert.equal(e.total,null);assert.equal(e.knownSubtotal,175000);
});
test('cine and reel are separate deliverables and unsupported combinations require a quote',()=>{
 const e=estimateProduction({pack:'custom',services:['cine','reel'],m2:100,propertyType:'Casa'},catalog);assert.equal(e.total,null);assert.equal(e.productionSubtotal,null);
 const input={name:'Test',email:'qa@example.com',zone:'CABA',locationCategory:'caba',propertyType:'Casa',m2:100,pack:'completo',videos:['cine','reel']};
 assert.throws(()=>validateRequest(input,catalog));
 assert.equal(validateRequest({...input,videos:['fpv','reel']},catalog).snapshot.total,400000);
});
test('the server snapshot, estimator and generated summary agree without trusting a client price',()=>{
 for(const [pack,variant] of choices){const input={...selection(pack,variant,201),name:'Test',email:'qa@example.com',zone:'CABA',locationCategory:'caba',tourPlatform:'matterport',hostingMonths:12,total:1};const e=estimateProduction(input,catalog),q=validateRequest(input,catalog);assert.equal(q.snapshot.total,null);assert.equal(q.snapshot.knownSubtotal,e.knownSubtotal);assert.deepEqual(q.snapshot.summary,quoteSummary(e));assert.ok(savedQuoteSummary({...q,total:null}).some(line=>line.includes('12 meses')));assert.ok(!savedQuoteSummary({...q,total:null}).some(line=>line.includes('$ 0')));}
});
test('older catalogs receive the approved base prices, area scale and extras',()=>{
 for(const pricingVersion of [undefined,2,3]){
  const saved={pricingVersion,services:[{id:'foto',base:125000,per100:50000}],packs:[{id:'base',base:225000,per100:75000}],addons:[{name:'Fotos aéreas',price:55000},{name:'Tour en Matterport',price:200000}]};
  const updated=completeCatalog(saved);
  assert.equal(updated.pricingVersion,6);
  assert.deepEqual(updated.services,SERVICES);
  assert.deepEqual(updated.packs,PACKS);
  assert.deepEqual(updated.addons,ADDONS);
 }
});

test('version 4 updates initial pack prices without resetting individual prices or area rates',()=>{
 const saved={
  ...catalog,
  pricingVersion:4,
  services:catalog.services.map(row=>row.id==='foto'?{...row,base:111000,per100:26000}:row),
  packs:[
   {id:'base',base:210000,per100:25500},
   {id:'destacado',base:310000,variants:{fpv:{base:310000,per100:41000},cine:{base:345000,per100:42000}}},
   {id:'completo',base:435000},
  ],
 };
 const updated=completeCatalog(saved);
 assert.deepEqual(updated.services,saved.services);
 assert.equal(estimateProduction(selection('base','fpv',101),updated).productionSubtotal,175255);
 assert.equal(estimateProduction(selection('destacado','fpv',101),updated).productionSubtotal,275410);
 assert.equal(estimateProduction(selection('destacado','cine',101),updated).productionSubtotal,310420);
 assert.equal(estimateProduction(selection('completo','cine',101),updated).productionSubtotal,375500);
});

test('version 5 replaces the old extras while preserving saved service and pack prices',()=>{
 const saved={
  ...catalog,
  pricingVersion:5,
  services:catalog.services.map(row=>row.id==='foto'?{...row,base:111000}:row),
  packs:catalog.packs.map(row=>row.id==='base'?{...row,base:176000}:row),
  addons:[...ADDONS.map(row=>({...row,price:50000})),{name:'Sesión al atardecer',price:50000}],
 };
 const updated=completeCatalog(saved);
 assert.deepEqual(updated.services,saved.services);
 assert.deepEqual(updated.packs,saved.packs);
 assert.equal(updated.addons.length,4);
 assert.ok(updated.addons.every(addon=>addon.price===30000));
 assert.ok(!updated.addons.some(addon=>addon.name==='Sesión al atardecer'));
 const request={...selection('destacado','cine'),name:'Test',email:'qa@example.com',zone:'CABA',locationCategory:'caba'};
 assert.throws(()=>validateRequest({...request,addons:['Sesión al atardecer']},saved),/adicionales compatibles/);
 assert.equal(validateRequest({...request,addons:['Fotos aéreas','Tomas aéreas en video']},saved).snapshot.total,395000);
});

test('current catalog preserves admin edits and rounds the proportional charge once',()=>{
 const saved={
  ...catalog,
  services:catalog.services.map(row=>row.id==='foto'?{...row,base:111000,per100:25550}:row),
  packs:catalog.packs.map(row=>row.id==='base'?{...row,base:211000,per100:27500}:row),
  addons:catalog.addons.map(row=>row.name==='Fotos aéreas'?{...row,price:35000}:row),
 };
 const custom=estimateProduction({pack:'custom',services:['foto'],m2:101,propertyType:'Casa'},saved);
 assert.equal(custom.productionSubtotal,111256);
 assert.equal(custom.lineItems[1].total,256);
 assert.equal(estimateProduction(selection('base','fpv',101),saved).productionSubtotal,211275);
 assert.equal(estimateProduction({...selection('base','fpv',101),addons:['Fotos aéreas']},saved).productionSubtotal,246275);
});
