import type { Camera } from './camera'
import { mulberry32 } from './random'

/*
 * The cork the ads are pinned to. One seamless tile, lined up with the board's own grid, so it
 * moves and grows with the ads. As you zoom in, a copy at half the size fades in over it; by the
 * time the tile has doubled the copy has replaced it, and the cycle starts again without a jump.
 */

/** Tiles are drawn between this wide and twice this wide. */
const TILE_PX = 512
/** The texture's own size: sharp when drawn at its largest on an ordinary screen. */
const TEXTURE = 1024

export const CORK_COLOR = '#c99c66'
/** Granules, light to dark; the last ones are the rare bits of bark. */
const GRAINS = ['#dcb482', '#d4a973', '#c08f58', '#b5834d', '#a5723f', '#e3c092', '#8a5a30', '#6d4423'] as const
const WEIGHTS = [0.2, 0.42, 0.62, 0.78, 0.88, 0.965, 0.99, 1] as const

/** Where the base tile goes: a corner of one tile, their width, and how far the half-size copy has faded in (0..1). */
export function corkLayer(c: Camera, w: number, h: number): { x: number; y: number; size: number; blend: number } {
    const levels = Math.log2(c.size / TILE_PX)
    // Whole halvings of the anchor cell, so tiles always line up with cells: also after the anchor moves.
    const n = Math.floor(levels + 1e-12)
    return {
        x: w / 2 - c.cx * c.size,
        y: h / 2 - c.cy * c.size,
        size: c.size / 2 ** n,
        blend: Math.max(levels - n, 0),
    }
}

/** Largest lump, from its centre: closer to an edge than this and it shows on the other side too. */
const REACH = 20
const wraps = (v: number): number[] => (v < REACH ? [0, TEXTURE] : v > TEXTURE - REACH ? [0, -TEXTURE] : [0])

let tile: HTMLCanvasElement | null = null

/** Draws the tile once: thousands of small lumps, those over an edge repeated on the other side. */
function corkTile(): HTMLCanvasElement {
    if (tile) return tile
    tile = document.createElement('canvas')
    tile.width = tile.height = TEXTURE
    const ctx = tile.getContext('2d')
    if (!ctx) return tile
    const rnd = mulberry32(7)
    ctx.fillStyle = CORK_COLOR
    ctx.fillRect(0, 0, TEXTURE, TEXTURE)

    for (let i = 0; i < 9000; i++) {
        const pick = rnd()
        const kind = WEIGHTS.findIndex((x) => pick <= x)
        const dark = kind >= 6
        const x = rnd() * TEXTURE
        const y = rnd() * TEXTURE
        const r = dark ? 1.5 + rnd() * 4 : 3 + rnd() ** 2 * 13
        // An uneven little polygon.
        const corners = 5 + Math.floor(rnd() * 4)
        const turn = rnd() * Math.PI
        const flat = 0.55 + rnd() * 0.45
        const lump = new Path2D()
        for (let k = 0; k < corners; k++) {
            const a = (k / corners) * 2 * Math.PI
            const d = r * (0.7 + rnd() * 0.5)
            const px = Math.cos(a) * d
            const py = Math.sin(a) * d * flat
            lump.lineTo(px * Math.cos(turn) - py * Math.sin(turn), px * Math.sin(turn) + py * Math.cos(turn))
        }
        lump.closePath()
        ctx.globalAlpha = dark ? 0.75 : 0.35 + rnd() * 0.4
        ctx.fillStyle = GRAINS[kind]
        for (const ox of wraps(x))
            for (const oy of wraps(y)) {
                ctx.setTransform(1, 0, 0, 1, x + ox, y + oy)
                ctx.fill(lump)
            }
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.globalAlpha = 1
    return tile
}

let pattern: CanvasPattern | null = null

export function paintCork(ctx: CanvasRenderingContext2D, cam: Camera, w: number, h: number): void {
    ctx.fillStyle = CORK_COLOR
    ctx.fillRect(0, 0, w, h)
    pattern ??= ctx.createPattern(corkTile(), 'repeat')
    if (!pattern) return
    const { x, y, size, blend } = corkLayer(cam, w, h)
    ctx.fillStyle = pattern
    for (const [side, alpha] of [[size, 1], [size / 2, blend]]) {
        if (alpha <= 0) continue
        const k = side / TEXTURE
        // The nearest tile corner to the view: big offsets would cost precision.
        pattern.setTransform(new DOMMatrix([k, 0, 0, k, x % side, y % side]))
        ctx.globalAlpha = alpha
        ctx.fillRect(0, 0, w, h)
    }
    ctx.globalAlpha = 1
}
