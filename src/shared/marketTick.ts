// Order prices since CCP's 2023 tick-size change: a price keeps at most four significant digits, so the step
// between valid prices grows with the price (100 ISK at 446,900; 0.1 ISK at 999.9), never under 0.01 ISK.

/** The step between valid prices at this price. */
export function priceTick(price: number): number {
  if (!(price > 0)) return 0.01
  const tick = 10 ** (Math.floor(Math.log10(price) + 1e-12) - 3)
  return Math.max(0.01, tick)
}

const round = (x: number): number => Math.round(x * 100) / 100

/**
 * The price that puts an order first: the highest valid price under the lowest sell, or the lowest valid price over
 * the highest buy. Null when nothing valid is left under it (a sell at 0.01 ISK).
 */
export function beatPrice(best: number, isBuy: boolean): number | null {
  if (isBuy) {
    const t = priceTick(best)
    return round((Math.floor(best / t + 1e-9) + 1) * t)
  }
  // Just under the best price the step can be ten times finer (999.9 under 1,000).
  const t = priceTick(best * (1 - 1e-9))
  const p = round((Math.ceil(best / t - 1e-9) - 1) * t)
  return p >= 0.01 ? p : null
}
