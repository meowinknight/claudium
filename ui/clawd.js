// The mascot, drawn cell by cell on a canvas. Original frames: every mood is a function of the frame number.
// The body is 12 x 8 cells, standing in the bottom middle of a 22 x 16 field that leaves room for props.
const CLAWD = { W: 22, H: 16, FPS: 8, body: '#d87656', eye: '#191919' };
const Z = ['111', '001', '010', '100', '111'], NOTE = ['011', '010', '010', '110', '110'], STAR = ['010', '111', '010'];

function drawClawd(r, mood, f, shades) {
  const beat = (n, len = 1) => Math.floor(f / len) % n;
  const glyph = (rows, x, y, color, s = 1 / 3) => rows.forEach((row, j) => [...row].forEach((c, i) => c === '1' && r(x + i * s, y + j * s, s, s, color)));
  const body = ({ x = 0, y = 0, eyes = 'open', look = 0, left = 0, right = 0, legs = [0, 0, 0, 0], sit = false } = {}) => {
    const X = 5 + x, Y = 8 + y + (sit ? 1 : 0);
    r(X + 2, Y, 8, 6, CLAWD.body);
    r(X, Y + 2 + left, 2.5, 2, CLAWD.body);
    r(X + 9.5, Y + 2 + right, 2.5, 2, CLAWD.body);
    [2, 4, 7, 9].forEach((c, i) => r(X + c, Y + 6, 1, (sit ? 1 : 2) - legs[i], CLAWD.body));
    for (const c of [3, 8]) {
      const ex = X + c + look;
      if (shades) continue;
      if (eyes === 'open') r(ex, Y + 1, 1, 1, CLAWD.eye);
      if (eyes === 'down') r(ex, Y + 1.67, 1, 1, CLAWD.eye);
      if (eyes === 'shut') r(ex, Y + 1.67, 1, 1 / 3, CLAWD.eye);
      if (eyes === 'happy') glyph(['010', '101'], ex, Y + 1, CLAWD.eye);
      if (eyes === 'cross') glyph(['101', '010', '101'], ex, Y + 1, CLAWD.eye);
    }
    if (shades) { r(X + 2, Y + 1, 8, 1 / 3, '#0b0b0b'); r(X + 2.67, Y + 1, 2, 1.33, '#0b0b0b'); r(X + 7.33, Y + 1, 2, 1.33, '#0b0b0b'); r(X + 3, Y + 1.33, 1 / 3, 1 / 3, '#8e8e8e'); r(X + 7.67, Y + 1.33, 1 / 3, 1 / 3, '#8e8e8e'); }
    return [X, Y];
  };

  switch (mood) {
    case 'wave': {
      body({ eyes: 'happy', right: [-2, -3][beat(2, 2)] });
      break;
    }
    case 'type': {
      const [X, Y] = body({ sit: true, eyes: f % 30 === 29 ? 'shut' : 'down', left: beat(2) / 2, right: 0.5 - beat(2) / 2 });
      r(X + 2.33, Y + 3.33, 7.33, 3, '#a8abb0');
      r(X + 5.67, Y + 4.5, 0.67, 0.67, '#f0efec');
      r(X + 1.33, Y + 6.33, 9.33, 0.67, '#7d8086');
      break;
    }
    case 'sleep': {
      const [X, Y] = body({ sit: true, eyes: 'shut', left: 1, right: 1, y: beat(2, 8) / 3 });
      for (const k of [0, 12]) {
        const p = (f + k) % 24;
        glyph(Z, X + 10 + p / 8 + (beat(2, 4) / 3), Y - 1 - p / 5, `rgba(195,194,183,${1 - p / 24})`, 0.33 + p / 120);
      }
      break;
    }
    case 'coffee': {
      const sip = f % 32 > 20;
      const [X, Y] = body({ eyes: sip ? 'shut' : 'open', right: sip ? -0.67 : 0 });
      const x = X + (sip ? 10 : 11.67), y = Y + (sip ? 1.33 : 1.67);
      r(x, y, 2, 2, '#f0efec'); r(x + 2, y + 0.5, 0.67, 1, '#c3c2b7'); r(x + 0.33, y, 1.33, 0.33, '#6b4a3a');
      if (!sip) for (const i of [0, 1]) r(x + 0.33 + i + beat(2, 3) / 3, y - 1.33 - beat(3, 2) / 3, 0.33, 0.67, 'rgba(240,239,236,.5)');
      break;
    }
    case 'dance': {
      const s = beat(2, 3);
      const [X, Y] = body({ x: s ? 1 : -1, y: f % 3 === 1 ? -0.67 : 0, eyes: 'happy', left: s ? -2 : 1, right: s ? 1 : -2, legs: s ? [1, 0, 0, 0] : [0, 0, 0, 1] });
      const p = f % 16;
      glyph(NOTE, 5 - p / 8, 7 - p / 3, '#a78bfa', 0.5);
      glyph(NOTE, 15 + p / 8, 8 - ((p + 8) % 16) / 3, '#fbb315', 0.5);
      break;
    }
    case 'stretch': {
      const up = f % 16 > 3 && f % 16 < 13;
      body({ y: up ? -0.67 : 0, eyes: up ? 'shut' : 'open', left: up ? -2.67 : 0, right: up ? -2.67 : 0 });
      break;
    }
    case 'party':
    case 'cheer': {
      const y = -[0, 1.67, 2.67, 3, 2.67, 1.67, 0, 0][f % 8];
      body({ y, eyes: 'happy', left: y ? -2 : 0, right: y ? -2 : 0 });
      const p = f % 16;
      [[2, 7, '#fbb315'], [18, 6, '#6da7ec'], [4, 2, '#a78bfa'], [16, 1, '#fbb315'], [10, 0, '#6da7ec']].forEach(([x, sy, c], i) => {
        if ((p + i * 3) % 16 < 9) glyph(STAR, x, sy + ((p + i * 3) % 16) / 4, c, 0.4);
      });
      break;
    }
    case 'search': {
      const walk = [0, 1, 2, 2, 2, 1, 0, -1, -2, -2, -2, -1][beat(12, 3)];
      const moving = Math.abs(walk) < 2;
      const look = beat(12, 3) < 5 || beat(12, 3) > 10 ? 0.33 : -0.33;
      const [X, Y] = body({ x: walk, look, right: -0.33, legs: moving && beat(2) ? [0.67, 0, 0.67, 0] : moving ? [0, 0.67, 0, 0.67] : [0, 0, 0, 0] });
      r(X + 11.33, Y + 2.33, 0.67, 1.67, '#8a6a4f'); // handle, then a ring with a hole
      r(X + 10.67, Y - 0.67, 2, 0.5, '#c3c2b7'); r(X + 10.67, Y + 1.83, 2, 0.5, '#c3c2b7');
      r(X + 10.17, Y - 0.17, 0.5, 2, '#c3c2b7'); r(X + 12.67, Y - 0.17, 0.5, 2, '#c3c2b7');
      r(X + 10.67, Y - 0.17, 2, 2, 'rgba(109,167,236,.35)');
      break;
    }
    case 'dizzy': {
      body({ sit: true, x: [0, 0.33, 0, -0.33][beat(4, 3)], eyes: 'cross', left: 1, right: 1 });
      for (let i = 0; i < 3; i++) {
        const a = f / 5 + i * 2.1;
        glyph(STAR, 10.5 + Math.cos(a) * 5, 6.3 + Math.sin(a) * 1.3, '#fbb315', 0.4);
      }
      break;
    }
    default: {
      const t = f % 72;
      const blink = t === 20 || t === 51 || t === 53;
      body({ eyes: blink ? 'shut' : 'open', look: t > 28 && t < 38 ? -0.67 : t > 40 && t < 50 ? 0.67 : 0 });
    }
  }
}

// GIFs from the user's own clawd folder take over from the drawn frames when they are there.
let GIFS = {};
const GIF_FOR = { wave: 'waving', type: 'typing', sleep: 'sleeping', cheer: 'excited', party: 'celebrate', search: 'searching' };
const GIF_IDLE = ['looking-around', 'swaying'];
const GIF_FUN = ['coffee', 'music', 'wizard', 'chef', 'dancing', 'hula', 'sweep', 'sparkler', 'sneeze', 'stretch'];
const pick = list => list[Math.floor(Math.random() * list.length)];
const pause = ms => new Promise(r => setTimeout(r, ms));

// Same interface as clawd(). He always stands still for a while between two animations.
function gifClawd(mood, { scale = 3 } = {}) {
  const el = document.createElement('canvas');
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const ctx = el.getContext('2d');
  el.className = 'mascot gif';
  el.width = 240;
  el.height = 208;
  el.style.width = 30 * scale + 'px'; // one of his cells is 8 GIF pixels
  el.style.height = 26 * scale + 'px';
  el.fun = false;
  let run = 0, once = null, again = false, count = 0, seen = false;
  const gone = () => { if (el.isConnected) seen = true; return seen && !el.isConnected; };

  async function show(name, me, frames = Infinity) {
    const decoder = new ImageDecoder({ data: GIFS[name], type: 'image/gif' });
    try {
      await decoder.tracks.ready;
      const total = Math.min(frames, decoder.tracks.selectedTrack.frameCount);
      let due = performance.now();
      for (let i = 0; i < total; i++) {
        const { image } = await decoder.decode({ frameIndex: i });
        if (me !== run || gone()) return image.close();
        ctx.drawImage(image, 0, 0);
        due = Math.max(due + image.duration / 1000, performance.now());
        image.close();
        if (total > 1) await pause(due - performance.now());
      }
    } finally { decoder.close(); }
  }
  async function loop() {
    const me = ++run;
    while (me === run && !gone()) {
      if (!once) {
        await show(GIF_IDLE[0], me, 1); // its first frame is the plain standing pose
        await pause(mood === 'idle' ? 3000 + Math.random() * 4000 : 1200);
        while (document.hidden) await pause(500);
        if (me !== run || gone()) return;
      }
      const name = once || (mood !== 'idle' ? mood : el.fun && ++count % 3 === 0 ? pick(GIF_FUN) : pick(GIF_IDLE));
      if (GIFS[name] && !still) await show(name, me);
      if (me !== run) return;
      if (again) again = false; else once = null;
    }
  }
  const start = () => loop().catch(e => console.error('Clawd GIF:', e.message));
  const named = name => GIF_FOR[name] || name;
  el.play = name => {
    if (once === named(name)) again = true;
    else { once = named(name); again = false; start(); }
  };
  el.rest = name => { if (mood !== named(name)) { mood = named(name); if (!once) start(); } };
  mood = named(mood);
  start();
  return el;
}

// Returns a canvas that plays `mood` in a loop. el.play(mood, seconds) interrupts it once; el.rest(mood) changes the loop.
function clawd(mood = 'idle', { scale = 3, shades = false } = {}) {
  if (GIFS[GIF_IDLE[0]]) return gifClawd(mood, { scale });
  const el = document.createElement('canvas');
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const dpr = devicePixelRatio;
  el.className = 'mascot';
  el.width = Math.round(CLAWD.W * scale * dpr);
  el.height = Math.round(CLAWD.H * scale * dpr);
  el.style.width = CLAWD.W * scale + 'px';
  el.style.height = CLAWD.H * scale + 'px';
  const ctx = el.getContext('2d');
  const k = scale * dpr;
  const rect = (x, y, w, h, color) => { // snap both edges, so neighbouring cells never leave a seam
    const x0 = Math.round(x * k), y0 = Math.round(y * k);
    ctx.fillStyle = color;
    ctx.fillRect(x0, y0, Math.round((x + w) * k) - x0, Math.round((y + h) * k) - y0);
  };
  let f = 0, once = null, left = 0;
  const draw = () => { ctx.clearRect(0, 0, el.width, el.height); drawClawd(rect, once || mood, f, shades); };
  el.play = (name, seconds) => { if (once !== name) f = 0; once = name; left = seconds * CLAWD.FPS; draw(); };
  el.rest = name => { if (mood !== name) { mood = name; if (!once) { f = 0; draw(); } } };
  el.busy = () => !!once;
  let seen = false;
  const timer = setInterval(() => {
    if (el.isConnected) seen = true; else if (seen) return clearInterval(timer);
    if (document.hidden) return;
    if (once && --left <= 0) { once = null; f = 0; } else if (!still) f++;
    draw();
  }, 1000 / CLAWD.FPS);
  draw();
  return el;
}
