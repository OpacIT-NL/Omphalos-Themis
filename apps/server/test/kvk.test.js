import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { createKvkService, formatKvkAddress, validateKvkNumber } from '../src/kvk.js';

const response=(payload,status=200)=>({ok:status>=200&&status<300,status,json:async()=>payload});

test('KvK search uses the official test endpoint and keeps the API key server-side',async()=>{
  let request;
  const service=createKvkService({kvkApiKey:'secret-test-key',kvkApiEnvironment:'test',kvkApiTimeoutMs:1000},{fetchImpl:async(url,options)=>{request={url,options};return response({totaal:1,resultaten:[{kvkNummer:'68750110',naam:'Test BV Donald',type:'rechtspersoon',adres:{binnenlandsAdres:{straatnaam:'Hizzaarderlaan',huisnummer:3,postcode:'8823SJ',plaats:'Lollum'}}}]});}});
  const result=await service.search('Test BV');
  assert.equal(request.url.origin,'https://api.kvk.nl');
  assert.equal(request.url.pathname,'/test/api/v2/zoeken');
  assert.equal(request.url.searchParams.get('naam'),'Test BV');
  assert.equal(request.options.headers.apikey,'secret-test-key');
  assert.deepEqual(result.results[0],{kvkNumber:'68750110',name:'Test BV Donald',branchNumber:'',type:'rechtspersoon',active:true,address:'Hizzaarderlaan 3\n8823SJ Lollum'});
});

test('KvK profile normalizes official company, address, legal form and activities',async()=>{
  const payload={kvkNummer:'68750110',indNonMailing:'Ja',naam:'Test BV Donald',formeleRegistratiedatum:'20170519',handelsnamen:[{naam:'Test BV Donald'}],sbiActiviteiten:[{sbiCode:'01241',sbiOmschrijving:'Teelt van appels en peren',indHoofdactiviteit:'Ja'}],_embedded:{eigenaar:{rsin:'857587973',rechtsvorm:'Besloten vennootschap'},hoofdvestiging:{adressen:[{type:'bezoekadres',indAfgeschermd:'Nee',straatnaam:'Hizzaarderlaan',huisnummer:3,huisnummerToevoeging:'A',postcode:'8823SJ',plaats:'Lollum',land:'Nederland'}]}}};
  const service=createKvkService({kvkApiKey:'key',kvkApiEnvironment:'production',kvkApiTimeoutMs:1000},{fetchImpl:async()=>response(payload)});
  const profile=await service.profile('68750110');
  assert.equal(profile.name,'Test BV Donald');
  assert.equal(profile.rsin,'857587973');
  assert.equal(profile.legalForm,'Besloten vennootschap');
  assert.equal(profile.address,'Hizzaarderlaan 3 A\n8823SJ Lollum');
  assert.equal(profile.nonMailing,true);
  assert.deepEqual(profile.sbiActivities,[{code:'01241',description:'Teelt van appels en peren',main:true}]);
});

test('KvK validation rejects invalid numbers and lookup explains missing configuration',async()=>{
  assert.equal(validateKvkNumber('6875 0110'),'68750110');
  assert.throws(()=>validateKvkNumber('123'),/exactly 8 digits/);
  const service=createKvkService({kvkApiKey:null,kvkApiEnvironment:'production',kvkApiTimeoutMs:1000});
  await assert.rejects(service.search('Domino'),error=>error.statusCode===503&&/KVK_API_KEY/.test(error.message));
  assert.equal(formatKvkAddress({buitenlandsAdres:{straatHuisnummer:'Main Street 1',postcodeWoonplaats:'1000 Brussels',land:'Belgium'}}),'Main Street 1\n1000 Brussels\nBelgium');
});

test('CRM exposes authenticated KvK lookup, persistence and company-only UI',async()=>{
  const[server,ui,migration,config]=await Promise.all([
    readFile(new URL('../src/app.js',import.meta.url),'utf8'),readFile(new URL('../public/app.js',import.meta.url),'utf8'),
    readFile(new URL('../migrations/038_kvk_company_lookup.sql',import.meta.url),'utf8'),readFile(new URL('../src/config.js',import.meta.url),'utf8')
  ]);
  assert.match(server,/app\.get\('\/api\/kvk\/search',user/);
  assert.match(server,/app\.get\('\/api\/kvk\/companies\/:kvkNumber',user/);
  assert.match(server,/clients_instance_kvk_uq/);
  assert.match(ui,/Search KvK/);
  assert.match(ui,/wireKvkLookup/);
  assert.match(migration,/ADD COLUMN kvk_number CHAR\(8\)/);
  assert.match(migration,/UNIQUE clients_instance_kvk_uq/);
  assert.match(config,/KVK_API_ENVIRONMENT/);
});
