import { prefixOf, type AdDto, type CellPath } from '@packages/shared'

/** The ads the board draws, by home cell, plus every ancestor of a home cell (to skip empty subtrees). */
export interface Scene {
    readonly ads: ReadonlyMap<CellPath, readonly AdDto[]>
    readonly prefixes: ReadonlySet<CellPath>
}

export function buildScene(list: Iterable<AdDto>): Scene {
    const ads = new Map<CellPath, AdDto[]>()
    const prefixes = new Set<CellPath>()
    for (const ad of list) {
        const home = ad.box.path
        const at = ads.get(home)
        if (at) at.push(ad)
        else ads.set(home, [ad])
        for (let n = 0; n <= home.length; n++) prefixes.add(prefixOf(home, n))
    }
    return { ads, prefixes }
}

/** Ads smaller than this on screen are not drawn. */
export const MIN_AD_PX = 3
