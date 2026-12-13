'use client'

import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { readCssMs } from './css-time'

/**
 * `enter`: just mounted, drawn in its hidden state so the opening transition
 * has a start. `open`: shown. `exit`: closing, still mounted until the
 * closing transition has run.
 */
export type PresenceState = 'enter' | 'open' | 'exit'

/**
 * Keeps an element mounted while its CSS closing transition runs, and gives
 * its opening transition a starting frame. Put `data-state={state}` on the
 * element, style the three states in CSS and pass the CSS variable that holds
 * the closing duration.
 *
 * With `initial: false` an element that is open on the first render skips
 * the opening transition.
 */
export function usePresence<T extends HTMLElement>(
  open: boolean,
  { exitDuration, initial = true }: { exitDuration: string; initial?: boolean }
) {
  const ref = useRef<T>(null)
  const [mounted, setMounted] = useState(open)
  const [state, setState] = useState<PresenceState>(open && !initial ? 'open' : 'enter')

  useEffect(() => {
    if (open) {
      setMounted(true)
      setState((current) => (current === 'exit' ? 'open' : current))
    } else {
      setState((current) => (current === 'enter' && !mounted ? current : 'exit'))
    }
    // `mounted` is read only to tell a first closed render from a close.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  // Entering: the hidden state has been laid out, so switching to `open`
  // now runs the opening transition.
  useLayoutEffect(() => {
    if (!mounted || state !== 'enter' || !open) return
    ref.current?.getBoundingClientRect()
    setState('open')
  }, [mounted, state, open])

  // Exiting: unmount once the closing transition has had its time.
  useEffect(() => {
    if (state !== 'exit') return
    const el = ref.current
    const ms = el ? readCssMs(el, exitDuration, 150) : 0
    const timer = window.setTimeout(() => {
      setMounted(false)
      setState('enter')
    }, ms)
    return () => window.clearTimeout(timer)
  }, [state, exitDuration])

  return { ref, mounted, state }
}
