import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const WEB = join(HERE, '..');
const MEDIA = join(WEB, 'media');

const FONTS = join(WEB, 'assets', 'fonts');

const NAMES = [
  'example-static.webp',
  'example-animated.webp',
  'example-sound.mp4',
  'share-en.jpg',
  'share-id.jpg',
  'tutorial-en.mp4',
  'tutorial-id.mp4',
  'tutorial.jpg',
];

const FONT_SHA256 = {
  'urbanist-400.woff2': '526bab743f8aeba2df182767150d7a354bf57b885f6ff2eab184cd27264b90aa',
  'urbanist-700.woff2': 'ede48e359fb3f70d13b558e4bf8aea2697e3c86c267cfb4b360fe2d7a621df18',
};

function read(name) {
  return readFileSync(join(MEDIA, name));
}

function webpSize(buffer, name) {
  assert.equal(buffer.toString('ascii', 0, 4), 'RIFF', `${name} is not RIFF`);
  assert.equal(buffer.toString('ascii', 8, 12), 'WEBP', `${name} is not WebP`);
  const chunk = buffer.toString('ascii', 12, 16);
  if (chunk === 'VP8X') {
    return { width: buffer.readUIntLE(24, 3) + 1, height: buffer.readUIntLE(27, 3) + 1 };
  }
  if (chunk === 'VP8 ') {
    return { width: buffer.readUInt16LE(26) & 0x3fff, height: buffer.readUInt16LE(28) & 0x3fff };
  }
  if (chunk === 'VP8L') {
    const bits = buffer.readUInt32LE(21);
    return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 };
  }
  throw new Error(`${name} has unknown WebP chunk ${chunk}`);
}

function webpChunks(buffer) {
  const chunks = [];
  let offset = 12;
  while (offset + 8 <= buffer.length) {
    const fourcc = buffer.toString('ascii', offset, offset + 4);
    const size = buffer.readUInt32LE(offset + 4);
    chunks.push(fourcc);
    offset += 8 + size + (size % 2);
  }
  return chunks;
}

function jpegSize(buffer, name) {
  assert.equal(buffer[0], 0xff, `${name} is not JPEG`);
  assert.equal(buffer[1], 0xd8, `${name} is not JPEG`);
  let offset = 2;
  while (offset + 9 <= buffer.length) {
    assert.equal(buffer[offset], 0xff, `${name} has a bad JPEG marker`);
    const marker = buffer[offset + 1];
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      offset += 2;
      continue;
    }
    const length = buffer.readUInt16BE(offset + 2);
    if (marker >= 0xc0 && marker <= 0xc2) {
      return { width: buffer.readUInt16BE(offset + 7), height: buffer.readUInt16BE(offset + 5) };
    }
    offset += 2 + length;
  }
  throw new Error(`${name} has no SOF marker`);
}

function boxList(buffer, start, end) {
  const boxes = [];
  let offset = start;
  while (offset + 8 <= end) {
    let size = buffer.readUInt32BE(offset);
    const type = buffer.toString('ascii', offset + 4, offset + 8);
    let header = 8;
    if (size === 1) {
      size = Number(buffer.readBigUInt64BE(offset + 8));
      header = 16;
    }
    if (size === 0) size = end - offset;
    if (size < header || offset + size > end) break;
    boxes.push({ type, start: offset + header, end: offset + size });
    offset += size;
  }
  return boxes;
}

function mp4Handlers(buffer) {
  const handlers = [];
  const walk = (start, end) => {
    for (const box of boxList(buffer, start, end)) {
      if (box.type === 'hdlr') handlers.push(buffer.toString('ascii', box.start + 8, box.start + 12));
      if (box.type === 'moov' || box.type === 'trak' || box.type === 'mdia') {
        walk(box.start, box.end);
      }
    }
  };
  walk(0, buffer.length);
  return handlers;
}

function mp4VideoSize(buffer) {
  const walk = (start, end) => {
    for (const box of boxList(buffer, start, end)) {
      if (box.type === 'tkhd') {
        const offset = box.start + (buffer[box.start] === 1 ? 88 : 76);
        return {
          width: buffer.readUInt32BE(offset) >>> 16,
          height: buffer.readUInt32BE(offset + 4) >>> 16,
        };
      }
      if (box.type === 'moov' || box.type === 'trak') {
        const found = walk(box.start, box.end);
        if (found) return found;
      }
    }
    return undefined;
  };
  return walk(0, buffer.length);
}

test('the media directory contains only the public files', () => {
  assert.deepEqual(readdirSync(MEDIA).sort(), [...NAMES].sort());
  for (const name of NAMES) {
    const path = join(MEDIA, name);
    assert.ok(existsSync(path), `missing ${name}`);
    assert.ok(statSync(path).size > 0, `${name} is empty`);
  }
});

test('webp examples are 512 x 512', () => {
  for (const name of ['example-static.webp', 'example-animated.webp']) {
    const size = webpSize(read(name), name);
    assert.deepEqual(size, { width: 512, height: 512 }, `${name} is not 512 x 512`);
  }
});

test('animated example is animated', () => {
  const chunks = webpChunks(read('example-animated.webp'));
  assert.ok(chunks.includes('ANIM'), 'example-animated.webp has no ANIM chunk');
  const frames = chunks.filter((chunk) => chunk === 'ANMF');
  assert.ok(frames.length > 1, `example-animated.webp has ${frames.length} ANMF chunks`);
});

test('share images are 1200 x 630 jpeg', () => {
  for (const name of ['share-en.jpg', 'share-id.jpg']) {
    const size = jpegSize(read(name), name);
    assert.deepEqual(size, { width: 1200, height: 630 }, `${name} is not 1200 x 630`);
  }
});

test('each language has a different silent tutorial below 3 MB', () => {
  const hashes = new Set();
  for (const name of ['tutorial-en.mp4', 'tutorial-id.mp4']) {
    const mp4 = read(name);
    assert.equal(mp4.toString('ascii', 4, 8), 'ftyp', name);
    assert.deepEqual(mp4Handlers(mp4), ['vide'], name);
    assert.deepEqual(mp4VideoSize(mp4), { width: 960, height: 720 }, name);
    assert.ok(mp4.length < 3000000, `${name} is ${mp4.length} bytes`);
    hashes.add(createHash('sha256').update(mp4).digest('hex'));
  }
  assert.equal(hashes.size, 2, 'both languages have the same video');
});

test('the tutorial poster matches the video size and stays below 85 KB', () => {
  const poster = read('tutorial.jpg');
  assert.deepEqual(jpegSize(poster, 'tutorial.jpg'), { width: 960, height: 720 });
  assert.ok(poster.length < 85000, `tutorial.jpg is ${poster.length} bytes`);
});

test('third example is an audio sticker preview with its own audio track', () => {
  const mp4 = read('example-sound.mp4');
  assert.equal(mp4.toString('ascii', 4, 8), 'ftyp', 'example-sound.mp4 has no ftyp box');
  assert.deepEqual(mp4VideoSize(mp4), { width: 240, height: 240 });
  const handlers = mp4Handlers(mp4);
  assert.ok(handlers.includes('vide'), 'example-sound.mp4 has no video stream');
  assert.ok(handlers.includes('soun'), 'the third example must carry an audio track so the tile can play sound');
  assert.ok(mp4.length < 300000, `example-sound.mp4 is ${mp4.length} bytes`);
});

test('font license file exists', () => {
  const path = join(FONTS, 'LICENSE');
  assert.ok(existsSync(path), 'missing web/assets/fonts/LICENSE');
  const license = readFileSync(path, 'utf8');
  assert.match(license, /SIL OPEN FONT LICENSE/i);
  assert.match(license, /Urbanist/i);
});

test('two urbanist woff2 files', () => {
  const hashes = new Set();
  for (const name of ['urbanist-400.woff2', 'urbanist-700.woff2']) {
    const path = join(FONTS, name);
    assert.ok(existsSync(path), `missing ${name}`);
    const buffer = readFileSync(path);
    assert.equal(buffer.toString('ascii', 0, 4), 'wOF2', `${name} is not WOFF2`);
    assert.ok(buffer.length > 5000, `${name} is too small for a font`);
    const digest = createHash('sha256').update(buffer).digest('hex');
    assert.equal(digest, FONT_SHA256[name], `${name} does not match the pinned file`);
    hashes.add(digest);
  }
  assert.equal(hashes.size, 2, 'the two weights must be different files');
});
