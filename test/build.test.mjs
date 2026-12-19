import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from '../build/build.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const WEB = join(HERE, '..');
const BOT = '000000000001';
const SITE = 'https://site.example.org';
const WEBP = Buffer.concat([Buffer.from('RIFF'), Buffer.from([0, 0, 0, 0]), Buffer.from('WEBP')]);
const roots = [];

function builtMedia(out, name) {
  const dot = name.lastIndexOf('.');
  const base = name.slice(0, dot).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const ext = name.slice(dot).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pattern = new RegExp(`^${base}\\.[0-9a-f]{8}${ext}$`);
  const match = readdirSync(join(out, 'media')).find((entry) => pattern.test(entry));
  assert.ok(match, `missing hashed ${name}`);
  return match;
}

after(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

function defaultTexts() {
  return {
    en: {
      page: {
        index: { title: 'Make stickers', description: 'Make WhatsApp stickers.' },
        privacy: { title: 'Privacy', description: 'Privacy rules.' },
        terms: { title: 'Terms', description: 'Terms of use.' },
        404: { title: 'Not found', description: 'Page not found.' },
      },
      ui: JSON.parse(readFileSync(join(WEB, 'texts', 'en.json'), 'utf8')).ui,
      hero: { title: 'Make stickers', cta: 'Chat on WhatsApp' },
    },
    id: {
      page: {
        index: { title: 'Buat stiker', description: 'Buat stiker WhatsApp.' },
        privacy: { title: 'Privasi', description: 'Aturan privasi.' },
        terms: { title: 'Ketentuan', description: 'Ketentuan penggunaan.' },
        404: { title: 'Tidak ditemukan', description: 'Halaman tidak ditemukan.' },
      },
      ui: JSON.parse(readFileSync(join(WEB, 'texts', 'id.json'), 'utf8')).ui,
      hero: { title: 'Buat stiker', cta: 'Chat di WhatsApp' },
    },
  };
}

function makeFixture(extra = {}) {
  const root = mkdtempSync(join(tmpdir(), 'stickerweb-build-'));
  roots.push(root);
  const src = join(root, 'src');
  const templates = join(src, 'templates');
  mkdirSync(templates, { recursive: true });
  copyFileSync(join(WEB, 'src', 'base.css'), join(src, 'base.css'));
  copyFileSync(join(WEB, 'src', 'templates', 'layout.html'), join(templates, 'layout.html'));
  const pages = extra.pages ?? {
    'index.html':
      '<h1>{{text:hero.title}}</h1>\n' +
      '<a href="https://wa.me/{{botNumber}}?text=%23help">{{text:hero.cta}}</a>\n' +
      '<img src="/media/example-static.webp" alt="Example">\n',
    'privacy.html': '<h1>{{text:page.privacy.title}}</h1>\n',
    'terms.html': '<h1>{{text:page.terms.title}}</h1>\n',
    '404.html': '<h1>{{text:page.404.title}}</h1>\n',
  };
  for (const [name, body] of Object.entries(pages)) writeFileSync(join(templates, name), body);
  for (const [name, body] of Object.entries(extra.srcFiles ?? {})) writeFileSync(join(src, name), body);
  const textsDir = join(root, 'texts');
  mkdirSync(textsDir);
  for (const [lang, data] of Object.entries(extra.texts ?? defaultTexts())) {
    writeFileSync(join(textsDir, `${lang}.json`), JSON.stringify(data));
  }
  const mediaDir = join(root, 'media');
  mkdirSync(mediaDir);
  for (const [name, body] of Object.entries(extra.media ?? { 'example-static.webp': WEBP })) {
    writeFileSync(join(mediaDir, name), body);
  }
  const assetsDir = join(root, 'assets');
  mkdirSync(assetsDir);
  for (const [name, body] of Object.entries(extra.assets ?? { 'status.js': '/* status script */' })) {
    mkdirSync(dirname(join(assetsDir, name)), { recursive: true });
    writeFileSync(join(assetsDir, name), body);
  }
  return { root, src, texts: textsDir, media: mediaDir, out: join(root, 'out') };
}

async function runFixture(extra = {}) {
  const fixture = makeFixture(extra);
  const report = await build({
    srcDir: fixture.src,
    textsDir: fixture.texts,
    mediaDir: fixture.media,
    botNumber: BOT,
    outDir: fixture.out,
  });
  return { ...fixture, report };
}

test('build writes both languages as folder indexes', async () => {
  const { out, report } = await runFixture();
  for (const file of ['/index.html', '/id/index.html', '/privacy/index.html', '/id/privacy/index.html']) {
    assert.ok(report.files.includes(file), `missing ${file} in ${report.files.join(', ')}`);
  }
  assert.ok(existsSync(join(out, 'index.html')));
  assert.ok(existsSync(join(out, 'id', 'index.html')));
  assert.ok(existsSync(join(out, 'privacy', 'index.html')));
  assert.ok(existsSync(join(out, 'id', 'privacy', 'index.html')));
});

test('build fills texts, language and bot number', async () => {
  const { out } = await runFixture();
  const en = readFileSync(join(out, 'index.html'), 'utf8');
  const id = readFileSync(join(out, 'id', 'index.html'), 'utf8');
  assert.match(en, /<html lang="en">/);
  assert.match(id, /<html lang="id">/);
  assert.match(en, /<title>Make stickers<\/title>/);
  assert.match(id, /<title>Buat stiker<\/title>/);
  assert.match(en, /<h1>Make stickers<\/h1>/);
  assert.match(id, /<h1>Buat stiker<\/h1>/);
  assert.match(en, /<meta name="description" content="Make WhatsApp stickers.">/);
  assert.ok(en.includes(`https://wa.me/${BOT}?text=%23help`));
});

test('canonical and hreflang with x-default', async () => {
  const { out } = await runFixture();
  const en = readFileSync(join(out, 'index.html'), 'utf8');
  const id = readFileSync(join(out, 'id', 'index.html'), 'utf8');
  assert.match(en, new RegExp(`<link rel="canonical" href="${SITE}/">`));
  assert.match(id, new RegExp(`<link rel="canonical" href="${SITE}/id/">`));
  for (const lang of ['en', 'id', 'x-default']) {
    assert.match(en, new RegExp(`hreflang="${lang}"`));
  }
  assert.match(en, new RegExp(`hreflang="id" href="${SITE}/id/"`));
  assert.match(en, new RegExp(`hreflang="x-default" href="${SITE}/"`));
  assert.match(id, new RegExp(`hreflang="en" href="${SITE}/"`));
  assert.match(id, new RegExp(`hreflang="x-default" href="${SITE}/"`));
});

test('404 is one page in english', async () => {
  const { out, report } = await runFixture();
  assert.ok(report.files.includes('/404.html'));
  assert.ok(!report.files.includes('/id/404.html'));
  assert.match(readFileSync(join(out, '404.html'), 'utf8'), /<html lang="en">/);
});

test('assets and media are copied and css is built', async () => {
  const { out, report } = await runFixture();
  const mediaName = builtMedia(out, 'example-static.webp');
  assert.ok(report.files.includes('/assets/site.css'));
  assert.ok(report.files.includes('/assets/status.js'));
  assert.ok(report.files.includes(`/media/${mediaName}`));
  assert.ok(existsSync(join(out, 'assets', 'site.css')));
  assert.ok(existsSync(join(out, 'assets', 'status.js')));
  assert.ok(existsSync(join(out, 'media', mediaName)));
  const css = readFileSync(join(out, 'assets', 'site.css'), 'utf8');
  assert.ok(css.includes('prefers-reduced-motion'));
  assert.ok(css.includes('.wordmark'));
  assert.ok(css.length > 0);
});

test('first view counts the page, assets and eager images', async () => {
  const { out, report } = await runFixture();
  const sum = (paths) => paths.reduce((total, path) => total + statSync(join(out, path)).size, 0);
  const shared = sum(['assets/site.css', 'assets/status.js']);
  const media = statSync(join(out, 'media', builtMedia(out, 'example-static.webp'))).size;
  assert.equal(report.firstViewBytes['/'], statSync(join(out, 'index.html')).size + shared + media);
  assert.equal(report.firstViewBytes['/id/'], statSync(join(out, 'id', 'index.html')).size + shared + media);
});

test('lazy images stay out of the first view', async () => {
  const { out, report } = await runFixture({
    pages: {
      'index.html': '<h1>{{text:hero.title}}</h1><img src="/media/example-static.webp" alt="Example" loading="lazy">\n',
    },
  });
  const shared =
    statSync(join(out, 'assets', 'site.css')).size + statSync(join(out, 'assets', 'status.js')).size;
  assert.equal(report.firstViewBytes['/'], statSync(join(out, 'index.html')).size + shared);
});

test('first view counts a video source unless preload is none', async () => {
  const page = (preload) =>
    `<h1>{{text:hero.title}}</h1><video preload="${preload}"><source src="/media/example-static.webp" type="video/mp4"></video>\n`;
  const shared = (out) =>
    statSync(join(out, 'assets', 'site.css')).size + statSync(join(out, 'assets', 'status.js')).size;
  const eager = await runFixture({ pages: { 'index.html': page('metadata') } });
  const media = statSync(join(eager.out, 'media', builtMedia(eager.out, 'example-static.webp'))).size;
  assert.equal(
    eager.report.firstViewBytes['/'],
    statSync(join(eager.out, 'index.html')).size + shared(eager.out) + media,
  );
  const lazy = await runFixture({ pages: { 'index.html': page('none') } });
  assert.equal(
    lazy.report.firstViewBytes['/'],
    statSync(join(lazy.out, 'index.html')).size + shared(lazy.out),
  );
});

test('first view counts a video poster', async () => {
  const { out, report } = await runFixture({
    assets: { 'status.js': '/* status script */', 'poster.jpg': 'p'.repeat(1234) },
    pages: {
      'index.html':
        '<h1>{{text:hero.title}}</h1><video preload="none" poster="/assets/poster.jpg"><source src="/media/example-static.webp" type="video/mp4"></video>\n',
    },
  });
  const shared = ['assets/site.css', 'assets/status.js', 'assets/poster.jpg'].reduce(
    (total, path) => total + statSync(join(out, path)).size,
    0,
  );
  assert.equal(report.firstViewBytes['/'], statSync(join(out, 'index.html')).size + shared);
});

test('first view counts only the files that the page loads', async () => {
  const { out, report } = await runFixture({
    assets: {
      'status.js': '/* status script */',
      'fonts/urbanist-400.woff2': 'a'.repeat(2000),
      'fonts/urbanist-700.woff2': 'b'.repeat(2000),
      'fonts/LICENSE': 'c'.repeat(50000),
      'unused.txt': 'd'.repeat(50000),
    },
  });
  const sum = (paths) => paths.reduce((total, path) => total + statSync(join(out, path)).size, 0);
  const shared = sum([
    'assets/site.css',
    'assets/status.js',
    'assets/fonts/urbanist-400.woff2',
    'assets/fonts/urbanist-700.woff2',
  ]);
  const media = statSync(join(out, 'media', builtMedia(out, 'example-static.webp'))).size;
  assert.equal(report.firstViewBytes['/'], statSync(join(out, 'index.html')).size + shared + media);
  assert.equal(report.firstViewBytes['/id/'], statSync(join(out, 'id', 'index.html')).size + shared + media);
});

test('missing text key stops the build', async () => {
  const fixture = makeFixture({ pages: { 'index.html': '<h1>{{text:missing.key}}</h1>' } });
  await assert.rejects(
    build({
      srcDir: fixture.src,
      textsDir: fixture.texts,
      mediaDir: fixture.media,
      botNumber: BOT,
      outDir: fixture.out,
    }),
    /missing\.key/,
  );
});

test('text values are escaped in text and attributes', async () => {
  const texts = defaultTexts();
  texts.en.page.index.title = 'Tom & "Jerry" <sticker>';
  texts.en.page.index.description = 'A & B < C "quoted" \'single\'';
  texts.en.hero.title = 'Rock & "roll" <live>';
  const { out } = await runFixture({ texts });
  const en = readFileSync(join(out, 'index.html'), 'utf8');
  assert.ok(en.includes('<title>Tom &amp; &quot;Jerry&quot; &lt;sticker&gt;</title>'));
  assert.ok(en.includes('content="A &amp; B &lt; C &quot;quoted&quot; &#39;single&#39;"'));
  assert.ok(en.includes('<h1>Rock &amp; &quot;roll&quot; &lt;live&gt;</h1>'));
  assert.ok(!en.includes('<title>Tom & "Jerry"'));
});

test('prototype names are unknown placeholders', async () => {
  const fixture = makeFixture({ pages: { 'index.html': '<h1>{{constructor}}</h1>' } });
  await assert.rejects(
    build({
      srcDir: fixture.src,
      textsDir: fixture.texts,
      mediaDir: fixture.media,
      botNumber: BOT,
      outDir: fixture.out,
    }),
    /unknown placeholder "constructor"/,
  );
});

test('the build never writes outside the output folder', async () => {
  const { outputFile } = await import('../build/build.mjs');
  assert.equal(typeof outputFile, 'function');
  const root = mkdtempSync(join(tmpdir(), 'stickerweb-out-'));
  roots.push(root);
  assert.throws(() => outputFile(root, '/../escape.html'), /outside the output folder/);
  assert.equal(outputFile(root, '/privacy/'), join(root, 'privacy', 'index.html'));
});

test('bad bot number stops the build', async () => {
  const fixture = makeFixture();
  await assert.rejects(
    build({
      srcDir: fixture.src,
      textsDir: fixture.texts,
      mediaDir: fixture.media,
      botNumber: '+62 000',
      outDir: fixture.out,
    }),
    /bot number/,
  );
});

test('a media file with a name outside the list of allowed names stops the build', async () => {
  const fixture = makeFixture({ media: { 'renamed-static.webp': WEBP } });
  await assert.rejects(
    build({
      srcDir: fixture.src,
      textsDir: fixture.texts,
      mediaDir: fixture.media,
      botNumber: BOT,
      outDir: fixture.out,
    }),
    /renamed-static\.webp: unknown media file name/,
  );
});

test('sitemap lists six pages with alternates and robots is copied', async () => {
  const { out, report } = await runFixture({
    srcFiles: {
      'robots.txt': 'User-agent: *\nAllow: /\nSitemap: https://site.example.org/sitemap.xml\n',
      'sitemap.xml.tmpl':
        '<?xml version="1.0" encoding="UTF-8"?>\n' +
        '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">\n' +
        '{{sitemapEntries}}</urlset>\n',
    },
  });
  assert.ok(report.files.includes('/robots.txt'));
  assert.ok(report.files.includes('/sitemap.xml'));
  const robots = readFileSync(join(out, 'robots.txt'), 'utf8');
  assert.match(robots, /Sitemap: https:\/\/site\.example\.org\/sitemap\.xml/);
  const sitemap = readFileSync(join(out, 'sitemap.xml'), 'utf8');
  assert.equal((sitemap.match(/<url>/g) ?? []).length, 6);
  assert.equal((sitemap.match(/xhtml:link/g) ?? []).length, 18);
  for (const loc of [
    `${SITE}/`,
    `${SITE}/id/`,
    `${SITE}/privacy/`,
    `${SITE}/id/privacy/`,
    `${SITE}/terms/`,
    `${SITE}/id/terms/`,
  ]) {
    assert.ok(sitemap.includes(`<loc>${loc}</loc>`), `missing ${loc}`);
  }
});
