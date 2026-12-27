import { firstLetter, type AdDto } from "@packages/shared";
import type { Camera } from "./camera";
import { paintCork } from "./cork";
import { visibleAds, type ShownAd } from "./geometry";
import { getImage, sourceFor, type Logo } from "./image-cache";
import { pinsFor, tiltOf } from "./pinned";
import { hashOf } from "./random";
import type { Scene } from "./scene";

const FONT = '"Inter Variable", Inter, system-ui, sans-serif'

/** Coloured copier paper, for ads without a logo to show. */
const FLYER_COLORS = ['#fff3a3', '#ffc2d9', '#bfe3ff', '#c9efc0', '#fffdf6']
/** Push-pin plastic. */
const PIN_COLORS = ['#d7263d', '#1f6fd1', '#f2b705', '#1e9e5a', '#f4f4f1']
const PAPER = '#ffffff'
const INK = '#000000'
const PINK = '#f3b0f1'
const SHADOW = 'rgb(48 24 4 / 0.5)'

const clamp = (v: number, lo: number, hi: number): number => Math.min(Math.max(v, lo), hi)

/** The light comes from the top left; bigger sheets stand a little farther off the cork. */
function castShadow(ctx: CanvasRenderingContext2D, long: number): void {
    // Shadows ignore the canvas scale, so they are sized in device pixels.
    const k = clamp(long * 0.02, 1, 5) * (window.devicePixelRatio || 1)
    ctx.shadowColor = SHADOW
    ctx.shadowBlur = k * 1.8
    ctx.shadowOffsetX = k * 0.5
    ctx.shadowOffsetY = k
}
const noShadow = (ctx: CanvasRenderingContext2D): void => {
    ctx.shadowColor = 'transparent'
    ctx.shadowBlur = ctx.shadowOffsetX = ctx.shadowOffsetY = 0
}

/** Biggest font up to `max` at which `text` fits `width`, set on the context. */
function fitFont(ctx: CanvasRenderingContext2D, text: string, weight: number, max: number, width: number): number {
    ctx.font = `${weight} 100px ${FONT}`
    const px = Math.min(max, (100 * width) / Math.max(ctx.measureText(text).width, 1))
    ctx.font = `${weight} ${px}px ${FONT}`
    return px
}

/**
 * Shown until the logo loads, or if it never does: a flyer with the brand's name and a fringe of
 * tear-off tabs, one of them already taken.
 */
function paintFlyer(ctx: CanvasRenderingContext2D, { ad, x, y, w, h }: ShownAd, vw: number, vh: number): void {
    const hash = hashOf(ad.id)
    const s = Math.min(w, h)
    const huge = s > 4 * Math.max(vw, vh)
    const fringe = s >= 44 && !huge && h >= w * 0.6
    ctx.fillStyle = FLYER_COLORS[hash % FLYER_COLORS.length]
    if (s >= 8 && !huge) castShadow(ctx, Math.max(w, h))
    if (!fringe) {
        ctx.fillRect(x, y, w, h)
        noShadow(ctx)
        // Too small to read, or so close that the letters are far bigger than the view.
        if (s < 12 || huge) return
        paintName(ctx, ad, x, y, w, h)
        return
    }
    const tabH = h * 0.2
    const tabs = clamp(Math.round(w / (tabH * 0.55)), 4, 9)
    const tabW = w / tabs
    const gone = hash % tabs
    const cut = y + h - tabH
    ctx.beginPath()
    ctx.moveTo(x, y)
    ctx.lineTo(x + w, y)
    ctx.lineTo(x + w, y + h)
    if (gone < tabs - 1) ctx.lineTo(x + (gone + 1) * tabW, y + h)
    ctx.lineTo(x + (gone + 1) * tabW, cut)
    ctx.lineTo(x + gone * tabW, cut)
    if (gone > 0) ctx.lineTo(x + gone * tabW, y + h)
    if (gone > 0) ctx.lineTo(x, y + h)
    else ctx.lineTo(x, cut)
    ctx.closePath()
    ctx.fill()
    noShadow(ctx)

    ctx.strokeStyle = 'rgb(0 0 0 / 0.35)'
    ctx.lineWidth = Math.max(0.75, s * 0.004)
    ctx.beginPath()
    for (let i = 1; i < tabs; i++) {
        ctx.moveTo(x + i * tabW, cut)
        ctx.lineTo(x + i * tabW, y + h)
    }
    ctx.stroke()
    if (tabH >= 26) {
        // The name again on every tab, sideways, as on any lamp post.
        ctx.fillStyle = INK
        ctx.textAlign = 'center'
        ctx.textBaseline = 'middle'
        fitFont(ctx, ad.title, 500, tabW * 0.6, tabH * 0.84)
        for (let i = 0; i < tabs; i++) {
            if (i === gone) continue
            ctx.save()
            ctx.translate(x + (i + 0.5) * tabW, cut + tabH / 2)
            ctx.rotate(-Math.PI / 2)
            ctx.fillText(ad.title, 0, 0)
            ctx.restore()
        }
        ctx.textAlign = 'start'
        ctx.textBaseline = 'alphabetic'
    }
    paintName(ctx, ad, x, y, w, h - tabH)
}

/** The brand's name across the sheet, or just its initial where the name would be too small to read. */
function paintName(ctx: CanvasRenderingContext2D, ad: AdDto, x: number, y: number, w: number, h: number): void {
    ctx.fillStyle = INK
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    if (fitFont(ctx, ad.title, 800, h * 0.5, w * 0.84) >= 9) ctx.fillText(ad.title, x + w / 2, y + h * 0.54)
    else {
        const initial = firstLetter(ad.title)
        fitFont(ctx, initial, 800, h * 0.6, w * 0.6)
        ctx.fillText(initial, x + w / 2, y + h * 0.56)
    }
    ctx.textAlign = 'start'
    ctx.textBaseline = 'alphabetic'
}

const pinSprites = new Map<string, HTMLCanvasElement>()
const PIN_SPRITE = 96
/** Radius of the pin's head within its picture; the rest is room for its shadow. */
const PIN_HEAD = 26

/** A push-pin seen from the front, drawn once per colour. */
function pinSprite(color: string): HTMLCanvasElement {
    const hit = pinSprites.get(color)
    if (hit) return hit
    const el = document.createElement('canvas')
    el.width = el.height = PIN_SPRITE
    pinSprites.set(color, el)
    const ctx = el.getContext('2d')
    if (!ctx) return el
    const c = PIN_SPRITE / 2
    const disc = (dx: number, dy: number, r: number, fill: string | CanvasGradient) => {
        ctx.fillStyle = fill
        ctx.beginPath()
        ctx.arc(c + dx, c + dy, r, 0, 2 * Math.PI)
        ctx.fill()
    }
    ctx.shadowColor = 'rgb(30 12 0 / 0.55)'
    ctx.shadowBlur = 7
    ctx.shadowOffsetX = 5
    ctx.shadowOffsetY = 10
    disc(0, 0, PIN_HEAD, color)
    ctx.shadowColor = 'transparent'
    // The flange, darker towards the bottom right.
    const rim = ctx.createLinearGradient(c - PIN_HEAD, c - PIN_HEAD, c + PIN_HEAD, c + PIN_HEAD)
    rim.addColorStop(0, 'rgb(255 255 255 / 0.35)')
    rim.addColorStop(0.5, 'rgb(0 0 0 / 0)')
    rim.addColorStop(1, 'rgb(0 0 0 / 0.4)')
    disc(0, 0, PIN_HEAD, rim)
    // The grip standing out from it.
    disc(1.5, 2.5, 16.5, 'rgb(0 0 0 / 0.28)')
    disc(-1, -1, 16, color)
    const top = ctx.createRadialGradient(c - 7, c - 8, 1, c - 1, c - 1, 17)
    top.addColorStop(0, 'rgb(255 255 255 / 0.85)')
    top.addColorStop(0.35, 'rgb(255 255 255 / 0.15)')
    top.addColorStop(1, 'rgb(0 0 0 / 0.18)')
    disc(-1, -1, 16, top)
    return el
}

function paintPins(ctx: CanvasRenderingContext2D, { ad, x, y, w, h }: ShownAd): void {
    const color = PIN_COLORS[hashOf(ad.id) % PIN_COLORS.length]
    for (const p of pinsFor(ad, w, h)) {
        const side = (p.r / PIN_HEAD) * PIN_SPRITE
        ctx.drawImage(pinSprite(color), x + p.x - side / 2, y + p.y - side / 2, side, side)
    }
}

/** The part of the canvas worth drawing on. */
interface Clip {
    readonly left: number
    readonly top: number
    readonly right: number
    readonly bottom: number
}

const clamp01 = (v: number): number => clamp(v, 0, 1)

/**
 * Smallest piece of a logo, in its own pixels, that is drawn. Canvases drop smaller pieces and
 * leave a hole; inside one pixel the colour hardly changes, so nobody can tell.
 */
const MIN_SOURCE = 1 / 32
const sourceSpan = (from: number, length: number, total: number): [number, number] => {
    if (length >= MIN_SOURCE) return [from, length]
    return [Math.min(Math.max(from + (length - MIN_SOURCE) / 2, 0), total - MIN_SOURCE), MIN_SOURCE]
}

/** Zoomed in so far that the view is inside a single pixel of the logo: fill it with that pixel. */
function paintDeep(ctx: CanvasRenderingContext2D, img: HTMLImageElement, aspect: number, { ad, x, y, w, h }: ShownAd, at: { u: number; v: number }, vw: number, vh: number): void {
    const box = ad.box.w / ad.box.h
    // The logo's share of the box, where it is fitted in with margins.
    const iu = (clamp01(at.u) - 0.5) / Math.min(1, aspect / box) + 0.5
    const iv = (clamp01(at.v) - 0.5) / Math.min(1, box / aspect) + 0.5
    if (iu < -1e-9 || iu > 1 + 1e-9 || iv < -1e-9 || iv > 1 + 1e-9) return // in the margin
    const [sx, sw] = sourceSpan(iu * img.naturalWidth, 0, img.naturalWidth)
    const [sy, sh] = sourceSpan(iv * img.naturalHeight, 0, img.naturalHeight)
    const x0 = Math.max(x, 0), y0 = Math.max(y, 0)
    ctx.drawImage(img, sx, sy, sw, sh, x0, y0, Math.min(x + w, vw) - x0, Math.min(y + h, vh) - y0)
}

/**
 * The logo fitted whole into its rectangle (which already has the logo's shape, near enough),
 * straight on the cork: transparent PNGs keep their transparency, no box behind them. The shadow
 * follows the logo's own outline, like a cut-out. Zoomed far in, only the part on screen is drawn:
 * canvases get slow and imprecise with rectangles millions of pixels wide.
 */
function paintLogo(ctx: CanvasRenderingContext2D, logo: Logo, shown: ShownAd, clip: Clip): void {
    const { x, y, w, h } = shown
    const aspect = logo.img.naturalWidth / logo.img.naturalHeight
    if (shown.at) {
        paintDeep(ctx, logo.img, aspect, shown, shown.at, clip.right, clip.bottom)
        return
    }
    const fw = Math.min(w, h * aspect)
    const fh = fw / aspect
    const fx = x + (w - fw) / 2
    const fy = y + (h - fh) / 2
    const x0 = Math.max(fx, clip.left), y0 = Math.max(fy, clip.top)
    const x1 = Math.min(fx + fw, clip.right), y1 = Math.min(fy + fh, clip.bottom)
    if (x1 <= x0 || y1 <= y0) return
    const { source, width, height } = sourceFor(logo, Math.max(fw, fh) * (window.devicePixelRatio || 1))
    const [sx, sw] = sourceSpan(((x0 - fx) / fw) * width, ((x1 - x0) / fw) * width, width)
    const [sy, sh] = sourceSpan(((y0 - fy) / fh) * height, ((y1 - y0) / fh) * height, height)
    // Shadows cost a pass per draw: only for logos big enough to show one, and not huge.
    const shadow = Math.min(fw, fh) >= 8 && Math.max(x1 - x0, y1 - y0) < 2400
    if (shadow) castShadow(ctx, Math.max(fw, fh))
    ctx.drawImage(source, sx, sy, sw, sh, x0, y0, x1 - x0, y1 - y0)
    if (shadow) noShadow(ctx)
}

export function drawBoard(ctx: CanvasRenderingContext2D, cam: Camera, w: number, h: number, scene: Scene, onImage: () => void): void {
    paintCork(ctx, cam, w, h)
    const view: Clip = { left: 0, top: 0, right: w, bottom: h }

    for (const s of visibleAds(cam, w, h, scene)) {
        const tilt = tiltOf(s.ad, s.w, s.h, w, h)
        const cx = s.x + s.w / 2
        const cy = s.y + s.h / 2
        // Turned around its centre. Only sheets well smaller than the view hang crooked: draw them whole.
        const shown = tilt === 0 ? s : { ...s, x: -s.w / 2, y: -s.h / 2 }
        const clip = tilt === 0 ? view : { left: shown.x, top: shown.y, right: -shown.x, bottom: -shown.y }
        if (tilt !== 0) {
            ctx.save()
            ctx.translate(cx, cy)
            ctx.rotate(tilt)
        }
        const logo = getImage(s.ad.imageUrl, onImage)
        if (logo) paintLogo(ctx, logo, shown, clip)
        else paintFlyer(ctx, shown, w, h)
        if (!s.at) paintPins(ctx, shown)
        if (tilt !== 0) ctx.restore()
    }
}

/**
 * Marks where an ad will go: a dashed black frame with a black label in pink type. Spots too
 * small to see get a crosshair too, so they are still findable.
 */
export function drawMarker(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, label: string, strong: boolean, vw: number, vh: number): void {
    // Only the part near the view: dashes around a rectangle billions of pixels wide take forever.
    const edge = 40
    const right = Math.min(x + w, vw + edge)
    const bottom = Math.min(y + h, vh + edge)
    x = Math.max(x, -edge)
    y = Math.max(y, -edge)
    w = right - x
    h = bottom - y
    if (w < 0 || h < 0) return
    ctx.save()
    const minBox = 6
    const bw = Math.max(w, minBox)
    const bh = Math.max(h, minBox)
    const bx = x - (bw - w) / 2
    const by = y - (bh - h) / 2

    ctx.fillStyle = strong ? 'rgb(243 176 241 / 0.55)' : 'rgb(243 176 241 / 0.3)'
    ctx.fillRect(bx, by, bw, bh)
    ctx.lineWidth = 1
    ctx.setLineDash([4, 3])
    ctx.strokeStyle = PAPER
    ctx.strokeRect(bx + 0.5, by + 0.5, bw - 1, bh - 1)
    ctx.lineDashOffset = 3.5
    ctx.strokeStyle = INK
    ctx.strokeRect(bx + 0.5, by + 0.5, bw - 1, bh - 1)
    ctx.setLineDash([])

    if (Math.max(w, h) < 12) {
        const cx = Math.round(x + w / 2) + 0.5
        const cy = Math.round(y + h / 2) + 0.5
        ctx.strokeStyle = INK
        ctx.beginPath()
        for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
            ctx.moveTo(cx + dx * 6, cy + dy * 6)
            ctx.lineTo(cx + dx * 16, cy + dy * 16)
        }
        ctx.stroke()
    }

    ctx.font = `600 12px ${FONT}`
    const tw = Math.ceil(ctx.measureText(label).width)
    // Beside the frame, or inside the view when the frame is larger than it.
    const tx = Math.min(Math.round(bx + bw + 6), vw - tw - 22)
    const ty = Math.min(Math.round(by + bh + 6), vh - 31)
    ctx.fillStyle = INK
    ctx.fillRect(tx, ty, tw + 10, 19)
    ctx.fillStyle = PINK
    ctx.textBaseline = 'middle'
    ctx.fillText(label, tx + 5, ty + 10)
    ctx.restore()
}
