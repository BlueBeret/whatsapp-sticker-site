import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';

const HERE = dirname(fileURLToPath(import.meta.url));
const SRC = readFileSync(join(HERE, '..', 'assets', 'status.js'), 'utf8');

const NOW = Date.UTC(2026, 11, 10, 12, 0, 0);
const MAX_AGE_MS = 45_000;
const OLD = new Date(NOW - MAX_AGE_MS - 1).toISOString();
const UNKNOWN_TEXT = 'The status is unknown.';

const OK = {
  stickersTotal: 41,
  online: true,
  updated: new Date(NOW).toISOString(),
  soundMode: 'off',
  usersTotal: 1234,
};

const FIXTURE = `<!doctype html>
<html lang="en">
<body>
  <div id="offline" role="status" hidden data-unknown="The status is unknown.">The bot is offline.</div>
  <p class="counter" hidden><span id="count"></span> stickers made<span class="counter-users" hidden> by <span id="users"></span> people</span></p>
  <p id="sound-note">Sound stickers come later.</p>
</body>
</html>`;

const BARE = `<!doctype html>
<html lang="en">
<body>
  <div id="offline" role="status" hidden data-unknown="The status is unknown.">The bot is offline.</div>
  <p id="sound-note">Sound stickers come later.</p>
</body>
</html>`;

const windows = [];
afterEach(() => {
  for (const window of windows.splice(0)) window.close();
});

async function load(payload, options = {}) {
  const dom = new JSDOM(options.html ?? FIXTURE, { runScripts: 'outside-only', url: 'https://site.example.org/' });
  windows.push(dom.window);
  dom.window.Date.now = () => NOW;
  let calls = 0;
  dom.window.fetch = async () => {
    calls += 1;
    if (options.fail) throw new Error('network down');
    const status = options.status ?? 200;
    return {
      ok: status >= 200 && status < 300,
      json: async () => {
        if (options.badJson) throw new Error('not json');
        return payload;
      },
    };
  };
  dom.window.eval(SRC);
  await new Promise((resolve) => setTimeout(resolve, 0));
  return { document: dom.window.document, calls };
}

async function run(payload, options = {}) {
  return (await load(payload, options)).document;
}

test('markup in each field', async () => {
  const d = await run({ stickersTotal: '<img src=x onerror=alert(1)>', online: '<b>', updated: '<i>', soundMode: '<s>' });
  assert.equal(d.querySelectorAll('img,b,i,s').length, 0);
  assert.equal(d.getElementById('offline').hidden, false);
});

test('stickersTotal must be a safe integer of 0 or more', async () => {
  for (const value of [-1, 1.5, '12', 2 ** 53, null, undefined]) {
    assert.equal((await run({ ...OK, stickersTotal: value })).getElementById('count').textContent, '', String(value));
  }
  assert.equal((await run({ ...OK, stickersTotal: 0 })).getElementById('count').textContent, '0');
  assert.equal((await run({ ...OK, stickersTotal: 41 })).getElementById('count').textContent, '41');
  assert.equal((await run({ ...OK, stickersTotal: 1234567 })).getElementById('count').textContent, '1,234,567');
});

test('availability expires after 45 seconds or when online is missing', async () => {
  const online = async (payload) => (await run(payload)).getElementById('offline');
  assert.equal((await online(OK)).hidden, true);
  assert.equal((await online({ ...OK, updated: OLD })).hidden, false);
  assert.equal((await online({ ...OK, updated: new Date(NOW - MAX_AGE_MS + 1).toISOString() })).hidden, true);
  assert.equal((await online({ ...OK, updated: new Date(NOW - MAX_AGE_MS).toISOString() })).hidden, false);
  assert.equal((await online({ ...OK, online: false })).hidden, false);
  assert.equal((await online({ ...OK, online: 'true' })).hidden, false);
  const missing = { ...OK };
  delete missing.online;
  assert.equal((await online(missing)).hidden, false);
  assert.equal((await online({ ...OK, updated: 'not a date' })).hidden, false);
  const stale = await run({ ...OK, updated: OLD });
  assert.equal(stale.getElementById('offline').textContent, UNKNOWN_TEXT);
});

test('sound note follows soundMode', async () => {
  assert.equal((await run({ ...OK, soundMode: 'native' })).getElementById('sound-note').hidden, true);
  assert.equal((await run({ ...OK, soundMode: 'off' })).getElementById('sound-note').hidden, false);
  assert.equal((await run({ ...OK, soundMode: 'native', updated: OLD })).getElementById('sound-note').hidden, false);
  assert.equal((await run({ ...OK, soundMode: 'native', online: false })).getElementById('sound-note').hidden, true);
  const missing = { ...OK };
  delete missing.soundMode;
  assert.equal((await run(missing)).getElementById('sound-note').hidden, false);
  assert.equal((await run(OK, { fail: true })).getElementById('sound-note').hidden, false);
});

test('no innerHTML in the script', () => {
  assert.ok(!/innerHTML|outerHTML|insertAdjacentHTML|document\.write/.test(SRC));
});

test('a failed read shows the banner and keeps the note', async () => {
  for (const options of [{ fail: true }, { badJson: true }, { status: 500 }]) {
    const d = await run(OK, options);
    const offline = d.getElementById('offline');
    assert.equal(offline.hidden, false);
    assert.equal(offline.textContent, UNKNOWN_TEXT);
    assert.equal(d.getElementById('sound-note').hidden, false);
    assert.equal(d.getElementById('count').textContent, '');
  }
});

test('reads stats once at load', async () => {
  const { calls } = await load(OK);
  assert.equal(calls, 1);
});

test('usersTotal shows the user part', async () => {
  const d = await run(OK);
  assert.equal(d.getElementById('users').textContent, '1,234');
  assert.equal(d.querySelector('.counter-users').hidden, false);
  assert.equal(d.querySelector('.counter').hidden, false);
});

test('usersTotal must be a safe integer above 0', async () => {
  for (const value of [0, -1, 1.5, '12', 2 ** 53, null, undefined]) {
    const d = await run({ ...OK, usersTotal: value });
    assert.equal(d.querySelector('.counter-users').hidden, true, String(value));
    assert.equal(d.getElementById('count').textContent, '41', String(value));
  }
});

test('a page with no counter still shows the banner and the note', async () => {
  const stale = await run({ ...OK, updated: OLD }, { html: BARE });
  assert.equal(stale.getElementById('offline').hidden, false);
  const native = await run({ ...OK, soundMode: 'native' }, { html: BARE });
  assert.equal(native.getElementById('sound-note').hidden, true);
});

test('a current outage preserves the local message', async () => {
  const d = await run({ ...OK, online: false });
  assert.equal(d.getElementById('offline').textContent, 'The bot is offline.');
});

test('a different example stops the video and clears the error', async () => {
  const html = `<div class="preview"><img src="cat.webp" alt="Cat"></div>
    <div class="choices" hidden>
      <button data-example="static" aria-pressed="true"></button>
      <button data-example="animated" aria-pressed="false"></button>
      <button data-example="sound" aria-pressed="false"></button>
    </div>
    <div class="media-links">
      <a id="animated" href="animated.webp" data-alt="Animation"></a>
      <a id="sound" href="example.mp4" data-alt="Sound" data-cover="poster.jpg"></a>
    </div><p id="media-error" hidden>Try again.</p>`;
  const d = await run(OK, { html });
  const buttons = d.querySelectorAll('button');
  assert.equal(d.querySelector('.choices').hidden, false);
  assert.equal(d.querySelector('.media-links').hidden, true);
  let paused = false;
  d.defaultView.HTMLMediaElement.prototype.play = async () => {};
  d.defaultView.HTMLMediaElement.prototype.pause = () => { paused = true; };
  assert.equal(d.querySelector('.preview').dataset.selected, undefined);
  buttons[2].click();
  assert.equal(d.querySelector('.preview').dataset.selected, 'sound');
  const video = d.querySelector('video');
  assert.ok(video.muted && video.controls && video.playsInline);
  assert.equal(video.getAttribute('aria-label'), 'Sound');
  assert.equal(video.getAttribute('poster'), 'poster.jpg');
  assert.equal(video.getAttribute('src'), 'example.mp4');
  assert.equal(buttons[2].getAttribute('aria-pressed'), 'true');
  video.dispatchEvent(new d.defaultView.Event('error'));
  assert.equal(d.getElementById('media-error').hidden, false);
  buttons[1].click();
  assert.ok(paused);
  assert.equal(d.querySelector('video'), null);
  assert.equal(d.getElementById('media-error').hidden, true);
  assert.equal(d.querySelector('.preview img').getAttribute('src'), 'animated.webp');
  assert.equal(d.querySelector('.preview img').draggable, false);
  buttons[0].click();
  assert.equal(d.querySelector('.preview img').getAttribute('src'), 'cat.webp');
  assert.equal(d.querySelectorAll('[aria-pressed="true"]').length, 1);
});

async function printer() {
  const html = `<div class="workshop">
    <div class="copies"></div>
    <div class="preview"><img src="cat.webp" alt="Cat"></div>
    <div class="choices" hidden>
      <button data-example="static" aria-pressed="true">Static</button>
      <button data-example="animated" aria-pressed="false">Animated</button>
    </div>
    <div class="media-links"><a id="animated" href="waves.webp" data-alt="Waves"></a></div>
    <p id="media-error" hidden>Try again.</p>
    <button class="lever" hidden>Print</button>
    <button class="tear" hidden>Drag</button>
    <button class="reset" hidden>Clear</button>
  </div>`;
  const d = await run(OK, { html });
  const image = d.querySelector('.preview img');
  image.dispatchEvent(new d.defaultView.Event('load'));
  return d;
}

test('animated prints copy the preview canvas and stop the decoder on a new selection', async () => {
  const d = await printer();
  const browser = d.defaultView;
  const draws = [];
  browser.HTMLCanvasElement.prototype.getContext = () => ({
    clearRect() {},
    drawImage(source) { draws.push(source); },
  });
  browser.fetch = async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(0) });
  const frame = { duration: 1000, close() {} };
  const closed = new Promise((resolve) => {
    browser.ImageDecoder = class {
      static async isTypeSupported() { return true; }
      tracks = { ready: Promise.resolve(), selectedTrack: { frameCount: 2 } };
      async decode() { return { image: frame }; }
      close() { resolve(); }
    };
  });
  d.querySelector('[data-example="animated"]').click();
  const preview = d.querySelector('.preview canvas');
  assert.equal(preview.getAttribute('aria-label'), 'Waves');
  await new Promise((resolve) => setTimeout(resolve, 0));
  d.querySelector('.lever').click();
  assert.equal(draws[0], frame);
  assert.equal(draws.at(-1), preview);
  d.querySelector('[data-example="static"]').click();
  await closed;
  assert.equal(d.querySelector('.preview canvas'), null);
  assert.equal(d.querySelectorAll('.copies canvas').length, 1);
});

test('the bitmap fallback plays the original sticker when ImageDecoder is absent', async () => {
  const d = await printer();
  const browser = d.defaultView;
  const data = readFileSync(join(HERE, '..', 'media', 'example-animated.webp'));
  browser.fetch = async () => ({
    ok: true,
    arrayBuffer: async () => data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength),
  });
  const frames = [];
  browser.createImageBitmap = async (blob) => {
    frames.push(blob);
    return { close() {} };
  };
  const draws = [];
  browser.HTMLCanvasElement.prototype.getContext = () => ({
    clearRect() {},
    drawImage(_, x, y) { draws.push([x, y]); },
  });
  d.querySelector('[data-example="animated"]').click();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(frames[0]?.type, 'image/webp');
  const start = data.indexOf('ANMF') + 8;
  assert.deepEqual(draws[0], [data.readUIntLE(start, 3) * 2, data.readUIntLE(start + 3, 3) * 2]);
  d.querySelector('.lever').click();
  d.querySelector('[data-example="static"]').click();
  assert.ok(d.querySelector('.copies canvas'));
});

test('the printer waits for the image and disables the lever after an error', async () => {
  const d = await printer();
  const photo = d.querySelector('.preview img');
  const lever = d.querySelector('.lever');
  assert.equal(lever.disabled, false);
  photo.dispatchEvent(new d.defaultView.Event('error'));
  assert.equal(lever.disabled, true);
  d.querySelector('.choices button').click();
  assert.equal(lever.disabled, true);
  d.querySelector('.preview img').dispatchEvent(new d.defaultView.Event('load'));
  assert.equal(lever.disabled, false);
});

test('a touch pull prints on release even if the browser sends no click', async () => {
  const d = await printer();
  const lever = d.querySelector('.lever');
  const copies = d.querySelector('.copies');
  lever.setPointerCapture = () => {};
  function touch(type, clientY) {
    const event = new d.defaultView.MouseEvent(type, { clientY });
    Object.assign(event, { pointerId: 1, isPrimary: true, pointerType: 'touch' });
    lever.dispatchEvent(event);
  }
  touch('pointerdown', 212);
  touch('pointermove', 327);
  touch('pointerup', 327);
  assert.equal(copies.childElementCount, 1);
  touch('lostpointercapture', 327);
  touch('pointerdown', 212);
  touch('pointerup', 212);
  touch('lostpointercapture', 212);
  lever.dispatchEvent(new d.defaultView.MouseEvent('click', { detail: 1 }));
  assert.equal(copies.childElementCount, 2);
});

test('the lever prints six copies at most and the reset button clears them', async () => {
  const d = await printer();
  const lever = d.querySelector('.lever');
  const reset = d.querySelector('.reset');
  const copies = d.querySelector('.copies');
  assert.equal(lever.hidden, false);
  assert.equal(reset.hidden, true);
  for (let n = 0; n < 8; n++) lever.click();
  assert.equal(copies.childElementCount, 6);
  assert.equal(reset.hidden, false);
  assert.equal(d.querySelectorAll('.preview img').length, 1);
  reset.click();
  assert.equal(copies.childElementCount, 0);
  assert.equal(reset.hidden, true);
});

test('an open page stops claiming stale availability', async () => {
  const { window } = new JSDOM(FIXTURE, { runScripts: 'outside-only' });
  windows.push(window);
  let now = NOW;
  let payload = OK;
  let complete;
  let calls = 0;
  let refresh;
  let expire;
  window.Date.now = () => now;
  window.setInterval = (callback, ms) => {
    assert.equal(ms, 15_000);
    refresh = callback;
  };
  window.setTimeout = (callback, ms) => {
    if (ms === MAX_AGE_MS) expire = callback;
  };
  window.fetch = async (path, options) => {
    calls++;
    assert.equal(path, '/stats.json');
    assert.equal(options.cache, 'no-store');
    if (calls === 2) await new Promise((resolve) => { complete = resolve; });
    return { ok: true, json: async () => payload };
  };
  window.eval(SRC);
  await new Promise(setImmediate);
  const banner = window.document.getElementById('offline');
  assert.equal(banner.hidden, true);
  assert.equal(typeof refresh, 'function');
  now += 15_000;
  refresh();
  now += 15_000;
  refresh();
  assert.equal(calls, 2);
  now += 15_000;
  expire();
  assert.equal(banner.textContent, UNKNOWN_TEXT);
  assert.equal(banner.hidden, false);
  complete();
  await new Promise(setImmediate);
  assert.equal(banner.hidden, false);
  payload = { ...OK, stickersTotal: null, usersTotal: null, updated: new Date(now).toISOString(), online: false };
  await refresh();
  assert.equal(banner.textContent, 'The bot is offline.');
  assert.equal(window.document.querySelector('.counter').hidden, true);
  assert.equal(window.document.querySelector('.counter-users').hidden, true);
  payload = { ...OK, updated: new Date(now).toISOString() };
  await refresh();
  assert.equal(banner.hidden, true);
  assert.equal(window.document.querySelector('.counter').hidden, false);
});
