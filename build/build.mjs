import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { existsSync } from 'node:fs';
import {
  copyFile,
  mkdir,
  readFile,
  readdir,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const WEB_ROOT = resolve(HERE, '..');
const SITE = new URL(process.env.SITE_URL || 'https://site.example.org').origin;
const site = {
  siteUrl: SITE,
  channelUrl: process.env.CHANNEL_URL || 'https://whatsapp.com/channel/0029Vb9Rr0cBKfhybLyxRy2i',
  profileUrl: process.env.PROFILE_URL || 'https://example.org/profile',
  postUrl: process.env.POST_URL || 'https://example.org/post',
  postAuthor: process.env.POST_AUTHOR || '@example',
  contact: process.env.CONTACT_EMAIL || 'abuse@example.org',
  organization: process.env.SITE_ORGANIZATION || 'Example',
  organizationUrl: process.env.ORGANIZATION_URL || 'https://example.org',
};
for (const value of Object.values(site)) {
  if (/["'<>&\\\x00-\x1f]/.test(value)) throw new Error('Invalid site value');
}
const LOCALES = { en: 'en_US', id: 'id_ID' };
const PLACEHOLDER = /\{\{([^{}]+)\}\}/g;
const CONTENT_SENTINEL = '\u0000stickerweb-content\u0000';
const FIRST_VIEW_LIMIT = 300000;
const rows = [['s', 'audio', 'mute', 'cut', 'square'], ['nobg', 'brat', 'bratvid', 'meme'], ['dl', 'extract-audio', 'lang', 'help', 'menu'], ['report', 'feedback']];
const lessons = new Map(rows.flat().map(key => [key === 's' ? 'tutorial' : 'tutorial/' + key, key]));
const MEDIA_NAMES = new Set([
  ...rows.flat().flatMap(key => [`lesson-${key}.mp4`, `lesson-${key}.jpg`]),
  'example-static.webp',
  'example-animated.webp',
  'example-sound.mp4',
  'share-en.jpg',
  'share-id.jpg',
  'tutorial-en.mp4',
  'tutorial-id.mp4',
  'tutorial.jpg',
]);

function hashedName(name, data) {
  const dot = name.lastIndexOf('.');
  const base = dot > 0 ? name.slice(0, dot) : name;
  const ext = dot > 0 ? name.slice(dot) : '';
  return `${base}.${createHash('sha256').update(data).digest('hex').slice(0, 8)}${ext}`;
}

function checkMediaType(name, data) {
  const dot = name.lastIndexOf('.');
  const ext = dot > 0 ? name.slice(dot).toLowerCase() : '';
  if (ext === '.webp') {
    if (
      data.length < 12 ||
      data.toString('ascii', 0, 4) !== 'RIFF' ||
      data.toString('ascii', 8, 12) !== 'WEBP'
    ) {
      throw new Error(`${name}: content is not a WebP file`);
    }
    return;
  }
  if (ext === '.jpg' || ext === '.jpeg') {
    if (data.length < 2 || data[0] !== 0xff || data[1] !== 0xd8) {
      throw new Error(`${name}: content is not a JPEG file`);
    }
    return;
  }
  if (ext === '.mp4') {
    if (data.length < 8 || data.toString('ascii', 4, 8) !== 'ftyp') {
      throw new Error(`${name}: content is not an MP4 file`);
    }
    return;
  }
  throw new Error(`${name}: unsupported media file type`);
}

async function listFiles(dir) {
  const entries = await readdir(dir, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) files.push(...(await listFiles(path)));
    else if (entry.isFile()) files.push(path);
  }
  return files;
}

function lookupText(texts, key) {
  let value = texts;
  for (const part of key.split('.')) {
    if (value === null || typeof value !== 'object' || !Object.hasOwn(value, part)) return undefined;
    value = value[part];
  }
  return typeof value === 'string' ? value : undefined;
}

function escapeHtml(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function fill(template, language, texts, vars, where, languageTexts = {}) {
  return template.replace(PLACEHOLDER, (whole, key) => {
    const localized = /^text@([a-z]{2}):(.+)$/.exec(key);
    if (localized) {
      const [, lookupLanguage, textKey] = localized;
      const source = lookupLanguage === language ? texts : languageTexts[lookupLanguage];
      const value = source ? lookupText(source, textKey) : undefined;
      if (value === undefined) {
        throw new Error(`${where}: missing text key "${textKey}" for language "${lookupLanguage}"`);
      }
      return escapeHtml(value);
    }
    if (key.startsWith('text:') || key.startsWith('instruction:')) {
      const textKey = key.slice(key.indexOf(':') + 1);
      const value = lookupText(texts, textKey);
      if (value === undefined) {
        throw new Error(`${where}: missing text key "${textKey}" for language "${language}"`);
      }
      const escaped = escapeHtml(value);
      return key.startsWith('instruction:') ? escaped.replace(/#(?:help|mute|cut 3 8)\b/g, '<code>$&</code>') : escaped;
    }
    if (!Object.hasOwn(vars, key)) throw new Error(`${where}: unknown placeholder "${key}"`);
    return String(vars[key]);
  });
}

function lessonLabel(key) {
  if (key === 'extract-audio') return '#audio';
  return key === 'audio' ? 'Audio' : '#' + key;
}

function lessonVars(key, lang, copy, mediaNames) {
  const entry = copy[key];
  const video = mediaNames.get(`lesson-${key}.mp4`);
  const poster = mediaNames.get(`lesson-${key}.jpg`);
  if (video && !poster) throw new Error(`Missing poster for ${lessonLabel(key)}`);
  if (poster && !video) throw new Error(`Missing video for ${lessonLabel(key)}`);
  const links = rows.map(row => row.map(command => {
    const current = key === command ? ' aria-current="page"' : '';
    const href = pagePath(command === 's' ? 'tutorial' : 'tutorial/' + command, lang);
    const icon = current ? 'M3 12l6 6 12-12' : 'M9 5l7 7-7 7';
    return `<a href="${href}"${current}><b>${escapeHtml(copy[command].label ?? lessonLabel(command))}</b> <span>${escapeHtml(copy[command].title)}</span>
      <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="3"><path d="${icon}"/></svg></a>`;
  }).join(''));
  return {
    label: lessonLabel(key),
    length: lessonLabel(key).replace('#', '').length,
    task: escapeHtml(entry.title),
    example: escapeHtml(entry.example).replace(/#[a-z]+(?: 3 8)?/g, '<strong>$&</strong>'),
    alias: entry.alias ? `<p class="alias">${escapeHtml(copy.alternative)} ${escapeHtml(entry.alias)}</p>` : '',
    player: video ? `<video controls playsinline preload="none" aria-labelledby="lesson-title" poster="/media/${poster}" src="/media/${video}"></video>` : '',
    notice: escapeHtml(video ? copy.failed : copy.soon),
    row1: links[0], row2: links[1], row3: links[2], row4: links[3],
  };
}

function pagePath(name, lang) {
  if (name === '404') return '/404.html';
  const base = name === 'index' ? '/' : `/${name}/`;
  return lang === 'id' ? `/id${base}` : base;
}

function fileForPath(path) {
  return path.endsWith('/') ? `${path}index.html` : path;
}

export function outputFile(outDir, sitePath) {
  const root = resolve(outDir);
  const path = fileForPath(sitePath);
  const target = resolve(root, ...path.split('/').filter(Boolean));
  if (target !== root && !target.startsWith(root + sep)) {
    throw new Error(`refusing to write outside the output folder: ${sitePath}`);
  }
  return target;
}

async function loadTexts(textsDir) {
  if (!existsSync(textsDir)) return {};
  const texts = {};
  for (const name of await readdir(textsDir)) {
    if (!name.endsWith('.json')) continue;
    const language = name.slice(0, -'.json'.length);
    texts[language] = JSON.parse(await readFile(join(textsDir, name), 'utf8'));
  }
  return texts;
}

function run(command, args, label) {
  return new Promise((resolveRun, rejectRun) => {
    const child = spawn(command, args, { stdio: ['ignore', 'ignore', 'pipe'] });
    let stderr = '';
    child.stderr.on('data', (chunk) => {
      stderr += chunk;
    });
    child.on('error', rejectRun);
    child.on('close', (code) => {
      if (code === 0) {
        if (stderr.trim()) process.stderr.write(stderr);
        resolveRun();
      } else {
        rejectRun(new Error(`${label} exited with code ${code}: ${stderr.trim()}`));
      }
    });
  });
}

async function buildCss(srcDir, outFile) {
  const input = join(srcDir, 'base.css');
  if (!existsSync(input)) throw new Error(`missing Tailwind input ${input}`);
  const require = createRequire(import.meta.url);
  const cli = require.resolve('tailwindcss/lib/cli.js');
  const config = join(WEB_ROOT, 'tailwind.config.js');
  const content = join(srcDir, 'templates', '**', '*.html');
  await mkdir(dirname(outFile), { recursive: true });
  await run(
    process.execPath,
    [cli, '-c', config, '-i', input, '-o', outFile, '--minify', '--content', content],
    'tailwind',
  );
}

async function copyTree(from, to) {
  await mkdir(to, { recursive: true });
  for (const entry of await readdir(from, { withFileTypes: true })) {
    const source = join(from, entry.name);
    const target = join(to, entry.name);
    if (entry.isDirectory()) await copyTree(source, target);
    else if (entry.isFile()) await copyFile(source, target);
  }
}

function sitemapEntries(pages) {
  const entries = [];
  for (const name of [...pages.keys()].sort()) {
    if (name === '404') continue;
    for (const lang of ['en', 'id']) {
      if (!pages.get(name).has(lang)) continue;
      const loc = SITE + pagePath(name, lang);
      entries.push(
        '  <url>\n' +
          `    <loc>${loc}</loc>\n` +
          `    <xhtml:link rel="alternate" hreflang="en" href="${SITE + pagePath(name, 'en')}"/>\n` +
          `    <xhtml:link rel="alternate" hreflang="id" href="${SITE + pagePath(name, 'id')}"/>\n` +
          `    <xhtml:link rel="alternate" hreflang="x-default" href="${SITE + pagePath(name, 'en')}"/>\n` +
          '  </url>\n',
      );
    }
  }
  return entries.join('');
}

async function firstViewBytes(outDir, pageFile, assetFiles) {
  const html = await readFile(pageFile, 'utf8');
  let total = (await stat(pageFile)).size;
  const counted = new Set();
  const add = async (src) => {
    if (!src || !src.startsWith('/')) return;
    const path = join(outDir, ...src.split('?')[0].split('/').filter(Boolean));
    if (!existsSync(path) || counted.has(path)) return;
    counted.add(path);
    total += (await stat(path)).size;
  };
  for (const asset of assetFiles) {
    if (counted.has(asset)) continue;
    counted.add(asset);
    total += (await stat(asset)).size;
  }
  const imgTag = /<img\b[^>]*>/gi;
  for (const tag of html.match(imgTag) ?? []) {
    if (/loading\s*=\s*["']lazy["']/i.test(tag)) continue;
    await add(/\bsrc\s*=\s*["']([^"']+)["']/i.exec(tag)?.[1]);
  }
  const videoTag = /<video\b[^>]*>[\s\S]*?<\/video>/gi;
  for (const block of html.match(videoTag) ?? []) {
    const open = block.match(/^<video\b[^>]*>/i)?.[0] ?? '';
    await add(/\bposter\s*=\s*["']([^"']+)["']/i.exec(open)?.[1]);
    if (/preload\s*=\s*["']none["']/i.test(open)) continue;
    for (const tag of block.match(/<source\b[^>]*>/gi) ?? []) {
      await add(/\bsrc\s*=\s*["']([^"']+)["']/i.exec(tag)?.[1]);
    }
  }
  return total;
}

export async function build({ srcDir, textsDir, mediaDir, botNumber, outDir }) {
  if (!/^[0-9]+$/.test(botNumber ?? '')) {
    throw new Error('bot number must hold only digits');
  }
  srcDir = resolve(srcDir);
  outDir = resolve(outDir);
  const templatesDir = join(srcDir, 'templates');
  const layoutPath = join(templatesDir, 'layout.html');
  if (!existsSync(layoutPath)) throw new Error(`missing layout ${layoutPath}`);
  const layout = await readFile(layoutPath, 'utf8');
  const texts = await loadTexts(textsDir);
  const languages = Object.keys(texts).sort();
  const files = [];
  const pages = new Map();
  const mediaNames = new Map();
  if (existsSync(mediaDir)) {
    for (const entry of await readdir(mediaDir, { withFileTypes: true })) {
      if (!entry.isFile()) continue;
      if (!MEDIA_NAMES.has(entry.name)) {
        throw new Error(`${entry.name}: unknown media file name`);
      }
      const data = await readFile(join(mediaDir, entry.name));
      checkMediaType(entry.name, data);
      mediaNames.set(entry.name, hashedName(entry.name, data));
    }
  }

  async function writeOut(sitePath, content) {
    const path = fileForPath(sitePath);
    const target = outputFile(outDir, sitePath);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, content);
    files.push(path);
  }

  const assetsDir = join(srcDir, '..', 'assets');
  const cssFile = join(outDir, 'assets', 'site.css');
  await buildCss(srcDir, cssFile);
  files.push('/assets/site.css');
  const assetVersion = async (file) => createHash('sha256').update(await readFile(file)).digest('hex').slice(0, 12);
  const cssVersion = await assetVersion(cssFile);
  const statusVersion = await assetVersion(join(assetsDir, 'status.js'));

  const names = (await readdir(templatesDir))
    .filter((name) => name.endsWith('.html') && name !== 'layout.html')
    .map((name) => name.slice(0, -'.html'.length))
    .sort();

  const machinePath = join(srcDir, 'machine.svg');
  const machine = existsSync(machinePath) ? await readFile(machinePath, 'utf8') : '';
  for (const name of names.flatMap(name => name === 'tutorial' ? [...lessons.keys()] : name)) {
    const key = lessons.get(name);
    const templateName = `${key ? 'tutorial' : name}.html`;
    const body = await readFile(join(templatesDir, templateName), 'utf8');
    const pageLanguages = name === '404' ? languages.slice(0, 1) : languages;
    if (pageLanguages.length === 0) {
      throw new Error(`${templateName}: no texts found in ${textsDir}`);
    }
    if (!pages.has(name)) pages.set(name, new Set());
    for (const lang of pageLanguages) {
      const path = pagePath(name, lang);
      const otherLang = lang === 'id' ? 'en' : 'id';
      const lesson = key && texts[lang].lessons[key];
      const title = lesson ? `${lesson.title} (${lessonLabel(key)}) | Tutorial` : lookupText(texts[lang] ?? {}, `page.${name}.title`);
      const description = lesson ? lesson.example : lookupText(texts[lang] ?? {}, `page.${name}.description`);
      if (title === undefined) throw new Error(`${templateName}: missing page.${name}.title for language "${lang}"`);
      if (description === undefined) {
        throw new Error(`${templateName}: missing page.${name}.description for language "${lang}"`);
      }
      const vars = {
        ...site,
        machine,
        bodyClass: key ? ' class="lessons"' : '',
        tutorialUrl: pagePath('tutorial', lang),
        tutorialLink: key
          ? `<h1><a class="tutorial-link" aria-current="page" href="${path}">Tutorial</a></h1>`
          : `<a class="tutorial-link" href="${pagePath('tutorial', lang)}">Tutorial</a>`,
        ...(key && lessonVars(key, lang, texts[lang].lessons, mediaNames)),
        botNumber,
        cssVersion,
        statusVersion,
        lang,
        title: escapeHtml(title),
        description: escapeHtml(description),
        robotsMeta: name === '404' ? '<meta name="robots" content="noindex">' : '',
        canonical: SITE + path,
        urlEn: SITE + pagePath(name, 'en'),
        urlId: SITE + pagePath(name, 'id'),
        shareImage: `${SITE}/media/share-${lang}.jpg`,
        ogLocale: LOCALES[lang] ?? lang,
        ogLocaleAlt: LOCALES[otherLang] ?? otherLang,
        homeUrl: lang === 'id' ? '/id/' : '/',
        privacyUrl: pagePath('privacy', lang),
        termsUrl: pagePath('terms', lang),
        otherUrl: name === '404' ? '/id/' : pagePath(name, otherLang),
      };
      const renderedBody = fill(body, lang, texts[lang] ?? {}, vars, templateName, texts);
      const shell = layout.replace('{{content}}', CONTENT_SENTINEL);
      let html = fill(shell, lang, texts[lang] ?? {}, vars, 'layout.html', texts).replaceAll(
        CONTENT_SENTINEL,
        renderedBody,
      );
      if (name === '404') {
        html = html
          .replace(/^[ \t]*<link rel="alternate" hreflang="[^"]+"[^>]*>\n/gm, '')
          .replace(/^[ \t]*<meta property="og:locale:alternate"[^>]*>\n/gm, '');
      }
      for (const [mediaName, hashed] of mediaNames) {
        html = html.replaceAll(`/media/${mediaName}`, `/media/${hashed}`);
      }
      await writeOut(path, html);
      pages.get(name).add(lang);
    }
  }

  if (existsSync(assetsDir)) {
    const assetsOut = join(outDir, 'assets');
    await copyTree(assetsDir, assetsOut);
    for (const file of await listFiles(assetsOut)) {
      files.push(`/assets/${file.slice(assetsOut.length + 1)}`);
    }
  }

  if (existsSync(mediaDir)) {
    for (const [name, hashed] of mediaNames) {
      const target = join(outDir, 'media', hashed);
      await mkdir(dirname(target), { recursive: true });
      await copyFile(join(mediaDir, name), target);
      files.push(`/media/${hashed}`);
    }
  }

  if (existsSync(join(srcDir, 'robots.txt'))) {
    const robots = await readFile(join(srcDir, 'robots.txt'), 'utf8');
    await writeOut('/robots.txt', robots.replaceAll('{{siteUrl}}', SITE));
  }

  if (existsSync(join(srcDir, 'sitemap.xml.tmpl'))) {
    const template = await readFile(join(srcDir, 'sitemap.xml.tmpl'), 'utf8');
    const xml = fill(template, 'en', texts.en ?? {}, { sitemapEntries: sitemapEntries(pages) }, 'sitemap.xml.tmpl');
    await writeOut('/sitemap.xml', xml);
  }

  const cssText = await readFile(cssFile, 'utf8');
  const firstViewAssets = new Set([cssFile, join(outDir, 'assets', 'status.js')]);
  for (const match of cssText.matchAll(/url\(\s*['"]?([^'")]+)['"]?\s*\)/g)) {
    if (!match[1].startsWith('/')) continue;
    const path = join(outDir, ...match[1].split('?')[0].split('/').filter(Boolean));
    firstViewAssets.add(path);
  }
  const assetFiles = [...firstViewAssets].filter((path) => existsSync(path));
  const firstViews = {};
  for (const [name, langs] of pages) {
    if (name !== 'index' && !lessons.has(name)) continue;
    for (const lang of langs) {
      const path = pagePath(name, lang);
      firstViews[path] = await firstViewBytes(outDir, outputFile(outDir, path), assetFiles);
    }
  }

  return { files: [...new Set(files)].sort(), firstViewBytes: firstViews };
}

async function main() {
  const botNumber = process.env.BOT_NUMBER;
  if (!botNumber) {
    console.error('BOT_NUMBER is not set');
    process.exit(2);
  }
  const outDir = join(WEB_ROOT, '.build-out');
  await rm(outDir, { recursive: true, force: true });
  const report = await build({
    srcDir: join(WEB_ROOT, 'src'),
    textsDir: join(WEB_ROOT, 'texts'),
    mediaDir: join(WEB_ROOT, 'media'),
    botNumber,
    outDir,
  });
  for (const [path, bytes] of Object.entries(report.firstViewBytes)) {
    if (bytes > FIRST_VIEW_LIMIT) {
      console.error(`warning: first view of ${path} is ${bytes} bytes, above 300 KB`);
    }
  }
  console.log(`web build wrote ${report.files.length} files to ${outDir}`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
}
