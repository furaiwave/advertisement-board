/** A–Z, plus '#' for names that start with a digit or anything else. */
export const LETTERS = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ', '#'] as const
export type Letter = (typeof LETTERS)[number]

export const firstLetter = (title: string): Letter => {
    const c = title.trim().charAt(0).toUpperCase()
    return c >= 'A' && c <= 'Z' ? (c as Letter) : '#'
}

export interface AdFilter {
    readonly letter: Letter | null
    readonly query: string
}

export const NO_FILTER: AdFilter = { letter: null, query: '' }

export const isFiltering = (f: AdFilter): boolean => f.letter !== null || f.query.trim() !== ''

export const matchesFilter = (title: string, f: AdFilter): boolean => {
    if (f.letter !== null && firstLetter(title) !== f.letter) return false
    const q = f.query.trim().toLowerCase()
    return q === '' || title.toLowerCase().includes(q)
}
