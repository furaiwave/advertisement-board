import { describe, expect, it, vi } from 'vitest'
import type { AdDto, CellPath } from '@packages/shared'
import { ROOT_CAMERA, panBy, zoomAt, type Camera } from './camera'
import { corkLayer } from './cork'
import { adAt, visibleAds } from './geometry'
import { MAX_TILT, pinsFor, tiltOf } from './pinned'
import { buildScene } from './scene'

const ad = (n: number, box = { x: 0.1, y: 0.1, w: 0.8, h: 0.8 }): AdDto => ({
    id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}` as AdDto['id'],
    createdAt: '2026-12-01T00:00:00.000Z',
    box: { path: '03' as CellPath, ...box },
    title: 'Acme',
    description: '',
    imageUrl: 'https://example.com/a.png',
    linkUrl: 'https://example.com/',
    stretched: false,
})
const W = 1000
const H = 1000

describe('tilt of a pinned ad', () => {
    it('is small, steady for one ad, and different between ads', () => {
        const tilts = Array.from({ length: 40 }, (_, i) => tiltOf(ad(i), 100, 100, W, H))
        for (const t of tilts) expect(Math.abs(t)).toBeLessThanOrEqual(MAX_TILT)
        expect(tiltOf(ad(7), 100, 100, W, H)).toBe(tilts[7])
        expect(new Set(tilts).size).toBeGreaterThan(30)
        expect(tilts.some((t) => t > 0) && tilts.some((t) => t < 0)).toBe(true)
    })

    it('straightens out as the ad comes to fill the view', () => {
        const at = (px: number) => Math.abs(tiltOf(ad(3), px, px, W, H))
        expect(at(700)).toBeLessThan(at(300))
        expect(at(900)).toBe(0)
        expect(at(1e7)).toBe(0)
    })

    it('is what a click hits: the sheet as drawn, not its upright box', () => {
        const tilted = Array.from({ length: 40 }, (_, i) => ad(i)).find((a) => tiltOf(a, 200, 200, W, H) > MAX_TILT / 2)!
        const scene = buildScene([tilted])
        const cam: Camera = { ...ROOT_CAMERA, size: 1000 }
        const [s] = visibleAds(cam, W, H, scene)
        const a = tiltOf(tilted, s.w, s.h, W, H)
        // Just inside the top-left corner of the turned sheet, and of the upright box.
        const corner = (angle: number) => {
            const dx = -s.w / 2 + 1, dy = -s.h / 2 + 1
            return [s.x + s.w / 2 + dx * Math.cos(angle) - dy * Math.sin(angle), s.y + s.h / 2 + dx * Math.sin(angle) + dy * Math.cos(angle)] as const
        }
        expect(adAt(cam, W, H, ...corner(a), scene)?.ad.id).toBe(tilted.id)
        expect(adAt(cam, W, H, ...corner(0), scene)).toBeNull()
    })
})

describe('pins', () => {
    it('holds a wide banner at both ends, anything else in the middle', () => {
        expect(pinsFor(ad(1), 100, 100)).toHaveLength(1)
        expect(pinsFor(ad(1), 50, 100)).toHaveLength(1)
        expect(pinsFor(ad(1), 300, 100)).toHaveLength(2)
    })

    it('stay on the ad, never grow over it, and are left out when too small to see', () => {
        for (const [w, h] of [[14, 14], [300, 100], [4000, 1000]])
            for (const p of pinsFor(ad(2), w, h)) {
                expect(p.x - p.r).toBeGreaterThanOrEqual(0)
                expect(p.x + p.r).toBeLessThanOrEqual(w)
                expect(p.y - p.r).toBeGreaterThanOrEqual(0)
                expect(p.r).toBeLessThanOrEqual(10)
            }
        expect(pinsFor(ad(2), 6, 6)).toHaveLength(0)
    })
})

describe('cork', () => {
    it('moves with the board and tiles at a steady size at any depth', () => {
        let c: Camera = ROOT_CAMERA
        for (let i = 0; i < 400; i++) {
            c = zoomAt(c, 1.7, 13, -7)
            const l = corkLayer(c, W, H)
            expect(l.size).toBeGreaterThanOrEqual(512)
            expect(l.size).toBeLessThan(1024)
            expect(l.blend).toBeGreaterThanOrEqual(0)
            expect(l.blend).toBeLessThan(1)
            const m = corkLayer(panBy(c, 5, 0), W, H)
            const shift = (((m.x - l.x) % m.size) + m.size) % m.size
            expect(Math.min(Math.abs(shift - 5), Math.abs(shift - 5 - m.size))).toBeLessThan(1e-3)
        }
    })

    it('does not jump when zooming doubles the tile and starts over', () => {
        // Right before: the finer layer has faded in fully. Right after: it is the base layer.
        const before = corkLayer({ ...ROOT_CAMERA, size: 2048 - 0.01 }, W, H)
        const after = corkLayer({ ...ROOT_CAMERA, size: 2048 }, W, H)
        expect(before.blend).toBeGreaterThan(0.999)
        expect(after.blend).toBe(0)
        expect(before.size / 2).toBeCloseTo(after.size, 1)
        const d = (((before.x - after.x) % after.size) + after.size) % after.size
        expect(Math.min(d, after.size - d)).toBeLessThan(0.1)
    })
})

describe('demo board', () => {
    it('hangs the same way on every load', async () => {
        const load = async () => {
            vi.resetModules()
            const { mockApi } = await import('./mock-api')
            return (await mockApi().list({ under: '' as CellPath, depth: 12 })).map((a) => a.id)
        }
        const first = await load()
        expect(first.length).toBeGreaterThan(100)
        expect(new Set(first).size).toBe(first.length)
        expect(await load()).toEqual(first)
    })
})
