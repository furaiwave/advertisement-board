import { describe, expect, it } from 'vitest'
import { ApiError } from './api'
import { DICTS, LANGS, describeError, isLang } from './i18n'

describe('i18n', () => {
    it('translates a known server error code into the chosen language', () => {
        const err = new ApiError(415, 'Unsupported', 'UPLOAD_TYPE')
        expect(describeError(DICTS.en, err, 'fallback')).toBe('This file is not a supported image')
        expect(describeError(DICTS.ru, err, 'fallback')).toBe('Этот файл — не поддерживаемая картинка')
    })

    it('explains an oversized upload even when the server gives no code', () => {
        expect(describeError(DICTS.en, new ApiError(413, 'File too large'), 'fallback')).toBe('The logo file is larger than 10 MB')
    })

    it('falls back for unknown codes and non-API errors', () => {
        expect(describeError(DICTS.en, new ApiError(500, 'boom', 'SOMETHING_NEW'), 'fallback')).toBe('fallback')
        expect(describeError(DICTS.en, new TypeError('Failed to fetch'), 'fallback')).toBe('fallback')
    })

    it('has every error code in every language', () => {
        const codes = Object.keys(DICTS.en.errors).sort()
        for (const l of LANGS) expect(Object.keys(DICTS[l].errors).sort()).toEqual(codes)
    })

    it('only accepts supported languages from storage', () => {
        expect(isLang('ru')).toBe(true)
        expect(isLang('de')).toBe(false)
        expect(isLang(null)).toBe(false)
    })
})
