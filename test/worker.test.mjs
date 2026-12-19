import { test } from 'node:test';
import assert from 'node:assert/strict';
import { valid, unknown, ttl } from '../worker/status.mjs';

const now = Date.now();
const sample = { ...unknown, online:true, soundMode:'native', updated:new Date(now).toISOString() };
test('status follows gateway freshness and drops stale values', () => {
  assert.ok(valid(sample, now));
  assert.ok(valid({...sample,online:false,stickersTotal:0,usersTotal:2}, now + ttl - 1));
  for (const time of [now-1,now+ttl]) assert.equal(valid(sample,time),false);
});
test('reject unexpected or private fields and malformed counts', () => {
  for (const invalid of [null, {}, unknown, {...sample,usersTotal:-1}, {...sample,online:'true'},
    {...sample, other:'private'}, {...sample, updated:'yesterday'}, {...sample, soundMode:1}]) {
    assert.equal(valid(invalid,now),false);
  }
});

import { video } from '../worker/video.mjs';
test('Safari range probes, open and suffix requests and invalid offsets', async () => {
  const assets = {fetch: async () => new Response('0123456789')};
  for (const [range,status,content] of [
    ['bytes=0-1',206,'01'],['bytes=4-',206,'456789'],['bytes=-2',206,'89'],
    ['bytes=8-100',206,'89'],['bytes=99-',416,''],['bytes=-0',416,''],
    ['bytes=0-1,4-6',200,'0123456789'],
  ]) {
    const response = await video(new Request('https://example.org/', {headers:{range}}),assets);
    assert.equal(response.status,status);
    assert.equal(await response.text(),content);
  }
});
