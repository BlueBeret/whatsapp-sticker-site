(() => {
  'use strict';

  const count = document.getElementById('count');
  const users = document.getElementById('users');
  const offline = document.getElementById('offline');
  const outageText = offline?.textContent;
  const soundNote = document.getElementById('sound-note');
  const locale = document.documentElement.lang === 'id' ? 'id-ID' : 'en-US';
  const numbers = new Intl.NumberFormat(locale);
  let sample;
  let expiry;
  let busy = false;

  function total(element, selector, value, minimum) {
    if (!element) return;
    const valid = Number.isSafeInteger(value) && value >= minimum;
    element.textContent = valid ? numbers.format(value) : '';
    const part = element.closest(selector);
    if (part) part.hidden = !valid;
  }

  function render() {
    clearTimeout(expiry);
    const updated = typeof sample?.updated === 'string' ? Date.parse(sample.updated) : NaN;
    const remaining = updated + 45_000 - Date.now();
    const fresh = remaining > 0 && remaining <= 45_000;
    if (fresh) expiry = setTimeout(render, remaining);
    if (offline) {
      const known = fresh && typeof sample.online === 'boolean';
      offline.hidden = known && sample.online;
      offline.textContent = known ? outageText : offline.dataset.unknown;
    }
    if (soundNote) soundNote.hidden = fresh && sample.soundMode === 'native';
    total(count, '.counter', sample?.stickersTotal, 0);
    total(users, '.counter-users', sample?.usersTotal, 1);
  }

  async function refresh() {
    if (busy) return;
    busy = true;
    try {
      const response = await fetch('/stats.json', { cache: 'no-store', signal: AbortSignal.timeout(10_000) });
      if (response.ok) sample = await response.json();
    } catch {
      // the last successful response keeps its original expiry time
    } finally {
      busy = false;
      render();
    }
  }

  refresh();
  setInterval(refresh, 15_000);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) {
      render();
      refresh();
    }
  });
})();

(() => {
  const attempts = new WeakMap();
  function retryAsset(asset) {
    if (!(asset instanceof HTMLImageElement || asset instanceof HTMLLinkElement)) return;
    if (asset instanceof HTMLLinkElement && asset.rel !== 'stylesheet') return;
    const url = asset.src || asset.href;
    if (!url || new URL(url).origin !== location.origin) return;
    const delay = attempts.get(asset) || 500;
    attempts.set(asset, Math.min(8000, delay * 2));
    setTimeout(() => {
      if (!asset.isConnected || (asset.src || asset.href) !== url) return;
      if (asset instanceof HTMLImageElement) {
        if (!asset.naturalWidth) asset.src = url;
      } else if (!asset.sheet?.cssRules.length) {
        const replacement = asset.cloneNode();
        attempts.set(replacement, attempts.get(asset));
        asset.replaceWith(replacement);
      }
    }, delay);
  }

  document.addEventListener('error', (event) => retryAsset(event.target), true);
  for (const image of document.images) {
    if (image.complete && !image.naturalWidth) retryAsset(image);
  }
  for (const link of document.querySelectorAll('link[rel="stylesheet"]')) {
    if (new URL(link.href).origin === location.origin && !link.sheet?.cssRules.length) retryAsset(link);
  }

  let generation = 0;
  const playback = new WeakMap();
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  function trackVideo(video, selected) {
    const state = { playing: !video.paused, retry: false, loading: false, interrupted: false, delay: 500 };
    playback.set(video, state);
    const retry = () => {
      if (state.retry) state.interrupted = true;
      else resumeVideo(video, selected);
    };
    video.addEventListener('error', retry, true);
    video.addEventListener('play', () => { state.playing = true; });
    video.addEventListener('pause', () => {
      if (!state.loading && !video.error) state.playing = false;
    });
    video.addEventListener('playing', () => { state.delay = 500; });
    video.addEventListener('waiting', () => {
      const position = video.currentTime;
      setTimeout(() => {
        if (!video.paused && video.currentTime === position && video.readyState < 3) retry();
      }, 4000);
    });
  }

  async function resumeVideo(video, selected) {
    const state = playback.get(video);
    if (state.retry) return;
    const current = () => video.isConnected && (selected === undefined || selected === generation);
    const { currentTime } = video;
    let muted;
    state.retry = true;
    try {
      while (current()) {
        await wait(state.delay);
        if (!current()) return;
        muted ??= video.muted;
        state.delay = Math.min(8000, state.delay * 2);
        state.loading = true;
        state.interrupted = false;
        const loaded = await new Promise((resolve) => {
          function finish(event) {
            clearTimeout(timer);
            video.removeEventListener('loadedmetadata', finish);
            video.removeEventListener('error', finish, true);
            resolve(event?.type === 'loadedmetadata');
          }
          const timer = setTimeout(finish, 10_000);
          video.addEventListener('loadedmetadata', finish);
          video.addEventListener('error', finish, true);
          video.preload = 'metadata';
          video.load();
        });
        state.loading = false;
        if (!loaded || state.interrupted) continue;
        if (!current()) return;
        video.muted = muted;
        video.currentTime = currentTime;
        if (state.playing) {
          try {
            await video.play();
          } catch (error) {
            if (error.name === 'NotAllowedError' || !state.playing) return;
            continue;
          }
        }
        if (!state.interrupted) return;
      }
    } finally {
      state.retry = false;
    }
  }

  const lesson = document.querySelector('.lesson-poster video');
  lesson?.addEventListener('error', () => lesson.remove());

  const tutorial = document.querySelector('#tutorial video');
  if (tutorial) trackVideo(tutorial);

  const choices = document.querySelector('.choices');
  if (!choices) return;

  const preview = document.querySelector('.preview');
  const photo = preview.querySelector('img');
  const error = document.getElementById('media-error');
  const buttons = choices.querySelectorAll('button');

  const printButtons = document.querySelectorAll('.lever, .tear');
  function ready(loaded) {
    for (const button of printButtons) button.disabled = !loaded;
    if (loaded) error.hidden = true;
  }

  function failed() {
    ready(false);
    error.hidden = false;
  }

  preview.addEventListener('error', failed, true);
  preview.addEventListener('load', () => ready(true), true);
  preview.addEventListener('loadeddata', () => ready(true), true);
  ready(photo.complete);
  if (photo.complete && !photo.naturalWidth) failed();

  function animatedImage(link) {
    const image = new Image();
    image.draggable = false;
    image.alt = link.dataset.alt;
    image.src = link.getAttribute('href');
    return image;
  }

  async function* decodedFrames(data) {
    const decoder = new ImageDecoder({ type: 'image/webp', data });
    try {
      await decoder.tracks.ready;
      const count = decoder.tracks.selectedTrack.frameCount;
      for (let i = 0; ; i = (i + 1) % count) {
        const { image } = await decoder.decode({ frameIndex: i });
        yield { image, delay: image.duration / 1000, x: 0, y: 0, clear: true };
      }
    } finally {
      decoder.close();
    }
  }

  // wrap each WebP frame in a still image for browsers without ImageDecoder
  async function* bitmapFrames(data) {
    const view = new DataView(data);
    const uint24 = (offset) => view.getUint32(offset, true) & 0xffffff;
    const frames = [];
    for (let offset = 12; offset + 8 <= data.byteLength;) {
      const size = view.getUint32(offset + 4, true);
      const start = offset + 8;
      const name = String.fromCharCode(...new Uint8Array(data, offset, 4));
      offset = start + size + size % 2;
      if (name !== 'ANMF') continue;

      // reuse the RIFF and VP8X headers with the dimensions and alpha flag of this frame
      const header = new Uint8Array(data.slice(0, 30));
      new DataView(header.buffer).setUint32(4, 22 + size - 16, true);
      header[20] = 0x10;
      header.set(new Uint8Array(data, start + 6, 6), 24);
      const contents = new Uint8Array(data, start + 16, size - 16);
      frames.push({
        blob: new Blob([header, contents], { type: 'image/webp' }),
        delay: uint24(start + 12),
        x: uint24(start) * 2,
        y: uint24(start + 3) * 2,
        clear: Boolean(view.getUint8(start + 15) & 2),
      });
    }
    if (!frames.length) throw new Error('No WebP frames');
    for (let i = 0; ; i = (i + 1) % frames.length) {
      const frame = frames[i];
      yield { ...frame, image: await createImageBitmap(frame.blob) };
    }
  }

  async function playFrames(canvas, frames) {
    const context = canvas.getContext('2d');
    for await (const { image, x, y, delay, clear } of frames) {
      try {
        if (!canvas.isConnected) return;
        if (clear) context.clearRect(x, y, image.displayWidth || image.width, image.displayHeight || image.height);
        context.drawImage(image, x, y);
      } finally {
        image.close();
      }
      if (lever.disabled) ready(true);
      await new Promise((resolve) => setTimeout(resolve, delay));
      if (!canvas.isConnected) return;
    }
  }

  async function animate(canvas) {
    const link = document.getElementById('animated');
    let data;
    let delay = 500;
    while (canvas.isConnected && !data) {
      try {
        const res = await fetch(link.href, { signal: AbortSignal.timeout(10_000) });
        if (!res.ok) throw new Error('The animation could not load');
        data = await res.arrayBuffer();
      } catch {
        if (!canvas.isConnected) return;
        failed();
        await wait(delay);
        delay = Math.min(8000, delay * 2);
      }
    }
    if (!canvas.isConnected) return;
    try {
      try {
        if (window.ImageDecoder && await ImageDecoder.isTypeSupported('image/webp')) {
          return await playFrames(canvas, decodedFrames(data));
        }
      } catch {
        if (canvas.isConnected) ready(false);
      }
      if (canvas.isConnected) await playFrames(canvas, bitmapFrames(data));
    } catch {
      if (canvas.isConnected) failed();
    }
  }

  function createExample(type) {
    if (type === 'static') return photo.cloneNode();
    const link = document.getElementById(type);
    if (type === 'animated') {
      if (!window.ImageDecoder && !window.createImageBitmap) return animatedImage(link);
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 512;
      canvas.setAttribute('role', 'img');
      canvas.setAttribute('aria-label', link.dataset.alt);
      return canvas;
    }

    const video = document.createElement('video');
    video.setAttribute('aria-label', link.dataset.alt);
    video.controls = true;
    video.playsInline = true;
    video.muted = true;
    video.poster = link.dataset.cover;
    video.src = link.getAttribute('href');
    return video;
  }

  const workshop = document.querySelector('.workshop');
  let timer;
  function print() {
    if (!workshop) return;
    clearTimeout(timer);
    workshop.removeAttribute('data-printing');
    void workshop.offsetWidth;
    workshop.setAttribute('data-printing', '');
    timer = setTimeout(() => {
      workshop.removeAttribute('data-printing');
      lever.removeAttribute('data-pulled');
    }, 620);
  }

  for (const button of buttons) {
    button.addEventListener('click', () => {
      if (button.getAttribute('aria-pressed') === 'true' && error.hidden) return print();
      generation++;
      preview.querySelector('video')?.pause();
      error.hidden = true;
      ready(false);
      const media = createExample(button.dataset.example);
      preview.dataset.selected = button.dataset.example;
      preview.replaceChildren(media);
      print();
      for (const choice of buttons) choice.setAttribute('aria-pressed', String(choice === button));
      if (media instanceof HTMLCanvasElement) animate(media);
      if (media instanceof HTMLVideoElement) {
        trackVideo(media, generation);
        media.play().catch(() => {
          // the visitor can start playback with the native controls
        });
      }
    });
  }

  document.querySelector('.media-links').hidden = true;
  choices.hidden = false;
  if (!workshop) return;

  const lever = workshop.querySelector('.lever');
  const tear = workshop.querySelector('.tear');
  const reset = workshop.querySelector('.reset');
  const copies = workshop.querySelector('.copies');
  const status = document.getElementById('print-status');
  const spots = [[11, 72], [85, 68], [7, 45], [66, 12], [92, 88], [14, 16]];
  let next = 0;

  const eyes = workshop.querySelector('.eyes');
  if (eyes) {
    const motion = matchMedia('(prefers-reduced-motion: no-preference)');
    workshop.addEventListener('pointermove', (event) => {
      if (!motion.matches || event.pointerType !== 'mouse') return;
      const box = copies.getBoundingClientRect();
      const x = (event.clientX - box.left) / box.width - .46;
      const y = (event.clientY - box.top) / box.height - .3;
      eyes.setAttribute('transform', `translate(${Math.max(-12, Math.min(12, x * 20))} ${y * 12})`);
    });
    workshop.addEventListener('pointerleave', () => eyes.removeAttribute('transform'));
  }

  function still() {
    const media = preview.firstElementChild;
    if (media instanceof HTMLVideoElement) {
      const poster = new Image();
      poster.src = media.poster;
      return poster;
    }
    if (preview.dataset.selected !== 'animated') return media.cloneNode();
    if (media instanceof HTMLImageElement && !media.naturalWidth) return null;
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 192;
    canvas.getContext('2d').drawImage(media, 0, 0, 192, 192);
    return canvas;
  }

  function place(position = spots[next], sticker = still()) {
    if (lever.disabled || !sticker) return;
    delete sticker.dataset.drag;
    sticker.style.left = position[0] + '%';
    sticker.style.top = position[1] + '%';
    sticker.style.setProperty('--tilt', next % 2 ? '13deg' : '-12deg');
    if (copies.childElementCount >= spots.length) copies.firstElementChild.remove();
    copies.append(sticker);
    next = (next + 1) % spots.length;
    reset.hidden = false;
    if (status) status.textContent = status.dataset.print;
    print();
  }

  function dropPoint(event) {
    const box = copies.getBoundingClientRect();
    const x = (event.clientX - box.left) * 100 / box.width;
    const y = (event.clientY - box.top) * 100 / box.height;
    // keep the paper, lever and clear button free
    if (x > 68 && y < 54) return [66, 10];
    if (y > 41 && x > 13 && x < 81) return x < 46 ? [11, Math.min(y, 71)] : [83, Math.max(62, Math.min(y, 90))];
    return [Math.max(7, Math.min(93, x)), Math.max(10, Math.min(x < 20 ? 71 : 90, y))];
  }

  function enableDrag(target) {
    let start;
    let ghost;
    target.addEventListener('pointerdown', (event) => {
      if (event.button !== 0 || !event.isPrimary || lever.disabled || event.target instanceof HTMLVideoElement) return;
      target.setPointerCapture(event.pointerId);
      start = event;
    });
    target.addEventListener('pointermove', (event) => {
      if (event.pointerId !== start?.pointerId) return;
      const dy = event.clientY - start.clientY;
      if (target === lever) {
        if (dy > 5) lever.setAttribute('data-pulled', '');
        const pull = Math.min(1, Math.max(0, dy) / (target.offsetHeight * 1.3));
        lever.style.setProperty('--pull', pull);
        return;
      }
      if (!ghost && Math.hypot(event.clientX - start.clientX, dy) >= 5) {
        ghost = still();
        if (!ghost) return;
        ghost.dataset.drag = '';
        copies.append(ghost);
      }
      if (ghost) {
        const box = copies.getBoundingClientRect();
        ghost.style.left = event.clientX - box.left + 'px';
        ghost.style.top = event.clientY - box.top + 'px';
      }
    });
    target.addEventListener('lostpointercapture', () => {
      start = null;
      ghost?.remove();
      ghost = null;
      lever.style.removeProperty('--pull');
      if (!workshop.hasAttribute('data-printing')) lever.removeAttribute('data-pulled');
    });
    target.addEventListener('pointerup', (event) => {
      if (event.pointerId !== start?.pointerId) return;
      if (ghost) {
        ghost.remove();
        place(dropPoint(event), ghost);
        ghost = null;
      } else {
        place();
      }
    });
  }

  lever.hidden = tear.hidden = false;
  for (const button of printButtons) {
    button.addEventListener('click', (event) => {
      // pointer release handles taps and drags, keyboard activation sends only a click
      if (event.detail === 0) place();
    });
  }
  for (const target of [lever, tear, preview]) enableDrag(target);
  reset.addEventListener('click', () => {
    copies.replaceChildren();
    next = 0;
    lever.focus();
    reset.hidden = true;
    if (status) status.textContent = status.dataset.clear;
  });
})();
