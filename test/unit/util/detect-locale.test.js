import {detectLocale} from '../../../src/lib/detect-locale.js';

const supportedLocales = ['en', 'zh-cn', 'zh-tw', 'es', 'ja'];

Object.defineProperty(window.location,
    'search',
    {value: '?name=val', configurable: true}
);
Object.defineProperty(window.navigator,
    'language',
    {value: 'en-US', configurable: true}
);

describe('detectLocale', () => {
    test('uses locale from the URL when present', () => {
        Object.defineProperty(window.location, 'search', {value: '?locale=zh-cn'});
        expect(detectLocale(supportedLocales)).toEqual('zh-cn');
    });

    test('normalizes Simplified Chinese browser locales', () => {
        Object.defineProperty(window.location, 'search', {value: '?name=val'});
        Object.defineProperty(window.navigator, 'language', {value: 'zh-Hans-CN'});
        expect(detectLocale(supportedLocales)).toEqual('zh-cn');
    });

    test('normalizes Traditional Chinese browser locales', () => {
        Object.defineProperty(window.location, 'search', {value: '?name=val'});
        Object.defineProperty(window.navigator, 'language', {value: 'zh-Hant-TW'});
        expect(detectLocale(supportedLocales)).toEqual('zh-tw');
    });

    test('normalizes Chinese URL locales', () => {
        Object.defineProperty(window.location, 'search', {value: '?lang=zh-HK'});
        expect(detectLocale(supportedLocales)).toEqual('zh-tw');
    });

    test('is case insensitive', () => {
        Object.defineProperty(window.location, 'search', {value: '?locale=ZH-TW'});
        expect(detectLocale(supportedLocales)).toEqual('zh-tw');
    });

    test('ignores unsupported locales', () => {
        Object.defineProperty(window.location, 'search', {value: '?lang=sv'});
        expect(detectLocale(supportedLocales)).toEqual('en');
    });

    test('uses English when browser language is unsupported', () => {
        Object.defineProperty(window.location, 'search', {value: '?name=val'});
        Object.defineProperty(window.navigator, 'language', {value: 'da'});
        expect(detectLocale(supportedLocales)).toEqual('en');
    });

    test('ignores other URL parameters', () => {
        Object.defineProperty(window.location, 'search', {value: '?enable=language'});
        expect(detectLocale(supportedLocales)).toEqual('en');
    });
});
