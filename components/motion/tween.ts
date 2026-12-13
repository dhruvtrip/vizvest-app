/**
 * A number tween on requestAnimationFrame with a cubic-bezier easing, for the
 * few places that animate a value rather than a style (counters, the orbit's
 * playback rate). Styles animate in CSS, see app/styles/transitions.css.
 */

export type Bezier = readonly [number, number, number, number]

/** Returns the easing function for `cubic-bezier(x1, y1, x2, y2)`. */
export function cubicBezier([x1, y1, x2, y2]: Bezier): (t: number) => number {
  const cx = 3 * x1
  const bx = 3 * (x2 - x1) - cx
  const ax = 1 - cx - bx
  const cy = 3 * y1
  const by = 3 * (y2 - y1) - cy
  const ay = 1 - cy - by
  const sampleX = (t: number) => ((ax * t + bx) * t + cx) * t
  const sampleY = (t: number) => ((ay * t + by) * t + cy) * t
  const slopeX = (t: number) => (3 * ax * t + 2 * bx) * t + cx

  // Finds the curve parameter whose x is `x`: Newton steps, then bisection if they stall.
  const solve = (x: number) => {
    let t = x
    for (let i = 0; i < 8; i++) {
      const error = sampleX(t) - x
      if (Math.abs(error) < 1e-6) return t
      const slope = slopeX(t)
      if (Math.abs(slope) < 1e-6) break
      t -= error / slope
    }
    let lo = 0
    let hi = 1
    t = x
    while (hi - lo > 1e-6) {
      if (sampleX(t) < x) lo = t
      else hi = t
      t = (lo + hi) / 2
    }
    return t
  }

  return (t) => (t <= 0 ? 0 : t >= 1 ? 1 : sampleY(solve(t)))
}

interface TweenOptions {
  /** Milliseconds. */
  duration: number
  ease: Bezier
  onUpdate: (value: number) => void
  onComplete?: () => void
}

/** Animates from `from` to `to`. Call `stop()` to cancel; `onComplete` then does not run. */
export function tween(from: number, to: number, { duration, ease, onUpdate, onComplete }: TweenOptions): { stop: () => void } {
  const easing = cubicBezier(ease)
  let frame = 0
  const start = performance.now()
  const step = (now: number) => {
    const progress = duration > 0 ? Math.min(1, (now - start) / duration) : 1
    onUpdate(from + (to - from) * easing(progress))
    if (progress < 1) frame = requestAnimationFrame(step)
    else onComplete?.()
  }
  frame = requestAnimationFrame(step)
  return { stop: () => cancelAnimationFrame(frame) }
}
