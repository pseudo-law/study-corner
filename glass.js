/* study-corner liquid glass layer — Dec 26, 2026
   Pixel sky canvas + yellow butterfly + day/night. Calm by design:
   no click fireworks, no bursts. Skin only; touches no app data/sync. */
(function () {
  'use strict';
  var reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  /* day / night, remembered per device */
  var root = document.documentElement;
  try {
    if (localStorage.getItem('pixelStudy.glassNight') === '1') root.classList.add('glass-night');
  } catch (e) {}
  var toggle = document.createElement('button');
  toggle.id = 'glassDayNight';
  toggle.type = 'button';
  function paintToggle() {
    toggle.textContent = root.classList.contains('glass-night') ? '☀️ DAY' : '🌙 NIGHT';
  }
  paintToggle();
  toggle.addEventListener('click', function () {
    root.classList.toggle('glass-night');
    paintToggle();
    try {
      localStorage.setItem('pixelStudy.glassNight', root.classList.contains('glass-night') ? '1' : '0');
    } catch (e) {}
  });
  document.body.appendChild(toggle);

  /* pixel sky: sun/moon, drifting pixel clouds, hills, grass, flowers */
  var cv = document.createElement('canvas');
  cv.id = 'glassSky';
  cv.setAttribute('aria-hidden', 'true');
  document.body.prepend(cv);
  var ctx = cv.getContext('2d'), W, H, stars = [], clouds = [], t = 0;
  function size() {
    W = cv.width = Math.max(320, Math.floor(innerWidth / 3));
    H = cv.height = Math.max(240, Math.floor(innerHeight / 3));
    stars = [];
    for (var i = 0; i < 80; i++) stars.push({ x: Math.random() * W, y: Math.random() * H * .55, s: Math.random() < .2 ? 2 : 1, p: Math.random() * 6.28 });
    clouds = [];
    for (var j = 0; j < 6; j++) clouds.push({ x: Math.random() * W, y: 8 + Math.random() * H * .3, w: 26 + Math.random() * 36, v: .05 + Math.random() * .09 });
  }
  size();
  addEventListener('resize', size);
  function px(x, y, w, h, c) { ctx.fillStyle = c; ctx.fillRect(x | 0, y | 0, w, h); }
  function draw() {
    t += .016;
    var night = root.classList.contains('glass-night');
    ctx.clearRect(0, 0, W, H);
    var sx = W * .84, sy = H * .13;
    if (night) {
      px(sx, sy, 16, 16, '#FFF3C4'); px(sx + 10, sy - 2, 13, 13, 'rgba(43,42,94,.9)');
      stars.forEach(function (s) { if (Math.sin(t * 1.6 + s.p) > -.2) px(s.x, s.y, s.s, s.s, '#FFF3C4'); });
    } else {
      px(sx - 4, sy - 4, 24, 24, '#FFD23F'); px(sx, sy, 16, 16, '#FFE873');
      for (var i = 0; i < 8; i++) {
        var a = i * Math.PI / 4 + t * .1;
        px(sx + 8 + Math.cos(a) * 20, sy + 8 + Math.sin(a) * 20, 3, 3, '#FF9F1C');
      }
    }
    clouds.forEach(function (c) {
      c.x += c.v; if (c.x > W + 50) c.x = -60;
      var col = night ? 'rgba(255,243,196,.26)' : 'rgba(255,255,255,.92)';
      px(c.x, c.y, c.w, 7, col); px(c.x + 6, c.y - 5, c.w * .55, 6, col); px(c.x + 12, c.y + 6, c.w * .6, 4, col);
    });
    function hill(base, amp, col, ph) {
      ctx.fillStyle = col; ctx.beginPath(); ctx.moveTo(0, H);
      for (var x = 0; x <= W; x += 6) ctx.lineTo(x, base + Math.sin(x * .018 + ph) * amp + Math.sin(x * .05 + ph * 2) * amp * .35);
      ctx.lineTo(W, H); ctx.fill();
    }
    hill(H * .88, 10, night ? 'rgba(62,122,78,.85)' : 'rgba(126,212,145,.85)', 1.2);
    hill(H * .95, 8, night ? 'rgba(46,94,59,.9)' : 'rgba(76,175,80,.9)', 4);
    for (var g = 0; g < W; g += 5) {
      var gy = H - 4 - ((g * 7) % 9);
      px(g, gy, 2, 5, night ? '#57A773' : '#2E7D32');
      if (g % 37 === 0) px(g, gy - 4, 3, 3, ['#FF8FAB', '#FFD23F', '#ffffff'][(g / 37 | 0) % 3]);
    }
    if (!reduce) requestAnimationFrame(draw);
  }
  draw();

  if (reduce) return;

  /* yellow butterfly: gentle flutter-follow, sparse sparkle dust */
  var fly = document.createElement('div');
  fly.id = 'glassButterfly';
  fly.setAttribute('aria-hidden', 'true');
  fly.innerHTML = '<span class="wings">🦋</span>';
  document.body.appendChild(fly);
  var mx = 70, my = 140, tx = 70, ty = 140, lastDust = 0;
  addEventListener('pointermove', function (e) {
    tx = e.clientX; ty = e.clientY;
    var now = Date.now();
    if (now - lastDust > 300) {
      lastDust = now;
      var s = document.createElement('div');
      s.className = 'glass-dust';
      s.textContent = '✦';
      s.style.left = (mx + 12) + 'px';
      s.style.top = (my + 20) + 'px';
      document.body.appendChild(s);
      setTimeout(function () { s.remove(); }, 1020);
    }
  }, { passive: true });
  (function follow() {
    mx += (tx - mx) * .045; my += (ty - my) * .045;
    var flutter = Math.sin(Date.now() / 300) * 9;
    var sway = Math.sin(Date.now() / 900) * 7;
    fly.style.transform =
      'translate(' + (mx + 22 + sway) + 'px,' + (my + 12 + flutter) + 'px)' +
      ' rotate(' + (Math.sin(Date.now() / 500) * 9) + 'deg)' +
      ' scaleX(' + (tx < mx - 6 ? -1 : 1) + ')';
    requestAnimationFrame(follow);
  })();

  /* gentle tile tilt + spotlight (hover only, no click effects) */
  document.querySelectorAll('.hub-tile,.set-card').forEach(function (tile) {
    tile.addEventListener('pointermove', function (e) {
      var r = tile.getBoundingClientRect();
      var x = (e.clientX - r.left) / r.width, y = (e.clientY - r.top) / r.height;
      tile.style.transform =
        'perspective(800px) rotateY(' + ((x - .5) * 8) + 'deg)' +
        ' rotateX(' + ((.5 - y) * 8) + 'deg) translateY(-3px)';
    });
    tile.addEventListener('pointerleave', function () { tile.style.transform = ''; });
  });
})();
