import { ROOT, type AdBox, type CellPath } from '@packages/shared'
import { fitView, panBy, rebase, zoomAt, type Camera } from './camera'
import { pointOnScreen } from './geometry'

/** Where the camera should end up: the point (cx, cy) of cell `path` centred, the cell `sizePx` wide. */
export interface FlightTarget {
    readonly path: CellPath
    readonly cx: number
    readonly cy: number
    readonly sizePx: number
}

/** On-screen long side an ad gets when you fly to it from search. */
const FOCUS_PX = 320

/** The whole board, filling the view. */
export const homeTarget = (w: number, h: number): FlightTarget => ({ path: ROOT, cx: 0.5, cy: 0.5, sizePx: Math.max(w, h) })

/** An ad, centred and FOCUS_PX on its long side. */
export const adTarget = (b: AdBox): FlightTarget => ({
    path: b.path,
    cx: b.x + b.w / 2,
    cy: b.y + b.h / 2,
    sizePx: FOCUS_PX / Math.max(b.w, b.h),
})

/** Time constant of the glide: the remaining distance shrinks by e every this many ms. */
const TAU_MS = 130
/** Longest a flight may take before it snaps into place. */
export const MAX_FLIGHT_MS = 2400

/** Most levels to zoom in one frame: 2^this is still an ordinary number, from any depth. */
const MAX_STEP = 500

/** The target's offset from the view centre, and how many levels (doublings) of zoom are left to reach its size. */
function where(c: Camera, w: number, h: number, t: FlightTarget) {
    const p = pointOnScreen(c, w, h, t.path, t.cx, t.cy)
    // In levels, not pixels: from deep inside, the size in pixels is too big for a number.
    const levels = Math.log2(t.sizePx / c.size) - (c.anchor.length - t.path.length)
    return { ox: p.x - w / 2, oy: p.y - h / 2, levels }
}

/**
 * One frame of a camera flight. Far targets are reached the way you would by hand: zoom out
 * until the target is on screen, then glide in while centring it. Close ones just glide.
 */
export function flightStep(c: Camera, w: number, h: number, t: FlightTarget, dtMs: number): Camera {
    const { ox, oy, levels: left } = where(c, w, h, t)
    const dist = Math.hypot(ox, oy)
    const view = Math.max(w, h)
    const f = 1 - Math.exp(-dtMs / TAU_MS)

    if (dist > view * 0.75) {
        // Out of sight: zoom out around the centre, faster the farther it is (about half a second for any distance).
        const levels = Math.max(4, Math.log2(dist / view) * 3)
        return fitView(zoomAt(c, 2 ** -Math.min((levels * dtMs) / 1000, MAX_STEP), 0, 0), w, h)
    }
    // Zoom around the target itself, so it does not drift away while growing, and centre it.
    const zoom = 2 ** Math.max(left * f, -MAX_STEP)
    return fitView(panBy(zoomAt(c, zoom, ox, oy), -ox * f, -oy * f), w, h)
}

/** True once the target is centred and sized to within a pixel. */
export function flightDone(c: Camera, w: number, h: number, t: FlightTarget): boolean {
    const { ox, oy, levels } = where(c, w, h, t)
    return Math.abs(levels) < 0.006 && Math.hypot(ox, oy) < 0.5
}

/** The exact final camera a flight snaps to (kept inside the board). */
export const flightEnd = (t: FlightTarget, w: number, h: number): Camera =>
    fitView(rebase({ anchor: t.path, cx: t.cx, cy: t.cy, size: t.sizePx }), w, h)
