import { createContext } from 'react'
import { LOGO_MAX_BYTES, LOGO_MAX_SIDE, type OrderStatus } from '@packages/shared'
import { ApiError } from './api'

export const LANGS = ['en', 'ru'] as const
export type Lang = (typeof LANGS)[number]
export const DEFAULT_LANG: Lang = 'en'
export const LANG_STORAGE_KEY = 'advertisement-board:lang'

/** Short label for the switcher, the PayPal button's locale, and number/date formatting. */
export const LANG_META: Record<Lang, { readonly label: string; readonly paypalLocale: string; readonly locale: string }> = {
    en: { label: 'EN', paypalLocale: 'en_US', locale: 'en-US' },
    ru: { label: 'RU', paypalLocale: 'ru_RU', locale: 'ru-RU' },
}

const MAX_MB = LOGO_MAX_BYTES / 1024 / 1024

/** Server error codes (apps/api) and client-side ones, translated per language. */
export type ErrorCode =
    | 'INVALID_INPUT'
    | 'NO_SPACE'
    | 'PAYMENTS_OFF'
    | 'PAYPAL_UNAVAILABLE'
    | 'ORDER_NOT_FOUND'
    | 'NOT_APPROVED'
    | 'PAYMENT_INCOMPLETE'
    | 'AMOUNT_MISMATCH'
    | 'PAID_CONFLICT'
    | 'DEMO_NO_PAYMENTS'
    | 'UPLOAD_MISSING'
    | 'UPLOAD_TYPE'
    | 'UPLOAD_TOO_BIG'
    | 'ADMIN_OFF'
    | 'ADMIN_DENIED'
    | 'AD_NOT_FOUND'
    | 'RATE_LIMITED'
    | 'UPLOAD_DIMENSIONS'
    | 'UPLOAD_UNSAFE'
    | 'UPLOAD_GONE'
    | 'UPLOADS_FULL'
    | 'DEMO_UPLOAD_TOO_BIG'
    | 'PAYMENT_PENDING'
    | 'AD_REMOVED'
    | 'ADMIN_SIGNED_OUT'
    | 'ADMIN_FORBIDDEN'
    | 'ADMIN_CODE_NEEDED'
    | 'ADMIN_CODE_WRONG'
    | 'LOGO_LINK'
    | 'UPLOAD_DAILY_LIMIT'

const en = {
    home: 'Home',
    placeAd: 'Place an ad',
    /** The same, where there is little room. */
    placeAdShort: 'Place ad',
    cancel: 'Cancel',
    back: 'Back',
    close: 'Close',
    hintBrowse: 'Scroll to zoom, drag to move, click a logo to visit the company.',
    hintPlace: 'Click anywhere: your logo goes exactly there. Next you choose the amount: more money, bigger logo.',
    demo: 'Demo',
    demoNote: 'Demo mode: ads are free and stored only in this browser.',
    language: 'Language',
    adminBadge: 'Admin',
    find: 'Find',
    motion: (on: boolean) => `Motion: ${on ? 'on' : 'off'}`,
    zoom: 'Zoom',

    findTitle: 'Find companies',
    firstLetter: 'First letter',
    searchPlaceholder: 'Search companies…',
    nothingFound: 'Nothing found',
    searchFailed: 'Search did not work. Change the text to try again.',
    showingOnly: (what: string) => `Only “${what}” shown`,
    clearFilter: 'Clear',

    hoverHere: 'Your ad goes here',
    markerLabel: 'Your ad',

    placeTitle: 'Place an ad',
    placeLead: 'Step 1 of 2: the ad and the amount. It goes where you clicked.',
    amountLabel: 'Your contribution in USD (from $2)',
    amountHelp: 'Any amount from $2. The logo grows with it: 4× the money, twice as wide.',
    sizeLabel: 'Logo size',
    sizeTimes: (times: string) => `${times}× the area of a $2 logo`,
    maxSize: 'This is the largest size: more money will not make it bigger.',
    sizeByAmount: 'By amount',
    sizeMax: 'Max',
    stretchedNote: (amount: string) => `Bigger logo, still ${amount}. Logos paid at full price for their size can go on top of it and cover it.`,
    fields: {
        title: 'Product name',
        linkUrl: 'Website link',
        imageUrl: 'Logo',
        description: 'Description (optional)',
    },
    uploadFile: 'Upload file…',
    orPasteLink: 'or paste a link to the logo',
    logoFormats: `PNG, JPG, GIF, WebP, AVIF, SVG, BMP or ICO, up to ${LOGO_MAX_SIDE} × ${LOGO_MAX_SIDE} pixels and ${MAX_MB} MB. Any shape: your ad takes the proportions of the logo. Transparent PNGs stay transparent.`,
    uploading: 'Uploading…',
    uploadFailed: 'Could not upload the logo',
    checkField: 'Check this field',
    placeDemo: 'Place (demo, no payment)',
    placeFreeAdmin: 'Place for free (admin)',
    continueToPay: (amount: string) => `Continue to payment (${amount})`,
    placeFailed: 'Could not place the ad, please try again',

    payTitle: (amount: string) => `Pay ${amount}`,
    payLead: 'Your ad goes live on the board right after payment.',
    loadingPayPal: 'Loading PayPal…',
    paymentsOff: 'PayPal payments are not set up on the server yet.',
    paymentFailed: 'Payment failed, please try again',
    paymentCancelled: 'Payment cancelled. The spot stays reserved for you for a while.',
    paypalError: 'PayPal reported an error, please try again',
    confirming: 'Confirming payment…',
    unconfirmed: 'We could not check whether your payment went through. Please do not pay again: check again in a moment.',
    checkAgain: 'Check again',
    sandboxNote: 'PayPal test mode (sandbox): no real money is charged.',

    admin: {
        title: 'Admin',
        signInTitle: 'Sign in to admin',
        password: 'Admin password',
        code: 'Code from your authenticator app',
        signIn: 'Sign in',
        signOut: 'Sign out',
        signOutFailed: 'Could not sign out: you are still signed in. Try again.',
        openBoard: 'Open the board',
        demoNote: 'Demo mode: any password works, and changes stay in this browser.',
        tabAds: 'Ads',
        tabPayments: 'Payments',
        search: 'Search by name…',
        status: { all: 'All', visible: 'Visible', hidden: 'Hidden' },
        colLogo: 'Logo',
        colName: 'Name',
        colLink: 'Link',
        colPaid: 'Paid',
        colPlaced: 'Placed',
        colStatus: 'Status',
        colActions: 'Actions',
        free: 'Free',
        edit: 'Edit',
        hide: 'Hide',
        show: 'Show',
        delete: 'Delete',
        save: 'Save',
        editTitle: (name: string) => `Edit “${name}”`,
        deleteTitle: 'Delete ad',
        deleteConfirm: (name: string) => `Delete “${name}”? Its spot on the board becomes free. This cannot be undone.`,
        prev: 'Previous',
        next: 'Next',
        range: (from: number, to: number, total: number) => `${from}–${to} of ${total}`,
        empty: 'Nothing here yet.',
        loadFailed: 'Could not load the list.',
        retry: 'Try again',
        colDate: 'Date',
        colAd: 'Ad',
        colAmount: 'Amount',
        colPayer: 'Payer',
        colPaypal: 'PayPal order',
        allStatuses: 'All payments',
        orderStatus: {
            pending: 'Waiting for payment',
            completed: 'Paid',
            review: 'Check by hand',
            refunded: 'Refunded, ad hidden',
            paid_conflict: 'Refund needed',
        } satisfies Record<OrderStatus, string>,
        placeFreeHint: 'To place an ad for free, open the board while signed in: the ad form gets a “Place for free” button.',
    },

    errors: {
        INVALID_INPUT: 'Some fields are invalid',
        NO_SPACE: 'No free spot of this size here. Click somewhere emptier, zoom out, or lower the amount.',
        PAYMENTS_OFF: 'PayPal payments are not set up on the server yet.',
        PAYPAL_UNAVAILABLE: 'Could not reach PayPal, please try again',
        ORDER_NOT_FOUND: 'Order not found',
        NOT_APPROVED: 'PayPal did not confirm the payment',
        PAYMENT_INCOMPLETE: 'The payment did not complete',
        AMOUNT_MISMATCH: 'The paid amount does not match the order',
        PAID_CONFLICT: 'The payment went through, but another ad took the spot first. We will refund you.',
        DEMO_NO_PAYMENTS: 'There are no payments in demo mode',
        UPLOAD_MISSING: 'Choose a logo file to upload',
        UPLOAD_TYPE: 'This file is not a supported image',
        UPLOAD_TOO_BIG: `The logo file is larger than ${MAX_MB} MB`,
        ADMIN_OFF: 'The admin panel is turned off on the server (no ADMIN_TOKEN)',
        ADMIN_DENIED: 'Wrong admin password',
        AD_NOT_FOUND: 'This ad no longer exists',
        RATE_LIMITED: 'Too many attempts in a short time. Wait a few minutes and try again.',
        UPLOAD_DIMENSIONS: `The logo is too large: at most ${LOGO_MAX_SIDE} × ${LOGO_MAX_SIDE} pixels`,
        UPLOAD_UNSAFE: 'This SVG contains scripts, or is too complex or too big (2 MB at most). Export it as a plain SVG or PNG.',
        UPLOAD_GONE: 'The logo file is no longer on the server. Please upload it again.',
        UPLOADS_FULL: 'There is no room for new logo files right now. Please try again later.',
        DEMO_UPLOAD_TOO_BIG: 'Demo mode keeps logos in this browser: at most 2 MB',
        PAYMENT_PENDING: 'PayPal is still checking your payment. Your ad appears by itself once it clears. Please do not pay again.',
        AD_REMOVED: 'This ad was removed from the board',
        ADMIN_SIGNED_OUT: 'Your admin session has ended. Sign in again.',
        ADMIN_FORBIDDEN: 'This request did not come from the admin panel',
        ADMIN_CODE_NEEDED: 'Enter the code from your authenticator app',
        ADMIN_CODE_WRONG: 'Wrong or already used code. Wait for the next one.',
        LOGO_LINK: 'We could not load the logo from this link. Check it, or upload the file.',
        UPLOAD_DAILY_LIMIT: 'You have added a lot of logos today. Try again tomorrow.',
    } satisfies Record<ErrorCode, string>,
}

export type Dict = typeof en

const ru: Dict = {
    home: 'Домой',
    placeAd: 'Разместить объявление',
    placeAdShort: 'Разместить',
    cancel: 'Отмена',
    back: 'Назад',
    close: 'Закрыть',
    hintBrowse: 'Колесо — зум, перетаскивание — сдвиг, клик по логотипу — сайт компании.',
    hintPlace: 'Нажмите в любое место: логотип встанет ровно туда. Потом выберете сумму: больше денег — крупнее логотип.',
    demo: 'Демо',
    demoNote: 'Демо-режим: размещение бесплатное, объявления хранятся только в этом браузере.',
    language: 'Язык',
    find: 'Найти',
    motion: (on) => `Анимация: ${on ? 'вкл' : 'выкл'}`,
    zoom: 'Масштаб',
    adminBadge: 'Админ',

    findTitle: 'Поиск компаний',
    firstLetter: 'Первая буква',
    searchPlaceholder: 'Найти компанию…',
    nothingFound: 'Ничего не найдено',
    searchFailed: 'Поиск не сработал. Измените запрос, чтобы попробовать ещё раз.',
    showingOnly: (what) => `Показано только «${what}»`,
    clearFilter: 'Сбросить',

    hoverHere: 'Объявление встанет сюда',
    markerLabel: 'Ваше объявление',

    placeLead: 'Шаг 1 из 2: объявление и сумма. Оно встанет туда, куда вы нажали.',
    placeTitle: 'Разместить объявление',
    amountLabel: 'Ваш взнос в долларах (от $2)',
    amountHelp: 'Любая сумма от $2. Логотип растёт вместе с ней: ×4 к сумме — вдвое шире.',
    sizeLabel: 'Размер логотипа',
    sizeTimes: (times) => `${times}× площади логотипа за $2`,
    maxSize: 'Это самый большой размер: больше денег его не увеличат.',
    sizeByAmount: 'По сумме',
    sizeMax: 'Макс.',
    stretchedNote: (amount) => `Логотип крупнее, цена та же: ${amount}. Логотипы, за размер которых заплатили полностью, могут встать поверх и закрыть его.`,
    fields: {
        title: 'Название продукта',
        linkUrl: 'Ссылка на сайт',
        imageUrl: 'Логотип',
        description: 'Описание (необязательно)',
    },
    uploadFile: 'Загрузить файл…',
    orPasteLink: 'или вставьте ссылку на логотип',
    logoFormats: `PNG, JPG, GIF, WebP, AVIF, SVG, BMP или ICO, до ${LOGO_MAX_SIDE} × ${LOGO_MAX_SIDE} пикселей и ${MAX_MB} МБ. Любые пропорции: объявление примет форму логотипа. Прозрачный фон PNG сохранится.`,
    uploading: 'Загружаем…',
    uploadFailed: 'Не получилось загрузить логотип',
    checkField: 'Проверьте это поле',
    placeDemo: 'Разместить (демо, без оплаты)',
    placeFreeAdmin: 'Разместить бесплатно (админ)',
    continueToPay: (amount) => `Перейти к оплате (${amount})`,
    placeFailed: 'Не получилось разместить, попробуйте ещё раз',

    payTitle: (amount) => `Оплата ${amount}`,
    payLead: 'Объявление появится на доске сразу после оплаты.',
    loadingPayPal: 'Загружаем PayPal…',
    paymentsOff: 'Оплата через PayPal ещё не настроена на сервере.',
    paymentFailed: 'Не получилось провести оплату, попробуйте ещё раз',
    paymentCancelled: 'Оплата отменена. Место ещё какое-то время закреплено за вами.',
    paypalError: 'PayPal сообщил об ошибке, попробуйте ещё раз',
    confirming: 'Подтверждаем оплату…',
    unconfirmed: 'Не удалось проверить, прошла ли оплата. Не платите второй раз: проверьте ещё раз через минуту.',
    checkAgain: 'Проверить ещё раз',
    sandboxNote: 'Тестовый режим PayPal (sandbox): деньги не настоящие.',

    admin: {
        title: 'Админка',
        signInTitle: 'Вход в админку',
        password: 'Пароль администратора',
        code: 'Код из приложения-аутентификатора',
        signIn: 'Войти',
        signOut: 'Выйти',
        signOutFailed: 'Не получилось выйти: вы всё ещё в админке. Попробуйте ещё раз.',
        openBoard: 'Открыть доску',
        demoNote: 'Демо-режим: подходит любой пароль, изменения остаются в этом браузере.',
        tabAds: 'Объявления',
        tabPayments: 'Платежи',
        search: 'Поиск по названию…',
        status: { all: 'Все', visible: 'Видимые', hidden: 'Скрытые' },
        colLogo: 'Лого',
        colName: 'Название',
        colLink: 'Ссылка',
        colPaid: 'Оплачено',
        colPlaced: 'Размещено',
        colStatus: 'Статус',
        colActions: 'Действия',
        free: 'Бесплатно',
        edit: 'Изменить',
        hide: 'Скрыть',
        show: 'Показать',
        delete: 'Удалить',
        save: 'Сохранить',
        editTitle: (name) => `Изменить «${name}»`,
        deleteTitle: 'Удаление объявления',
        deleteConfirm: (name) => `Удалить «${name}»? Его место на доске освободится. Отменить это нельзя.`,
        prev: 'Назад',
        next: 'Дальше',
        range: (from, to, total) => `${from}–${to} из ${total}`,
        empty: 'Пока пусто.',
        loadFailed: 'Не получилось загрузить список.',
        retry: 'Повторить',
        colDate: 'Дата',
        colAd: 'Объявление',
        colAmount: 'Сумма',
        colPayer: 'Плательщик',
        colPaypal: 'Заказ PayPal',
        allStatuses: 'Все платежи',
        orderStatus: {
            pending: 'Ждёт оплаты',
            completed: 'Оплачен',
            review: 'Проверить вручную',
            refunded: 'Деньги возвращены, скрыто',
            paid_conflict: 'Нужен возврат',
        },
        placeFreeHint: 'Чтобы разместить объявление бесплатно, откройте доску, не выходя из админки: в форме появится кнопка «Разместить бесплатно».',
    },

    errors: {
        INVALID_INPUT: 'Некоторые поля заполнены неверно',
        NO_SPACE: 'Здесь нет свободного места такого размера. Нажмите там, где свободнее, отдалитесь или уменьшите сумму.',
        PAYMENTS_OFF: 'Оплата через PayPal ещё не настроена на сервере.',
        PAYPAL_UNAVAILABLE: 'Не удалось связаться с PayPal, попробуйте ещё раз',
        ORDER_NOT_FOUND: 'Заказ не найден',
        NOT_APPROVED: 'PayPal не подтвердил оплату',
        PAYMENT_INCOMPLETE: 'Оплата не завершена',
        AMOUNT_MISMATCH: 'Сумма оплаты не совпала с заказом',
        PAID_CONFLICT: 'Оплата прошла, но место успело занять другое объявление. Мы вернём деньги.',
        DEMO_NO_PAYMENTS: 'В демо-режиме оплаты нет',
        UPLOAD_MISSING: 'Выберите файл логотипа',
        UPLOAD_TYPE: 'Этот файл — не поддерживаемая картинка',
        UPLOAD_TOO_BIG: `Файл логотипа больше ${MAX_MB} МБ`,
        ADMIN_OFF: 'Админка выключена на сервере (нет ADMIN_TOKEN)',
        ADMIN_DENIED: 'Неверный пароль администратора',
        AD_NOT_FOUND: 'Этого объявления больше нет',
        RATE_LIMITED: 'Слишком много попыток за короткое время. Подождите несколько минут и попробуйте снова.',
        UPLOAD_DIMENSIONS: `Логотип слишком большой: не больше ${LOGO_MAX_SIDE} × ${LOGO_MAX_SIDE} пикселей`,
        UPLOAD_UNSAFE: 'В этом SVG есть скрипты, либо он слишком сложный или большой (не больше 2 МБ). Сохраните его как простой SVG или PNG.',
        UPLOAD_GONE: 'Файла логотипа больше нет на сервере. Загрузите его ещё раз.',
        UPLOADS_FULL: 'Сейчас нет места для новых файлов. Попробуйте позже.',
        DEMO_UPLOAD_TOO_BIG: 'В демо-режиме логотипы хранятся в этом браузере: не больше 2 МБ',
        PAYMENT_PENDING: 'PayPal ещё проверяет оплату. Объявление появится само, когда она пройдёт. Не платите второй раз.',
        AD_REMOVED: 'Это объявление убрали с доски',
        ADMIN_SIGNED_OUT: 'Сессия администратора закончилась. Войдите снова.',
        ADMIN_FORBIDDEN: 'Этот запрос пришёл не из админки',
        ADMIN_CODE_NEEDED: 'Введите код из приложения-аутентификатора',
        ADMIN_CODE_WRONG: 'Код неверный или уже использован. Дождитесь следующего.',
        LOGO_LINK: 'Не получилось загрузить логотип по этой ссылке. Проверьте её или загрузите файл.',
        UPLOAD_DAILY_LIMIT: 'Сегодня вы добавили слишком много логотипов. Попробуйте завтра.',
    },
}

export const DICTS: Record<Lang, Dict> = { en, ru }

export const isLang = (v: unknown): v is Lang => typeof v === 'string' && (LANGS as readonly string[]).includes(v)

/** An error for the user, in their language: known codes are translated, anything else gets `fallback`. */
export function describeError(t: Dict, err: unknown, fallback: string): string {
    if (!(err instanceof ApiError)) return fallback
    // Multer rejects oversized files before our code runs, so that one comes without a code.
    const code = err.code ?? (err.status === 413 ? 'UPLOAD_TOO_BIG' : err.status === 429 ? 'RATE_LIMITED' : null)
    return code && code in t.errors ? t.errors[code as ErrorCode] : fallback
}

export interface I18n {
    readonly lang: Lang
    readonly t: Dict
    readonly setLang: (lang: Lang) => void
}

export const I18nContext = createContext<I18n>({ lang: DEFAULT_LANG, t: en, setLang: () => {} })
