import assert from 'node:assert/strict';
import test from 'node:test';
import { buildApp } from '../src/app.js';

const config={production:false,https:null,trustProxy:false,cookieSecure:false,sessionHours:8,masterKey:Buffer.alloc(32),mailTlsCa:null,imapTlsRejectUnauthorized:true,smtpTlsRejectUnauthorized:true};

async function fixture(t,items=[]){
  const records=new Map(items.map(item=>[item.id,{instanceId:'instance',dossierId:null,fields:{},...item}])),calls=[];
  let committed=0,rolledBack=0;
  const execute=async(sql,values=[])=>{
    assert.equal((sql.match(/\?/g)||[]).length,values.length,`Parameter mismatch: ${sql}`);
    calls.push({sql,values});
    if(sql.includes('FROM sessions s JOIN users u'))return [[{id:'operator',username:'operator',role:'admin',instanceId:'instance',csrfToken:'csrf'}]];
    if(sql.startsWith('SELECT i.id,i.instance_key'))return [[{id:'instance',instanceKey:'DEFAULT',role:'admin'}]];
    if(sql.includes('FROM itsm_configuration WHERE instance_id='))return [[{id:'open',configType:'status',name:'Open',config:{taskType:'event',closed:false}}]];
    if(sql.includes('FROM itsm_records r LEFT JOIN dossiers d')){
      const item=records.get(values[0]);return [item&&item.instanceId===values[1]?[item]:[]];
    }
    if(sql.startsWith('SELECT parent_id AS parentId,record_type AS recordType')||sql.startsWith('SELECT record_type AS recordType'))return [[records.get(values[0])].filter(Boolean)];
    if(sql.startsWith('SELECT id FROM itsm_records WHERE parent_id='))return [[...records.values()].filter(item=>item.parentId===values[0]).slice(0,1)];
    if(sql.startsWith('SELECT id FROM itsm_records WHERE id='))return [[records.get(values[0])].filter(Boolean)];
    if(sql.startsWith('SELECT `last_value` AS lastValue'))return [[{lastValue:1}]];
    if(sql.startsWith('SELECT id FROM itsm_assets WHERE instance_id='))return [values.slice(1).map(id=>({id}))];
    if(/^(UPDATE itsm_asset_configurations|DELETE FROM itsm_asset_connections|DELETE FROM itsm_asset_configuration_assets|INSERT INTO itsm_asset_configuration_assets)/.test(sql))return [{affectedRows:1}];
    if(sql.startsWith('INSERT INTO itsm_records')){
      records.set(values[0],{id:values[0],instanceId:values[1],recordType:values[2],recordNumber:values[3],fields:JSON.parse(values[18]||'{}')});
      return [{affectedRows:1}];
    }
    if(sql.startsWith('UPDATE itsm_records SET record_type=')){
      Object.assign(records.get(values[16]),{recordType:values[0],title:values[1],status:values[3],parentId:values[12],closed:values[14],fields:JSON.parse(values[15])});
      return [{affectedRows:1}];
    }
    if(sql.startsWith('UPDATE itsm_records SET fields_json=JSON_SET')){records.get(values[1]).fields.incidentId=values[0];return [{affectedRows:1}];}
    if(sql.startsWith('DELETE FROM itsm_records WHERE id=')){records.delete(values[0]);return [{affectedRows:1}];}
    if(/^(INSERT (IGNORE )?INTO (itsm_number_sequences|itsm_task_links|itsm_task_log|audit_events)|UPDATE itsm_number_sequences|DELETE FROM itsm_task_links)/.test(sql))return [{affectedRows:1}];
    throw Error(`Unexpected SQL: ${sql}`);
  };
  const db={execute,query:execute,getConnection:async()=>({execute,beginTransaction:async()=>{},commit:async()=>{committed++},rollback:async()=>{rolledBack++},release(){}})};
  const {app}=await buildApp({db,config});t.after(()=>app.close());
  const request=(method,url,payload)=>app.inject({method,url,payload,headers:{cookie:'domino_session=test-session','x-csrf-token':'csrf'}});
  return{records,calls,request,get committed(){return committed},get rolledBack(){return rolledBack}};
}

test('records created from another card retain an instance-checked relation',async t=>{
  const f=await fixture(t,[{id:'incident',recordType:'incident'}]);
  const response=await f.request('POST','/api/itsm/records',{recordType:'change',title:'Follow-up',fields:{sourceRecordId:'incident',approvalState:'request'}});
  assert.equal(response.statusCode,200,response.body);
  const link=f.calls.find(call=>call.sql.startsWith('INSERT INTO itsm_task_links'));
  assert.equal(link.values[2],response.json().id);assert.equal(link.values[5],'incident');
});

test('a card cannot be created from a source in another instance',async t=>{
  const f=await fixture(t,[{id:'foreign',recordType:'incident',instanceId:'other'}]);
  const response=await f.request('POST','/api/itsm/records',{recordType:'change',title:'Follow-up',fields:{sourceRecordId:'foreign'}});
  assert.equal(response.statusCode,404);assert.ok(!f.calls.some(call=>call.sql.startsWith('INSERT INTO itsm_records')));
});

test('creating an incident from an event updates both the link and the event',async t=>{
  const f=await fixture(t,[{id:'event',recordType:'event'}]);
  const response=await f.request('POST','/api/itsm/records',{recordType:'incident',title:'Event incident',fields:{sourceEventId:'event',incidentType:'firstline'}});
  assert.equal(response.statusCode,200,response.body);
  assert.equal(f.records.get('event').fields.incidentId,response.json().id);
});

test('an activity can retain its parent change',async t=>{
  const f=await fixture(t,[{id:'activity',recordType:'change_activity'},{id:'change',recordType:'change'}]);
  const response=await f.request('PATCH','/api/itsm/records/activity',{recordType:'change_activity',title:'Activity',parentId:'change',fields:{preserved:'yes'}});
  assert.equal(response.statusCode,200,response.body);assert.equal(f.records.get('activity').parentId,'change');
});

test('hierarchies reject cycles and parents in a different module',async t=>{
  const f=await fixture(t,[{id:'parent',recordType:'knowledge'},{id:'child',recordType:'knowledge',parentId:'parent'},{id:'incident',recordType:'incident'}]);
  const cycle=await f.request('PATCH','/api/itsm/records/parent',{title:'Parent',parentId:'child',fields:{}});
  assert.equal(cycle.statusCode,400);assert.match(cycle.json().error,/descendants/);
  const wrongModule=await f.request('PATCH','/api/itsm/records/parent',{title:'Parent',parentId:'incident',fields:{}});
  assert.equal(wrongModule.statusCode,400);assert.match(wrongModule.json().error,/same module/);
});

test('closing an event works even when no closed status is configured',async t=>{
  const f=await fixture(t,[{id:'event',recordType:'event'}]);
  const response=await f.request('PATCH','/api/itsm/records/event',{title:'Event',status:'Open',action:'close_event',fields:{}});
  assert.equal(response.statusCode,200,response.body);assert.equal(f.records.get('event').closed,true);assert.equal(f.records.get('event').fields.acknowledged,true);
});

test('rejecting a change request closes it',async t=>{
  const f=await fixture(t,[{id:'change',recordType:'change'}]);
  const response=await f.request('PATCH','/api/itsm/records/change',{title:'Change',status:'Open',fields:{approvalState:'rejected',requestType:'simple'}});
  assert.equal(response.statusCode,200,response.body);assert.equal(f.records.get('change').closed,true);
});

test('knowledge deletion refuses parents with subitems',async t=>{
  const f=await fixture(t,[{id:'parent',recordType:'knowledge'},{id:'child',recordType:'knowledge',parentId:'parent'}]);
  const response=await f.request('DELETE','/api/itsm/records/parent');
  assert.equal(response.statusCode,409);assert.ok(f.records.has('parent'));assert.equal(f.rolledBack,1);
});

test('knowledge deletion removes links and the item in one transaction',async t=>{
  const f=await fixture(t,[{id:'knowledge',recordType:'knowledge'}]);
  const response=await f.request('DELETE','/api/itsm/records/knowledge');
  assert.equal(response.statusCode,200,response.body);assert.ok(!f.records.has('knowledge'));assert.equal(f.committed,1);
  assert.ok(f.calls.some(call=>call.sql.startsWith('DELETE FROM itsm_task_links')));
});

test('the knowledge delete action cannot delete an incident',async t=>{
  const f=await fixture(t,[{id:'incident',recordType:'incident'}]);
  const response=await f.request('DELETE','/api/itsm/records/incident');
  assert.equal(response.statusCode,400);assert.ok(f.records.has('incident'));
});

test('removing an asset from a configuration cleans only its configuration connections atomically',async t=>{
  const f=await fixture(t);
  const response=await f.request('PATCH','/api/itsm/asset-configurations/configuration',{name:'Workstation',assetIds:['asset-a','asset-b'],active:true});
  assert.equal(response.statusCode,200,response.body);assert.equal(f.committed,1);
  const cleanup=f.calls.find(call=>call.sql.startsWith('DELETE FROM itsm_asset_connections'));
  assert.deepEqual(cleanup.values,['configuration','asset-a','asset-b','asset-a','asset-b']);
  assert.match(cleanup.sql,/configuration_id=\? AND/);
});

test('removing the final asset clears that configuration connections',async t=>{
  const f=await fixture(t);
  const response=await f.request('PATCH','/api/itsm/asset-configurations/configuration',{name:'Workstation',assetIds:[],active:true});
  assert.equal(response.statusCode,200,response.body);
  const cleanup=f.calls.find(call=>call.sql.startsWith('DELETE FROM itsm_asset_connections'));
  assert.deepEqual(cleanup.values,['configuration']);assert.equal(f.committed,1);
});
