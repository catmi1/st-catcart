const query = new URL(import.meta.url).search;
const { arcadeGames } = await import(new URL(`../data/catalog.js${query}`, import.meta.url).href);
const { duration, preview, course, travelAt, balloonY, earned } = await import(new URL(`../engine/arcade.js${query}`, import.meta.url).href);
const { key } = await import(new URL(`./hud.js${query}`, import.meta.url).href);
const { patchHtml } = await import(new URL(`../../../shell/dom-patch.js${query}`, import.meta.url).href);

const W = 300, H = 240;
const tips = {
  dig: '记住宝石 3 秒，翻面后点格挖宝。碰炸弹全失，可随时收手。',
  catch: '拖动篮子或点左右接宝。金币 5 券，金锭 10 券，接炸弹立即结算。',
  balloons: '点数字得分，留意翻倍、减半、变速和加时。每 2 分换 1 券。',
};
export function arcadePanel(section, game) {
  return section(
    '游乐厅 · ' + arcadeGames[game],
    '<div class="mp-row"><span></span><b></b></div>' +
      '<canvas class="mp-playfield" width="900" height="720" aria-label="' + arcadeGames[game] + '"></canvas>' +
      '<div class="mp-play-tip">' + tips[game] + '</div><div class="mp-actions mp-play-buttons"></div>',
    key('arcadeSkip', '放弃离开'), 'mp-arcade', '', 'arcade', 'arcade'
  );
}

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

function token(ctx, { x, y, value }, balloon, elapsed) {
  const bomb = !balloon && value < 0,
    gold = !balloon && value === 2;
  const color = bomb
    ? '#2b2d38'
    : gold
      ? '#eca938'
      : !balloon
        ? '#f5ca60'
        : ['#268fb1','#b94165','#9261ce','#b9841a','#148268','#d05a36','#486cce'][typeof value === 'number' ? value % 7 : 3];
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
  if (balloon) {
    ctx.fillStyle = '#fff';
    ctx.font = typeof value === 'number' ? 'bold 17px sans-serif' : 'bold 11px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(value, 0, 1);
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

function drawDig(ctx, items, used, reveal, light) {
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  items.forEach((value, i) => {
    const x = 45 + i % 4 * 70, y = 58 + Math.floor(i / 4) * 68;
    const open = used.includes(i);
    ctx.fillStyle = open ? '#26695e' : light ? '#fcf7ec' : '#353d4b';
    ctx.strokeStyle = open ? '#63dcc2' : '#bd9758';
    ctx.beginPath();
    ctx.roundRect(x - 30, y - 29, 60, 58, 10);
    ctx.fill();
    ctx.stroke();
    if (!open && !reveal) {
      ctx.save();
      ctx.translate(x,y);
      const oval = (x,y,w,h,fill) => {
        ctx.fillStyle = fill;
        ctx.beginPath();
        ctx.ellipse(x,y,w,h,0,0,Math.PI*2);
        ctx.fill();
      };
      for (const side of [-1,1]) oval(8*side,18,7,3,'#ecab45');
      oval(0,0,17,21,'#192536');
      oval(0,6,12,12,'#e7f6fe');
      for (const side of [-1,1]) {
        oval(5*side,-6,6,7,'#e7f6fe');
        oval(5*side,-6,2,3,'#172535');
      }
      oval(0,-1,5,3,'#eca548');
      ctx.restore();
    } else if (!value) token(ctx, { x, y, value: -1 }, false, 0);
    else {
      ctx.fillStyle = open ? '#fff' : light ? '#126d83' : '#78dafa';
      ctx.font = 'bold 22px sans-serif';
      ctx.fillText('◆', x, y - 9);
      ctx.font = 'bold 14px sans-serif';
      ctx.fillText('+' + value, x, y + 13);
    }
  });
}
export function mountArcade(modal, read, send) {
  const root = modal.querySelector('.mp-arcade'), canvas = root?.querySelector('canvas');
  if (!root || !canvas) return null;
  const ctx = canvas.getContext('2d'), controls = root.querySelector('.mp-play-buttons');
  const clock = root.querySelector('.mp-row span'), score = root.querySelector('.mp-row b');
  const { game } = read(), items = course(read()), light = isLightCanvas(canvas);
  const dig = game === 'dig', balloon = game === 'balloons';
  const controller = new AbortController(), { signal } = controller;
  let basket = read().used?.at(-1) || 150, frame, drag, paused, delay = 0, buttons;
  ctx.scale(canvas.width / W, canvas.height / H);
  const now = () => Date.now() - delay;
  const act = (action, input = {}) => send({ type: 'arcade', game, action, at: now(), ...input });
  function draw() {
    if (signal.aborted || paused) return;
    const a = read(), started = a.started != null;
    const elapsed = started ? Math.max(a.elapsed, now() - a.started) : 0;
    const reveal = started && elapsed < preview;
    if (started && balloon && elapsed >= a.duration) return act('timeout');
    if (started && game === 'catch' && (elapsed >= duration || elapsed >= items[a.used.length].at)) {
      act('catch', { x: basket });
      if (signal.aborted) return;
    }
    const current = read();
    const time = dig ? preview : current.duration || duration;
    const timeLabel = !started ? '准备好了吗' : dig && !reveal ? '点格挖宝' :
      (dig ? '记忆 ' : '剩余 ') + Math.ceil((time - elapsed) / 1000) + ' 秒';
    const rewardLabel = (balloon ? (current.score || 0) + ' 分 · ' : '') + (started ? earned(current) : 0) + ' 券';
    if (clock.textContent !== timeLabel) clock.textContent = timeLabel;
    if (score.textContent !== rewardLabel) score.textContent = rewardLabel;
    const html = !started ? key('arcadeStart', dig ? '开始记忆' : '开始 · 12 秒', '', 'mp-primary') :
      dig ? key('cashOut', '收手领券', '', 'mp-primary', reveal) :
      balloon ? '<span>飞行速度 ' + current.speed + '%</span>' :
      key('arcadeMove','向左',-60) + key('arcadeMove','向右',60);
    if (buttons !== html) patchHtml(controls, buttons = html);
    drawStageBg(ctx, light, balloon);
    if (dig) drawDig(ctx, items, current.used || [], reveal, light);
    else {
      const travel = started && balloon ? travelAt(current, elapsed) : 0;
      items.forEach((item, i) => {
        if (balloon ? current.used?.includes(i) : i < current.used?.length) return;
        const y = balloon ? balloonY(item, travel) : H - 36 - (item.at - elapsed) / 7;
        if (y > -35 && y < H + 24) token(ctx, { ...item, y }, balloon, elapsed);
      });
      if (!balloon) drawBasket(ctx, basket);
    }
    if (started && (!dig || reveal)) frame = requestAnimationFrame(draw);
  }
  const move = (x) => { basket = Math.max(30, Math.min(270, Math.round(x))); };
  root.addEventListener('click', (e) => {
    const button = e.target.closest('[data-mp]');
    if (!button || paused) return;
    const { mp, value } = button.dataset;
    if (mp === 'arcadeSkip') act('skip');
    if (mp === 'cashOut') act('bank');
    if (mp === 'arcadeMove') move(basket + Number(value));
    if (mp === 'arcadeStart' && act('start')) draw();
  }, { signal });
  function pointer(e) {
    if (paused || read().started == null) return;
    const rect = canvas.getBoundingClientRect();
    const x = Math.round((e.clientX - rect.left) * W / rect.width);
    const y = Math.round((e.clientY - rect.top) * H / rect.height);
    if (game === 'catch') {
      if (e.type === 'pointerdown') {
        drag = e.pointerId;
        canvas.setPointerCapture(drag);
      }
      if (drag === e.pointerId) move(x);
    } else if (e.type === 'pointerdown') {
      if (balloon) act('shoot', { x, y });
      else if (x >= 10 && x < 290 && y >= 24 && y < 228 &&
        act('dig', { id: Math.floor((y - 24) / 68) * 4 + Math.floor((x - 10) / 70) })) draw();
    }
  }
  canvas.addEventListener('pointerdown', pointer, { signal });
  canvas.addEventListener('pointermove', pointer, { signal });
  canvas.addEventListener('lostpointercapture', () => { drag = null; }, { signal });
  frame = requestAnimationFrame(draw);
  return {
    pause() { paused ??= Date.now(); cancelAnimationFrame(frame); },
    resume() {
      if (!paused || signal.aborted) return;
      if (read().started != null) delay += Date.now() - paused;
      paused = null;
      draw();
    },
    destroy() { controller.abort(); cancelAnimationFrame(frame); },
  };
}
