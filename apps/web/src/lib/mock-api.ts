import {
    AdminAdDtoSchema,
    DATA_URL_PREFIX,
    MAX_DEPTH,
    MIN_AMOUNT_CENTS,
    PlaceRequestSchema,
    QUADRANTS,
    compatible,
    findPlacement,
    sizeOf,
    matchesFilter,
    nearby,
    type AdDto,
    type AdId,
    type AdminAdDto,
    type CellPath,
    type PlaceRequest,
} from '@packages/shared'
import { z } from 'zod'
import type { AdminApi } from './admin-api'
import { ApiError, type AdsApi } from './api'
import { BoxIndex } from './box-index'
import { mulberry32 } from './random'

/** Browsers keep only about 5 MB per site, so demo logos must be small. */
const DEMO_LOGO_MAX_BYTES = 2 * 1024 * 1024

const STORAGE_KEY = 'advertisement-board:mock-ads:v3'

const SYLLABLES = ['zo', 'ra', 'ku', 'vex', 'lin', 'mo', 'ta', 'pix', 'nu', 'or', 'be', 'qua', 'sy', 'el', 'dri', 'fo']
/** Logo shapes in the demo: squares, banners, a few tall ones. */
const ASPECTS = [1, 1, 1, 1.5, 2, 2, 3, 4, 0.75, 0.5]

/** A made-up but steady id: tilt and pin colour follow from it, so demo ads must not get new ones on every load. */
function demoId(n: number): string {
    const rnd = mulberry32(1000 + n)
    const hex = Array.from({ length: 32 }, () => Math.floor(rnd() * 16).toString(16)).join('')
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20)}`
}

/** A demo board built the way real buyers fill it: random clicks, mostly small amounts, any logo shape. */
function demoAds(count: number): AdminAdDto[] {
    const rnd = mulberry32(42)
    const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)]
    const ads: AdminAdDto[] = []
    for (let tries = 0; ads.length < count && tries < count * 4; tries++) {
        let point = ''
        for (let i = 0; i < MAX_DEPTH; i++) point += pick(QUADRANTS)
        // Mostly $2–$20, a few big spenders: the size spread a real board would have.
        const amountCents = Math.round(MIN_AMOUNT_CENTS * Math.exp(rnd() ** 3 * Math.log(2000)))
        const aspect = pick(ASPECTS)
        const index = new BoxIndex(ads.map((a) => a.box))
        const box = findPlacement(point as CellPath, amountCents, aspect, (q) => index.query(q))
        // Real buyers may overlap when the board is full there; the sample board stays tidy.
        if (!index.query(nearby(box.path)).every((other) => compatible(box, other))) continue
        const raw = pick(SYLLABLES) + pick(SYLLABLES) + (rnd() < 0.5 ? pick(SYLLABLES) : '')
        const title = raw.charAt(0).toUpperCase() + raw.slice(1)
        const w = 480
        ads.push(
            AdminAdDtoSchema.parse({
                id: demoId(ads.length),
                createdAt: new Date(Date.UTC(2026, 10, 30) - ads.length * 6 * 3600_000).toISOString(),
                box,
                title,
                description: '',
                imageUrl: `https://picsum.photos/seed/${title}/${w}/${Math.round(w / aspect)}`,
                linkUrl: `https://example.com/${title.toLowerCase()}`,
                amountCents,
                hidden: false,
                paypalOrderId: null,
            }),
        )
    }
    return ads
}

/** The demo's whole "database": ads by id, kept in localStorage. */
const store = (() => {
    let loaded: Map<string, AdminAdDto> | null = null
    const ads = (): Map<string, AdminAdDto> => {
        if (loaded) return loaded
        let list: AdminAdDto[]
        try {
            const stored = localStorage.getItem(STORAGE_KEY)
            list = stored ? z.array(AdminAdDtoSchema).parse(JSON.parse(stored)) : demoAds(260)
        } catch {
            list = demoAds(260) // corrupt or old format: reseed
        }
        loaded = new Map(list.map((a) => [a.id, a]))
        return loaded
    }
    return {
        ads,
        save: () => localStorage.setItem(STORAGE_KEY, JSON.stringify([...ads().values()])),
        /** Every ad's rectangle (hidden ones keep their spot too), for placing and listing. */
        index: () => new BoxIndex([...ads().values()].map((a) => ({ ...a.box, stretched: a.stretched }))),
    }
})()

const publicAd = (a: AdminAdDto): AdDto => ({
    id: a.id,
    createdAt: a.createdAt,
    box: a.box,
    title: a.title,
    description: a.description,
    imageUrl: a.imageUrl,
    linkUrl: a.linkUrl,
    stretched: a.stretched,
})

function placeIn(input: PlaceRequest, free = false): AdminAdDto {
    const req = PlaceRequestSchema.parse(input)
    const index = store.index()
    const { sizeCents, stretched: cheap } = sizeOf(req)
    // What an admin places counts as paid in full.
    const stretched = cheap && !free
    const box = findPlacement(req.point, sizeCents, req.aspect, (q) => index.query(q), stretched)
    const ad: AdminAdDto = {
        ...req.ad,
        box,
        id: crypto.randomUUID() as AdId,
        createdAt: new Date().toISOString(),
        amountCents: free ? 0 : req.amountCents,
        stretched,
        hidden: false,
        paypalOrderId: null,
    }
    store.ads().set(ad.id, ad)
    store.save()
    return ad
}

const readAsDataUrl = (file: File): Promise<string> =>
    new Promise((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = () => resolve(String(reader.result))
        reader.onerror = () => reject(reader.error)
        reader.readAsDataURL(file)
    })

/**
 * In-browser stand-in for the API, used while there is no backend (VITE_API_URL unset).
 * Seeds a demo board and keeps placed ads in localStorage. No payment; logos stay inline.
 */
export function mockApi(): AdsApi {
    const visible = () => [...store.ads().values()].filter((a) => !a.hidden)
    const noPayments = () => new ApiError(503, 'There are no payments in demo mode', 'DEMO_NO_PAYMENTS')

    return {
        list: async ({ under, depth }) => {
            // Same rule as the server: home cells near `under`, down to `depth` levels below it.
            const q = nearby(under)
            const near = (p: string) =>
                q.cells.includes(p as CellPath) ||
                q.prefixes.some((x) => p.startsWith(x) && p.length <= under.length + depth)
            return visible()
                .filter((a) => near(a.box.path))
                .map(publicAd)
        },
        search: async (filter, limit = 20) =>
            visible()
                .filter((a) => matchesFilter(a.title, filter))
                .sort((a, b) => b.amountCents - a.amountCents || a.title.localeCompare(b.title))
                .slice(0, limit)
                .map(publicAd),
        config: async () => ({ paypal: null }),
        createOrder: async () => {
            throw noPayments()
        },
        captureOrder: async () => {
            throw noPayments()
        },
        uploadLogo: async (file) => {
            if (file.size > DEMO_LOGO_MAX_BYTES) throw new ApiError(413, 'File too large', 'DEMO_UPLOAD_TOO_BIG')
            const url = await readAsDataUrl(file)
            if (!url.startsWith(DATA_URL_PREFIX)) throw new ApiError(415, 'Not an image', 'UPLOAD_TYPE')
            return url
        },
        place: async (input) => publicAd(placeIn(input)),
    }
}

/** The admin panel against the demo store. Any password works here. */
export function mockAdminApi(): AdminApi {
    const byId = (id: string): AdminAdDto => {
        const ad = [...store.ads().values()].find((a) => a.id === id)
        if (!ad) throw new ApiError(404, 'Ad not found', 'AD_NOT_FOUND')
        return ad
    }
    return {
        login: async () => {},
        logout: async () => {},
        session: async () => {},
        listAds: async ({ q, status, limit, offset }) => {
            const all = [...store.ads().values()]
                .filter((a) => a.title.toLowerCase().includes(q.toLowerCase()))
                .filter((a) => status === 'all' || (status === 'hidden') === a.hidden)
                .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
            return { items: all.slice(offset, offset + limit), total: all.length }
        },
        editAd: async (id, edit) => {
            const next = { ...byId(id), ...edit }
            store.ads().set(next.id, next)
            store.save()
            return next
        },
        deleteAd: async (id) => {
            store.ads().delete(byId(id).id)
            store.save()
        },
        placeFree: async (input) => placeIn(input, true),
        listOrders: async () => ({ items: [], total: 0 }),
    }
}
