/**
 * Shared ledger rollup math (D1-449 A2): percent rounding and cache ratios.
 * Aggregate cache percent is summed tokens, not an average of percents.
 */
export function roundPct1(value: number): number {
  return Math.round(value * 1000) / 10
}

/**
 * Read-token cache percent. An explicit 0 read over a positive input is 0.
 * Missing or non-positive input, and negative reads, stay undefined.
 */
export function cachePctFromTokens(
  cacheTokens: number,
  tokensIn: number | null | undefined
): number | undefined {
  if (
    typeof tokensIn !== 'number' ||
    !Number.isFinite(tokensIn) ||
    tokensIn <= 0
  ) {
    return undefined
  }
  if (!Number.isFinite(cacheTokens) || cacheTokens < 0) return undefined
  if (cacheTokens === 0) return 0
  return roundPct1(cacheTokens / tokensIn)
}

/**
 * Percent from summed cache tokens over summed input tokens.
 * Null when the input denominator is absent. Zero only when cached tokens
 * are 0 and input tokens are greater than 0.
 */
export function cachePercentFromTokenSums(
  cacheTokens: number | null | undefined,
  tokensIn: number | null | undefined
): number | null {
  if (
    typeof tokensIn !== 'number' ||
    !Number.isFinite(tokensIn) ||
    tokensIn <= 0
  ) {
    return null
  }
  if (typeof cacheTokens !== 'number' || !Number.isFinite(cacheTokens))
    return null
  if (cacheTokens < 0) return null
  if (cacheTokens === 0) return 0
  return (cacheTokens / tokensIn) * 100
}

export function cacheMissPctFromCost(
  cacheMissUsd: number,
  costUsd: number
): number | undefined {
  if (cacheMissUsd <= 0 || costUsd <= 0) return undefined
  return roundPct1(cacheMissUsd / costUsd)
}

/** @deprecated Use cacheMissPctFromCost — kept for call-site clarity (usd numerator). */
export const cacheMissPctFromUsd = cacheMissPctFromCost
