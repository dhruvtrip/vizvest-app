'use client'

import { MotionConfig } from 'framer-motion'

/**
 * Honours the visitor's reduced-motion setting for every framer-motion
 * animation: movement and scale are dropped, opacity is kept. Only the
 * dashboard uses framer-motion, so only app/dashboard/layout.tsx wraps in this.
 */
export function MotionProvider({ children }: { children: React.ReactNode }) {
  return <MotionConfig reducedMotion="user">{children}</MotionConfig>
}
