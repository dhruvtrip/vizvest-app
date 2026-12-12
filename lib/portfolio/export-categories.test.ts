import { describe, expect, it } from 'vitest'
import { ACME, GLOBEX, buy, cash, deposit, dividend, load, sell } from './__fixtures__/csv'

describe('export categories', () => {
  it('counts the rows of each category an export can leave out, in any currency', () => {
    const portfolio = load([
      deposit('2023-01-02 09:00:00', 1000),
      deposit('2023-01-03 09:00:00', 1000, { 'Currency (Total)': 'GBP' }),
      buy('2023-01-04 10:00:00', ACME, 10, 10),
      sell('2023-02-04 10:00:00', ACME, 5, 12, 10),
      dividend('2023-03-01 09:00:00', ACME, 1),
      cash('Interest on cash', '2023-03-02 09:00:00', 0.1),
      cash('Lending interest', '2023-03-03 09:00:00', 0.1),
      cash('Withdrawal', '2023-03-04 09:00:00', -10)
    ])
    expect(portfolio.quality.categories).toMatchObject({ trades: 2, deposits: 2, dividends: 1, interest: 2 })
  })

  it('measures holdings from the first buy to the last sale, or to the end of the file while held', () => {
    const portfolio = load([
      deposit('2022-01-01 09:00:00', 5000),
      buy('2022-01-10 10:00:00', ACME, 10, 10),
      sell('2022-06-10 10:00:00', ACME, 10, 12, 20), // closed after 151 days
      buy('2022-03-01 10:00:00', GLOBEX, 1, 10),
      cash('Interest on cash', '2023-01-02 09:00:00', 0.1) // the file's last day: GLOBEX held 307 days
    ])
    expect(portfolio.quality.categories.longestHoldingDays).toBe(307)
  })

  it('leaves out a position the file cannot place as held or closed', () => {
    // Sells more than it shows bought, across more than a year.
    const portfolio = load([buy('2022-01-10 10:00:00', ACME, 1, 10), sell('2023-06-10 10:00:00', ACME, 5, 10, 5)])
    expect(portfolio.positions[0].status).toBe('unknown')
    expect(portfolio.quality.categories.longestHoldingDays).toBe(0)
  })
})
