import { ROOT, appendQuadrant, qx, qy, quadrantOf, splitLast, type CellPath, type Quadrant } from '@packages/shared'

/**
 * Where the view is: its centre at (cx, cy) of the cell `anchor`, which is `size` pixels wide.
 * Zooming in moves the anchor down a level each time it doubles, so there is no deepest zoom: the
 * numbers stay small while the path just gets longer.
 */
export interface Camera {
    readonly anchor: CellPath
    readonly cx: number
    readonly cy: number
    readonly size: number
}

export type CameraUpdate = (current: Camera) => Camera

export const DESCEND_AT = 4096
export const ASCEND_AT = 1024
const ROOT_MIN_SIZE = 256

export const ROOT_CAMERA: Camera = { anchor: ROOT, cx: 0.5, cy: 0.5, size: 1024 }

const clamp01 = (v: number): number => Math.min(Math.max(v, 0), 1 - Number.EPSILON)

/**
 * The cell `dx` to the right and `dy` down from `path`, among cells of its size. Counts on the
 * path's own digits, so it is exact at any depth. `offX` / `offY` say which side of the board it
 * would fall off (-1, 0 or 1); it then stops at the last cell there.
 */
function neighbour(path: CellPath, dx: number, dy: number): { path: CellPath; offX: number; offY: number } {
    let i = path.length
    let changed = ''
    while (i > 0 && (dx !== 0 || dy !== 0)) {
        i--
        const q = path[i] as Quadrant
        const x = qx(q) + dx
        const y = qy(q) + dy
        dx = Math.floor(x / 2)
        dy = Math.floor(y / 2)
        changed = quadrantOf(x - 2 * dx === 1, y - 2 * dy === 1) + changed
    }
    let moved = (path.slice(0, i) + changed) as CellPath
    if (dx !== 0 || dy !== 0) {
        const stop = (bit: 0 | 1, off: number): boolean => (off === 0 ? bit === 1 : off > 0)
        moved = Array.from(moved as string, (q) => quadrantOf(stop(qx(q as Quadrant), dx), stop(qy(q as Quadrant), dy))).join('') as CellPath
    }
    return { path: moved, offX: Math.sign(dx), offY: Math.sign(dy) }
}

/** The same view with its anchor back in range: the cell under the centre, a comfortable size on screen. */
export function rebase(c: Camera): Camera {
    let { anchor, cx, cy, size } = c
    for (let up = splitLast(anchor); up && size < ASCEND_AT; up = splitLast(anchor)) {
        anchor = up.parent
        cx = (cx + qx(up.last)) / 2
        cy = (cy + qy(up.last)) / 2
        size *= 2
    }
    const dx = Math.floor(cx)
    const dy = Math.floor(cy)
    if (dx !== 0 || dy !== 0) {
        const to = neighbour(anchor, dx, dy)
        anchor = to.path
        // Off the board: stop at its edge.
        cx = to.offX === 0 ? clamp01(cx - dx) : clamp01(to.offX)
        cy = to.offY === 0 ? clamp01(cy - dy) : clamp01(to.offY)
    }
    while (size > DESCEND_AT) {
        const q = quadrantOf(cx >= 0.5, cy >= 0.5)
        anchor = appendQuadrant(anchor, q)
        cx = cx * 2 - qx(q)
        cy = cy * 2 - qy(q)
        size /= 2
    }
    return { anchor, cx, cy, size: anchor.length === 0 ? Math.max(size, ROOT_MIN_SIZE) : size }
}

export const panBy = (c: Camera, dx: number, dy: number): Camera => rebase({ ...c, cx: c.cx - dx / c.size, cy: c.cy - dy / c.size })

export function zoomAt(c: Camera, factor: number, dx: number, dy: number): Camera {
    const size = c.size * factor
    return rebase({
        anchor: c.anchor,
        size,
        cx: c.cx + dx / c.size - dx / size,
        cy: c.cy + dy / c.size - dy / size,
    })
}

/** On-screen size an ad gets when the camera jumps to it from search. */
const FOCUS_SIZE = 320

/** A camera centred on the cell at `path`, showing it FOCUS_SIZE pixels wide. */
export const focusOn = (path: CellPath): Camera => rebase({ anchor: path, cx: 0.5, cy: 0.5, size: FOCUS_SIZE })

/**
 * Where the board's edges are on screen, measured from the anchor upwards. Stops climbing once
 * every edge is far outside the view, so the numbers stay small and exact even 48 levels deep
 * (adding up the full offsets there would lose whole pixels to rounding).
 */
function boardEdges(c: Camera, w: number, h: number) {
    const left0 = w / 2 - c.cx * c.size
    const top0 = h / 2 - c.cy * c.size
    let l = 0, r = 0, t = 0, b = 0
    let size = c.size
    let path: string = c.anchor
    const far = 2 * Math.max(w, h)
    while (path.length > 0 && !(l > far && r > far && t > far && b > far)) {
        const q = path.slice(-1) as Parameters<typeof qx>[0]
        if (qx(q)) l += size
        else r += size
        if (qy(q)) t += size
        else b += size
        size *= 2
        path = path.slice(0, -1)
    }
    if (path.length > 0) return null // every edge is off screen
    return { left: left0 - l, top: top0 - t, size }
}

/**
 * Keeps the board filling the whole view: no zooming out past "the board covers the screen",
 * no panning past its edges. The board has no visible frame; this is what makes it borderless.
 */
export function fitView(c: Camera, w: number, h: number): Camera {
    if (w <= 0 || h <= 0) return c
    const edges = boardEdges(c, w, h)
    if (!edges) return c
    const cover = Math.max(w, h)
    if (edges.size < cover * (1 - 1e-9)) {
        // Zoom in around the view's centre until it covers, then fix the edges.
        return fitView(zoomAt(c, cover / edges.size, 0, 0), w, h)
    }
    const right = edges.left + edges.size
    const bottom = edges.top + edges.size
    const dx = edges.left > 0 ? -edges.left : right < w ? w - right : 0
    const dy = edges.top > 0 ? -edges.top : bottom < h ? h - bottom : 0
    return dx || dy ? panBy(c, dx, dy) : c
}
