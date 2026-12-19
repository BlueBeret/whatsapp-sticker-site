import assert from 'node:assert/strict';
const url = 'http://127.0.0.1:8792';
const now = Date.now();
const body = { online:true, updated:new Date(now).toISOString(), soundMode:'native', stickersTotal:null, usersTotal:null };
async function put(sample,key='local-test') {
  return (await fetch(url+'/internal/status', {method:'PUT',headers:{'Content-Type':'application/json',Authorization:'Bearer '+key},body:JSON.stringify(sample)})).status;
}
assert.equal(await put(body,'wrong'),401);
assert.equal(await put({...body,updated:new Date(now-60000).toISOString()}),400);
assert.equal(await put({...body,private:true}),400);
assert.equal(await put(body),204);
assert.equal(await put({...body,online:false,updated:new Date(now-3000).toISOString()}),204);
const response=await fetch(url+'/stats.json');
assert.equal(response.headers.get('cache-control'),'no-store');
assert.deepEqual(await response.json(),body);
for(const path of ['/', '/id/', '/privacy/', '/terms/', '/id/privacy/', '/id/terms/', '/robots.txt','/sitemap.xml','/assets/status.js']) {
 const r=await fetch(url+path);
 assert.equal(r.status,200,path);
 assert.ok(r.headers.get('content-security-policy'),path);
}
assert.equal((await fetch(url+'/absent')).status,404);
console.log('Local Worker checks passed');
