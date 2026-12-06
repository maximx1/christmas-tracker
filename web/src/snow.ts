// Snow easter egg. Decided once per page load; canvas sits behind the app content.

/** Dec 25 → always; Dec 1–24 → 5% chance; otherwise never. Uses local date. */
export function shouldSnow(now: Date = new Date(), rand: () => number = Math.random): boolean {
  if (now.getMonth() !== 11) return false;
  const day = now.getDate();
  if (day === 25) return true;
  if (day >= 1 && day <= 24) return rand() < 0.05;
  return false;
}

export function isChristmasDay(now: Date = new Date()): boolean {
  return now.getMonth() === 11 && now.getDate() === 25;
}

/** `?snow=1` → true, `?snow=0` → false, anything else → null (no override). */
export function snowOverride(search: string): boolean | null {
  const v = new URLSearchParams(search).get("snow");
  if (v === "1") return true;
  if (v === "0") return false;
  return null;
}

interface Flake {
  x: number;
  y: number;
  r: number;
  vy: number;
  drift: number;
  freq: number;
  phase: number;
  alpha: number;
}

let started = false;

/** Call once at startup. No-ops on later calls (so route changes never re-roll). */
export function initSnow(): void {
  if (started || typeof document === "undefined") return;
  started = true;
  const on = snowOverride(location.search) ?? shouldSnow();
  if (on) startCanvas();
}

function startCanvas(): void {
  const canvas = document.createElement("canvas");
  canvas.setAttribute("aria-hidden", "true");
  Object.assign(canvas.style, {
    position: "fixed",
    top: "0",
    left: "0",
    width: "100%",
    height: "100%",
    zIndex: "0",
    pointerEvents: "none",
  });
  document.body.prepend(canvas);
  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  const readColor = () =>
    getComputedStyle(document.documentElement).getPropertyValue("--snowflake").trim() || "#fff";
  let flakeColor = readColor();
  const scheme = window.matchMedia("(prefers-color-scheme: dark)");
  scheme.addEventListener("change", () => {
    flakeColor = readColor();
  });

  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const count = reduced ? 40 : 120;
  const speed = reduced ? 0.35 : 1;

  let w = 0;
  let h = 0;
  const resize = () => {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    w = window.innerWidth;
    h = window.innerHeight;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  };
  resize();
  window.addEventListener("resize", resize);

  const flakes: Flake[] = Array.from({ length: count }, () => {
    const r = 1 + Math.random() * 3;
    return {
      x: Math.random() * w,
      y: Math.random() * h,
      r,
      vy: (0.3 + r * 0.35 + Math.random() * 0.4) * speed,
      drift: (0.2 + Math.random() * 0.6) * speed,
      freq: 0.3 + Math.random() * 0.9,
      phase: Math.random() * Math.PI * 2,
      alpha: 0.35 + Math.random() * 0.5,
    };
  });

  let raf = 0;
  let last = 0;
  const frame = (t: number) => {
    const dt = last ? Math.min(50, t - last) / 16.67 : 1;
    last = t;
    ctx.clearRect(0, 0, w, h);
    for (const f of flakes) {
      f.y += f.vy * dt;
      f.x += Math.sin(t / 1000 * f.freq + f.phase) * f.drift * dt;
      if (f.y - f.r > h) {
        f.y = -f.r;
        f.x = Math.random() * w;
      }
      if (f.x < -10) f.x = w + 10;
      else if (f.x > w + 10) f.x = -10;
      ctx.beginPath();
      ctx.globalAlpha = f.alpha;
      ctx.fillStyle = flakeColor;
      ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
    raf = requestAnimationFrame(frame);
  };

  const start = () => {
    if (raf) return;
    last = 0;
    raf = requestAnimationFrame(frame);
  };
  const stop = () => {
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
  };
  document.addEventListener("visibilitychange", () => (document.hidden ? stop() : start()));
  if (!document.hidden) start();
}
