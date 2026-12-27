/** Smallest contribution: $2. */
export const MIN_AMOUNT_CENTS = 200

/** Largest single contribution we accept: $100,000. */
export const MAX_AMOUNT_CENTS = 10_000_000

/** Handy steps for the amount picker: every 4× the amount doubles a logo's width. */
export const SIZE_STEP = 4

export const formatUsd = (cents: number): string =>
    `$${(cents / 100).toLocaleString('en-US', { minimumFractionDigits: cents % 100 === 0 ? 0 : 2, maximumFractionDigits: 2 })}`
