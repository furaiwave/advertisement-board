import type { CellPath, NearbyQuery, Obstacle } from '@packages/shared'

/**
 * Ad rectangles indexed by home cell, answering the same "what is near here" question the
 * server's database does: exact home cells, plus whole subtrees by prefix (a sorted list makes
 * every path under p a contiguous run between p and p + '4').
 */
export class BoxIndex {
    private readonly byCell = new Map<string, Obstacle[]>()
    private readonly sorted: string[]

    constructor(boxes: Iterable<Obstacle>) {
        for (const b of boxes) {
            const list = this.byCell.get(b.path)
            if (list) list.push(b)
            else this.byCell.set(b.path, [b])
        }
        this.sorted = [...this.byCell.keys()].sort()
    }

    query(q: NearbyQuery): Obstacle[] {
        const out: Obstacle[] = []
        const seen = new Set<string>()
        const take = (path: string) => {
            if (seen.has(path)) return
            seen.add(path)
            const list = this.byCell.get(path)
            if (list) out.push(...list)
        }
        for (const c of q.cells) take(c)
        for (const p of q.prefixes) {
            for (let i = this.lowerBound(p); i < this.sorted.length && this.sorted[i].startsWith(p); i++) take(this.sorted[i])
        }
        return out
    }

    /** True if no ad's home cell lies at or under `path` (nothing to draw there). */
    emptyUnder(path: CellPath): boolean {
        const i = this.lowerBound(path)
        return !(i < this.sorted.length && this.sorted[i].startsWith(path))
    }

    private lowerBound(p: string): number {
        let lo = 0
        let hi = this.sorted.length
        while (lo < hi) {
            const mid = (lo + hi) >> 1
            if (this.sorted[mid] < p) lo = mid + 1
            else hi = mid
        }
        return lo
    }
}
