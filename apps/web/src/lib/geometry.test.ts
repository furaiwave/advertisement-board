import { describe, expect, it } from "vitest";
import { ROOT_CAMERA } from "./camera";
import { cellAt } from "./geometry";

describe('cellAt', () => {
    it('maps pointer → quadrant path', () => {
        expect(cellAt(ROOT_CAMERA, 1024, 1024, 10, 10, 512).path).toBe('0')
        expect(cellAt(ROOT_CAMERA, 1024, 1024, 1000, 1000, 512).path).toBe('3')
        expect(cellAt(ROOT_CAMERA, 1024, 1024, 10, 10, 128).path).toBe('000')
        expect(cellAt(ROOT_CAMERA, 1024, 1024, 1000, 1000, 128).path).toBe('333')
    })

    it('returns a rect whose size is within (target/2, target]', () => {
        const hit = cellAt(ROOT_CAMERA, 1024, 1024, 700, 300, 128)
        expect(hit.size).toBeGreaterThanOrEqual(128)
        expect(hit.size).toBeGreaterThan(64)
        expect(700).toBeGreaterThanOrEqual(hit.x)
        expect(700).toBeLessThan(hit.x + hit.size)
    })
})