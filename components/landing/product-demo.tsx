import { ProductPreview } from './product-preview'

/**
 * The product itself, live, framed on the dark panel directly under the hero.
 * It rises in with CSS at first paint, just after the hero, so it never waits
 * for JavaScript and is not painted invisible (see `.t-rise-in`).
 */
export function ProductDemo() {
  return (
    <div className="t-rise-in t-rise-in-after">
      <section aria-label="Product preview" className="mx-auto w-full max-w-shell">
        <div className="panel-texture rounded-4xl p-2.5 sm:p-8 lg:rounded-5xl lg:p-14">
          <ProductPreview />
        </div>
      </section>
    </div>
  )
}
