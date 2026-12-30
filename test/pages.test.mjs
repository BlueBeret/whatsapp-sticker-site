import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { copyFileSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';
import { build } from '../build/build.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const WEB = join(HERE, '..');
const TEST_BOT = '000000000001';
const SITE = 'https://site.example.org';
const PAGES = {
  '/': { name: 'index', lang: 'en' },
  '/id/': { name: 'index', lang: 'id' },
  '/privacy/': { name: 'privacy', lang: 'en' },
  '/id/privacy/': { name: 'privacy', lang: 'id' },
  '/terms/': { name: 'terms', lang: 'en' },
  '/id/terms/': { name: 'terms', lang: 'id' },
  '/404.html': { name: '404', lang: 'en' },
};
const INDEX = ['/', '/id/'];

let root;
let out;
let report;
const documents = new Map();

before(async () => {
  root = mkdtempSync(join(tmpdir(), 'stickerweb-pages-'));
  out = join(root, 'out');
  report = await build({
    srcDir: join(WEB, 'src'),
    textsDir: join(WEB, 'texts'),
    mediaDir: join(WEB, 'media'),
    botNumber: TEST_BOT,
    outDir: out,
  });
});

after(() => {
  rmSync(root, { recursive: true, force: true });
});

function page(path) {
  const relative = path.endsWith('/') ? `${path}index.html` : path;
  return readFileSync(join(out, ...relative.split('/').filter(Boolean)), 'utf8');
}

function dom(path) {
  if (!documents.has(path)) documents.set(path, new JSDOM(page(path)).window.document);
  return documents.get(path);
}

function readTexts(lang) {
  return JSON.parse(readFileSync(join(WEB, 'texts', `${lang}.json`), 'utf8'));
}

function checkAlternates(links, path) {
  const english = path.replace(/^\/id\//, '/');
  const expected = { en: SITE + english, id: SITE + '/id' + english, 'x-default': SITE + english };
  assert.equal(links.length, 3, path);
  const actual = [...links].map((link) => [link.getAttribute('hreflang'), link.getAttribute('href')]);
  assert.deepEqual(Object.fromEntries(actual), expected, path);
}

function jsonLd(html) {
  const scripts = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)];
  assert.equal(scripts.length, 1, 'one JSON-LD block on each page');
  return JSON.parse(scripts[0][1])['@graph'];
}

test('unique title and description', () => {
  const titles = new Set();
  const descriptions = new Set();
  for (const path of Object.keys(PAGES)) {
    const document = dom(path);
    const title = document.title;
    const description = document.querySelector('meta[name="description"]')?.getAttribute('content') ?? '';
    assert.ok(title.length > 0, `${path} has no title`);
    if (path === '/') assert.match(title, /WhatsApp Sticker Bot/);
    if (path === '/id/') assert.match(title, /Bot Stiker WhatsApp/);
    assert.ok(description.length > 0, `${path} has no description`);
    assert.ok(!titles.has(title), `duplicate title: ${title}`);
    assert.ok(!descriptions.has(description), `duplicate description on ${path}`);
    titles.add(title);
    descriptions.add(description);
  }
});

test('html lang', () => {
  for (const [path, { lang }] of Object.entries(PAGES)) {
    assert.match(page(path), new RegExp(`<html lang="${lang}"`), path);
  }
  const h1 = {
    '/': 'Make WhatsApp stickers.',
    '/id/': 'Buat stiker WhatsApp.',
  };
  for (const [path, text] of Object.entries(h1)) {
    assert.equal(dom(path).querySelector('h1').textContent.trim(), text);
  }
});

test('canonical and hreflang with x-default', () => {
  for (const [path, { lang }] of Object.entries(PAGES)) {
    const { head } = dom(path);
    const canonical = head.querySelectorAll('link[rel="canonical"]');
    assert.equal(canonical.length, 1, path);
    assert.equal(canonical[0].href, SITE + path, path);
    const links = head.querySelectorAll('link[rel="alternate"][hreflang]');
    const locale = head.querySelector('meta[property="og:locale"]');
    const alternate = head.querySelector('meta[property="og:locale:alternate"]');
    assert.equal(locale?.content, lang === 'en' ? 'en_US' : 'id_ID', path);
    if (path === '/404.html') {
      assert.equal(links.length, 0, path);
      assert.equal(alternate, null, path);
    } else {
      checkAlternates(links, path);
      assert.equal(alternate?.content, lang === 'en' ? 'id_ID' : 'en_US', path);
    }
  }
});

test('only the error page asks search engines to omit it', () => {
  for (const path of Object.keys(PAGES)) {
    const robots = dom(path).head.querySelectorAll('meta[name="robots"]');
    assert.deepEqual([...robots].map((tag) => tag.content), path === '/404.html' ? ['noindex'] : [], path);
  }
});

test('each page links to the site icon', () => {
  for (const path of Object.keys(PAGES)) {
    const icon = dom(path).head.querySelector('link[rel="icon"][type="image/svg+xml"][sizes="any"]');
    assert.equal(icon?.getAttribute('href'), '/assets/icon.svg', path);
  }
  assert.ok(report.files.includes('/assets/icon.svg'));
});

test('json ld has only WebSite and Organization', () => {
  for (const path of Object.keys(PAGES)) {
    const types = jsonLd(page(path)).map((item) => item['@type']).sort();
    assert.deepEqual(types, ['Organization', 'WebSite'], path);
  }
});

test('both WhatsApp links open the bot chat with #help and their own tag', () => {
  for (const path of INDEX) {
    const links = dom(path).querySelectorAll('a[href^="https://wa.me/"]');
    assert.equal(links.length, 2, path);
    const urls = [...links].map((link) => new URL(link.href));
    assert.deepEqual(urls.map((url) => url.searchParams.get('text')), ['#help ref=web-home', '#help ref=web-tutorial'], path);
    for (const url of urls) {
      assert.equal(url.pathname, `/${TEST_BOT}`, path);
      assert.equal(url.hash, '', path);
    }
  }
});

test('the privacy page, FAQ and description explain contact use and media retention', () => {
  const notices = {
    '/': [
      'We may save your number to share bot updates via WhatsApp Status.',
      'We may cache media from Instagram, TikTok, X, YouTube, Reddit and Threads for up to 7 days.',
    ],
    '/id/': [
      'Kami bisa menyimpan nomor kamu untuk berbagi kabar tentang bot lewat Status WhatsApp.',
      'Kami bisa menyimpan sementara media dari Instagram, TikTok, X, YouTube, Reddit, dan Threads hingga 7 hari.',
    ],
  };
  for (const [home, notice] of Object.entries(notices)) {
    const path = `${home}privacy/`;
    const document = dom(path);
    const points = [...document.querySelectorAll('article li')].map(item => item.textContent);
    assert.deepEqual(points.slice(0, 2), notice);
    const summary = notice.join(' ');
    const link = dom(home).querySelector(`.faq-list a[href="${path}"]`);
    assert.equal(link.textContent, home === '/' ? 'See Privacy.' : 'Baca Privasi.');
    assert.equal(link.closest('p').textContent.trim(), `${summary} ${link.textContent}`);
    assert.equal(document.querySelector('meta[name="description"]').content, summary);
    assert.match(page(path), home === '/' ? /24 hours/ : /24 jam/);
    assert.doesNotMatch(page(path), /400 days|400 hari|HMAC|30 MB|fxtwitter|VPN/);
  }
});

test('terms name abuse@example.org', () => {
  for (const path of ['/terms/', '/id/terms/']) {
    assert.match(page(path), /abuse@example\.org/, path);
  }
  assert.match(page('/terms/'), /\bban\b/);
  assert.match(page('/id/terms/'), /blokir/);
});

test('sitemap lists all pages with alternates', () => {
  assert.ok(report.files.includes('/robots.txt'));
  assert.ok(report.files.includes('/sitemap.xml'));
  const robots = readFileSync(join(out, 'robots.txt'), 'utf8');
  assert.match(robots, /^User-agent: \*$/m);
  assert.match(robots, /^Allow: \/$/m);
  assert.match(robots, /^Sitemap: https:\/\/site\.example\.org\/sitemap\.xml$/m);
  const sitemap = readFileSync(join(out, 'sitemap.xml'), 'utf8');
  assert.match(sitemap, /^<\?xml version="1.0" encoding="UTF-8"\?>/);
  const xml = new JSDOM(sitemap, { contentType: 'application/xml' }).window.document;
  const urls = [...xml.querySelectorAll('url')];
  const pages = Object.keys(PAGES).filter((path) => path !== '/404.html').concat(tutorialPaths);
  assert.equal(urls.length, pages.length);
  for (const path of pages) {
    const entry = urls.find((url) => url.querySelector('loc')?.textContent === SITE + path);
    assert.ok(entry, `missing ${path}`);
    checkAlternates(entry.getElementsByTagNameNS('http://www.w3.org/1999/xhtml', 'link'), path);
  }
});

test('the printer initially shows only the photo and links to both motion examples', () => {
  for (const path of INDEX) {
    const document = dom(path);
    const photo = document.querySelector('.preview img');
    assert.match(photo.src, /^\/media\/example-static\.[0-9a-f]{8}\.webp$/);
    assert.match(photo.alt, /Hello!/);
    assert.equal(document.querySelector('.sheet video'), null);
    const links = document.querySelectorAll('.media-links a');
    assert.equal(links.length, 2);
    assert.match(links[0].href, /example-animated\.[0-9a-f]{8}\.webp$/);
    assert.match(links[1].href, /example-sound\.[0-9a-f]{8}\.mp4$/);
    assert.equal(links[1].dataset.cover, '/assets/example-sound-poster.jpg');
    assert.match(links[0].dataset.alt, /Hello!/);
    assert.match(links[1].dataset.alt, /Play/);
    assert.equal(document.querySelectorAll('.sheet [src]').length, 1);
    assert.equal(document.querySelectorAll('template, .sheet [poster]').length, 0);
    assert.equal(document.querySelector('.choices').hidden, true);
    assert.ok(document.querySelector('#sound-note').textContent.trim());
  }
});

test('each home page offers one local tutorial after the steps and waits for playback', () => {
  for (const path of INDEX) {
    const document = dom(path);
    assert.equal(document.querySelectorAll('#tutorial').length, 1, path);
    assert.equal(document.querySelectorAll('video').length, 1, path);
    const video = document.querySelector('#steps + section#tutorial video');
    assert.ok(video, `${path} has no tutorial video after the steps`);
    assert.equal(video.getAttribute('aria-labelledby'), 'tutorial-title');
    assert.ok(document.querySelector('#tutorial #tutorial-title')?.textContent.trim());
    assert.ok(video.controls);
    assert.ok(video.hasAttribute('playsinline'));
    assert.equal(video.autoplay, false);
    assert.equal(video.preload, 'none');
    assert.equal(document.querySelector('link[rel="preload"][as="video"]'), null);
    assert.equal(video.width, 960);
    assert.equal(video.height, 720);
    assert.match(video.poster, /^\/media\/tutorial\.[0-9a-f]{8}\.jpg$/);
    assert.ok(report.files.includes(video.poster));
    assert.equal(video.hasAttribute('src'), false);
    const sources = video.querySelectorAll('source');
    assert.equal(sources.length, 1);
    assert.equal(sources[0].type, 'video/mp4');
    assert.match(sources[0].src, new RegExp(`^/media/tutorial-${PAGES[path].lang}\\.[0-9a-f]{8}\\.mp4$`));
    assert.ok(report.files.includes(sources[0].src));
  }
});

test('the HTML instructions show #help, the complete X link and the author without playback', () => {
  const post = 'https://example.org/post';
  for (const path of INDEX) {
    const tutorial = dom(path).querySelector('#tutorial');
    assert.ok(tutorial && !tutorial.hidden, path);
    const guide = tutorial.cloneNode(true);
    guide.querySelectorAll('video, [hidden], script').forEach((element) => element.remove());
    assert.match(guide.textContent, /#help\b/, path);
    assert.ok(guide.querySelector(`a[href="${post}"]`), path);
    assert.ok(guide.textContent.includes(post), path);
    assert.ok(guide.textContent.includes('@example'), path);
  }
});

test('printer buttons include the visible text in their accessible names', () => {
  for (const path of INDEX) {
    for (const selector of ['.lever', '.tear']) {
      const button = dom(path).querySelector(selector);
      assert.ok(button.getAttribute('aria-label').includes(button.textContent.trim()));
    }
  }
});

test('the guide explains polls, video captions and commands in both languages', () => {
  for (const path of INDEX) {
    const document = dom(path);
    const instructions = document.querySelector('.steps');
    assert.equal(instructions.querySelectorAll('li').length, 3);
    assert.match(instructions.textContent, path === '/' ? /Send your media\/link/ : /Kirim media atau link/);
    assert.deepEqual([...document.querySelectorAll('.steps code, .faq-list code')].map((el) => el.textContent),
      ['#help', '#mute', '#cut 3 8']);
    assert.match(document.querySelector('.guide').textContent, path === '/' ? /poll/ : /jajak pendapat/);
    const english = path === '/';
    // the same groups and the same order as the menu of the bot
    const groups = [...document.querySelectorAll('.commands')].map(list => [
      list.previousElementSibling.matches('h3') ? list.previousElementSibling.textContent : '',
      ...[...list.querySelectorAll('dt')].map(term => [...term.querySelectorAll('code')].map(code => code.textContent).join(' ')),
    ]);
    assert.deepEqual(groups, [
      ['', '#s #stiker'],
      [english ? 'Change a photo or video' : 'Ubah foto dan video', '#nobg', '#square #kotak', '#cut 3 8', '#mute #bisu'],
      [english ? 'Add text' : 'Tambah tulisan', '#meme', '#brat', '#bratvid'],
      [english ? 'Tools and help' : 'Alat dan bantuan', '#help', '#menu', '#toimg', '#dl #download', '#audio'],
      [english ? 'Language' : 'Bahasa', '#lang en', '#lang id', '#lang ms', '#lang es', '#lang pt'],
      ['', '#report', '#feedback'],
    ]);
    const examples = [...document.querySelectorAll('.commands dd code')].map(code => code.textContent);
    assert.deepEqual(examples, english
      ? ['#meme top text | bottom text', '#brat I need coffee', '#bratvid I need coffee', '#dl https://example.org/video', '#audio #cut 3 8', '#report The link does not work', '#feedback Please add sticker borders']
      : ['#meme teks atas | teks bawah', '#brat aku capek', '#bratvid aku capek', '#dl https://contoh.com/video', '#audio #cut 3 8', '#report link ini gabisa min https://contoh.com', '#feedback min tambahin fitur dari link Instagram.']);
    const answers = Object.fromEntries([...document.querySelectorAll('.commands > div')].map(row => [row.querySelector('dt code').textContent, row.querySelector('dd').textContent]));
    for (const [command, en, id] of [
      ['#cut 3 8', /Reply to a video.*30 seconds with sound, or 60 seconds without sound/, /Balas videonya.*30 detik dengan suara, atau 60 detik tanpa suara/],
      ['#square', /Fill the whole square/, /kotak penuh/],
      ['#nobg', /before an image link/, /sebelum link gambar/],
      ['#meme', /on top and at the bottom/, /di atas dan bawah/],
      ['#brat', /Start the caption with #brat/, /Tulis #brat di awal keterangan/],
      ['#bratvid', /animated sticker.*one word at a time.*one letter at a time/, /stiker teks bergerak.*kata demi kata.*hurufnya muncul satu per satu/],
      ['#toimg', /^Reply to a sticker to get it as a picture\. An animated sticker becomes a video\.$/, /^Balas stiker untuk ambil gambarnya\. Stiker bergerak jadi video\.$/],
      ['#dl', /^Get the file of a link\. It also works as a reply to a sticker\./, /^Unduh file dari link\. Bisa juga untuk balas stiker\./],
      ['#audio', /video.*link.*sound sticker.*first link.*each video/i, /video.*link.*stiker bersuara.*link pertama.*setiap video/i],
      ['#help', /link to the tutorial video/, /link ke video tutorial/],
    ]) assert.match(answers[command], english ? en : id, command);
    for (const [lang, text] of [['en', 'Get replies in English.'], ['id', 'Aku akan balas pakai bahasa Indonesia.'], ['ms', 'Terima balasan dalam bahasa Melayu.'], ['es', 'Recibe respuestas en español.'], ['pt', 'Receba respostas em português.']]) {
      assert.equal(document.querySelector(`.commands dd[lang="${lang}"]`).textContent, text);
      assert.equal(answers['#lang ' + lang], text);
    }
    assert.match(document.querySelector('.contact-commands').textContent, english ? /If enabled/ : /Jika fitur ini aktif/);
    const sources = document.querySelector('.sources').textContent;
    for (const site of ['TikTok', 'Instagram', 'YouTube', 'Threads', 'Reddit', 'X (Twitter)', 'Facebook', 'Pinterest', 'Tenor', 'GIPHY']) {
      assert.ok(sources.includes(site), site);
    }
    assert.match(sources, english ? /direct media link/ : /link langsung ke media/);
    const faq = document.querySelector('.faq-list').textContent;
    assert.match(faq, english ? /Sites can block public links/ : /Situs bisa memblokir link publik/);
    for (const fact of ['40 MB', 'PNG', ...(english
      ? ['white background', 'last 24 hours', 'Some files have no file link, for example:', 'All TikTok and YouTube posts', 'Reddit and Pinterest videos', 'separate picture and sound', 'videos from X and Instagram', 'Instagram or Threads stops after about 32 hours',
        'A file can have up to 40 MB.', 'For a larger file, you get only its public link.', 'Above 40 MB without a public link, you get only a notice.', 'With separate picture and sound, a link can open lower quality.']
      : ['latar putih', '24 jam terakhir', 'Sebagian file tidak punya link, misalnya:', 'Semua postingan TikTok dan YouTube', 'Video Reddit dan Pinterest', 'gambar dan suara terpisah', 'video dari X dan Instagram', 'Instagram atau Threads mati setelah sekitar 32 jam',
        'Ukuran file maksimal 40 MB.', 'Kalau lebih besar, kamu cuma dapat link publiknya.', 'Di atas 40 MB tanpa link publik, kamu cuma dapat pemberitahuan.', 'Kalau gambar dan suara terpisah, kualitas link bisa lebih rendah.'])]) {
      assert.ok(faq.includes(fact), fact);
    }
    assert.match(faq, path === '/' ? /caption/ : /keterangan/);
    assert.ok(document.getElementById('offline').dataset.unknown);
  }
});

test('pages work without script', () => {
  for (const path of Object.keys(PAGES)) {
    const document = dom(path);
    const prefix = PAGES[path].lang === 'id' ? '/id' : '';
    assert.ok(document.querySelector('h1')?.textContent.trim(), `${path} has no h1`);
    assert.equal(document.getElementById('offline')?.hidden, true, `${path} shows the banner without script`);
    assert.ok(document.querySelector(`a[href="${prefix}/privacy/"]`), `${path} has no privacy link`);
    assert.ok(document.querySelector(`a[href="${prefix}/terms/"]`), `${path} has no terms link`);
  }
  for (const path of INDEX) {
    const document = dom(path);
    const cta = document.querySelector(`a[href^="https://wa.me/${TEST_BOT}"]`);
    assert.ok(cta, `${path} has no button`);
    assert.ok(cta.classList.contains('btn-primary'), `${path} button has no primary style`);
    assert.ok(document.getElementById('count'), `${path} has no counter`);
    assert.ok(document.getElementById('users'), `${path} has no user count`);
    assert.ok(document.querySelector('.counter-users'), `${path} has no user part`);
  }
});

test('the counter line reads in each language', () => {
  const line = (path) => dom(path).querySelector('.counter').textContent.replace(/\s+/g, ' ').trim();
  assert.equal(line('/'), 'stickers made by people');
  assert.equal(line('/id/'), 'stiker dibuat oleh orang');
});

const X_URL = 'https://example.org/profile';

test('the language pill is short on phones and keeps the full name for screen readers', () => {
  for (const [path, short, full] of [['/', 'ID', 'Bahasa Indonesia'], ['/id/', 'EN', 'English']]) {
    const pill = dom(path).querySelector('header .lang-switch');
    assert.equal(pill.getAttribute('aria-label'), `${short} ${full}`, path);
    assert.equal(pill.textContent.replace(/\s+/g, ' ').trim(), `${short} ${full}`, path);
    assert.equal(pill.querySelector('.lang-short').textContent.trim(), short, path);
    assert.equal(pill.querySelector('.lang-full').textContent.trim(), full, path);
  }
});

test('each page names the bot, not Example, in the header, the footer and og:site_name', () => {
  for (const path of Object.keys(PAGES)) {
    const document = dom(path);
    assert.equal(document.querySelector('header .wordmark').textContent.trim(), 'WhatsApp Sticker Bot', path);
    assert.equal(document.querySelector('footer a').textContent.trim(), 'WhatsApp Sticker Bot', path);
    assert.equal(document.querySelector('meta[property="og:site_name"]').getAttribute('content'), 'WhatsApp Sticker Bot', path);
  }
});

test('each page links to the X account in the header and the footer', () => {
  for (const path of Object.keys(PAGES)) {
    const document = dom(path);
    const icon = document.querySelector(`header a[href="${X_URL}"]`);
    assert.ok(icon, `${path} has no X link in the header`);
    assert.ok(icon.getAttribute('aria-label'), `${path} X icon has no label`);
    assert.ok(icon.querySelector('svg[aria-hidden="true"]'), `${path} X icon has no hidden svg`);
    const text = document.querySelector(`footer a[href="${X_URL}"]`);
    assert.ok(text, `${path} has no X link in the footer`);
    assert.equal(text.textContent.trim(), 'X (Twitter)');
  }
  assert.equal(dom('/').querySelector(`header a[href="${X_URL}"]`).getAttribute('aria-label'), 'WhatsApp Sticker Bot on X');
  assert.equal(dom('/id/').querySelector(`header a[href="${X_URL}"]`).getAttribute('aria-label'), 'WhatsApp Sticker Bot di X');
});

test('json ld ties the X account to the bot website', () => {
  const graph = jsonLd(page('/'));
  assert.deepEqual(graph.find((item) => item['@type'] === 'WebSite').sameAs, [X_URL]);
  assert.equal(graph.find((item) => item['@type'] === 'Organization').sameAs, undefined);
});

test('404 is one bilingual page without alternate links', () => {
  const html = page('/404.html');
  const document = dom('/404.html');
  assert.match(html, /<html lang="en">/);
  const sections = [...document.querySelectorAll('section[lang]')];
  assert.deepEqual(
    sections.map((section) => section.getAttribute('lang')),
    ['en', 'id'],
  );
  const [en, id] = sections;
  assert.equal(en.querySelector('h1').textContent.trim(), 'Page not found');
  assert.equal(id.querySelector('h1').textContent.trim(), 'Halaman tidak ditemukan');
  assert.match(en.textContent, /This page does not exist\./);
  assert.match(id.textContent, /Halaman ini tidak ada\./);
  for (const section of sections) {
    assert.ok(section.querySelector('a[href="/"]'));
    assert.ok(section.querySelector('a[href="/id/"]'));
  }
  assert.ok(!html.includes('hreflang='));
  assert.ok(!html.includes('og:locale:alternate'));
});

test('limits appear together with the 50 sticker post cap', () => {
  assert.match(page('/'), /50 stickers per post/);
  assert.match(page('/id/'), /50 stiker per postingan/);
  for (const path of INDEX) {
    const chips = [...dom(path).querySelectorAll('.limits li')];
    assert.ok(chips.length >= 3, `${path} does not show the limits`);
    for (const chip of chips) {
      assert.ok(!chip.textContent.trim().endsWith('.'), `${path} limit chip is a sentence`);
    }
  }
});

test('landing page has a short hero, three selectable examples and seven faq rows', () => {
  for (const path of INDEX) {
    const document = dom(path);
    assert.equal(document.querySelectorAll('h1').length, 1, `${path} has more than one h1`);
    assert.equal(document.querySelectorAll('.btn-primary').length, 1, `${path} has more than one button`);
    const lead = document.querySelector('.hero-lead');
    assert.ok(lead, `${path} has no hero lead`);
    assert.ok(lead.textContent.trim().split(/\s+/).length <= 16, `${path} hero lead is too long`);
    assert.equal(document.querySelectorAll('.choices button').length, 3);
    assert.ok(document.querySelector('.choices').getAttribute('aria-label'));
    assert.equal(document.querySelectorAll('.faq-list > details').length, 7, `${path} does not show seven faq rows`);
    for (const row of document.querySelectorAll('.faq-list > details')) {
      assert.ok(row.querySelector('summary')?.textContent.trim(), `${path} faq row has no question`);
    }
    for (const answer of document.querySelectorAll('.faq-list :is(p, li)')) {
      if (answer.querySelector(`a[href="${path}privacy/"]`)) continue;
      const words = answer.textContent.trim().split(/\s+/);
      assert.ok(words.length <= 12, `${path} faq answer is too long: ${answer.textContent.trim()}`);
    }
  }
});

test('each page shares the correct title, description, image and alternative text', () => {
  const texts = { en: readTexts('en'), id: readTexts('id') };
  assert.notEqual(texts.en.ui.shareAlt, texts.id.ui.shareAlt);
  for (const [path, { lang, name }] of Object.entries(PAGES)) {
    const { head } = dom(path);
    const image = report.files.find((file) => new RegExp(`^/media/share-${lang}\\.[0-9a-f]{8}\\.jpg$`).test(file));
    assert.ok(image, path);
    const { title, description } = texts[lang].page[name];
    const expected = {
      title,
      description,
      image: SITE + image,
      'image:alt': texts[lang].ui.shareAlt,
    };
    for (const [key, value] of Object.entries(expected)) {
      assert.equal(head.querySelector(`meta[property="og:${key}"]`)?.content, value, `${path} og:${key}`);
      assert.equal(head.querySelector(`meta[name="twitter:${key}"]`)?.content, value, `${path} twitter:${key}`);
    }
    assert.equal(head.querySelector('meta[property="og:url"]')?.content, SITE + path, path);
    assert.equal(head.querySelector('meta[property="og:image:type"]')?.content, 'image/jpeg', path);
    assert.equal(head.querySelector('meta[property="og:image:width"]')?.content, '1200', path);
    assert.equal(head.querySelector('meta[property="og:image:height"]')?.content, '630', path);
    assert.equal(head.querySelector('meta[name="twitter:card"]')?.content, 'summary_large_image', path);
  }
});

test('each page uses the current stylesheet and status script', () => {
  const versioned = (name) => {
    const bytes = readFileSync(join(out, 'assets', name));
    return `/assets/${name}?v=${createHash('sha256').update(bytes).digest('hex').slice(0, 12)}`;
  };
  for (const path of Object.keys(PAGES)) {
    const document = dom(path);
    const styles = document.querySelectorAll('link[rel="stylesheet"]');
    const scripts = document.querySelectorAll('script:not([type="application/ld+json"])');
    assert.deepEqual([...styles].map((item) => item.getAttribute('href')), [versioned('site.css')], path);
    assert.deepEqual([...scripts].map((item) => item.getAttribute('src')), [versioned('status.js')], path);
  }
});

test('english and indonesian texts have the same keys', () => {
  const flatten = (value, prefix = '') =>
    Object.entries(value).flatMap(([key, item]) =>
      typeof item === 'string' ? [`${prefix}${key}`] : flatten(item, `${prefix}${key}.`),
    );
  const en = flatten(readTexts('en')).sort();
  const id = flatten(readTexts('id')).sort();
  assert.deepEqual(id, en);
  for (const branch of [readTexts('en'), readTexts('id')]) {
    const walk = (value) => {
      if (typeof value === 'string') {
        assert.ok(!/[<>&]/.test(value), `text holds raw markup: ${value}`);
        assert.ok(value.trim().length > 0, 'text is empty');
        return;
      }
      Object.values(value).forEach(walk);
    };
    walk(branch);
  }
});

const lessonRows = [
  ['#s', 'Audio', '#mute', '#cut', '#square'],
  ['#nobg', '#brat', '#bratvid', '#meme'],
  ['#dl', '#audio', '#lang', '#help', '#menu'],
  ['#report', '#feedback'],
];
const labels = lessonRows.flat();
const tutorialPaths = INDEX.flatMap(home => labels.map(label => {
  const key = label === '#audio' ? 'extract-audio' : label.replace('#', '').toLowerCase();
  return home + 'tutorial/' + (key === 's' ? '' : key + '/');
}));

test('each footer and both home pages link to the WhatsApp channel', () => {
  const url = 'https://whatsapp.com/channel/0029Vb9Rr0cBKfhybLyxRy2i';
  for (const path of [...Object.keys(PAGES), ...tutorialPaths]) {
    const indonesian = path.startsWith('/id/');
    const label = indonesian ? 'Saluran WhatsApp' : 'WhatsApp channel';
    const document = dom(path);
    for (const section of INDEX.includes(path) ? ['.hero-copy', 'footer'] : ['footer']) {
      const links = document.querySelectorAll(`${section} a[href="${url}"]`);
      assert.equal(links.length, 1, `${path} ${section}`);
      if (section === 'footer') {
        assert.equal(links[0].textContent.trim(), label, path);
      } else {
        const chat = document.querySelector('.hero-copy .btn-primary');
        assert.equal(chat.nextElementSibling, links[0], path);
        assert.equal(links[0].textContent.trim(), indonesian ? 'Ikuti saluran' : 'Join channel', path);
        assert.equal(links[0].target, '_blank', path);
        assert.equal(links[0].parentElement.nextElementSibling, document.querySelector('.totals'), path);
      }
      assert.ok(links[0].relList.contains('noreferrer'), path);
    }
  }
});

test('each lesson has a direct link and a localized poster without a video request', () => {
  for (const home of INDEX) {
    const paths = tutorialPaths.filter(path => path.startsWith(home + 'tutorial/'));
    assert.equal(dom(home).querySelector('#tutorial > .all-lessons').href, paths[0]);
    for (const [i, path] of paths.entries()) {
      const document = dom(path);
      const links = [...document.querySelectorAll('.command-list a')];
      assert.deepEqual(links.map(link => link.href), paths);
      const rows = [...document.querySelectorAll('.command-list section div')];
      const expected = lessonRows.map(row => row.map(label => label === 'Audio' ? (home === '/' ? '+ Sound' : '+ Suara') : label));
      assert.deepEqual(rows.map(row => [...row.querySelectorAll('a b')].map(b => b.textContent)), expected);
      assert.deepEqual(links.filter(link => link.hasAttribute('aria-current')), [links[i]]);
      assert.equal(links[i].getAttribute('aria-current'), 'page');
      assert.equal(document.querySelector('.poster-name').textContent, labels[i]);
      assert.ok(document.querySelector('.lesson-example').textContent.includes('#'));
      assert.ok(document.title.includes(document.querySelector('#lesson-title').textContent));
      assert.equal(document.querySelector('link[rel=canonical]').href, SITE + path);
      checkAlternates(document.querySelectorAll('link[hreflang]'), path);
      assert.equal(document.querySelector('.lang-switch').href, home === '/' ? '/id' + path : path.slice(3));
      assert.equal(document.documentElement.lang, PAGES[home].lang);
      assert.equal(document.querySelector('video,source'), null);
      assert.ok(!page(path).includes(TEST_BOT) && !page(path).includes('wa.me/'));
      assert.ok(report.firstViewBytes[path] < 300000);
    }
  }
  for (const [path, {lang}] of Object.entries(PAGES)) {
    assert.equal(dom(path).querySelector('.tutorial-link').href, lang === 'id' ? '/id/tutorial/' : '/tutorial/');
  }
});

test('the #dl lesson gives the link example and the #download alias', () => {
  for (const home of INDEX) {
    const lesson = dom(home + 'tutorial/dl/').querySelector('.lesson');
    assert.equal(lesson.querySelector('#lesson-title').textContent, home === '/' ? 'Download a file' : 'Unduh file');
    assert.equal(lesson.querySelector('.lesson-example').textContent, home === '/'
      ? 'Type #dl before a public link and send the message.'
      : 'Ketik #dl sebelum link publik, lalu kirim pesan.');
    assert.equal(lesson.querySelector('.alias').textContent, home === '/' ? 'Or #download' : 'Atau #download');
    assert.ok(!report.files.includes(home + 'tutorial/download/index.html'));
  }
});

test('the #audio lesson uses a separate page and a placeholder for the video', () => {
  for (const home of INDEX) {
    const document = dom(home + 'tutorial/extract-audio/');
    const lesson = document.querySelector('.lesson');
    assert.equal(lesson.querySelector('.poster-name').textContent, '#audio');
    assert.equal(lesson.querySelector('.lesson-notice').textContent, home === '/' ? 'Video coming soon' : 'Video segera hadir');
    assert.match(lesson.querySelector('.lesson-example').textContent, /#audio #cut 3 8/);
    assert.equal(lesson.querySelector('video'), null);
    assert.equal(document.querySelector('a[aria-current] b').textContent, '#audio');
    assert.equal(document.querySelector('.command-list a[href="' + home + 'tutorial/audio/"] b').textContent, home === '/' ? '+ Sound' : '+ Suara');
  }
});

test('the Audio lesson explains both replies without a new command', () => {
  for (const home of INDEX) {
    const document = dom(home + 'tutorial/audio/');
    const english = home === '/';
    const title = english ? 'Add your own sound' : 'Tambahkan suara sendiri';
    assert.equal(document.title, title + ' (Audio) | Tutorial');
    assert.equal(document.querySelector('#lesson-title').textContent, title);
    assert.equal(document.querySelector('.site-header').dataset.offline, document.querySelector('#offline').textContent);
    assert.equal(document.querySelector('.alias'), null);
    assert.doesNotMatch(document.querySelector('.lesson').textContent, /#audio|#sound/i);
    const example = document.querySelector('.lesson-example');
    assert.match(example.textContent, english ? /voice note or audio file/ : /pesan suara atau file audio/);
    assert.match(example.textContent, english ? /first 30 seconds\.\nYou can also reply with a link/ : /30 detik pertama\.\nKamu juga bisa membalas dengan tautan/);
    assert.match(example.textContent, english ? /choose one\./ : /pilih satu\./);
    assert.deepEqual([...example.querySelectorAll('strong')].map(node => node.textContent), ['#s', '#s']);
  }
});

test('both languages use the same local recording and poster with versioned URLs', async () => {
  const mediaDir = mkdtempSync(join(root, 'lessons-'));
  const outDir = join(root, 'recorded');
  const options = { srcDir: join(WEB, 'src'), textsDir: join(WEB, 'texts'), mediaDir, outDir, botNumber: TEST_BOT };
  copyFileSync(join(WEB, 'media', 'tutorial-en.mp4'), join(mediaDir, 'lesson-audio.mp4'));
  await assert.rejects(build(options), /Missing poster for Audio/);
  copyFileSync(join(WEB, 'media', 'tutorial.jpg'), join(mediaDir, 'lesson-audio.jpg'));
  copyFileSync(join(WEB, 'media', 'tutorial-en.mp4'), join(mediaDir, 'lesson-cut.mp4'));
  await assert.rejects(build(options), /Missing poster for #cut/);
  copyFileSync(join(WEB, 'media', 'tutorial.jpg'), join(mediaDir, 'lesson-cut.jpg'));
  copyFileSync(join(WEB, 'media', 'tutorial-en.mp4'), join(mediaDir, 'lesson-dl.mp4'));
  copyFileSync(join(WEB, 'media', 'tutorial.jpg'), join(mediaDir, 'lesson-dl.jpg'));
  const built = await build(options);
  for (const key of ['cut', 'audio', 'dl']) {
    const paths = [];
    for (const home of INDEX) {
      const path = home + 'tutorial/' + key + '/';
      const html = readFileSync(join(outDir, path, 'index.html'), 'utf8');
      const video = new JSDOM(html).window.document.querySelector('video');
      assert.ok(video.controls && video.playsInline && !video.autoplay);
      assert.equal(video.preload, 'none');
      assert.match(video.src, new RegExp(`^/media/lesson-${key}[.][a-f0-9]{8}[.]mp4$`));
      assert.match(video.poster, new RegExp(`^/media/lesson-${key}[.][a-f0-9]{8}[.]jpg$`));
      assert.ok(built.files.includes(video.src) && built.files.includes(video.poster));
      assert.ok(built.firstViewBytes[path] < 300000);
      paths.push([video.src, video.poster]);
    }
    assert.deepEqual(paths[0], paths[1]);
  }
});

test('the #cut tutorial gives the limits with and without sound', () => {
  const example = path => dom(path).querySelector('.lesson-example').textContent;
  assert.match(example('/tutorial/cut/'), /30 seconds with sound, or 60 seconds without sound/);
  assert.match(example('/id/tutorial/cut/'), /30 detik dengan suara, atau 60 detik tanpa suara/);
});
