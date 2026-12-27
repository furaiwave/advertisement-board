import { MAX_AD_DEPTH, MAX_DEPTH, cellXY, nearby, prefixOf, qx, qy, type CellPath, type Quadrant } from '@packages/shared'

/*
 * Exact positions at any zoom. The camera's anchor cell may be hundreds of levels down, where an
 * ad's edge is 2^hundreds pixels away and ordinary numbers would be off by whole screens. So cell
 * coordinates are subtracted as big integers first; what is left near the view is small and exact.
 */

/** Past this many levels ordinary numbers can no longer hold a cell's coordinates. */
export const isDeep = (anchor: CellPath): boolean => anchor.length > MAX_DEPTH

const bits = (path: CellPath, bit: (q: Quadrant) => 0 | 1): bigint => {
    let s = '0b0'
    for (const q of path as string) s += bit(q as Quadrant)
    return BigInt(s)
}

let last: { path: CellPath; x: bigint; y: bigint } | null = null
/** Grid coordinates of the anchor, kept from one call to the next: a frame asks many times. */
const anchorXY = (path: CellPath) => (last?.path === path ? last : (last = { path, x: bits(path, qx), y: bits(path, qy) }))

/** 2^this times an ad's coordinate is still an ordinary number, and exact. */
const SAFE_SHIFT = 900

/** Position `v` (in units of a cell at grid coordinate `home`, `levels` above the anchor) in anchor cells from the anchor. */
function fromAnchor(v: number, home: number, levels: number, anchor: bigint): number {
    const shift = Math.min(levels, SAFE_SHIFT)
    const scaled = v * 2 ** shift
    const whole = Math.floor(scaled)
    const cells = (BigInt(whole) << BigInt(levels - shift)) + (BigInt(home) << BigInt(levels)) - anchor
    return Number(cells) + (scaled - whole)
}

/** The point (x, y) of cell `home` in units of the anchor cell, from its corner. Far away it may be ±Infinity. */
export function pointFromAnchor(anchor: CellPath, home: CellPath, x: number, y: number): { x: number; y: number } {
    const a = anchorXY(anchor)
    const h = cellXY(home)
    const levels = anchor.length - home.length
    return { x: fromAnchor(x, h.x, levels, a.x), y: fromAnchor(y, h.y, levels, a.y) }
}

/** Where the point (cx, cy) of the anchor cell lies in cell `home`, 0..1 across it. */
export function withinCell(anchor: CellPath, cx: number, cy: number, home: CellPath): { x: number; y: number } {
    const d = home.length
    const at = cellXY(prefixOf(anchor, d))
    const h = cellXY(home)
    let x = 0
    let y = 0
    let scale = 1
    // 60 levels fill an ordinary number; deeper ones would not change it.
    for (const q of anchor.slice(d, d + 60) as string) {
        scale /= 2
        x += qx(q as Quadrant) * scale
        y += qy(q as Quadrant) * scale
    }
    if (anchor.length - d <= 60) {
        x += cx * scale
        y += cy * scale
    }
    return { x: at.x - h.x + x, y: at.y - h.y + y }
}

let lastHomes: { near: CellPath; cells: readonly CellPath[] } | null = null
/** Home cells of every ad that can reach a deep view: ads never live deeper than MAX_AD_DEPTH. */
export function homesNear(anchor: CellPath): readonly CellPath[] {
    const near = prefixOf(anchor, MAX_AD_DEPTH)
    if (lastHomes?.near !== near) {
        const q = nearby(near)
        lastHomes = { near, cells: [...q.cells, ...q.prefixes] }
    }
    return lastHomes.cells
}
