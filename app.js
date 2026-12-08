/* Seemant Sanskar invite: a scrolling web page.
   The art column (#stage, 720x3040 stage px: scene 1 (1280) above scene 2 (1760, extended for larger text)) is scaled to the
   column width and the page scrolls natively. A full-screen curtain gate (the video's baby-fist curtain) opens it;
   text blurs in and the baby floats in as they scroll into view. Plain ES2019, classic script, needs global `gsap`. */
(function () {
  'use strict';

  const $ = (sel, root) => (root || document).querySelector(sel);
  const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));
  const noop = () => {};
  const ICONS = 'assets/icons.svg#';
  const SVG_NS = 'http://www.w3.org/2000/svg';

  // ---------- params & elements ----------
  const q = new URLSearchParams(location.search);
  const STILL = q.get('still') === '1';     // test: final state, no curtain/animation
  const START2 = q.get('scene') === '2';    // test: start scrolled to scene 2
  const NOTEXT = q.get('notext') === '1';   // test: art only
  const CHECK = q.get('check') === '1';     // test: write the layout report
  const REDUCED = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const IOS = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

  const root = document.documentElement, app = $('#app'), stage = $('#stage'), sec = [null, $('#s1'), $('#s2')];
  const intro = $('#intro'), next = $('#next'), babyGroup = $('#baby-group');
  const curtain = $('#curtain'), halves = [$('#curtain .left'), $('#curtain .right')], hint = $('#hint');
  const burstLayer = $('#burst'), backdrop = $('#backdrop');
  const controls = $('#controls'), btnMusic = $('#btn-music'), music = $('#music');
  const lines = [null, $$('#t1 .line'), $$('#t2 .line')];

  // ---------- state ----------
  let T = null;                        // timeline.json (measured from the video)
  let balloons = [];                   // {el, img, patch, r, scene, oy, mask, away, tl}
  let scale = 1;
  const spkEls = [null, [], []], sp = [null, null, null];
  const inView = [null, false, false];
  const groupOf = new Map();           // first line of a text group -> {n, g}
  const groupsIn = n => Array.from(new Set(lines[n].map(el => +el.dataset.group))).sort((a, b) => a - b);
  const lastGroup = [null, Math.max.apply(null, groupsIn(1)), Math.max.apply(null, groupsIn(2))];
  const revealed = new Set();          // "n:g"
  let queue = [], pumping = false, pumpCall = null;
  let opened = false, ready = false, pendingOpen = false, lastOpenAt = 0, runId = 0, loader = null;
  let introOver = false, videoLive = false, s1Done = false;
  let babyTl = null, nextBounce = null, fallbackCall = null, knock = null, hintAnim = null;
  let muted = false, resumeMusic = false, gest = null, scrollRaf = 0, backdropScene = 1;
  const vol = {v: 0};
  const VOL_RO = (() => { const a = document.createElement('audio'); a.volume = .5; return a.volume !== .5; })();

  // ---------- static setup ----------
  if (STILL) root.classList.add('still');
  if (NOTEXT) root.classList.add('notext');
  setupCalendar();
  Object.assign(intro, {muted: true, playsInline: true, disablePictureInPicture: true, disableRemotePlayback: true});
  intro.setAttribute('webkit-playsinline', '');
  intro.removeAttribute('poster');     // the curtain is a separate full-screen gate now
  sec[1].style.isolation = sec[2].style.isolation = 'isolate';
  sec[1].tabIndex = sec[2].tabIndex = -1;

  if (!STILL) root.classList.add('locked');
  fit();
  window.addEventListener('resize', fit);
  window.addEventListener('orientationchange', fit);
  window.addEventListener('load', fit);

  if (!STILL) { showLoader(); bindEvents(); }
  (function load(n) {                              // retry flaky mobile data with backoff
    fetch('timeline.json')
      .then(r => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
      .then(boot, err => { console.error('timeline.json:', err); setTimeout(() => load(n + 1), Math.min(8000, 1000 * 2 ** n)); });
  })(0);

  function boot(data) {
    T = data;
    placeSprites();
    if (STILL) return stillMode();
    buildSparkles();
    reset();
    observe();
    assetsReady().then(onReady);
  }

  function onReady() {
    ready = true;
    hintIdle();
    if (START2) skipCurtain();
    else if (pendingOpen || q.get('autoopen') === '1') open();   // autoopen: headless tests (no gesture)
  }

  // ---------- layout: one scaled art column, natively scrolled ----------
  function fit() {
    const vv = window.visualViewport;
    if (vv && vv.scale > 1.01 && stage.style.transform) return; // pinch-zoomed: keep the layout still
    const W = root.clientWidth || window.innerWidth; // clientWidth excludes a desktop scrollbar
    if (!W) return;
    const colW = W <= 760 ? W : 540;              // phones: full width; wider screens: a phone-like column
    scale = colW / 720;
    stage.style.transform = `translate(${(W - colW) / 2}px,0) scale(${scale})`;
    app.style.height = stage.offsetHeight * scale + 'px';   // 3040 stage px, from CSS
  }

  function toStage(x, y) {                        // client px -> stage px (720x3040)
    const r = stage.getBoundingClientRect(), s = r.width / 720;
    return {x: (x - r.left) / s, y: (y - r.top) / s};
  }

  function sceneTop(n) {                          // document y of a scene's top edge
    return stage.getBoundingClientRect().top + window.pageYOffset + (n - 1) * 1280 * scale;
  }

  // ---------- sprites ----------
  function place(el, r) {
    Object.assign(el.style, {left: r.x + 'px', top: r.y + 'px', width: r.w + 'px', height: r.h + 'px'});
  }

  function placeSprites() {
    const s1 = T.sprites.s1, s2 = T.sprites.s2;
    const rects = {
      'b1-l': s1.l, 'b1-r': s1.r,
      'b2-tr': s2['s2-cluster-tr'], 'b2-bl': s2['s2-cluster-bl'], 'b2-onboard': s2['s2-onboard'],
    };
    place($('#baby'), s2['s2-baby']);
    balloons = $$('.balloon').map(el => {         // DOM order = paint order, used for "top-most"
      const r = rects[el.id], patch = el.dataset.patch ? document.getElementById(el.dataset.patch) : null;
      const scene = sec[2].contains(el) ? 2 : 1;
      place(el, r);
      if (patch) place(patch, r.patch);
      return {el, r, patch, img: $('img', el), scene, oy: (scene - 1) * 1280, mask: undefined, away: false, tl: null};
    });
  }

  function assetsReady() {                        // scene 1 + fonts gate the hint; scene 2 keeps loading behind
    const decode = img => (img.decode ? img.decode() : new Promise(res => {
      if (img.complete) res(); else img.onload = img.onerror = res;
    })).catch(noop);
    const all = Promise.all([document.fonts && document.fonts.ready].concat($$('#s1 img').map(decode)));
    return Promise.race([all, new Promise(res => setTimeout(res, 8000))]);
  }

  // ---------- reset (boot + replay) ----------
  function reset() {
    runId++;
    gsap.globalTimeline.clear();
    opened = introOver = videoLive = s1Done = pumping = false;
    babyTl = nextBounce = fallbackCall = pumpCall = null;
    revealed.clear();
    queue = [];

    gsap.set(intro, {autoAlpha: 0});
    gsap.set(next, {autoAlpha: 0, y: 0});
    gsap.set(lines[1].concat(lines[2]), {clearProps: 'opacity,visibility,filter'}); // back to the CSS hidden state
    const p0 = T.s2.babyPath[0];
    gsap.set(babyGroup, REDUCED ? {x: 0, y: 0} : {x: p0[1], y: p0[2]});
    balloons.forEach(b => {
      b.away = false;
      b.tl = null;
      b.el.inert = REDUCED;                       // no flights with reduced motion: no dead buttons either
      gsap.set(b.el, {clearProps: 'transform'});
      if (b.patch) gsap.set(b.patch, {opacity: 0});
    });
    sec[1].inert = sec[2].inert = true;
    burstLayer.textContent = '';
    setBackdrop(1);
    controls.hidden = true;
    root.classList.add('locked');
    fit();
    window.scrollTo(0, 0);

    gsap.set(curtain, {autoAlpha: 1});
    gsap.set(halves, {x: 0, xPercent: 0});
    gsap.set(hint, {autoAlpha: ready ? 1 : 0, scale: 1});
    sp[1] = sparkleTl(1);
    sp[2] = sparkleTl(2);
    if (!REDUCED) {                               // the fists knock toward each other, twice every 2.2 s
      knock = gsap.timeline({repeat: -1, repeatDelay: 1.6})
        .to(halves[0], {x: 4, duration: .15, ease: 'sine.inOut', yoyo: true, repeat: 3}, 0)
        .to(halves[1], {x: -4, duration: .15, ease: 'sine.inOut', yoyo: true, repeat: 3}, 0);
    }
    hintIdle();
    // text groups already on screen (behind the curtain) queue up and reveal once it opens
    if (window.IntersectionObserver && groupOf.size) groupOf.forEach((k, el) => { io.unobserve(el); io.observe(el); });
  }

  function replay() {
    intro.pause();
    music.pause();
    try { intro.currentTime = 0; music.currentTime = 0; } catch (e) { /* media not loaded yet */ }
    reset();
    lastOpenAt = Date.now();
    curtain.focus({preventScroll: true});
  }

  // ---------- curtain: loader / hint ----------
  function showLoader() {
    loader = document.createElement('div');
    loader.setAttribute('aria-hidden', 'true');
    loader.style.cssText = 'position:absolute;left:0;right:0;bottom:max(10vh,calc(env(safe-area-inset-bottom) + 28px));' +
      'height:46px;display:flex;justify-content:center;align-items:center;gap:9px';
    for (let i = 0; i < 3; i++) {
      const dot = document.createElement('span');
      dot.style.cssText = 'width:9px;height:9px;border-radius:50%;background:var(--ink)';
      loader.appendChild(dot);
    }
    curtain.appendChild(loader);
    gsap.set(hint, {autoAlpha: 0});
  }

  function hintIdle() {
    if (hintAnim) hintAnim.kill();
    hintAnim = null;
    if (!ready) {
      if (!REDUCED && loader) {
        hintAnim = gsap.to(Array.from(loader.children),
          {opacity: .25, duration: .45, ease: 'sine.inOut', stagger: {each: .15, repeat: -1, yoyo: true}});
      }
      return;
    }
    if (loader) { loader.remove(); loader = null; }
    gsap.set(hint, {autoAlpha: 1});
    if (!REDUCED) {
      hintAnim = gsap.fromTo(hint, {opacity: .55, scale: .98},
        {opacity: 1, scale: 1.02, duration: 1.1, ease: 'sine.inOut', repeat: -1, yoyo: true});
    }
  }

  // ---------- open ----------
  function requestOpen() {
    const now = Date.now();
    if (opened || now - lastOpenAt < 300) return;   // double-tap guard
    lastOpenAt = now;
    if (!muted) musicOn(.8);                         // inside the gesture (autoplay rules)
    if (ready) return open();
    pendingOpen = true;                              // still loading: unlock the video in this gesture, open when ready
    if (!REDUCED) { safePlay(intro); intro.pause(); }
  }

  function open() {
    if (opened) return;
    opened = true;
    pendingOpen = false;
    if (knock) knock.kill();
    if (hintAnim) hintAnim.kill();
    gsap.to(hint, {autoAlpha: 0, duration: .2});
    if (!muted) musicOn(.8);
    root.classList.remove('locked');
    fit();                                           // a desktop scrollbar may have appeared
    sec[1].inert = sec[2].inert = false;
    showControls();
    if (REDUCED) {
      gsap.to(curtain, {autoAlpha: 0, duration: .6, onComplete: afterCurtain});
      endIntro(true);
    } else {
      gsap.set(halves, {x: 0});
      gsap.timeline({onComplete: afterCurtain})      // the baby fists push the curtain open
        .to(halves[0], {xPercent: -100, duration: 2, ease: 'power1.inOut'}, 0)
        .to(halves[1], {xPercent: 100, duration: 2, ease: 'power1.inOut'}, 0);
      startIntro();
    }
    ambient(2, inView[2]);
    pumpCall = gsap.delayedCall(REDUCED ? .3 : .9, pump);
    pumping = true;
  }

  function afterCurtain() {
    gsap.set(curtain, {autoAlpha: 0});
    const a = document.activeElement;
    if (!a || a === curtain || a === document.body) sec[1].focus({preventScroll: true});
  }

  // The video's scene-1 build (footprints walking, dragonflies, butterflies) plays behind the opening curtain.
  function startIntro() {
    const run = runId;                               // intro.mp4 starts at the scene-1 build (curtain part trimmed)
    safePlay(intro, () => { if (run === runId) endIntro(true); });
    fallbackCall = gsap.delayedCall(3, () => { if (!videoLive) endIntro(true); });
  }

  function onPlaying() {
    if (!opened || introOver || videoLive) return;
    videoLive = true;
    if (fallbackCall) fallbackCall.kill();
    const show = () => { if (!introOver) gsap.set(intro, {autoAlpha: 1}); };
    if (intro.requestVideoFrameCallback) intro.requestVideoFrameCallback(show); else show();
  }

  // Video done (or unusable): the static layers beneath are pixel-identical to its last frame.
  function endIntro(instant) {
    if (introOver) return;
    introOver = true;
    if (fallbackCall) fallbackCall.kill();
    intro.pause();
    gsap.to(intro, {autoAlpha: 0, duration: instant || intro.ended ? 0 : .4});
    ambient(1, inView[1]);
  }

  // ---------- scroll-driven reveals ----------
  let io = null;
  function observe() {
    [1, 2].forEach(n => {
      groupsIn(n).forEach(g => {
        const first = lines[n].find(el => el.dataset.group === String(g));
        if (first) groupOf.set(first, {n, g});
      });
    });
    if (!window.IntersectionObserver) {             // very old browsers: everything just reveals in order
      groupOf.forEach(k => queue.push(k.n + ':' + k.g));
      inView[1] = inView[2] = true;
      return;
    }
    io = new IntersectionObserver(onIntersect, {rootMargin: '0px 0px -8% 0px', threshold: [0, .3]});
    groupOf.forEach((k, el) => io.observe(el));
    io.observe(sec[1]);
    io.observe(sec[2]);
  }

  function onIntersect(entries) {
    entries.forEach(e => {
      const t = e.target;
      if (t === sec[1] || t === sec[2]) {
        const n = t === sec[1] ? 1 : 2;
        inView[n] = e.isIntersecting;
        ambient(n, e.isIntersecting);
        if (n === 2 && opened && e.intersectionRatio >= .3) startBaby();
        return;
      }
      const k = groupOf.get(t);
      if (k && e.isIntersecting) enqueue(k.n + ':' + k.g);
    });
  }

  function enqueue(key) {
    if (revealed.has(key) || queue.indexOf(key) >= 0) return;
    queue.push(key);
    queue.sort();                                    // reading order: scene, then group
    if (opened && !pumping) pump();
  }

  // Reveal queued groups one after another, like the video's group-by-group text.
  function pump() {
    pumpCall = null;
    const key = opened && queue.shift();
    if (!key) { pumping = false; return; }
    pumping = true;
    const parts = key.split(':');
    revealGroup(+parts[0], +parts[1]);
    pumpCall = gsap.delayedCall(REDUCED ? .15 : .45, pump);
  }

  function revealGroup(n, g) {
    revealed.add(n + ':' + g);
    const els = lines[n].filter(el => el.dataset.group === String(g)), R = T.reveal;
    if (REDUCED) {
      gsap.to(els, {autoAlpha: 1, duration: .4, ease: 'none'});
    } else {
      // the video's reveal: blurred and transparent -> sharp. clearProps: a lingering filter breaks the pills' glass
      gsap.fromTo(els, {autoAlpha: 0, filter: `blur(${R.blurPx}px)`},
        {autoAlpha: 1, filter: 'blur(0px)', duration: R.duration, ease: R.ease, stagger: .08, clearProps: 'filter'});
    }
    if (n === 1 && g === lastGroup[1]) gsap.delayedCall(REDUCED ? .4 : R.duration, s1TextDone);
    if (n === 2 && g === 1) startBaby();
  }

  function s1TextDone() {
    if (s1Done) return;
    s1Done = true;
    gsap.to(next, {autoAlpha: 1, duration: .4});
    if (!REDUCED) nextBounce = gsap.to(next, {y: 10, duration: .6, ease: 'sine.inOut', yoyo: true, repeat: -1, paused: !inView[1]});
  }

  function scrollToScene2() {
    window.scrollTo({top: sceneTop(2), behavior: REDUCED ? 'auto' : 'smooth'});
  }

  // The baby on its cloud floats in from the top-left along the path measured from the video.
  function startBaby() {
    if (babyTl || REDUCED || !opened) return;
    const P = T.s2.babyPath, t0 = P[0][0] - .2;
    babyTl = gsap.timeline();
    for (let i = 1; i < P.length; i++) {
      babyTl.to(babyGroup, {x: P[i][1], y: P[i][2], duration: P[i][0] - P[i - 1][0], ease: 'none'}, P[i - 1][0] - t0);
    }
  }

  // ?scene=2 without still: open straight onto scene 2 (no gesture yet, so music shows as off).
  function skipCurtain() {
    opened = introOver = true;
    if (knock) knock.kill();
    if (hintAnim) hintAnim.kill();
    gsap.set([curtain, intro], {autoAlpha: 0});
    root.classList.remove('locked');
    fit();
    sec[1].inert = sec[2].inert = false;
    groupsIn(1).forEach(g => revealed.add('1:' + g));
    queue = queue.filter(k => k[0] !== '1');
    gsap.set(lines[1], {autoAlpha: 1});
    s1TextDone();
    muted = true;
    musicUI();
    showControls();
    window.scrollTo(0, sceneTop(2));
    ambient(1, inView[1]);
    ambient(2, inView[2]);
    pump();
  }

  function setBackdrop(n) {
    backdropScene = n;
    backdrop.style.backgroundImage = `url(assets/scene${n}.webp)`;
  }

  function onScroll() {                              // the side fill follows the scene in view (wide screens)
    if (scrollRaf) return;
    scrollRaf = requestAnimationFrame(() => {
      scrollRaf = 0;
      const n = window.pageYOffset + window.innerHeight / 2 > 1280 * scale ? 2 : 1; // the stage starts at y 0
      if (opened && !introOver && window.pageYOffset > 640 * scale) endIntro(true);   // scene 1 scrolled away
      if (n !== backdropScene) setBackdrop(n);
    });
  }

  function showControls() {
    if (NOTEXT) return;
    controls.hidden = false;
    gsap.fromTo(controls, {opacity: 0}, {opacity: 1, duration: .4});
  }

  // ---------- ambient sparkles (positions + phases measured from the video) ----------
  function spk(size) {
    const svg = document.createElementNS(SVG_NS, 'svg'), use = document.createElementNS(SVG_NS, 'use');
    svg.setAttribute('class', 'spk');
    use.setAttribute('href', ICONS + 'i-sparkle');
    svg.appendChild(use);
    svg.style.width = svg.style.height = size + 'px';
    return svg;
  }

  function buildSparkles() {
    [1, 2].forEach(n => {
      const box = $('#sp' + n);
      spkEls[n] = T.sparkles['s' + n].map(s => {
        const el = spk(s.size);
        el.style.left = s.x - s.size / 2 + 'px';
        el.style.top = s.y - s.size / 2 + 'px';
        if (!REDUCED) el.style.willChange = 'transform, opacity';
        box.appendChild(el);
        return el;
      });
    });
  }

  function sparkleTl(n) {
    const els = spkEls[n], P = T.sparkles.period, vis = P * T.sparkles.visibleFrac;
    if (REDUCED) {
      gsap.set(els, {opacity: .35});
      return null;
    }
    gsap.set(els, {opacity: 0});
    const m = gsap.timeline({paused: true});
    T.sparkles['s' + n].forEach((s, i) => {
      m.add(gsap.timeline({repeat: -1, repeatDelay: P - vis})
        .fromTo(els[i], {scale: 0, opacity: 0}, {scale: 1, opacity: 1, duration: vis / 2, ease: 'sine.inOut', yoyo: true, repeat: 1})
        .fromTo(els[i], {rotation: 0}, {rotation: 45, duration: vis, ease: 'sine.inOut'}, 0), s.phase * P);
    });
    return m;
  }

  // Only on-screen loops run (scene 1's only once the video has handed over).
  function ambient(n, on) {
    on = on && opened && (n === 2 || introOver);
    if (sp[n]) sp[n][on ? 'play' : 'pause']();
    if (n === 1 && nextBounce) nextBounce[on ? 'play' : 'pause']();
  }

  // ---------- tap burst ----------
  function burst(x, y) {
    if (REDUCED) return;
    for (let i = 0; i < 9; i++) {
      const size = gsap.utils.random(10, 22), a = Math.random() * Math.PI * 2, d = gsap.utils.random(40, 110);
      const el = spk(size), x0 = x - size / 2, y0 = y - size / 2;
      el.style.cssText += ';left:0;top:0;color:#f3d27a;--spk-core:#fff';
      burstLayer.appendChild(el);
      gsap.fromTo(el, {x: x0, y: y0}, {
        x: x0 + Math.cos(a) * d, y: y0 + Math.sin(a) * d, rotation: 90, scale: .6, opacity: 0,
        duration: .7, ease: 'power2.out', onComplete: () => el.remove(),
      });
    }
  }

  // ---------- balloons ----------
  function atRest(b) {
    return opened && !b.away && !REDUCED &&
      (b.el.id !== 'b2-onboard' || (babyTl && babyTl.progress() === 1));
  }

  function hitBalloon(x, y) {                        // x, y in stage px (720x3040)
    for (let i = balloons.length - 1; i >= 0; i--) { // top-most first
      const b = balloons[i], r = b.r;
      if (!atRest(b)) continue;
      const lx = Math.floor(x - r.x), ly = Math.floor(y - b.oy - r.y);
      if (lx < 0 || ly < 0 || lx >= r.w || ly >= r.h) continue;
      if (b.mask === undefined) buildMask(b);
      if (b.mask ? b.mask[ly * r.w + lx] > 40 : inCircles(r, x, y - b.oy)) return b;
    }
    return null;
  }

  function buildMask(b) {                            // sprite alpha, decoded into an offscreen canvas once
    const img = b.img, w = b.r.w, h = b.r.h;
    if (!img.complete || !img.naturalWidth) return;
    try {
      const c = document.createElement('canvas');
      c.width = w;
      c.height = h;
      const g = c.getContext('2d');
      g.drawImage(img, 0, 0, w, h);
      const d = g.getImageData(0, 0, w, h).data, m = new Uint8Array(w * h);
      for (let i = 0; i < m.length; i++) m[i] = d[i * 4 + 3];
      b.mask = m;
    } catch (e) {
      b.mask = null;                                 // tainted canvas (file://): circles / the box
    }
  }

  function inCircles(r, x, y) {
    return !r.circles || r.circles.some(c => (x - c.cx) ** 2 + (y - c.cy) ** 2 <= c.r * c.r);
  }

  const wave = p => Math.sin(p * Math.PI * 4);      // two sine cycles, ends back at 0

  function fly(b) {
    if (!atRest(b)) return;
    if (b.scene === 1 && !introOver) endIntro(true); // the intro video still shows the balloons: hand over now
    b.away = true;
    const el = b.el, up = -(b.r.y + b.r.h + 60);    // fully above its scene's top edge (scenes clip)
    const tl = b.tl = gsap.timeline({onComplete() { b.away = false; b.tl = null; }});
    if (b.patch) tl.set(b.patch, {opacity: 1});
    tl.to(el, {scaleY: .92, duration: .12, ease: 'power1.in', transformOrigin: '50% 100%'})
      .to(el, {scaleY: 1.06, y: -24, duration: .18, ease: 'power2.out'})
      .addLabel('rise')
      .to(el, {y: up, duration: 2.2, ease: 'power1.in'}, 'rise')
      .to(el, {scaleY: 1, duration: .6, ease: 'sine.inOut'}, 'rise');
    if (el.dataset.sway) tl.to(el, {x: 14, rotation: 6, duration: 2.2, ease: wave}, 'rise');
    tl.addLabel('return', 'rise+=5.2')               // drifts back down into place 3 s after leaving
      .to(el, {y: 0, duration: 1.6, ease: 'power3.out'}, 'return');
    if (b.patch) tl.set(b.patch, {opacity: 0});
  }

  function keyFly(el) {                              // Enter/Space on a focused balloon
    const b = balloons.find(x => x.el === el);
    if (!b || !atRest(b)) return;
    burst(b.r.x + b.r.w / 2, b.oy + b.r.y + b.r.h / 2);
    fly(b);
  }

  // ---------- input ----------
  function bindEvents() {
    const passive = {passive: true};
    stage.addEventListener('pointerdown', onDown, passive);
    stage.addEventListener('pointerup', onUp, passive);
    stage.addEventListener('pointercancel', () => { gest = null; }, passive); // the browser took it for scrolling
    stage.addEventListener('click', onStageClick);
    curtain.addEventListener('click', requestOpen);  // click (not pointerup): iOS in-app views only unlock media on click
    btnMusic.addEventListener('click', toggleMusic);
    $('#btn-replay').addEventListener('click', replay);
    document.addEventListener('keydown', onKey);
    document.addEventListener('click', retryMusic);
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('scroll', onScroll, passive);
    intro.addEventListener('playing', onPlaying);
    intro.addEventListener('ended', () => endIntro(true));
    intro.addEventListener('webkitbeginfullscreen', () => { // host forbids inline video: skip it
      try { intro.webkitExitFullscreen(); } catch (e) { /* already out */ }
      endIntro(true);
    });
  }

  function onDown(e) {
    if (!e.isPrimary) {
      if (gest) gest.multi = true;                   // second finger: a pinch, not a tap
      return;
    }
    gest = e.button > 0 ? null : {x: e.clientX, y: e.clientY, multi: false};
  }

  function onUp(e) {
    const g = gest;
    if (!e.isPrimary || !g) return;
    gest = null;
    const dx = e.clientX - g.x, dy = e.clientY - g.y;
    if (!g.multi && dx * dx + dy * dy < 144) tap(e.clientX, e.clientY, e.target);
  }

  function tap(x, y, target) {
    if (!opened || target.closest('a, button')) return; // links/#next keep their own behaviour
    const p = toStage(x, y), b = hitBalloon(p.x, p.y);
    burst(p.x, p.y);
    if (b) fly(b);
  }

  function onStageClick(e) {
    const t = e.target;
    if (t.closest('#next')) scrollToScene2();
    else {
      const el = t.closest('.balloon');
      if (el) keyFly(el);
    }
  }

  function onKey(e) {
    if (opened || e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
    if ((e.key === 'Enter' || e.key === ' ') && !(e.target.closest && e.target.closest('a, button'))) {
      e.preventDefault();
      requestOpen();
    }
  }

  // ---------- music ----------
  function safePlay(media, onFail) {
    let p;
    try { p = media.play(); } catch (e) { p = Promise.reject(e); }
    if (p && p.catch) p.catch(onFail || noop);
  }

  function applyVol() {
    music.volume = Math.min(1, Math.max(0, vol.v)); // read-only on iOS: fades no-op there, mute still pauses
  }

  function fadeMusic(to, d, done) {
    gsap.killTweensOf(vol);
    gsap.to(vol, {v: to, duration: d, ease: 'none', onUpdate: applyVol, onComplete: done});
  }

  function musicOn(d) {
    if (music.paused) {
      vol.v = 0;
      applyVol();
      safePlay(music);
    }
    fadeMusic(1, d);
  }

  function retryMusic() {                            // in-app browsers may reject the first play(); retry on a click
    if (opened && !muted && music.paused && !document.hidden) safePlay(music);
  }

  function toggleMusic() {
    muted = !muted;
    musicUI();
    if (VOL_RO) {                                    // iOS: volume is read-only, so fades would do nothing
      music.muted = muted;
      if (!muted && music.paused) safePlay(music);
      return;
    }
    if (muted) fadeMusic(0, .4, () => music.pause());
    else musicOn(.4);
  }

  function musicUI() {                               // the label carries the state (no aria-pressed: it double-announces)
    btnMusic.setAttribute('aria-label', muted ? 'સંગીત ચાલુ કરો' : 'સંગીત બંધ કરો');
    $('use', btnMusic).setAttribute('href', ICONS + (muted ? 'i-sound-off' : 'i-sound-on'));
  }

  function onVisibility() {
    if (document.hidden) {
      resumeMusic = !music.paused;
      music.pause();
      return;
    }
    if (resumeMusic && !muted) safePlay(music);
    resumeMusic = false;
    if (videoLive && !introOver && intro.paused) safePlay(intro);
  }

  // ---------- calendar ----------
  function setupCalendar() {
    const cal = $('#btn-calendar');
    if (IOS) {                                       // iOS: native "Add to Calendar" sheet, no Google sign-in
      cal.href = 'event.ics';
      cal.removeAttribute('target');
    } else {
      cal.href = calendarUrl();
    }
  }

  function calendarUrl() {
    const e = encodeURIComponent;
    return 'https://calendar.google.com/calendar/render?action=TEMPLATE' +
      '&text=' + e('સીમંત સંસ્કાર - અ.સૌ. રિધ્ધિ') +
      '&dates=20261220T173000/20261220T203000&ctz=Asia/Kolkata' +
      '&location=' + e('સ્વાગતમ્ ગાર્ડન રેસ્ટોરન્ટ,પાર્ટી પ્લોટ, મનીષ નગર, સામે. અમિ પાર્ક, કૈલાશ નગર સોસાયટી, ડભોલી,સુરત') +
      '&details=' + e('ભોજન સમારંભ: તા. 20-12-2026 રવિવાર સાંજે 5:30 કલાકે\nLocation: https://maps.app.goo.gl/V2o9z4rjThA3dzbK9');
  }

  // ---------- test modes ----------
  if (q.get('debug') === '1') window.__inv = {get queue() { return queue.slice(); }, get revealed() { return Array.from(revealed); },
    get pumping() { return pumping; }, get opened() { return opened; }, get inView() { return inView.slice(); }, groups: groupOf};

  function stillMode() {
    if (START2) {
      window.scrollTo(0, sceneTop(2));
      window.addEventListener('load', () => window.scrollTo(0, sceneTop(2)));
    }
    if (CHECK) assetsReady().then(report);
  }

  // Layout report in stage coords, relative to each scene: x/w = the text's own ink bounds,
  // y/h = the element's line box; pills use their own box.
  function report() {
    const r1 = v => Math.round(v * 10) / 10, out = [];
    [1, 2].forEach(n => {
      const box = sec[n].getBoundingClientRect(), k = box.width / 720;
      $$('.line, .pill', sec[n]).forEach(el => {
        const er = el.getBoundingClientRect();
        let xr = er;
        if (el.classList.contains('line')) {
          const range = document.createRange();
          range.selectNodeContents(el);
          xr = range.getBoundingClientRect();
        }
        out.push({
          scene: n, text: el.textContent.trim(),
          x: r1((xr.left - box.left) / k), y: r1((er.top - box.top) / k),
          w: r1(xr.width / k), h: r1(er.height / k),
        });
      });
    });
    const s = document.createElement('script');
    s.type = 'application/json';
    s.id = 'layout-report';
    s.textContent = JSON.stringify(out);
    document.body.appendChild(s);
    document.body.dataset.ready = '1';
  }
})();
