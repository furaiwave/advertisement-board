import { MAX_AMOUNT_CENTS, MIN_AMOUNT_CENTS } from '@packages/shared'

/** Parses what the buyer typed ("12", "12.5", "$12,50") into cents, or null if it is not a valid amount. */
export function parseAmount(text: string): number | null {
    const cleaned = text.replace(/[$\s]/g, '').replace(',', '.')
    if (!/^\d+(\.\d{0,2})?$/.test(cleaned)) return null
    const cents = Math.round(Number(cleaned) * 100)
    return cents >= MIN_AMOUNT_CENTS && cents <= MAX_AMOUNT_CENTS ? cents : null
}
