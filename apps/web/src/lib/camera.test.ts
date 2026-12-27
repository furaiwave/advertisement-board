import { describe, expect, it } from 'vitest'
import { ASCEND_AT, DESCEND_AT, ROOT_CAMERA, panBy, zoomAt, type Camera } from './camera'

const zoomnRepeatedly = (from: Camera, times: number, factor: number): Camera => {
    let c = from
    for(let i = 0; i < times; i++) c = zoomAt(c, factor, 10, -7)
    return c
}

describe('camera', () => {
    it('descends the quadtree when zooming in and keeps size inside the hysteresis band', () => {
        let c = ROOT_CAMERA
        for(let i = 0; i < 300; i++){
            c = zoomAt(c, 1.1, 10, -7)
            expect(c.cx).toBeGreaterThanOrEqual(0)
            expect(c.cx).toBeLessThan(1)
            if(c.anchor.length > 0){
                expect(c.size).toBeGreaterThanOrEqual(ASCEND_AT)
                expect(c.size).toBeLessThanOrEqual(DESCEND_AT)
            }
        }
        expect(c.anchor.length).toBeGreaterThan(25)
    })

    it('round-trips zoom in → zoom out back to the root', () => {
        const deep = zoomnRepeatedly(ROOT_CAMERA, 200, 1.1)
        const back = zoomnRepeatedly(deep, 200, 1 / 1.1)
        expect(back.anchor).toBe('')
    })

    it('cannot pan out of the root cell', () => {
        const c = panBy(ROOT_CAMERA, 1e6, -1e6)
        expect(c.anchor).toBe('')
        expect(c.cx).toBeGreaterThanOrEqual(0)
        expect(c.cy).toBeLessThan(1)
    })

    it('re-roots into the neighbour when panning past an anchor border', () => {
        const deep = zoomnRepeatedly(ROOT_CAMERA, 120, 1.1)
        const moved = panBy(deep, -5000, 0)
        expect(moved.cx).toBeGreaterThanOrEqual(0)
        expect(moved.cx).toBeLessThan(1)
        expect(moved.anchor).not.toBe(deep.anchor)
    })
})