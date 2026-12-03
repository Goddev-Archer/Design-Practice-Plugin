import { createAbyssEngine } from './water-engine.js';

const canvas = document.getElementById('abyss-canvas');
const depthMetersEl = document.getElementById('depth-meters');
const depthPressureEl = document.getElementById('depth-pressure');
const gaugeFillEl = document.getElementById('gauge-fill');
const toggleBtn = document.getElementById('toggle-motion');
const pulseBtn = document.getElementById('pulse-btn');
const renderModeEl = document.getElementById('render-mode');
const cards = Array.from(document.querySelectorAll('.specimen-card'));

const prefersReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const engine = createAbyssEngine(canvas);

if (!engine) {
  renderModeEl.textContent = 'CSS Deep Fallback';
} else if (prefersReducedMotion) {
  engine.state.paused = true;
  toggleBtn.textContent = 'Resume Motion';
}

let lastScrollY = window.scrollY;
let scrollVelocity = 0;

function updateDepthHud() {
  const maxScroll = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
  const progress = Math.max(0, Math.min(1, window.scrollY / maxScroll));
  const meters = Math.round(200 + progress * 3600);
  const bar = Math.round(1 + meters / 10);

  depthMetersEl.textContent = `${meters.toLocaleString('en-US')} m`;
  depthPressureEl.textContent = `${bar} bar`;
  gaugeFillEl.style.height = `${Math.max(8, Math.round(progress * 100))}%`;

  if (engine) {
    engine.state.depth = progress;
  }
}

window.addEventListener('scroll', () => {
  const delta = window.scrollY - lastScrollY;
  lastScrollY = window.scrollY;
  scrollVelocity = Math.max(-40, Math.min(40, scrollVelocity + delta * 0.12));
  updateDepthHud();
}, { passive: true });

window.addEventListener('pointermove', (e) => {
  if (!engine) return;
  const nx = e.clientX / Math.max(1, window.innerWidth);
  const ny = 1 - e.clientY / Math.max(1, window.innerHeight);
  engine.state.pointerX = nx;
  engine.state.pointerY = ny;
  if (!engine.state.paused) {
    engine.addDrop(nx, ny, 0.22, 0.038);
  }
});

window.addEventListener('pointerdown', (e) => {
  if (!engine || engine.state.paused) return;
  const nx = e.clientX / Math.max(1, window.innerWidth);
  const ny = 1 - e.clientY / Math.max(1, window.innerHeight);
  engine.addDrop(nx, ny, 0.75, 0.065);
  engine.state.pulse = 1.0;
});

function toggleMotion() {
  if (!engine) return;
  engine.state.paused = !engine.state.paused;
  toggleBtn.textContent = engine.state.paused ? 'Resume Motion' : 'Pause Motion';
  if (engine.state.paused) {
    cards.forEach((c) => {
      c.style.transform = '';
    });
  }
}

function triggerPulse() {
  if (!engine) return;
  engine.state.pulse = 1.0;
  engine.addDrop(engine.state.pointerX, engine.state.pointerY, 0.85, 0.075);
}

toggleBtn.addEventListener('click', toggleMotion);
pulseBtn.addEventListener('click', triggerPulse);

window.addEventListener('keydown', (e) => {
  if (e.target instanceof HTMLElement && ['INPUT', 'TEXTAREA', 'BUTTON', 'A'].includes(e.target.tagName)) {
    return;
  }
  if (e.code === 'Space') {
    e.preventDefault();
    toggleMotion();
  } else if (e.key.toLowerCase() === 'b') {
    triggerPulse();
  }
});

let lastTime = performance.now();
function loop(now) {
  const dt = Math.min(0.05, (now - lastTime) / 1000);
  lastTime = now;

  scrollVelocity *= 0.9;
  if (engine) {
    engine.state.velocity = scrollVelocity / 24;
    engine.step(dt);

    if (!engine.state.paused) {
      const t = engine.state.time;
      cards.forEach((card, idx) => {
        const buoy = Number(card.dataset.buoyancy || 1);
        const bobY = Math.sin(t * 0.95 * buoy + idx * 1.7) * 5.5 - scrollVelocity * 0.35 * buoy;
        const tilt = Math.cos(t * 0.7 * buoy + idx) * 0.8;
        card.style.transform = `translate3d(0, ${bobY.toFixed(2)}px, 0) rotate(${tilt.toFixed(2)}deg)`;
      });
    }
  }

  requestAnimationFrame(loop);
}

updateDepthHud();
requestAnimationFrame(loop);
