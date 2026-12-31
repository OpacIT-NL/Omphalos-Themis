import test from 'node:test';
import assert from 'node:assert/strict';
import { authService } from '../src/auth.js';
import { hashPassword } from '../src/security.js';

test('login starts in DEFAULT and an assigned instance can be selected in the same session', async () => {
  const defaultId='00000000-0000-4000-8000-000000000001', privateId='00000000-0000-4000-8000-000000000002';
  const passwordHash=await hashPassword('Correct horse battery staple!');
  let activeInstance=defaultId, cookieValue='';
  const memberships=[
    { id:defaultId,instanceKey:'DEFAULT',name:'Default',role:'admin' },
    { id:privateId,instanceKey:'PRIVATE',name:'Private',role:'user' }
  ];
  const db={ execute:async (sql,values=[]) => {
    if(sql.includes("i.instance_key='DEFAULT'")) return [[{ id:'user-1',username:'alice',displayName:'Alice',password_hash:passwordHash,role:'admin',instanceId:defaultId,instanceKey:'DEFAULT',instanceName:'Default' }]];
    if(sql.startsWith('DELETE FROM sessions')) return [{ affectedRows:0 }];
    if(sql.startsWith('INSERT INTO sessions')) { activeInstance=values[2]; return [{ affectedRows:1 }]; }
    if(sql.startsWith('SELECT i.id,i.instance_key')) return [memberships];
    if(sql.startsWith('SELECT i.id FROM instance_members')) return [memberships.some(item=>item.id===values[1])?[{id:values[1]}]:[]];
    if(sql.startsWith('UPDATE sessions SET active_instance_id')) { activeInstance=values[0]; return [{ affectedRows:1 }]; }
    if(sql.includes('FROM sessions s JOIN users u')) {
      const selected=memberships.find(item=>item.id===activeInstance);
      return [[{ id:'user-1',username:'alice',displayName:'Alice',role:selected.role,csrfToken:'csrf',instanceId:selected.id,instanceKey:selected.instanceKey,instanceName:selected.name }]];
    }
    throw new Error(`Unexpected SQL in test: ${sql}`);
  } };
  const auth=authService(db,{ sessionHours:8,cookieSecure:false });
  const reply={ setCookie:(_name,value)=>{ cookieValue=value; } };
  const loggedIn=await auth.login('alice','Correct horse battery staple!',reply);
  assert.equal(loggedIn.instanceKey,'DEFAULT');
  assert.equal(activeInstance,defaultId);
  const switched=await auth.switchInstance({ cookies:{ domino_session:cookieValue },user:loggedIn },privateId);
  assert.equal(switched.instanceKey,'PRIVATE');
  assert.equal(switched.role,'user');
  assert.equal(activeInstance,privateId);
});

test('instance switching rejects a workspace without membership', async () => {
  const auth=authService({ execute:async sql => {
    if(sql.startsWith('SELECT i.id FROM instance_members')) return [[]];
    throw new Error(`Unexpected SQL in test: ${sql}`);
  } },{ sessionHours:8,cookieSecure:false });
  await assert.rejects(() => auth.switchInstance({ cookies:{ domino_session:'token' },user:{ id:'user-1' } },'missing'), error => error.statusCode===403);
});
