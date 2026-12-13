import { filterSensitiveProperties, validateEvent, scrubExceptionProperties, getConsentStatus } from '@/lib/posthog-privacy'
import { postHogUnavailable, setPostHogClient } from '@/lib/analytics'

// posthog-js is loaded late, so it does not compete with the page for the
// main thread while it starts: after the `load` event, at the next idle moment
// (or after IDLE_TIMEOUT_MS at the latest). Calls made before then wait in
// `lib/analytics.ts`. A visitor who leaves, or an error thrown, before this
// runs is not recorded; that is the accepted cost.
const IDLE_TIMEOUT_MS = 2000

async function startPostHog(key: string) {
  const { default: posthog } = await import('posthog-js')

  const isLocalhost = window.location.hostname === 'localhost' ||
    window.location.hostname === '127.0.0.1' ||
    window.location.hostname === 'localhost:3000'

  const savedConsent = getConsentStatus()

  posthog.init(key, {
    api_host: isLocalhost ? process.env.NEXT_PUBLIC_POSTHOG_HOST! : '/ingest',
    ui_host: process.env.NEXT_PUBLIC_POSTHOG_HOST,
      defaults: '2025-11-30',

      // Privacy & GDPR Compliance Settings
      autocapture: false,
      capture_pageview: true,
      capture_pageleave: true,

      // Disable session recording to protect sensitive portfolio data
      disable_session_recording: true,

      // GDPR: Only opt out if user has explicitly declined.
      // Before consent decision, allow anonymous tracking (no cookies/localStorage)
      // with personal data stripped by the before_send hook.
      opt_out_capturing_by_default: savedConsent === 'rejected',

      // GDPR: Use memory-only persistence until user consents (no cookies or localStorage).
      // This ensures no persistent identifiers are stored without explicit consent.
      persistence: savedConsent === 'accepted' ? 'localStorage+cookie' : 'memory',

      // Exception capture is still enabled for error tracking (but sanitized)
      capture_exceptions: true,
      debug: false,

      before_send: (event) => {
        if (!event) {
          return event
        }

        const hasConsented = getConsentStatus() === 'accepted'

        // 1. Strip exception messages/stack traces (keep only the error type).
        // 2. Strip sensitive property keys + mask financial-looking values.
        // 3. Remove IP.
        // 4. Final guard: drop only if a sensitive key somehow survived.
        let processed = scrubExceptionProperties(event)
        processed = filterSensitiveProperties(processed, hasConsented)

        if (processed.properties) {
          delete processed.properties.$ip
        }

        if (!validateEvent(processed)) {
          return null
        }

        return processed
      },

      // After PostHog is loaded, apply saved consent decision
      loaded: (posthog) => {
        // Tag every event with environment + consent state so traffic can be
        // segmented. `consent_state: 'anonymous'` marks the cookieless,
        // pre-decision events (which otherwise show up as an unattributable
        // "Unknown" channel); it flips to 'accepted' when the user opts in.
        posthog.register({
          environment: isLocalhost ? 'localhost' : 'production',
          consent_state: savedConsent === 'accepted' ? 'accepted' : 'anonymous',
        })

        if (savedConsent === 'rejected') {
          posthog.opt_out_capturing()
        }
      },
    })

  setPostHogClient(posthog)
}

if (typeof window !== 'undefined' && process.env.NEXT_PUBLIC_POSTHOG_KEY) {
  const key = process.env.NEXT_PUBLIC_POSTHOG_KEY
  const start = () => {
    startPostHog(key).catch((error) => {
      console.debug('PostHog could not be loaded', error)
      postHogUnavailable()
    })
  }
  const whenIdle = () => {
    if ('requestIdleCallback' in window) {
      window.requestIdleCallback(start, { timeout: IDLE_TIMEOUT_MS })
    } else {
      setTimeout(start, 1)
    }
  }

  if (document.readyState === 'complete') {
    whenIdle()
  } else {
    window.addEventListener('load', whenIdle, { once: true })
  }
}
