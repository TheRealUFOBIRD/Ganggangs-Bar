// Tiny promise-based tween clock driven by the render loop.
const active = new Set();

export const ease = {
  linear: (t) => t,
  inOut: (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2),
  out: (t) => 1 - Math.pow(1 - t, 3),
  in: (t) => t * t * t,
  back: (t) => 1 + 2.70158 * Math.pow(t - 1, 3) + 1.70158 * Math.pow(t - 1, 2),
};

export function updateTweens(dt) {
  for (const tw of active) {
    tw.t += dt;
    const k = Math.min(tw.t / tw.d, 1);
    tw.fn(tw.ease(k));
    if (k >= 1) { active.delete(tw); tw.res(); }
  }
}

export function tween(seconds, fn, easing = ease.inOut) {
  return new Promise((res) => active.add({ t: 0, d: Math.max(seconds, 0.0001), fn, ease: easing, res }));
}

export const wait = (seconds) => tween(seconds, () => {});
export const lerp = (a, b, t) => a + (b - a) * t;
