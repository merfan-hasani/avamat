const canvas = document.getElementById('heroWave');
const toggle = document.getElementById('waveToggle');
const ctx = canvas.getContext('2d');
const recordButton = document.getElementById('recordButton');
const calm = matchMedia('(prefers-reduced-motion: reduce)');
const colors = ['#22d3ee', '#60a5fa', '#2563eb', '#38bdf8'];
const sparks = Array.from({ length: 42 }, (_, i) => ({
  x: Math.random(), y: Math.random(), r: .8 + Math.random() * 1.8,
  speed: .008 + Math.random() * .018, color: colors[i % colors.length],
}));
let width = 0, height = 0, time = 0, last = 0, level = 0, frame = 0;
let visible = true, paused = false, pointer = -1;

function wave(p, i, strand) {
  const envelope = Math.sin(Math.PI * p);
  const near = pointer < 0 ? 0 : Math.exp(-(((p - pointer) * 7) ** 2));
  const beat = .8 + .2 * Math.sin(time * 1.7 + i * 1.9);
  const shape = Math.sin(p * Math.PI * (3.2 + i * 1.3) + time * (1.6 + i * .45) * (i % 2 ? -1 : 1) + strand * .4)
    + .35 * Math.sin(p * Math.PI * 9 - time * 2.6 + i);
  return height * .54 + shape * envelope * height * .2 * beat * (1 + level * .9 + near * .7) * (1 - strand * .22);
}

function draw() {
  ctx.clearRect(0, 0, width, height);
  ctx.globalCompositeOperation = 'lighter';
  const gradient = ctx.createLinearGradient(0, 0, width, 0);
  colors.forEach((color, i) => gradient.addColorStop(i / 3, color));

  ctx.fillStyle = gradient;
  ctx.globalAlpha = .3;
  for (let x = 3, i = 0; x < width; x += 10, i++) {
    const v = Math.abs(Math.sin(i * .35 + time * 2.4) * Math.sin(i * .13 - time * 1.5));
    const h = (4 + v * height * .28) * (1 + level);
    ctx.fillRect(x, height - h, 5, h);
  }

  colors.forEach((color, i) => {
    for (let strand = 0; strand < 3; strand++) {
      const path = new Path2D();
      for (let x = 0; x <= width + 5; x += 5) {
        const p = Math.min(1, x / width);
        x ? path.lineTo(x, wave(p, i, strand)) : path.moveTo(x, wave(p, i, strand));
      }
      ctx.strokeStyle = color;
      if (!strand) {
        ctx.globalAlpha = .14; ctx.lineWidth = 12; ctx.stroke(path); // glow
        const area = new Path2D(path);
        area.lineTo(width, height * .54);
        area.lineTo(0, height * .54);
        ctx.fillStyle = color; ctx.globalAlpha = .08; ctx.fill(area);
      }
      ctx.globalAlpha = strand ? .35 : .95;
      ctx.lineWidth = strand ? 1 : 2.4;
      ctx.stroke(path);
    }
  });

  for (const s of sparks) {
    ctx.fillStyle = s.color;
    ctx.globalAlpha = .3 + .6 * Math.abs(Math.sin(time * 2 + s.x * 20));
    ctx.beginPath();
    ctx.arc(((s.x + time * s.speed) % 1) * width, s.y * height + Math.sin(time + s.x * 9) * 8, s.r, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalCompositeOperation = 'source-over';
  ctx.globalAlpha = 1;
}

function tick(now) {
  const step = Math.min((now - last) / 1000 || 0, .05);
  last = now;
  const recording = document.body.classList.contains('is-recording');
  const target = recording ? .25 + Number(recordButton.style.getPropertyValue('--level') || 0) : 0;
  level += (target - level) * .15;
  time += step * (calm.matches ? .45 : recording ? 1.05 : .55);
  draw();
  frame = requestAnimationFrame(tick);
}

function run() {
  cancelAnimationFrame(frame);
  last = performance.now();
  if (visible && !paused && !document.hidden) frame = requestAnimationFrame(tick);
}

toggle.addEventListener('click', () => {
  paused = !paused;
  toggle.classList.toggle('paused', paused);
  toggle.setAttribute('aria-label', paused ? 'ادامهٔ حرکت موج' : 'توقف حرکت موج');
  run();
});
const hero = canvas.parentElement;
hero.addEventListener('pointermove', e => {
  const box = hero.getBoundingClientRect();
  pointer = (e.clientX - box.left) / box.width;
});
hero.addEventListener('pointerleave', () => { pointer = -1; });
new ResizeObserver(() => {
  const ratio = Math.min(devicePixelRatio || 1, 2);
  width = canvas.clientWidth;
  height = canvas.clientHeight;
  canvas.width = width * ratio;
  canvas.height = height * ratio;
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  draw();
}).observe(canvas);
new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; run(); }).observe(canvas);
document.addEventListener('visibilitychange', run);
