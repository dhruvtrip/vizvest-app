import { afterEach, describe, expect, it, vi } from 'vitest'
import type { PostHog } from 'posthog-js'

async function load(key: string | undefined) {
  vi.resetModules()
  vi.stubEnv('NEXT_PUBLIC_POSTHOG_KEY', key ?? '')
  return import('./analytics')
}

function fakePostHog() {
  return { capture: vi.fn(), opt_out_capturing: vi.fn() } as unknown as PostHog & {
    capture: ReturnType<typeof vi.fn>
    opt_out_capturing: ReturnType<typeof vi.fn>
  }
}

afterEach(() => {
  vi.unstubAllEnvs()
  vi.useRealTimers()
})

describe('analytics queue', () => {
  it('holds calls until PostHog is ready, then runs them in order with their own time', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-01-02T03:04:05Z'))
    const analytics = await load('phc_test')
    analytics.capture('first', { location: 'hero_section' })
    analytics.withPostHog((ph) => ph.opt_out_capturing())
    vi.setSystemTime(new Date('2026-01-02T03:04:09Z'))

    const ph = fakePostHog()
    analytics.setPostHogClient(ph)

    expect(ph.capture).toHaveBeenCalledWith('first', { location: 'hero_section' }, { timestamp: new Date('2026-01-02T03:04:05Z') })
    expect(ph.opt_out_capturing).toHaveBeenCalledTimes(1)
    expect(ph.capture.mock.invocationCallOrder[0]).toBeLessThan(ph.opt_out_capturing.mock.invocationCallOrder[0])

    analytics.capture('second')
    expect(ph.capture).toHaveBeenCalledTimes(2)
  })

  it('keeps only the newest calls when PostHog takes long to load', async () => {
    const analytics = await load('phc_test')
    for (let i = 0; i < 60; i++) analytics.capture(`event_${i}`)
    const ph = fakePostHog()
    analytics.setPostHogClient(ph)
    expect(ph.capture).toHaveBeenCalledTimes(50)
    expect(ph.capture.mock.calls[0][0]).toBe('event_10')
  })

  it('does nothing without a PostHog key', async () => {
    const analytics = await load(undefined)
    analytics.capture('ignored')
    const ph = fakePostHog()
    analytics.setPostHogClient(ph)
    expect(ph.capture).not.toHaveBeenCalled()
  })

  it('drops waiting calls if posthog-js cannot be loaded', async () => {
    const analytics = await load('phc_test')
    analytics.capture('lost')
    analytics.postHogUnavailable()
    analytics.capture('also lost')
    const ph = fakePostHog()
    analytics.setPostHogClient(ph)
    expect(ph.capture).not.toHaveBeenCalled()
  })

  it('a failing call does not stop the rest', async () => {
    const analytics = await load('phc_test')
    analytics.withPostHog(() => {
      throw new Error('boom')
    })
    analytics.capture('after')
    const ph = fakePostHog()
    const debug = vi.spyOn(console, 'debug').mockImplementation(() => {})
    analytics.setPostHogClient(ph)
    expect(ph.capture).toHaveBeenCalledTimes(1)
    debug.mockRestore()
  })
})
