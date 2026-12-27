import type { AdDto } from '@packages/shared'
import { hashOf } from './random'

/* How an ad hangs on the cork: how crooked it is, and where its pins go. The same every time. */

/** Most an ad hangs crooked, in radians (about 2.4°). */
export const MAX_TILT = 0.042
/** An ad this share of the view hangs fully tilted; at STRAIGHT it is upright, as if you had stepped up to it. */
const TILTED = 0.2
const STRAIGHT = 0.6

/**
 * The angle an ad `w` × `h` pixels large is drawn at in a `vw` × `vh` view. It straightens as you
 * zoom in, so nothing is crooked up close, and big rectangles can be drawn just by their visible part.
 */
export function tiltOf(ad: AdDto, w: number, h: number, vw: number, vh: number): number {
    const share = Math.max(w / vw, h / vh)
    if (share >= STRAIGHT) return 0
    const angle = ((hashOf(ad.id) % 2001) / 1000 - 1) * MAX_TILT
    return angle * Math.min((STRAIGHT - share) / (STRAIGHT - TILTED), 1)
}

export interface Pin {
    /** Centre, from the ad's top-left corner. */
    readonly x: number
    readonly y: number
    readonly r: number
}

/** Ads with a shorter side than this are too small on screen for a pin. */
const MIN_PINNED_PX = 9
const PIN_MAX_R = 9
/** Wider than this, a sheet needs a pin at each end. */
const BANNER = 1.8

/** Pins at the top edge, in pixels: they stop growing once they are pin-sized, so they never hide a logo. */
export function pinsFor(ad: AdDto, w: number, h: number): Pin[] {
    const short = Math.min(w, h)
    if (short < MIN_PINNED_PX) return []
    const r = Math.min(Math.max(short * 0.075, 1.5), PIN_MAX_R)
    const y = r * 1.35
    if (w / h >= BANNER) return [{ x: r * 1.7, y, r }, { x: w - r * 1.7, y, r }]
    // Nobody hits the exact middle.
    const off = ((hashOf(`${ad.id}pin`) % 101) / 100 - 0.5) * 0.14
    return [{ x: w * (0.5 + off), y, r }]
}
