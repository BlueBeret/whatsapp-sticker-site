import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';

const source = readFileSync(new URL('../assets/status.js', import.meta.url), 'utf8');
const html = `
  <section id="tutorial"><video controls preload="none"><source src="/media/tutorial.00888800.mp4"></video></section>
  <div class="preview"><img src="/media/cat.webp"></div>
  <div class="choices">
    <button data-example="static" aria-pressed="true">Static</button>
    <button data-example="sound" aria-pressed="false">Sound</button>
    <button data-example="animated" aria-pressed="false">Animated</button>
  </div>
  <div class="media-links">
    <a id="sound" href="/media/demo.99999999.mp4"></a>
    <a id="animated" href="/media/demo.abcdef12.webp"></a>
  </div>
  <p id="media-error" hidden></p>`;

function browser(t) {
  const { window } = new JSDOM(html, { runScripts: 'outside-only', url: 'https://site.invalid/' });
  t.after(() => window.close());
  const { document, HTMLVideoElement, Event } = window;
  const plays = [];
  const loads = [];
  const tasks = new Map();
  let id = 0;
  window.setTimeout = (run, ms) => {
    if (ms < 10_000) tasks.set(++id, run);
    return id;
  };
  window.clearTimeout = (key) => tasks.delete(key);
  const tick = async () => {
    for (const [key, run] of [...tasks]) {
      tasks.delete(key);
      run();
    }
    await new Promise(setImmediate);
  };
  HTMLVideoElement.prototype.play = async function () {
    plays.push(this);
    this.dispatchEvent(new Event('play'));
  };
  HTMLVideoElement.prototype.pause = function () {
    this.dispatchEvent(new Event('pause'));
  };
  HTMLVideoElement.prototype.load = function () {
    loads.push(this.src || this.querySelector('source').src);
    this.currentTime = 0;
    this.muted = true;
    this.dispatchEvent(new Event('loadedmetadata'));
  };
  window.fetch = async () => ({ ok: false });
  window.eval(source);
  const select = (kind) => document.querySelector(`[data-example="${kind}"]`).click();
  return { document, window, loads, plays, tick, select, Event };
}

test('the tutorial restores sound and time after connector loss', async (t) => {
  const { document, loads, plays, tick, Event } = browser(t);
  const video = document.querySelector('#tutorial video');
  await video.play();
  video.currentTime = 7;
  video.muted = false;
  video.dispatchEvent(new Event('error'));
  await tick();
  assert.deepEqual(loads, ['https://site.invalid/media/tutorial.00888800.mp4']);
  assert.equal(video.currentTime, 7);
  assert.equal(video.muted, false);
  assert.deepEqual(plays, [video, video]);
  video.pause();
  video.currentTime = 8;
  video.querySelector('source').dispatchEvent(new Event('error'));
  await tick();
  assert.equal(loads.length, 2);
  assert.equal(video.currentTime, 8);
  assert.equal(plays.length, 2);
});

test('a different example cancels the previous video retry', async (t) => {
  const { document, loads, plays, tick, select, Event } = browser(t);
  select('sound');
  const video = document.querySelector('.preview video');
  video.currentTime = 1;
  video.muted = false;
  video.dispatchEvent(new Event('error'));
  await tick();
  assert.equal(loads.length, 1);
  assert.equal(video.currentTime, 1);
  assert.equal(video.muted, false);
  assert.equal(plays.length, 2);
  video.dispatchEvent(new Event('error'));
  select('static');
  await tick();
  assert.equal(loads.length, 1);
  assert.equal(plays.length, 2);
  assert.equal(document.getElementById('media-error').hidden, true);
});

test('a failed animation retries its original address until the visitor leaves it', async (t) => {
  const { window, tick, select } = browser(t);
  window.createImageBitmap = () => {};
  const requests = [];
  window.fetch = async (address) => {
    requests.push(address);
    throw Error('lost connector');
  };
  select('animated');
  await new Promise(setImmediate);
  await tick();
  assert.deepEqual(requests, Array(2).fill('https://site.invalid/media/demo.abcdef12.webp'));
  select('static');
  await tick();
  assert.equal(requests.length, 2);
});

test('an empty stylesheet after connector loss retries the original asset', async (t) => {
  const { window } = new JSDOM('<link rel="stylesheet" href="/assets/site.css?v=123">', {
    runScripts: 'outside-only', url: 'https://site.invalid/',
  });
  t.after(() => window.close());
  const link = window.document.querySelector('link');
  Object.defineProperty(link, 'sheet', { value: { cssRules: [] } });
  window.fetch = async () => ({ ok: false });
  window.setTimeout = (run) => run();
  window.eval(source);
  const replacement = window.document.querySelector('link');
  assert.notEqual(replacement, link);
  assert.equal(replacement.href, 'https://site.invalid/assets/site.css?v=123');
});

test('a pause during the retry delay keeps the tutorial paused', async (t) => {
  const { document, loads, plays, tick, Event } = browser(t);
  const video = document.querySelector('#tutorial video');
  await video.play();
  video.currentTime = 7;
  video.dispatchEvent(new Event('error'));
  video.pause();
  await tick();
  assert.equal(loads.length, 1);
  assert.equal(video.currentTime, 7);
  assert.equal(plays.length, 1);
});

test('a second interruption during play retries the original position', async (t) => {
  const { document, loads, plays, tick, Event } = browser(t);
  const video = document.querySelector('#tutorial video');
  await video.play();
  video.currentTime = 7;
  const play = video.play.bind(video);
  video.play = async () => {
    video.play = play;
    video.currentTime = 0;
    video.dispatchEvent(new Event('error'));
    throw Error('connection lost');
  };
  video.dispatchEvent(new Event('error'));
  await tick();
  await tick();
  assert.equal(loads.length, 2);
  assert.equal(video.currentTime, 7);
  assert.equal(plays.length, 2);
});
