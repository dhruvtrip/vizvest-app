import type { PostHog, Properties } from 'posthog-js'

/**
 * The one way components talk to PostHog.
 *
 * posthog-js is about 165 KiB, so `instrumentation-client.ts` loads it only
 * after the page's `load` event and an idle moment, to keep it off the main
 * thread while the page starts. Until then, calls made here wait in a short
 * queue and run, in order, as soon as PostHog is ready. Captures keep the time
 * they happened. Consent still decides what is sent: PostHog is initialised
 * with the saved choice and the `before_send` scrubbing in
 * `lib/posthog-privacy.ts`, and every queued call runs through it.
 *
 * Accepted trade-off: a visitor who leaves, or an error thrown, before PostHog
 * has loaded is not recorded.
 */

const ENABLED = Boolean(process.env.NEXT_PUBLIC_POSTHOG_KEY)
// Enough for anything a visitor can do in the first seconds; older calls are dropped beyond it.
const MAX_QUEUED = 50

let client: PostHog | null = null
let failed = false
const queue: ((posthog: PostHog) => void)[] = []

function run(task: (posthog: PostHog) => void) {
  try {
    task(client as PostHog)
  } catch (error) {
    console.debug('PostHog call failed', error)
  }
}

/** Runs `task` with PostHog now if it is ready, otherwise once it is. */
export function withPostHog(task: (posthog: PostHog) => void): void {
  if (typeof window === 'undefined' || !ENABLED || failed) return
  if (client) {
    run(task)
    return
  }
  if (queue.length >= MAX_QUEUED) queue.shift()
  queue.push(task)
}

/** Records a product event. Never pass portfolio data in `properties`. */
export function capture(event: string, properties?: Properties): void {
  const timestamp = new Date()
  withPostHog((posthog) => {
    posthog.capture(event, properties, { timestamp })
  })
}

/** Called once by `instrumentation-client.ts` after `posthog.init`. */
export function setPostHogClient(posthog: PostHog): void {
  client = posthog
  for (const task of queue.splice(0)) run(task)
}

/** Called if posthog-js could not be loaded: drop what is waiting and stop queueing. */
export function postHogUnavailable(): void {
  failed = true
  queue.length = 0
}
