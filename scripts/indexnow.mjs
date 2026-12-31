// Tells IndexNow search engines (Bing, Yandex, Seznam, Naver) which URLs exist,
// so new guides reach Bing (and the ChatGPT search, Copilot and DuckDuckGo results built on it) quickly.
// Usage: node scripts/indexnow.mjs [url ...]   With no URLs, submits every URL in /sitemap.txt.
// The key file lives at public/<key>.txt and must be deployed before this runs.

const SITE = 'https://www.vizvest.cc'
const KEY = '55bde4f07d6d9f265d3a4ceb90c9e09a'
const ENDPOINT = 'https://api.indexnow.org/indexnow'

async function sitemapUrls() {
  const res = await fetch(`${SITE}/sitemap.txt`)
  if (!res.ok) throw new Error(`sitemap.txt returned ${res.status}`)
  return (await res.text())
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.startsWith(`${SITE}/`) || line === SITE)
}

async function main() {
  const args = process.argv.slice(2)
  const urlList = args.length > 0 ? args : await sitemapUrls()
  if (urlList.length === 0) throw new Error('No URLs to submit')

  const keyRes = await fetch(`${SITE}/${KEY}.txt`)
  if (!keyRes.ok || (await keyRes.text()).trim() !== KEY) {
    throw new Error(`Key file ${SITE}/${KEY}.txt is not live yet`)
  }

  const res = await fetch(ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
    body: JSON.stringify({
      host: new URL(SITE).host,
      key: KEY,
      keyLocation: `${SITE}/${KEY}.txt`,
      urlList,
    }),
  })
  // 200 and 202 both mean accepted.
  console.log(`IndexNow: ${res.status} for ${urlList.length} URLs`)
  if (res.status !== 200 && res.status !== 202) {
    console.error(await res.text())
    process.exit(1)
  }
}

main().catch((error) => {
  console.error(error.message)
  process.exit(1)
})
