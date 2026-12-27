import { LOGO_MAX_SIDE } from '@packages/shared'
import { assetUrl } from './asset-url'

export interface Logo {
    readonly img: HTMLImageElement
    /** A copy at most SMALL_SIDE across, for big logos: cheap to draw until you zoom in. */
    readonly small: ImageBitmap | null
}

type Entry = { state: 'loading' | 'failed' } | { state: 'ready'; logo: Logo }
const cache = new Map<string, Entry>()

const SMALL_SIDE = 2048
const isSvg = (url: string) => /^data:image\/svg|\.svg(?:$|[?#])/i.test(url)

async function prepare(url: string, img: HTMLImageElement): Promise<Entry> {
    const { naturalWidth: w, naturalHeight: h } = img
    const long = Math.max(w, h)
    // Uploads are checked by the server, links are not: never unpack a giant image on the board.
    if (w === 0 || h === 0 || (long > LOGO_MAX_SIDE && !isSvg(url))) return { state: 'failed' }
    if (long <= SMALL_SIDE || isSvg(url)) return { state: 'ready', logo: { img, small: null } }
    const k = SMALL_SIDE / long
    const small = await createImageBitmap(img, {
        resizeWidth: Math.max(1, Math.round(w * k)),
        resizeHeight: Math.max(1, Math.round(h * k)),
        resizeQuality: 'high',
    }).catch(() => null)
    return { state: 'ready', logo: { img, small } }
}

/**
 * The loaded logo, or null while it loads or if it failed (then the placeholder stays);
 * onReady fires once it arrives.
 *
 * No crossOrigin: most logo hosts send no CORS headers, and asking for CORS would make those
 * logos fail. Drawing them only taints the canvas, which is fine: we never read pixels back.
 */
export function getImage(url: string, onReady: () => void): Logo | null {
    const hit = cache.get(url)
    if (hit) return hit.state === 'ready' ? hit.logo : null
    const img = new Image()
    cache.set(url, { state: 'loading' })
    img.decoding = 'async'
    // Don't tell logo hosts which page the visitor is on.
    img.referrerPolicy = 'no-referrer'
    img.onload = () => {
        void prepare(url, img).then((entry) => {
            cache.set(url, entry)
            if (entry.state === 'ready') onReady()
        })
    }
    img.onerror = () => {
        cache.set(url, { state: 'failed' })
    }
    img.src = assetUrl(url)
    return null
}

/** What to draw for a logo `px` device pixels across: the small copy while it is sharp enough. */
export function sourceFor({ img, small }: Logo, px: number): { source: CanvasImageSource; width: number; height: number } {
    if (small && px <= Math.max(small.width, small.height)) return { source: small, width: small.width, height: small.height }
    return { source: img, width: img.naturalWidth, height: img.naturalHeight }
}
