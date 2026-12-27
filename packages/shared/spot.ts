import { z } from 'zod'
import { CellPathSchema, prefixOf, qx, qy, quadrantOf, type CellPath, type Quadrant } from './cell'
import { MIN_AMOUNT_CENTS } from './pricing'

/*
 * Free placement. An ad is a rectangle anywhere on the board, in its logo's proportions, with an
 * area set by the amount paid. To stay exact at any zoom depth it is stored against a "home cell"
 * of the board's quadtree: the cell, about as big as the ad, that contains the ad's centre. The
 * rectangle is given in that cell's units (0..1 across the cell), so it may stick out of it by up
 * to half a cell on each side. The grid is only bookkeeping: ads never snap to it.
 */

/** Deepest home cell an ad may have: far below anything a person would zoom to. */
export const MAX_AD_DEPTH = 40
/** Logos wider or taller than this are boxed at this ratio (the logo is fitted inside). */
export const ASPECT_MIN = 1 / 4
export const ASPECT_MAX = 4
/**
 * An ad may sit on top of another only if it is at least this many times smaller (longest side
 * against the other's shortest) and lies wholly inside it: it then shows as you zoom into the big one.
 */
export const NEST_RATIO = 8
/** Side of a square $2 ad, as a fraction of the whole board. */
export const BASE_SIDE = 1 / 128
/** Longest side any ad may have, as a fraction of the board. */
export const MAX_SIDE = 1 / 2

export const AspectSchema = z.number().finite().min(ASPECT_MIN).max(ASPECT_MAX)

export const AdBoxSchema = z
    .object({
        /** Home cell: about the ad's size, containing its centre. */
        path: CellPathSchema.refine((p) => p.length <= MAX_AD_DEPTH),
        /** Top-left corner and size, in units of the home cell. */
        x: z.number().finite().min(-1).max(1),
        y: z.number().finite().min(-1).max(1),
        w: z.number().finite().gt(0).max(1),
        h: z.number().finite().gt(0).max(1),
    })
    .strict()
export type AdBox = z.output<typeof AdBoxSchema>

/** Grid coordinates of a cell among the 2^depth × 2^depth cells of its depth. */
export function cellXY(path: CellPath): { x: number; y: number } {
    let x = 0
    let y = 0
    for (const q of path as string) {
        x = x * 2 + qx(q as Quadrant)
        y = y * 2 + qy(q as Quadrant)
    }
    return { x, y }
}

/** Inverse of cellXY. Uses arithmetic, not bit ops: depths go past 32 bits. */
export function cellAtXY(x: number, y: number, depth: number): CellPath {
    let path = ''
    for (let i = depth - 1; i >= 0; i--) {
        const p = 2 ** i
        path += quadrantOf(Math.floor(x / p) % 2 === 1, Math.floor(y / p) % 2 === 1)
    }
    return path as CellPath
}

/** The ad's rectangle as a fraction of its home cell's side (its "size class"). */
const longSide = (b: AdBox) => Math.max(b.w, b.h)

/** A rectangle in units of the cells at `depth`, measured from the cell (ox, oy) of that depth. */
interface Rect {
    x0: number
    y0: number
    x1: number
    y1: number
}

/**
 * The box in a frame: units of the cells at `depth`, origin at cell (ox, oy) of that depth.
 * Integer parts are subtracted first, so nearby boxes come out exact even 40 levels down.
 */
function inFrame(b: AdBox, depth: number, ox: number, oy: number): Rect {
    const { x, y } = cellXY(b.path)
    const d = b.path.length
    const k = 2 ** (d - depth) // box cells per frame cell, as a divisor (may be < 1)
    const rx = d >= depth ? (x - ox * k) / k : x / k - ox
    const ry = d >= depth ? (y - oy * k) / k : y / k - oy
    return { x0: rx + b.x / k, y0: ry + b.y / k, x1: rx + (b.x + b.w) / k, y1: ry + (b.y + b.h) / k }
}

/** An ad already on the board (or reserved), as a new ad sees it. */
export type Obstacle = AdBox & { readonly stretched?: boolean }

/** The size and price an ad request asks for: the size is never less than the amount buys. */
export function sizeOf(req: { readonly amountCents: number; readonly sizeCents?: number }): { sizeCents: number; stretched: boolean } {
    const paidSize = Math.min(req.amountCents, MAX_SIZE_AMOUNT_CENTS)
    const sizeCents = Math.max(paidSize, req.sizeCents ?? 0)
    return { sizeCents, stretched: sizeCents > paidSize }
}

/**
 * Drawing order: ads with a higher rank lie underneath. That is the ad's area on the board, so
 * smaller ads show on top. A stretched ad (bigger than its price buys) ranks as if NEST_RATIO
 * times longer: full-price ads of any comparable size cover it, yet it still shows on top of a
 * logo so much bigger that it may nest there.
 */
export const drawRank = (b: Obstacle): number =>
    b.w * b.h * 4 ** -b.path.length * (b.stretched ? NEST_RATIO * NEST_RATIO : 1)

/** Whether a new ad `a` may go where it is, given an existing ad (or reservation) `b`. */
export function compatible(a: AdBox, b: AdBox): boolean {
    const depth = a.path.length
    const { x: ox, y: oy } = cellXY(a.path)
    const ra = inFrame(a, depth, ox, oy)
    const rb = inFrame(b, depth, ox, oy)
    const eps = 1e-9 * Math.max(ra.x1 - ra.x0, ra.y1 - ra.y0)
    const overlaps = ra.x0 < rb.x1 - eps && rb.x0 < ra.x1 - eps && ra.y0 < rb.y1 - eps && rb.y0 < ra.y1 - eps
    if (!overlaps) return true
    // Overlapping is fine only for a much smaller ad lying wholly on top of a bigger one.
    const inside = ra.x0 >= rb.x0 - eps && ra.y0 >= rb.y0 - eps && ra.x1 <= rb.x1 + eps && ra.y1 <= rb.y1 + eps
    const aLong = Math.max(ra.x1 - ra.x0, ra.y1 - ra.y0)
    const bShort = Math.min(rb.x1 - rb.x0, rb.y1 - rb.y0)
    return inside && aLong * NEST_RATIO <= bShort * (1 + 1e-9)
}

/**
 * How much of the other ads a new ad `a` would cover, in units of its home cell's area. A much
 * smaller ad lying on top of a big one covers nothing (that is how ads nest).
 */
export function coverage(a: AdBox, others: readonly AdBox[]): number {
    const depth = a.path.length
    const { x: ox, y: oy } = cellXY(a.path)
    const ra = inFrame(a, depth, ox, oy)
    let total = 0
    for (const b of others) {
        if (compatible(a, b)) continue
        const rb = inFrame(b, depth, ox, oy)
        total += (Math.min(ra.x1, rb.x1) - Math.max(ra.x0, rb.x0)) * (Math.min(ra.y1, rb.y1) - Math.max(ra.y0, rb.y0))
    }
    return total
}

/**
 * Which stored ads could touch an ad whose home cell is `home`: the home cells that hold them.
 * `cells` are exact home cells (the 3×3 around each ancestor: bigger ads); `prefixes` are the
 * 3×3 around `home` itself, whose subtrees hold the same-size and smaller ads.
 */
export interface NearbyQuery {
    readonly cells: readonly CellPath[]
    readonly prefixes: readonly CellPath[]
}

function around(path: CellPath): CellPath[] {
    const d = path.length
    if (d === 0) return [path]
    const { x, y } = cellXY(path)
    const n = 2 ** d
    const out: CellPath[] = []
    for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++)
            if (x + dx >= 0 && y + dy >= 0 && x + dx < n && y + dy < n) out.push(cellAtXY(x + dx, y + dy, d))
    return out
}

export function nearby(home: CellPath): NearbyQuery {
    const cells: CellPath[] = []
    for (let d = 0; d < home.length; d++) cells.push(...around(prefixOf(home, d)))
    return { cells, prefixes: around(home) }
}

/** Board area (as a fraction of the whole board) an amount buys: $2 is a 1/128 × 1/128 square. */
export function areaForAmount(amountCents: number): number {
    return BASE_SIDE * BASE_SIDE * (amountCents / MIN_AMOUNT_CENTS)
}

/** Width and height of an ad, as fractions of the board. */
export function adSize(amountCents: number, aspect: number): { w: number; h: number } {
    const a = Math.min(Math.max(aspect, ASPECT_MIN), ASPECT_MAX)
    const area = areaForAmount(amountCents)
    let w = Math.sqrt(area * a)
    let h = Math.sqrt(area / a)
    const long = Math.max(w, h)
    if (long > MAX_SIDE) {
        w *= MAX_SIDE / long
        h *= MAX_SIDE / long
    }
    return { w, h }
}

/** Search pattern around the click: rings of positions, nearest first, in units of the ad's long side. */
const OFFSETS: readonly (readonly [number, number])[] = (() => {
    const out: [number, number][] = [[0, 0]]
    for (let ring = 1; ring <= 10; ring++) {
        const r = ring * 0.2
        const steps = 8 * ring
        for (let i = 0; i < steps; i++) {
            const t = (i / steps) * 2 * Math.PI
            out.push([r * Math.cos(t), r * Math.sin(t)])
        }
    }
    return out
})()

/** Where in its depth-`depth` cell the point lies (0..1), from the digits past that depth. */
function fractionWithin(point: CellPath, depth: number): { fx: number; fy: number } {
    let fx = 0
    let fy = 0
    let scale = 0.5
    for (const q of point.slice(depth) as string) {
        fx += qx(q as Quadrant) * scale
        fy += qy(q as Quadrant) * scale
        scale /= 2
    }
    return { fx: fx + scale, fy: fy + scale } // the centre of the point's own cell
}

/** A box of size (w, h) (in cells of `depth`) centred at grid position (cx, cy), kept on the board. */
function boxAt(depth: number, cx: number, cy: number, w: number, h: number): AdBox {
    const n = 2 ** depth
    const hw = w / 2
    const hh = h / 2
    // Keep the whole ad on the board.
    const x = Math.min(Math.max(cx, hw), n - hw)
    const y = Math.min(Math.max(cy, hh), n - hh)
    const ix = Math.min(Math.floor(x), n - 1)
    const iy = Math.min(Math.floor(y), n - 1)
    return { path: cellAtXY(ix, iy, depth), x: x - ix - hw, y: y - iy - hh, w, h }
}

/**
 * Where an ad goes when the buyer clicked `point` (a deep cell under the pointer), paying
 * `amountCents`, with a logo of `aspect` (width / height). `obstacles` returns the ads and live
 * reservations for a nearby-query.
 *
 * There is always a spot, at the full size paid for. The ad is centred on the click if that is
 * free, else on the nearest free position around it; if there is none nearby, it goes where it
 * covers the least of the ads there. Smaller ads are drawn on top of bigger ones (and of two the
 * same size, the newer on top), so a logo is never hidden whole by one of its own size.
 *
 * `amountCents` is what sets the size (see sizeOf). A full-price ad does not make way for
 * stretched ones it would be drawn on top of; a stretched ad makes way for everyone.
 */
export function findPlacement(
    point: CellPath,
    amountCents: number,
    aspect: number,
    obstacles: (q: NearbyQuery) => readonly Obstacle[],
    stretched = false,
): AdBox {
    const size = adSize(amountCents, aspect)
    const inTheWay = (o: Obstacle) => stretched || !o.stretched || drawRank(o) < size.w * size.h
    // Home depth: the cells there are at least as big as the ad's long side, but less than twice.
    const depth = Math.min(Math.floor(Math.log2(1 / Math.max(size.w, size.h))), MAX_AD_DEPTH, point.length)
    const cells = 2 ** depth
    const w = size.w * cells
    const h = size.h * cells
    const { x: px, y: py } = cellXY(prefixOf(point, depth))
    const { fx, fy } = fractionWithin(point, depth)
    const long = Math.max(w, h)

    const cache = new Map<string, readonly Obstacle[]>()
    const near = (home: CellPath) => {
        let hit = cache.get(home)
        if (!hit) cache.set(home, (hit = obstacles(nearby(home)).filter(inTheWay)))
        return hit
    }
    // The nearest free position. Failing that, a trade between staying close to the click and
    // covering little: moving one ad-length away is worth covering 1/3 of its own area less.
    let best = boxAt(depth, px + fx, py + fy, w, h)
    let bestScore = Infinity
    for (const [ox, oy] of OFFSETS) {
        const box = boxAt(depth, px + fx + ox * long, py + fy + oy * long, w, h)
        const cover = coverage(box, near(box.path))
        if (cover === 0) return box
        const score = cover / (w * h) + Math.hypot(ox, oy) / 3
        if (score < bestScore - 1e-12) {
            best = box
            bestScore = score
        }
    }
    return best
}

/** Longest side of a box as a fraction of the whole board. */
export const boardSide = (b: AdBox): number => longSide(b) / 2 ** b.path.length

/** From this amount on, a (square) logo is as big as an ad gets; more money adds nothing. */
export const MAX_SIZE_AMOUNT_CENTS = Math.round(MIN_AMOUNT_CENTS * (MAX_SIDE / BASE_SIDE) ** 2)

/** How many times the area of a $2 logo an amount buys (before a very wide logo is capped). */
export const areaTimes = (amountCents: number): number =>
    Math.min(amountCents, MAX_SIZE_AMOUNT_CENTS) / MIN_AMOUNT_CENTS
