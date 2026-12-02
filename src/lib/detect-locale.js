/**
 * @fileoverview
 * Utility function to detect locale from the browser setting or paramenter on the URL.
 */

import queryString from 'query-string';
import {SUPPORTED_LOCALES} from './supported-locales.js';

// tw: read language from localStorage
export const LANGUAGE_KEY = 'tw:language';

/**
 * look for language setting in the browser. Check against supported locales.
 * If there's a parameter in the URL, override the browser setting
 * @param {Array.string} supportedLocales An array of supported locale codes.
 * @return {string} the preferred locale
 */
const detectLocale = supportedLocales => {
    const availableLocales = supportedLocales.filter(locale => SUPPORTED_LOCALES.includes(locale));
    const normalizeLocale = value => {
        const normalized = value.toLowerCase();
        if (normalized === 'zh' || normalized.startsWith('zh-hans')) return 'zh-cn';
        if (normalized.startsWith('zh-hant') || normalized === 'zh-tw' ||
            normalized === 'zh-hk' || normalized === 'zh-mo') return 'zh-tw';
        return normalized;
    };
    const findSupportedLocale = value => {
        const normalized = normalizeLocale(value);
        if (availableLocales.includes(normalized)) return normalized;
        const language = normalized.split('-')[0];
        return availableLocales.includes(language) ? language : null;
    };

    // tw: read language from localStorage
    try {
        const storedLanguage = localStorage.getItem(LANGUAGE_KEY);
        const storedLocale = storedLanguage && findSupportedLocale(storedLanguage);
        if (storedLocale) return storedLocale;
    } catch (e) { /* ignore */ }

    let locale = availableLocales.includes('en') ? 'en' : availableLocales[0];
    const browserLocale = window.navigator.userLanguage || window.navigator.language;
    const detectedBrowserLocale = browserLocale && findSupportedLocale(browserLocale);
    if (detectedBrowserLocale) locale = detectedBrowserLocale;

    const queryParams = queryString.parse(location.search);
    // Flatten potential arrays and remove falsy values
    const potentialLocales = [].concat(queryParams.locale, queryParams.lang).filter(l => l);
    if (!potentialLocales.length) {
        return locale;
    }

    const urlLocale = findSupportedLocale(potentialLocales[0]);
    if (urlLocale) return urlLocale;

    return locale;
};

export {
    detectLocale
};
