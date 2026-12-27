import { describe, expect, it } from 'vitest'
import {
    AdContentSchema,
    CellPathSchema,
    MAX_DEPTH,
    MAX_SIZE_AMOUNT_CENTS,
    MIN_AMOUNT_CENTS,
    ROOT,
    adSize,
    areaTimes,
    cellXY,
    compatible,
    findPlacement,
    firstLetter,
    matchesFilter,
    sizeOf,
    type AdBox,
    type AdDto,
    type CellPath,
} from '@packages/shared'
import { parseAmount } from './amount'
import { ApiError, confirmPayment } from './api'
import { BoxIndex } from './box-index'
import { ROOT_CAMERA, type Camera, fitView, focusOn, panBy, zoomAt } from './camera'
import { adTarget, flightDone, flightEnd, flightStep, homeTarget } from './flight'
import { adAt, boxRect, pointAt, rectOf, visibleAds } from './geometry'
import { buildScene } from './scene'

describe('amount and size', () => {
    it('gives more money more area: 4× the amount, twice as wide', () => {
        const small = adSize(MIN_AMOUNT_CENTS, 1)
        const big = adSize(MIN_AMOUNT_CENTS * 4, 1)
        expect(big.w / small.w).toBeCloseTo(2, 12)
        expect(areaTimes(MIN_AMOUNT_CENTS * 4)).toBe(4)
        expect(areaTimes(1250)).toBeCloseTo(6.25, 12) // every cent counts, no steps
    })

    it('keeps the logo\'s proportions at the same area', () => {
        const wide = adSize(800, 4)
        const square = adSize(800, 1)
        expect(wide.w / wide.h).toBeCloseTo(4, 12)
        expect(wide.w * wide.h).toBeCloseTo(square.w * square.h, 15)
    })

    it('stops growing at the largest size', () => {
        expect(adSize(10_000_000, 1)).toEqual(adSize(MAX_SIZE_AMOUNT_CENTS, 1))
        expect(Math.max(adSize(10_000_000, 4).w, adSize(10_000_000, 4).h)).toBeLessThanOrEqual(0.5)
    })

    it('reads what the buyer types', () => {
        expect(parseAmount('2')).toBe(200)
        expect(parseAmount('$12,50')).toBe(1250)
        expect(parseAmount(' 7.5 ')).toBe(750)
        expect(parseAmount('1.99')).toBeNull()
        expect(parseAmount('abc')).toBeNull()
        expect(parseAmount('2.001')).toBeNull()
    })
})

/** A box in fractions of the whole board (fine for shallow boxes). */
const onBoard = (b: AdBox) => {
    const n = 2 ** b.path.length
    const { x, y } = cellXY(b.path)
    return { x0: (x + b.x) / n, y0: (y + b.y) / n, x1: (x + b.x + b.w) / n, y1: (y + b.y + b.h) / n }
}
type R = ReturnType<typeof onBoard>
const overlap = (a: R, b: R) => a.x0 < b.x1 - 1e-12 && b.x0 < a.x1 - 1e-12 && a.y0 < b.y1 - 1e-12 && b.y0 < a.y1 - 1e-12
const inside = (a: R, b: R) => a.x0 >= b.x0 && a.y0 >= b.y0 && a.x1 <= b.x1 && a.y1 <= b.y1

describe('findPlacement', () => {
    /** A click at the centre of `cell`. */
    const point = (cell: string): CellPath => CellPathSchema.parse(`${cell}3`.padEnd(MAX_DEPTH, '0'))
    const place = (boxes: AdBox[], at: CellPath, cents: number, aspect = 1) => {
        const index = new BoxIndex(boxes)
        return findPlacement(at, cents, aspect, (q) => index.query(q))
    }

    it('centres the ad on the click, in the logo\'s shape, on any spot', () => {
        const box = place([], point('0123012'), 800, 2)
        const r = onBoard(box)
        const click = onBoard({ path: point('0123012'), x: 0, y: 0, w: 1, h: 1 })
        expect((r.x0 + r.x1) / 2).toBeCloseTo(click.x0, 12)
        expect((r.y0 + r.y1) / 2).toBeCloseTo(click.y0, 12)
        expect((r.x1 - r.x0) / (r.y1 - r.y0)).toBeCloseTo(2, 9)
    })

    it('lets neighbours meet across grid lines without overlapping', () => {
        // Two clicks a hair apart on either side of the line between cells 0 and 1.
        const left = CellPathSchema.parse('0'.padEnd(2, '1').padEnd(MAX_DEPTH, '1'))
        const right = CellPathSchema.parse('1'.padEnd(MAX_DEPTH, '0'))
        const a = place([], left, 3200)
        const b = place([a], right, 3200)
        expect(overlap(onBoard(a), onBoard(b))).toBe(false)
        expect(compatible(b, a)).toBe(true)
    })

    it('moves an ad next to the click when the spot is taken', () => {
        const a = place([], point('0123'), 3200)
        const b = place([a], point('0123'), 3200)
        expect(overlap(onBoard(a), onBoard(b))).toBe(false)
    })

    it('puts a $2 ad clicked on a big logo right there, on top of it', () => {
        const quarters = ['0', '1', '2', '3'].map((q) => ({ path: CellPathSchema.parse(q), x: 0, y: 0, w: 1, h: 1 }))
        const tiny = place(quarters, point('0123012'), 200)
        const r = onBoard(tiny)
        expect(inside(r, onBoard(quarters[0]))).toBe(true)
        expect(r.x1 - r.x0).toBeCloseTo(1 / 128, 12)
    })

    it('never covers a smaller ad when there is room beside it', () => {
        const small = place([], point('0000'), 200)
        const big = place([small], point('0000'), 3200)
        expect(overlap(onBoard(big), onBoard(small))).toBe(false)
    })

    it('never lands squarely on a logo of its own size when it has to overlap', () => {
        // A ring of same-size ads around the click, no free spot anywhere near.
        const quarters = ['0', '1', '2', '3'].map((q) => ({ path: CellPathSchema.parse(q), x: 0, y: 0, w: 1, h: 1 }))
        const box = place(quarters, point('03'), MAX_SIZE_AMOUNT_CENTS)
        const r = onBoard(box)
        // It straddles quarters instead of hiding one whole.
        const covered = quarters.map(onBoard).filter((q) => inside(q, r))
        expect(covered).toHaveLength(0)
    })

    it('always places the ad, full size, even when the board is full there', () => {
        const quarters = ['0', '1', '2', '3'].map((q) => ({ path: CellPathSchema.parse(q), x: 0, y: 0, w: 1, h: 1 }))
        const big = onBoard(place(quarters, point('0'), MAX_SIZE_AMOUNT_CENTS))
        expect(big.x1 - big.x0).toBeCloseTo(0.5, 12)
        // Kept on the board, as near the click as fits.
        expect(big.x0).toBeGreaterThanOrEqual(0)
        expect(big.y0).toBeGreaterThanOrEqual(0)
    })

    it('stays exact 40 levels down', () => {
        const deep = CellPathSchema.parse('0123'.repeat(10).slice(0, 38))
        const a: AdBox = { path: deep, x: 0.5, y: 0, w: 0.5, h: 0.5 }
        // Touching edges are fine; a sliver of overlap is not, even this deep.
        expect(compatible({ path: deep, x: 0, y: 0, w: 0.5, h: 0.5 }, a)).toBe(true)
        expect(compatible({ path: deep, x: 0, y: 0, w: 0.5001, h: 0.5 }, a)).toBe(false)
        // A much smaller ad one level down, on top of it.
        const child = CellPathSchema.parse(`${deep}1`)
        expect(compatible({ path: child, x: 0.25, y: 0.25, w: 0.1, h: 0.1 }, a)).toBe(true)
    })
})

describe('filter', () => {
    it('buckets by first letter, with # for everything else', () => {
        expect(firstLetter('acme')).toBe('A')
        expect(firstLetter('  Zed')).toBe('Z')
        expect(firstLetter('7up')).toBe('#')
        expect(firstLetter('Яндекс')).toBe('#')
    })

    it('needs both the letter and the query to match', () => {
        expect(matchesFilter('Acme Rockets', { letter: 'A', query: 'rock' })).toBe(true)
        expect(matchesFilter('Acme Rockets', { letter: 'B', query: '' })).toBe(false)
        expect(matchesFilter('Acme Rockets', { letter: null, query: 'zzz' })).toBe(false)
        expect(matchesFilter('Acme Rockets', { letter: null, query: '  ' })).toBe(true)
    })
})

const ad = (path: string, title = path, box: Partial<AdBox> = {}): AdDto => ({
    id: crypto.randomUUID() as AdDto['id'],
    createdAt: new Date(0).toISOString(),
    box: { path: CellPathSchema.parse(path), x: 0, y: 0, w: 1, h: 1, ...box },
    title,
    description: '',
    imageUrl: 'https://example.com/logo.png',
    linkUrl: 'https://example.com',
    stretched: false,
})

describe('adAt', () => {
    // ROOT_CAMERA on a 1024×1024 viewport: the root cell fills it, quadrant '0' is the top-left 512px.
    it('finds the ad under the pointer', () => {
        const scene = buildScene([ad('0'), ad('3')])
        expect(adAt(ROOT_CAMERA, 1024, 1024, 10, 10, scene)?.ad.title).toBe('0')
        expect(adAt(ROOT_CAMERA, 1024, 1024, 1000, 1000, scene)?.ad.title).toBe('3')
        expect(adAt(ROOT_CAMERA, 1024, 1024, 1000, 10, scene)).toBeNull()
    })

    it('hits the logo\'s own rectangle, not its grid cell', () => {
        // A wide logo in cell '0', its right part sticking out into cell '1'.
        const scene = buildScene([ad('0', 'Wide', { x: 0.5, y: 0.25, w: 1, h: 0.25 })])
        expect(adAt(ROOT_CAMERA, 1024, 1024, 600, 190, scene)?.ad.title).toBe('Wide')
        expect(adAt(ROOT_CAMERA, 1024, 1024, 100, 190, scene)).toBeNull()
    })

    it('draws a wide logo of smaller area on top of a squarer, bigger one', () => {
        const scene = buildScene([ad('0', 'Photo', { x: 0, y: 0, w: 0.9, h: 0.6 }), ad('0', 'Ring', { x: 0, y: 0.1, w: 1, h: 0.5 })])
        expect(adAt(ROOT_CAMERA, 1024, 1024, 200, 150, scene)?.ad.title).toBe('Ring')
    })

    it('draws the newer of two same-size ads on top', () => {
        const older = { ...ad('0', 'Older'), createdAt: new Date(1).toISOString() }
        const newer = { ...ad('0', 'Newer', { x: 0.25 }), createdAt: new Date(2).toISOString() }
        expect(adAt(ROOT_CAMERA, 1024, 1024, 300, 200, buildScene([newer, older]))?.ad.title).toBe('Newer')
    })

    it('prefers the smaller ad drawn on top', () => {
        const scene = buildScene([ad('0'), ad('000', 'Small')])
        expect(adAt(ROOT_CAMERA, 1024, 1024, 10, 10, scene)?.ad.title).toBe('Small')
        expect(adAt(ROOT_CAMERA, 1024, 1024, 400, 400, scene)?.ad.title).toBe('0')
    })

    it('keeps a logo clickable however far you zoom into it', () => {
        const big = ad('0', 'Big')
        const deep = flightEnd({ path: CellPathSchema.parse('0'.repeat(24)), cx: 0.5, cy: 0.5, sizePx: 1000 }, 1024, 1024)
        expect(adAt(deep, 1024, 1024, 500, 500, buildScene([big]))?.ad.title).toBe('Big')
    })
})

describe('visibleAds', () => {
    it('draws ads in the cells next to the camera\'s anchor too', () => {
        // Zoomed deep into the right edge of cell 0…0: the ad sits just across, in the next cell.
        const anchor = CellPathSchema.parse('0'.repeat(12))
        const cam = { anchor, cx: 0.95, cy: 0.5, size: 2048 }
        const neighbour = ad(`${'0'.repeat(11)}1`, 'Next door')
        const shown = visibleAds(cam, 1000, 800, buildScene([neighbour]))
        expect(shown.map((s) => s.ad.title)).toEqual(['Next door'])
    })
})

describe('camera flights and fitting', () => {
    it('lands centred on the searched ad, clickable', () => {
        const target = ad('0123012301', 'Found', { x: 0.2, y: 0.4, w: 0.6, h: 0.2 })
        const cam = flightEnd(adTarget(target.box), 1000, 800)
        expect(adAt(cam, 1000, 800, 500, 400, buildScene([target]))?.ad.title).toBe('Found')
    })

    it('keeps the board filling the whole view: no edges, no empty margins', () => {
        const covers = (c: typeof ROOT_CAMERA) => {
            const r = rectOf(c, 1200, 700, ROOT)
            return r.x <= 1e-6 && r.y <= 1e-6 && r.x + r.size >= 1200 - 1e-6 && r.y + r.size >= 700 - 1e-6
        }
        expect(covers(fitView(zoomAt(ROOT_CAMERA, 0.1, 0, 0), 1200, 700))).toBe(true)
        expect(covers(fitView(panBy(ROOT_CAMERA, 5000, -3000), 1200, 700))).toBe(true)
        const deep = fitView(panBy(focusOn(CellPathSchema.parse('0'.repeat(30))), 4000, 4000), 1200, 700)
        expect(covers(deep)).toBe(true)
    })
})

describe('rectOf and pointAt', () => {
    it('agree with each other, inside and outside the anchor', () => {
        const cam = focusOn(CellPathSchema.parse('0123012301'))
        for (const [x, y] of [[500, 400], [3, 3], [990, 790]]) {
            const p = pointAt(cam, 1000, 800, x, y)
            const r = rectOf(cam, 1000, 800, p)
            expect(x).toBeGreaterThanOrEqual(r.x)
            expect(x).toBeLessThan(r.x + Math.max(r.size, 1e-9) + 1e-6)
            expect(y).toBeGreaterThanOrEqual(r.y)
        }
    })

    it('maps the root camera onto the whole viewport', () => {
        expect(rectOf(ROOT_CAMERA, 1024, 1024, CellPathSchema.parse('3'))).toEqual({ x: 512, y: 512, size: 512 })
    })
})

describe('ad content checks', () => {
    const base = { title: 'Acme', description: '', imageUrl: 'https://example.com/a.png', linkUrl: 'https://example.com' }
    const ok = (patch: Partial<typeof base>) => AdContentSchema.safeParse({ ...base, ...patch }).success

    it('takes a normal ad', () => {
        expect(ok({})).toBe(true)
        expect(ok({ description: 'Two\nlines' })).toBe(true)
    })

    it('refuses links that hide where they go', () => {
        expect(ok({ linkUrl: 'http://example.com' })).toBe(false)
        expect(ok({ linkUrl: 'https://' })).toBe(false) // half-typed: refused, never thrown
        expect(ok({ imageUrl: 'https://' })).toBe(false)
        expect(ok({ linkUrl: 'javascript:alert(1)' })).toBe(false)
        expect(ok({ linkUrl: 'https://paypal.com@evil.example' })).toBe(false)
        expect(ok({ linkUrl: `https://example.com/${'a'.repeat(3000)}` })).toBe(false)
    })

    it('refuses invisible characters that make a name read differently', () => {
        expect(ok({ title: 'Ac\u202Eme' })).toBe(false)
        expect(ok({ title: 'Two\nlines' })).toBe(false)
        expect(ok({ title: '   ' })).toBe(false)
        expect(ok({ description: 'bell\u0007' })).toBe(false)
    })
})

describe('zoom without a limit', () => {
    const W = 1200
    const H = 700
    /** Zooms `levels` doublings into the point (x, y) of the screen, as a wheel would. */
    const dive = (levels: number, x = 0, y = 0, from: Camera = ROOT_CAMERA) => {
        let c = from
        for (let i = 0; i < levels; i++) c = fitView(zoomAt(c, 2, x, y), W, H)
        return c
    }

    it('keeps going far past what numbers can hold, and comes all the way back', () => {
        const deep = dive(3000, 37, -21)
        expect(deep.anchor.length).toBeGreaterThan(2990)
        let back = deep
        for (let i = 0; i < 3000; i++) back = fitView(zoomAt(back, 0.5, 37, -21), W, H)
        expect(back.anchor).toBe('')
        expect(back.cx).toBeCloseTo(fitView(ROOT_CAMERA, W, H).cx, 6)
    })

    it('stays inside a logo however deep, and shows nothing beside it', () => {
        const scene = buildScene([ad('0', 'Big')])
        for (const levels of [60, 500, 3000]) {
            const inside = dive(levels, -200, -100)
            expect(visibleAds(inside, W, H, scene).map((s) => s.ad.title)).toEqual(['Big'])
            expect(visibleAds(dive(levels, 200, -100), W, H, scene)).toEqual([])
            const [shown] = visibleAds(inside, W, H, scene)
            expect(shown.x).toBeLessThan(0)
            expect(shown.x + shown.w).toBeGreaterThan(W)
        }
    })

    it('keeps an edge steady while you pan, hundreds of levels down', () => {
        // The right edge of cell 0 is the board's middle line: dive into a point just left of it.
        const edge = ad('0', 'Edge')
        for (const depth of [55, 200, 2000]) {
            const anchor = `0${'3'.repeat(depth - 1)}` as CellPath
            const cam: Camera = { anchor, cx: 0.75, cy: 0.5, size: 2000 }
            const right = (c: Camera) => { const r = boxRect(c, W, H, edge.box); return r.x + r.w }
            expect(right(cam)).toBeCloseTo(W / 2 + 500, 6)
            expect(right(panBy(cam, 7, 0))).toBeCloseTo(W / 2 + 507, 6)
            // Across the line, into the next cell.
            expect(right(panBy(cam, -900, 0))).toBeCloseTo(W / 2 - 400, 6)
        }
    })

    it('agrees with the ordinary way of drawing where both work', () => {
        const box: AdBox = { path: CellPathSchema.parse('0123'), x: 0.3, y: 0.2, w: 0.55, h: 0.4 }
        const digits = '0123'.repeat(13)
        const at = (n: number): Camera => ({ anchor: digits.slice(0, n) as CellPath, cx: 0.4, cy: 0.6, size: 2048 })
        const shallow = visibleAds(at(48), W, H, buildScene([ad('0123', 'A', box)]))
        const deep = visibleAds(at(49), W, H, buildScene([ad('0123', 'A', box)]))
        expect(deep.map((s) => s.ad.title)).toEqual(shallow.map((s) => s.ad.title))
    })

    it('still finds the clicked point, as precisely as the server takes it', () => {
        const p = pointAt(dive(1500, -200, -100), W, H, 900, 300)
        expect(CellPathSchema.safeParse(p).success).toBe(true)
        expect(p).toHaveLength(MAX_DEPTH)
    })

    it('flies home from any depth', () => {
        for (const levels of [100, 1500]) {
            let c = dive(levels, -200, -100)
            const home = homeTarget(W, H)
            let frames = 0
            while (!flightDone(c, W, H, home) && frames++ < 2000) {
                c = flightStep(c, W, H, home, 16)
                expect(Number.isFinite(c.size) && Number.isFinite(c.cx) && Number.isFinite(c.cy)).toBe(true)
            }
            expect(c.anchor).toBe('')
        }
    })

    it('draws a frame quickly even thousands of levels down', () => {
        const scene = buildScene([ad('0', 'Big')])
        const cam = dive(3000, -200, -100)
        const started = performance.now()
        for (let i = 0; i < 100; i++) visibleAds(panBy(cam, i, 0), W, H, scene)
        expect((performance.now() - started) / 100).toBeLessThan(8)
    })
})

describe('a big logo for a small price', () => {
    const q0 = { path: CellPathSchema.parse('0'), x: 0, y: 0, w: 1, h: 1 }

    it('never gets less than the amount buys', () => {
        expect(sizeOf({ amountCents: 200, sizeCents: 819_200 })).toEqual({ sizeCents: 819_200, stretched: true })
        expect(sizeOf({ amountCents: 3200, sizeCents: 200 })).toEqual({ sizeCents: 3200, stretched: false })
        expect(sizeOf({ amountCents: 10_000_000 })).toEqual({ sizeCents: MAX_SIZE_AMOUNT_CENTS, stretched: false })
    })

    it('lies under full-price logos of its size, older or not', () => {
        const cheap = { ...ad('0', 'Cheap'), stretched: true, createdAt: new Date(9).toISOString() }
        const full = ad('0', 'Full')
        expect(adAt(ROOT_CAMERA, 1024, 1024, 100, 100, buildScene([cheap, full]))?.ad.title).toBe('Full')
    })

    it('makes way for others but others do not make way for it', () => {
        const point = CellPathSchema.parse('03'.padEnd(MAX_DEPTH, '0'))
        const near = (stretchedOne: boolean, asStretched: boolean) => {
            const index = new BoxIndex([{ ...q0, stretched: stretchedOne }])
            return findPlacement(point, MAX_SIZE_AMOUNT_CENTS, 1, (q) => index.query(q), asStretched)
        }
        expect(overlap(onBoard(near(true, false)), onBoard(q0))).toBe(true)
        expect(overlap(onBoard(near(false, true)), onBoard(q0))).toBe(false)
        expect(overlap(onBoard(near(true, true)), onBoard(q0))).toBe(false)
    })

    it('stays visible when it nests on a much bigger logo', () => {
        const cheap = { ...ad('0000', 'Cheap'), stretched: true }
        expect(adAt(ROOT_CAMERA, 1024, 1024, 10, 10, buildScene([ad('0', 'Huge'), cheap]))?.ad.title).toBe('Cheap')
    })
})

describe('confirming a payment', () => {
    const paid = ad('0', 'Paid')
    const answers = (...list: (AdDto | Error)[]) => {
        let calls = 0
        return {
            calls: () => calls,
            captureOrder: async () => {
                const a = list[calls++]
                if (a instanceof Error) throw a
                return a
            },
        }
    }

    it('asks again when the answer got lost, never when it was a clear no', async () => {
        const lost = answers(new TypeError('Failed to fetch'), new ApiError(502, 'x', 'PAYPAL_UNAVAILABLE'), paid)
        expect(await confirmPayment(lost, 'PP', [0, 0])).toBe(paid)
        const refused = answers(new ApiError(402, 'x', 'NOT_APPROVED'), paid)
        await expect(confirmPayment(refused, 'PP', [0, 0])).rejects.toThrow()
        expect(refused.calls()).toBe(1)
    })
})
