import { describe, expect, it } from 'vitest'
import { cubicBezier } from './tween'

describe('cubicBezier', () => {
  it('is linear for the linear curve', () => {
    const ease = cubicBezier([0, 0, 1, 1])
    for (const t of [0, 0.1, 0.5, 0.9, 1]) expect(ease(t)).toBeCloseTo(t, 5)
  })

  it('matches a brute-force evaluation of the curve', () => {
    const points = [0, 0, 0.58, 1] as const
    const ease = cubicBezier(points)
    const [x1, y1, x2, y2] = points
    const at = (a: number, b: number, s: number) => 3 * a * s * (1 - s) ** 2 + 3 * b * s ** 2 * (1 - s) + s ** 3
    for (const t of [0.1, 0.25, 0.5, 0.75, 0.9]) {
      let best = 0
      for (let s = 0; s <= 1; s += 1e-5) if (Math.abs(at(x1, x2, s) - t) < Math.abs(at(x1, x2, best) - t)) best = s
      expect(ease(t)).toBeCloseTo(at(y1, y2, best), 4)
    }
    expect(ease(0)).toBe(0)
    expect(ease(1)).toBe(1)
  })

  it('clamps outside 0 to 1 and stays monotonic for an overshooting-free curve', () => {
    const ease = cubicBezier([0.22, 1, 0.36, 1])
    expect(ease(-1)).toBe(0)
    expect(ease(2)).toBe(1)
    let previous = 0
    for (let t = 0; t <= 1; t += 0.01) {
      const value = ease(t)
      expect(value).toBeGreaterThanOrEqual(previous - 1e-9)
      previous = value
    }
  })
})
