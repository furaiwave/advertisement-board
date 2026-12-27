import {
    MAX_DEPTH,
    QUADRANTS,
    appendQuadrant,
    cellAtXY,
    cellXY,
    drawRank,
    prefixOf,
    qx,
    qy,
    quadrantOf,
    type AdBox,
    type AdDto,
    type CellPath,
    type Quadrant,
} from "@packages/shared";
import type { Camera } from "./camera";
import { homesNear, isDeep, pointFromAnchor, withinCell } from "./deep";
import { MAX_TILT, tiltOf } from "./pinned";
import { MIN_AD_PX, type Scene } from "./scene";

export interface Hit {
    readonly path: CellPath
    readonly x: number
    readonly y: number
    readonly size: number
}

/** Screen-space rect of the camera's anchor cell. */
const anchorRect = (c: Camera, w: number, h: number) => ({ x: w / 2 - c.cx * c.size, y: h / 2 - c.cy * c.size, size: c.size })

/** The cell under the pointer whose on-screen size is in (targetPx/2, targetPx]. */
export function cellAt(c: Camera, w: number, h: number, px: number, py: number, targetPx: number): Hit {
    let path = c.anchor
    let { x, y, size } = anchorRect(c, w, h)
    while(size > targetPx && path.length < MAX_DEPTH){
        const half = size / 2
        const right = px >= x + half
        const down = py >= y + half
        path = appendQuadrant(path, quadrantOf(right, down))
        size = half
        if(right) x += half
        if(down) y += half
    }

    return { path, x, y, size }
}

/** An ad as drawn: its rectangle on screen. */
export interface ShownAd {
    readonly ad: AdDto
    readonly x: number
    readonly y: number
    readonly w: number
    readonly h: number
    /**
     * Only when zoomed in so deep that the rectangle is cut off at FAR: the point of the ad at the
     * view's centre, 0..1 across it.
     */
    readonly at?: { readonly u: number; readonly v: number }
}

/** Edges farther off screen than this are moved here, so rectangles stay drawable. */
const FAR = 1e7
const near = (px: number): number => Math.min(Math.max(px, -FAR), FAR)

/** Screen position of the point (x, y) of the cell `path`, exact near the view at any depth. */
export function pointOnScreen(c: Camera, w: number, h: number, path: CellPath, x: number, y: number): { x: number; y: number } {
    if (isDeep(c.anchor) && path.length <= c.anchor.length) {
        const a = anchorRect(c, w, h)
        const p = pointFromAnchor(c.anchor, path, x, y)
        return { x: a.x + p.x * a.size, y: a.y + p.y * a.size }
    }
    const r = rectOf(c, w, h, path)
    return { x: r.x + x * r.size, y: r.y + y * r.size }
}

/** Tilted corners reach this far past the ad's box, as a share of its long side. */
const TILT_REACH = MAX_TILT / 2

const rank = (ad: AdDto): number => drawRank({ ...ad.box, stretched: ad.stretched })

/**
 * Every ad that can show in the view, biggest area first (so smaller ones are drawn on top). Walks the
 * quadtree from the cells around the camera's anchor, exact at any depth, then takes the bigger
 * ads from the home cells around each ancestor (an ad sticks out of its home cell by at most
 * half a cell, so the 3×3 around each ancestor holds every bigger ad that can reach the view).
 * Zoomed in deeper than any ad lives, only those bigger ads are left.
 */
export function visibleAds(c: Camera, w: number, h: number, scene: Scene): ShownAd[] {
    const out: ShownAd[] = []
    // Bigger area underneath, stretched ads under everything of their size; of two alike, the newer on top.
    const sorted = () => out.sort((p, q) => rank(q.ad) - rank(p.ad) || p.ad.createdAt.localeCompare(q.ad.createdAt))
    if (isDeep(c.anchor)) {
        for (const home of homesNear(c.anchor))
            for (const ad of scene.ads.get(home) ?? []) {
                const r = boxRect(c, w, h, ad.box)
                if (r.x >= w || r.y >= h || r.x + r.w <= 0 || r.y + r.h <= 0) continue
                const p = withinCell(c.anchor, c.cx, c.cy, home)
                out.push({ ad, ...r, at: { u: (p.x - ad.box.x) / ad.box.w, v: (p.y - ad.box.y) / ad.box.h } })
            }
        return sorted()
    }
    const take = (path: CellPath, x: number, y: number, size: number) => {
        for (const ad of scene.ads.get(path) ?? []) {
            const b = ad.box
            const r = { ad, x: x + b.x * size, y: y + b.y * size, w: b.w * size, h: b.h * size }
            const long = Math.max(r.w, r.h)
            const pad = long * TILT_REACH
            if (r.x - pad < w && r.y - pad < h && r.x + r.w + pad > 0 && r.y + r.h + pad > 0 && long >= MIN_AD_PX) out.push(r)
        }
    }
    const visit = (path: CellPath, x: number, y: number, size: number): void => {
        // Ads stick out of their home cell by up to half a cell, plus their tilt; their long side is at least half of it.
        const reach = size * (0.5 + TILT_REACH)
        if (size < MIN_AD_PX || x - reach >= w || y - reach >= h || x + size + reach <= 0 || y + size + reach <= 0) return
        if (!scene.prefixes.has(path)) return
        take(path, x, y, size)
        if (path.length >= MAX_DEPTH) return
        const half = size / 2
        for (const q of QUADRANTS) visit(appendQuadrant(path, q), x + qx(q) * half, y + qy(q) * half, half)
    }

    const a = anchorRect(c, w, h)
    const depth = c.anchor.length
    const { x: ax, y: ay } = cellXY(c.anchor)
    for (let up = 0; up <= depth; up++) {
        const d = depth - up
        const size = a.size * 2 ** up
        const n = 2 ** d
        // The ancestor at depth d, and the screen position of its top-left corner.
        const gx = Math.floor(ax / 2 ** up)
        const gy = Math.floor(ay / 2 ** up)
        const ox = a.x - (ax / 2 ** up - gx) * size
        const oy = a.y - (ay / 2 ** up - gy) * size
        // Cells of depth d covering the view, plus one around for ads sticking out.
        const k0 = Math.floor(-ox / size) - 1
        const k1 = Math.floor((w - ox) / size) + 1
        const j0 = Math.floor(-oy / size) - 1
        const j1 = Math.floor((h - oy) / size) + 1
        for (let j = j0; j <= j1; j++)
            for (let k = k0; k <= k1; k++) {
                if (gx + k < 0 || gy + j < 0 || gx + k >= n || gy + j >= n) continue
                const path = cellAtXY(gx + k, gy + j, d)
                const x = ox + k * size
                const y = oy + j * size
                if (up === 0) visit(path, x, y, size)
                else take(path, x, y, size)
            }
    }
    return sorted()
}

/** The topmost ad under the pointer, tilted as it is drawn: smaller ads sit on top of bigger ones. */
export function adAt(c: Camera, w: number, h: number, px: number, py: number, scene: Scene): ShownAd | null {
    const shown = visibleAds(c, w, h, scene)
    for (let i = shown.length - 1; i >= 0; i--) {
        const s = shown[i]
        const tilt = tiltOf(s.ad, s.w, s.h, w, h)
        let x = px, y = py
        if (tilt !== 0) {
            // Turn the pointer back around the sheet's centre, instead of turning the sheet.
            const cx = s.x + s.w / 2, cy = s.y + s.h / 2
            const cos = Math.cos(tilt), sin = Math.sin(tilt)
            x = cx + (px - cx) * cos + (py - cy) * sin
            y = cy - (px - cx) * sin + (py - cy) * cos
        }
        if (x >= s.x && y >= s.y && x < s.x + s.w && y < s.y + s.h) return s
    }
    return null
}

/** Screen rect of an ad's box (or a would-be ad's). */
export function boxRect(c: Camera, w: number, h: number, b: AdBox): { x: number; y: number; w: number; h: number } {
    if (!isDeep(c.anchor)) {
        const r = rectOf(c, w, h, b.path)
        return { x: r.x + b.x * r.size, y: r.y + b.y * r.size, w: b.w * r.size, h: b.h * r.size }
    }
    const p = pointOnScreen(c, w, h, b.path, b.x, b.y)
    const q = pointOnScreen(c, w, h, b.path, b.x + b.w, b.y + b.h)
    const x = near(p.x)
    const y = near(p.y)
    return { x, y, w: near(q.x) - x, h: near(q.y) - y }
}

/** Screen-space rect of any cell, whether it lies inside the camera's anchor or around it. */
export function rectOf(c: Camera, w: number, h: number, path: CellPath): { x: number; y: number; size: number } {
    let { x, y, size } = anchorRect(c, w, h)
    let anchor: string = c.anchor
    while (!path.startsWith(anchor)) {
        const last = anchor.slice(-1) as Quadrant
        x -= qx(last) * size
        y -= qy(last) * size
        size *= 2
        anchor = anchor.slice(0, -1)
    }
    for (const q of path.slice(anchor.length) as Iterable<Quadrant>) {
        size /= 2
        x += qx(q) * size
        y += qy(q) * size
    }
    return { x, y, size }
}

/**
 * The cell under the pointer, MAX_DEPTH levels down: where the buyer clicked, far more precisely
 * than any ad needs.
 * Works anywhere on the board, also outside the camera's anchor cell.
 */
export function pointAt(c: Camera, w: number, h: number, px: number, py: number): CellPath {
    let { x, y, size } = anchorRect(c, w, h)
    let path: CellPath = c.anchor
    const inside = () => px >= x && py >= y && px < x + size && py < y + size
    while (!inside() && path.length > 0) {
        const last = path.slice(-1) as Quadrant
        x -= qx(last) * size
        y -= qy(last) * size
        size *= 2
        path = path.slice(0, -1) as CellPath
    }
    while (path.length < MAX_DEPTH) {
        const half = size / 2
        const right = px >= x + half
        const down = py >= y + half
        path = appendQuadrant(path, quadrantOf(right, down))
        size = half
        if (right) x += half
        if (down) y += half
    }
    return prefixOf(path, MAX_DEPTH)
}
