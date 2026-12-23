const assert=require('node:assert/strict');
const session=require('./auth-session');

function makeStorage(initial=null){
  const values=new Map(initial?Object.entries(initial):[]);
  return {
    getItem:key=>values.has(key)?values.get(key):null,
    setItem:(key,value)=>values.set(key,String(value)),
    removeItem:key=>values.delete(key),
    has:key=>values.has(key),
    value:key=>values.get(key)
  };
}

function serialized(staffId,role='guard',token=`${staffId}.signature`){
  return JSON.stringify({staff_id:staffId,role,auth_token:token});
}

globalThis.sessionStorage=makeStorage();
globalThis.localStorage=makeStorage();

session.persist({staff_id:'G-1',role:'guard',token:'G-1.signature'});
assert.equal(JSON.parse(sessionStorage.value('sndfUser')).auth_token,'G-1.signature');
assert.equal(JSON.parse(localStorage.value('sndfUser')).staff_id,'G-1');

sessionStorage.setItem('sndfUser',serialized('G-NEW'));
localStorage.setItem('sndfUser',serialized('G-OLD'));
assert.equal(session.restore().staff_id,'G-NEW','session storage should override an older persistent session');
assert.equal(JSON.parse(localStorage.value('sndfUser')).staff_id,'G-NEW','restoring should synchronize both stores');

sessionStorage.removeItem('sndfUser');
assert.equal(session.restore().staff_id,'G-NEW','a persistent session should restore after app restart');

sessionStorage.setItem('sndfUser','{bad json');
assert.equal(session.restore().staff_id,'G-NEW','invalid session data should fall back to persistent storage');
assert.equal(sessionStorage.has('sndfUser'),true,'valid fallback data should replace invalid session data');

session.clear();
assert.equal(sessionStorage.has('sndfUser'),false);
assert.equal(localStorage.has('sndfUser'),false);

assert.equal(session.normalize({staff_id:'G-2',role:'guard'}),null,'a session without a token must not restore');
console.log('Authentication session storage tests passed.');
