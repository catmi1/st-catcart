const query = new URL(import.meta.url).search;
const { arcadeGames } = await import(new URL(`../data/catalog.js${query}`, import.meta.url).href);
const { random } = await import(new URL(`../engine/base.js${query}`, import.meta.url).href);
const { key } = await import(new URL(`./hud.js${query}`, import.meta.url).href);
const { patchHtml } = await import(new URL(`../../../shell/dom-patch.js${query}`, import.meta.url).href);

const W = 300,
  H = 240,
  duration = 12000;
const tips = {
  hi_lo: '每猜对一次得 20 券，三次全中再奖 20 券',
  coins: '拖动或点左右移动，接金币和金锭，躲开炸弹',
  balloons: '点破彩色气球，金色双倍，避开黑色炸弹',
};

export function arcadePanel(section) {
  return section(
    '游乐厅 · 赢点券',
    '<div class="mp-actions mp-games"></div><div class="mp-row"><span></span><b></b></div>' +
      '<canvas class="mp-playfield" width="900" height="720"></canvas>' +
      '<div class="mp-play-tip"></div><div class="mp-actions mp-play-buttons"></div>',
    key('arcadeSkip', '跳过离开'),
    'mp-arcade', '', 'arcade', 'arcade'
  );
}

const PIPS = ['', '4', '08', '048', '0268', '02468', '023568'];

function isLightCanvas(canvas) {
  const bg = getComputedStyle(canvas).backgroundColor || '';
  const m = bg.match(/\d+/g);
  return m ? (+m[0] + +m[1] + +m[2]) / 3 > 160 : false;
}

function drawStageBg(ctx, light, balloon) {
  // Subtle warm carnival spotlight + delicate geometric backdrop
  const g = ctx.createRadialGradient(W / 2, H * 0.42, 16, W / 2, H * 0.5, W * 0.72);
  if (light) {
    g.addColorStop(0, balloon ? '#f5f1e4' : '#f7f0de');
    g.addColorStop(1, balloon ? '#dce4e0' : '#dfd6c2');
  } else {
    g.addColorStop(0, balloon ? '#222c38' : '#2a241d');
    g.addColorStop(1, balloon ? '#151b23' : '#181512');
  }
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);

  // Subtle decorative floor horizon for coins/hi-lo
  if (!balloon) {
    ctx.fillStyle = light ? 'rgba(148, 118, 72, 0.12)' : 'rgba(226, 189, 115, 0.08)';
    ctx.fillRect(0, H - 24, W, 24);
    ctx.strokeStyle = light ? 'rgba(154, 112, 46, 0.32)' : 'rgba(226, 189, 115, 0.25)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, H - 24);
    ctx.lineTo(W, H - 24);
    ctx.stroke();
  }

  // Delicate top carnival bunting pennants
  ctx.save();
  ctx.strokeStyle = light ? 'rgba(146, 108, 48, 0.42)' : 'rgba(226, 189, 115, 0.35)';
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.moveTo(0, 8);
  ctx.quadraticCurveTo(W / 2, 22, W, 8);
  ctx.stroke();
  const flags = ['#c44e59', '#d9b25f', '#4f84b0', '#4b916f', '#8a68a8'];
  for (let i = 0; i < 9; i++) {
    const t = (i + 0.5) / 9;
    const fx = t * W;
    const fy = 8 + 4 * t * (1 - t) * 14;
    ctx.fillStyle = flags[i % flags.length];
    ctx.globalAlpha = light ? 0.72 : 0.65;
    ctx.beginPath();
    ctx.moveTo(fx - 7, fy);
    ctx.lineTo(fx + 7, fy);
    ctx.lineTo(fx, fy + 11);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();
}

function drawDieCard(ctx, cx, cy, roll, light) {
  ctx.save();
  // Soft shadow
  ctx.fillStyle = light ? 'rgba(56, 42, 22, 0.16)' : 'rgba(0, 0, 0, 0.42)';
  ctx.beginPath();
  ctx.roundRect(cx - 30, cy - 30, 62, 66, 13);
  ctx.fill();

  // Outer brass frame / ivory body
  const bg = ctx.createLinearGradient(cx - 31, cy - 33, cx + 31, cy + 33);
  if (roll) {
    bg.addColorStop(0, '#fffcf2');
    bg.addColorStop(1, '#e8d9ba');
  } else if (light) {
    bg.addColorStop(0, '#e6dcc8');
    bg.addColorStop(1, '#d5c7ab');
  } else {
    bg.addColorStop(0, '#322b23');
    bg.addColorStop(1, '#231e18');
  }
  ctx.fillStyle = bg;
  ctx.strokeStyle = roll ? (roll.hit ? '#4b916f' : '#c44e59') : light ? '#b0915a' : '#c7a66b';
  ctx.lineWidth = roll ? 2.2 : 1.3;
  ctx.beginPath();
  ctx.roundRect(cx - 31, cy - 33, 62, 66, 13);
  ctx.fill();
  ctx.stroke();

  if (roll) {
    const face = roll.face;
    const isRed = face === 1 || face === 4;
    ctx.fillStyle = isRed ? '#c13840' : '#282328';
    for (const ch of PIPS[face] || '') {
      const idx = +ch;
      const px = cx + ((idx % 3) - 1) * 15;
      const py = cy + (Math.floor(idx / 3) - 1) * 15;
      ctx.beginPath();
      ctx.arc(px, py, face === 1 ? 7.5 : 4.8, 0, Math.PI * 2);
      ctx.fill();
    }
    // Result pill under die
    ctx.fillStyle = roll.hit ? '#3c7d5c' : '#b2424d';
    ctx.beginPath();
    ctx.roundRect(cx - 18, cy + 25, 36, 14, 7);
    ctx.fill();
    ctx.fillStyle = '#fff8ea';
    ctx.font = 'bold 9.5px sans-serif';
    ctx.fillText(roll.hit ? '猜中' : '未中', cx, cy + 32.2);
  } else {
    ctx.fillStyle = light ? '#8d6c36' : '#d6b46f';
    ctx.font = 'bold 26px sans-serif';
    ctx.fillText('?', cx, cy + 2);
  }
  ctx.restore();
}

function token(ctx, { x, y, value }, balloon, elapsed) {
  const bomb = value < 0,
    gold = value === 2;
  const color = bomb
    ? '#2b2d38'
    : gold
      ? '#eca938'
      : !balloon
        ? '#f5ca60'
        : ['#5ca3b8', '#d66e7d', '#9884c8'][x % 3];
  ctx.save();
  ctx.translate(x, y);
  if (balloon) {
    const sway = Math.sin(elapsed / 260 + x * 0.08) * 3.5;
    ctx.strokeStyle = bomb ? '#8e8484' : 'rgba(214, 178, 114, 0.78)';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(0, 19);
    ctx.bezierCurveTo(-5 + sway, 25, 5 - sway, 30, sway * 0.6, 37);
    ctx.stroke();
    // Balloon knot
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(-3, 21);
    ctx.lineTo(3, 21);
    ctx.lineTo(0, 17);
    ctx.closePath();
    ctx.fill();
  }
  const r = balloon ? 16.5 : 11.5;
  const grad = ctx.createRadialGradient(-5, -6, 1.5, 0, 0, r * 1.25);
  grad.addColorStop(0, bomb ? '#66697c' : '#fff8dc');
  grad.addColorStop(0.45, color);
  grad.addColorStop(1, bomb ? '#161822' : gold ? '#b46910' : balloon ? '#3b3248' : '#b87616');
  ctx.fillStyle = grad;
  ctx.strokeStyle = bomb ? '#d96b75' : gold ? '#ffe399' : '#7b522c';
  ctx.lineWidth = bomb ? 1.6 : 1.3;
  ctx.beginPath();
  if (!balloon && gold) {
    ctx.moveTo(-16, -5);
    ctx.quadraticCurveTo(0, -16, 16, -5);
    ctx.lineTo(11, 8);
    ctx.lineTo(-11, 8);
    ctx.closePath();
  } else ctx.ellipse(0, 0, r, balloon ? 19.5 : r, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  // Specular glossy highlight
  if (!bomb && balloon) {
    ctx.fillStyle = 'rgba(255,255,255,0.42)';
    ctx.beginPath();
    ctx.ellipse(-5.5, -7.5, 3.2, 6, -0.35, 0, Math.PI * 2);
    ctx.fill();
  }
  if (bomb) {
    // Fuse spark
    ctx.strokeStyle = '#d9c3a8';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(0, -r);
    ctx.quadraticCurveTo(4, -r - 6, 8, -r - 4);
    ctx.stroke();
    ctx.fillStyle = '#ff9944';
    ctx.beginPath();
    ctx.arc(8, -r - 4, 2.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#ffd5d8';
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.moveTo(-4.5, -4.5);
    ctx.lineTo(4.5, 4.5);
    ctx.moveTo(4.5, -4.5);
    ctx.lineTo(-4.5, 4.5);
    ctx.stroke();
  } else if (!balloon) {
    ctx.strokeStyle = '#8f5510';
    ctx.lineWidth = 1.2;
    ctx.fillStyle = '#b56e14';
    ctx.fillRect(-3.2, -3.2, 6.4, 6.4);
    ctx.strokeRect(-3.2, -3.2, 6.4, 6.4);
  }
  ctx.restore();
}

function drawBasket(ctx, bx) {
  ctx.save();
  // Soft ground shadow
  ctx.fillStyle = 'rgba(0,0,0,0.3)';
  ctx.beginPath();
  ctx.ellipse(bx, H - 5, 30, 5, 0, 0, Math.PI * 2);
  ctx.fill();
  // Carved dark walnut treasure basket
  const wood = ctx.createLinearGradient(bx - 28, H - 30, bx + 28, H - 8);
  wood.addColorStop(0, '#9c5c38');
  wood.addColorStop(0.5, '#7c4527');
  wood.addColorStop(1, '#582e18');
  ctx.fillStyle = wood;
  ctx.strokeStyle = '#3d1f0e';
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.moveTo(bx - 29, H - 30);
  ctx.lineTo(bx + 29, H - 30);
  ctx.lineTo(bx + 22, H - 7);
  ctx.lineTo(bx - 22, H - 7);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  // Brass rim & decorative studs
  const brass = ctx.createLinearGradient(bx - 32, H - 34, bx + 32, H - 28);
  brass.addColorStop(0, '#ffe399');
  brass.addColorStop(0.5, '#d9a84c');
  brass.addColorStop(1, '#9c6c20');
  ctx.fillStyle = brass;
  ctx.beginPath();
  ctx.roundRect(bx - 32, H - 34, 64, 6.5, 3);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = '#e6bf71';
  ctx.fillRect(bx - 23, H - 17, 46, 3);
  ctx.restore();
}

// Positions depend on the seed and elapsed time, never on the display's refresh rate.
function course(seed, balloon) {
  const rng = { seed };
  return Array.from({ length: 36 }, (_, i) => {
    const roll = random(rng, 10);
    return {
      x: 20 + random(rng, W - 40),
      value: roll < 2 ? -2 : roll < 4 ? 2 : 1,
      start: i * (balloon ? 355 : 330) - 520,
      speed: (balloon ? 85 : 116) + random(rng, 45),
    };
  });
}

export function mountArcade(modal, visit, submit) {
  const root = modal.querySelector('.mp-arcade');
  const canvas = root.querySelector('canvas'),
    ctx = canvas.getContext('2d');
  const clock = root.querySelector('.mp-row span'),
    score = root.querySelector('.mp-row b');
  const inputs = root.querySelector('.mp-play-buttons');
  const controller = new AbortController();
  const { signal } = controller;
  let game, items, rng, elapsed, last, caught, rolls, basket, frame, dragging;
  let pops = [];
  let running = false,
    paused = false;
  ctx.scale(canvas.width / W, canvas.height / H);
  const points = () =>
    game === 'hi_lo' ? caught * 20 + (caught === 3 ? 20 : 0) : Math.min(85, 15 + caught * 5);
  function stop() {
    running = false;
    dragging = null;
    cancelAnimationFrame(frame);
  }
  function finish(n) {
    stop();
    submit(n);
  }
  function addPop(x, y, val) {
    pops.push({
      x,
      y,
      at: elapsed,
      text: val < 0 ? '-10' : val === 2 ? '+10' : '+5',
      color: val < 0 ? '#ff7a8a' : val === 2 ? '#ffe082' : '#7ae3a9',
    });
  }
  function draw() {
    const light = isLightCanvas(canvas);
    const guessing = game === 'hi_lo',
      balloon = game === 'balloons';
    drawStageBg(ctx, light, balloon);
    const caption = guessing
      ? '第 ' + (rolls.length + 1) + ' / 3 轮'
      : '剩余 ' + Math.ceil((duration - elapsed) / 1000) + ' 秒';
    const count = (guessing || running ? points() : '15 至 85') + ' 点券';
    if (clock.textContent !== caption) clock.textContent = caption;
    if (score.textContent !== count) score.textContent = count;
    if (guessing) {
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = light ? '#34271a' : '#f5ebd8';
      ctx.font = 'bold 15px sans-serif';
      ctx.fillText(
        rolls.length
          ? rolls.at(-1).hit
            ? '猜对了，赢得 20 点券'
            : '没猜中，再来一次'
          : '下一颗骰子是大还是小？',
        W / 2,
        52
      );
      for (let i = 0; i < 3; i++) {
        drawDieCard(ctx, 70 + i * 80, 120, rolls[i], light);
      }
      ctx.font = 'bold 13px sans-serif';
      ctx.fillStyle = light ? '#7e551a' : '#e6c373';
      ctx.fillText('已猜中 ' + caught + ' / 3 次', W / 2, 196);
      return;
    }
    for (const item of items) {
      if (item.used) continue;
      const distance = ((elapsed - item.start) * item.speed) / 1000;
      item.y = balloon ? H + 20 - distance : distance - 15;
      if (!balloon && item.y >= H - 36) {
        if (Math.abs(basket - item.x) <= 33) {
          caught = Math.max(0, caught + item.value);
          addPop(item.x, H - 40, item.value);
        }
        item.used = true;
      } else if (item.y >= -36 && item.y <= H + 22) token(ctx, item, balloon, elapsed);
    }
    if (!balloon) drawBasket(ctx, basket);
    // Crisp pop rings & score bursts
    pops = pops.filter((p) => elapsed - p.at < 520);
    for (const p of pops) {
      const k = (elapsed - p.at) / 520;
      ctx.save();
      ctx.globalAlpha = 1 - k;
      ctx.strokeStyle = p.color;
      ctx.lineWidth = 2 * (1 - k);
      ctx.beginPath();
      ctx.arc(p.x, p.y, 10 + k * 18, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = p.color;
      ctx.font = 'bold 13px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(p.text, p.x, p.y - 8 - k * 18);
      ctx.restore();
    }
  }
  function tick(now) {
    if (!running || paused || signal.aborted) return;
    elapsed = Math.min(duration, elapsed + Math.max(0, now - last));
    last = now;
    draw();
    if (elapsed === duration) finish(points());
    else frame = requestAnimationFrame(tick);
  }
  function select(id) {
    stop();
    game = id;
    rng = { seed: visit.seed };
    rolls = [];
    pops = [];
    elapsed = caught = 0;
    basket = W / 2;
    items = course(visit.seed, id === 'balloons');
    patchHtml(
      root.querySelector('.mp-games'),
      Object.entries(arcadeGames)
        .map(([k, title]) => key('arcadeGame', title, k, k === id ? 'mp-gold' : ''))
        .join('')
    );
    root.querySelector('.mp-play-tip').textContent = tips[id];
    canvas.setAttribute('aria-label', arcadeGames[id]);
    patchHtml(
      inputs,
      id === 'hi_lo'
        ? key('guess', '小 · 1 至 3', 'low') + key('guess', '大 · 4 至 6', 'high')
        : key('arcadeStart', '开始 · 12 秒', '', 'mp-primary')
    );
    draw();
  }
  const move = (x) => {
    basket = Math.max(30, Math.min(W - 30, x));
  };
  root.addEventListener(
    'click',
    (e) => {
      const button = e.target.closest('[data-mp]');
      if (!button || paused) return;
      const { mp, value } = button.dataset;
      if (mp === 'arcadeSkip') return finish(0);
      if (mp === 'arcadeGame' && value !== game) return select(value);
      if (mp === 'guess') {
        const face = 1 + random(rng, 6),
          hit = face >= 4 === (value === 'high');
        caught += Number(hit);
        rolls.push({ face, hit });
        if (rolls.length === 3) return finish(points());
        draw();
      }
      if (mp === 'arcadeMove') move(basket + Number(value));
      if (mp === 'arcadeStart' && !running) {
        running = true;
        last = performance.now();
        patchHtml(
          inputs,
          game === 'coins'
            ? key('arcadeMove', '向左', -40) + key('arcadeMove', '向右', 40)
            : '<span>普通加 5 券 · 金色加 10 券 · 炸弹扣 10 券</span>'
        );
        frame = requestAnimationFrame(tick);
      }
    },
    { signal }
  );
  function pointer(e) {
    if (!running || paused) return;
    const rect = canvas.getBoundingClientRect();
    const x = ((e.clientX - rect.left) * W) / rect.width;
    if (game === 'coins') {
      if (e.type === 'pointerdown') {
        dragging = e.pointerId;
        canvas.setPointerCapture(dragging);
      }
      if (dragging === e.pointerId) move(x);
    } else if (e.type === 'pointerdown') {
      const y = ((e.clientY - rect.top) * H) / rect.height;
      const hit = items.findLast((a) => !a.used && a.y > 0 && a.y < H && Math.hypot(x - a.x, y - a.y) <= 23);
      if (hit) {
        hit.used = true;
        caught = Math.max(0, caught + hit.value);
        addPop(hit.x, hit.y, hit.value);
      }
    }
  }
  canvas.addEventListener('pointerdown', pointer, { signal });
  canvas.addEventListener('pointermove', pointer, { signal });
  canvas.addEventListener(
    'lostpointercapture',
    () => {
      dragging = null;
    },
    { signal }
  );
  select(visit.game);
  return {
    pause() {
      paused = true;
      cancelAnimationFrame(frame);
    },
    resume() {
      if (!paused || signal.aborted) return;
      paused = false;
      last = performance.now();
      if (running) frame = requestAnimationFrame(tick);
    },
    destroy() {
      stop();
      controller.abort();
    },
  };
}
