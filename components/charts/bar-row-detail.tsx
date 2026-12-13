'use client'

import { AnimatePresence, motion } from 'framer-motion'

const EASE = [0.22, 1, 0.36, 1] as const

/**
 * The inline detail under a selected bar row: it opens to its height and
 * fades in. Split from bar-rows.tsx and loaded on demand, because only the
 * dashboard uses it and it needs framer-motion; the landing page's charts
 * then do not load framer-motion at all.
 */
export default function BarRowDetail({
  open,
  reduced,
  children,
}: {
  open: boolean
  reduced: boolean
  children: React.ReactNode
}) {
  return (
    <AnimatePresence initial={false}>
      {open ? (
        <motion.div
          key="detail"
          className="col-span-full overflow-hidden"
          initial={reduced ? { opacity: 0 } : { height: 0, opacity: 0 }}
          animate={reduced ? { opacity: 1 } : { height: 'auto', opacity: 1 }}
          exit={reduced ? { opacity: 0, transition: { duration: 0.15 } } : { height: 0, opacity: 0, transition: { duration: 0.15, ease: EASE } }}
          transition={{ duration: 0.3, ease: EASE }}
        >
          <div className="pb-2 pt-1">{children}</div>
        </motion.div>
      ) : null}
    </AnimatePresence>
  )
}
