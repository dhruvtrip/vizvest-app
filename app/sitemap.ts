import type { MetadataRoute } from 'next'
import { getSitemapEntries } from '@/lib/sitemap-entries'

// Regenerate hourly so scheduled articles join the sitemap on their publish date.
export const revalidate = 3600

export default function sitemap(): MetadataRoute.Sitemap {
  return getSitemapEntries()
}
