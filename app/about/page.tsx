import type { Metadata } from 'next'
import Link from 'next/link'
import { Navbar, Footer } from '@/components/landing'
import { prose } from '@/components/articles/mdx-components'
import { Button } from '@/components/ui/button'
import { pageMetadata } from '@/lib/metadata'
import { ORGANIZATION_ID, SITE_NAME, WEBSITE_ID, absoluteUrl } from '@/lib/site'

export const metadata: Metadata = pageMetadata({
  title: 'About Vizvest: An Independent Trading 212 Portfolio Analyser',
  socialTitle: 'About Vizvest',
  description:
    'Why I built Vizvest, why your Trading 212 data never leaves your device, and how the guides are researched and kept up to date.',
  path: '/about',
})

const section = 'mt-12 border-t border-border pt-12'

const jsonLd = {
  '@context': 'https://schema.org',
  '@graph': [
    {
      '@type': 'AboutPage',
      '@id': `${absoluteUrl('/about')}#page`,
      url: absoluteUrl('/about'),
      name: 'About Vizvest',
      inLanguage: 'en-GB',
      isPartOf: { '@id': WEBSITE_ID },
      about: { '@id': ORGANIZATION_ID },
    },
    {
      '@type': 'Person',
      '@id': `${absoluteUrl('/about')}#founder`,
      name: 'TRIP',
      jobTitle: 'Founder',
      url: absoluteUrl('/about'),
      worksFor: { '@id': ORGANIZATION_ID },
    },
    {
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: SITE_NAME, item: absoluteUrl('/') },
        { '@type': 'ListItem', position: 2, name: 'About', item: absoluteUrl('/about') },
      ],
    },
  ],
}

export default function AboutPage() {
  return (
    <div className="relative overflow-x-clip">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }} />
      <div className="page-glow" aria-hidden="true" />
      <Navbar />
      <main id="main-content" className="relative px-4 pb-28 pt-32 lg:pb-section lg:pt-40">
        <div className="mx-auto w-full max-w-prose">
          <header className="t-rise-in">
            <h1 className="text-[2rem] font-light leading-[2.375rem] tracking-[-0.035em] text-foreground sm:text-[2.5rem] sm:leading-[2.875rem] lg:text-5xl lg:leading-[3.375rem]">
              About Vizvest
            </h1>
            <p className="text-lead mt-6">
              Vizvest is a free portfolio analyser for Trading&nbsp;212. Drop in the CSV you export from your
              account and you get your realised profit, dividends, fees and trading activity on one dashboard,
              worked out entirely in your browser.
            </p>
          </header>

          <section aria-labelledby="why" className={section}>
            <h2 id="why" className={prose.h2}>
              Why I built it
            </h2>
            <p className={prose.p}>
              I&apos;m TRIP, and I invest with Trading&nbsp;212. I wanted a proper look back at my own account: how
              much I&apos;d earned in dividends since I started, what I&apos;d paid in currency conversion fees, and
              which trades had actually made me money.
            </p>
            <p className={prose.p}>
              All of that is in the CSV that every Trading&nbsp;212 account can export. It&apos;s just hard to read
              as a spreadsheet, so I built Vizvest to read it for me.
            </p>
          </section>

          <section aria-labelledby="privacy" className={section}>
            <h2 id="privacy" className={prose.h2}>
              Privacy comes first
            </h2>
            <p className={prose.p}>
              A file of every trade you&apos;ve made says a lot about you. I didn&apos;t want it sitting on anyone&apos;s
              server, mine included, so Vizvest never sends it to one. Your CSV is read by code running on your
              device, and your trades, holdings and figures stay there. There&apos;s no account, no database and no
              Trading&nbsp;212 login, and refreshing the page clears everything.
            </p>
            <p className={prose.p}>
              Keeping everything on your device means Vizvest only knows what&apos;s in your file. It has no live
              prices, so it can&apos;t show what your holdings are worth today. For something this personal, I think
              that&apos;s worth it.
            </p>
            <p className={prose.p}>
              The only thing collected is anonymous usage analytics, and only if you agree to it. The{' '}
              <Link href="/privacy" className={prose.link}>
                privacy policy
              </Link>{' '}
              has the details.
            </p>
          </section>

          <section aria-labelledby="guides" className={section}>
            <h2 id="guides" className={prose.h2}>
              How I write the guides
            </h2>
            <ul className={prose.ul}>
              <li className={prose.li}>
                Facts about Trading&nbsp;212, such as its fees and export format, come from Trading&nbsp;212&apos;s own
                website and help centre, and I link to them in the text.
              </li>
              <li className={prose.li}>
                Every guide shows when it was published and last updated. When Trading&nbsp;212 changes how something
                works, I update the guide.
              </li>
              <li className={prose.li}>
                I don&apos;t write about tax. For anything tax-related, speak to a qualified tax adviser.
              </li>
              <li className={prose.li}>
                Worked examples use made-up numbers and say so. I don&apos;t invent statistics or quotes.
              </li>
              <li className={prose.li}>
                The guides are general information, not financial or tax advice. See the{' '}
                <Link href="/terms" className={prose.link}>
                  terms of use
                </Link>
                .
              </li>
            </ul>
          </section>

          <section aria-labelledby="independent" className={section}>
            <h2 id="independent" className={prose.h2}>
              Independent of Trading 212
            </h2>
            <p className={prose.p}>
              Vizvest is my own independent project. It isn&apos;t affiliated with, endorsed by or sponsored by
              Trading&nbsp;212. &ldquo;Trading&nbsp;212&rdquo; is a trademark of its owner, and I use the name only
              to describe the export files Vizvest reads.
            </p>
          </section>

          <div className="mt-12 flex flex-col gap-2 border-t border-border pt-12 sm:flex-row">
            <Button asChild>
              <Link href="/dashboard">Open the dashboard</Link>
            </Button>
            <Button asChild variant="outline">
              <Link href="/articles">Read the guides</Link>
            </Button>
          </div>
        </div>
      </main>
      <Footer />
    </div>
  )
}
