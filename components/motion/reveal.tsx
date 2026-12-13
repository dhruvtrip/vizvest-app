'use client'

import { useRef, type CSSProperties, type HTMLAttributes } from 'react'
import { cn } from '@/lib/utils'
import { useOnScreen } from './use-on-screen'

interface RevealProps extends HTMLAttributes<HTMLDivElement> {
  /** Seconds to wait before the reveal starts. */
  delay?: number
  /** 600ms with a softer curve, for a block that should land after its neighbours. */
  slow?: boolean
}

/**
 * Section reveal: fade in and rise 20px, once, when 15% is on screen.
 * Under reduced motion the rise is dropped and the fade stays.
 * The transition is CSS (`.t-reveal` in app/styles/transitions.css); this
 * component only says when the block has been seen.
 */
export function Reveal({ delay = 0, slow = false, className, style, children, ...props }: RevealProps) {
  const ref = useRef<HTMLDivElement>(null)
  const shown = useOnScreen(ref, { once: true, amount: 0.15 })

  return (
    <div
      ref={ref}
      data-shown={shown || undefined}
      className={cn('t-reveal', slow && 't-reveal-slow', className)}
      style={delay ? ({ '--reveal-delay': `${delay}s`, ...style } as CSSProperties) : style}
      {...props}
    >
      {children}
    </div>
  )
}
