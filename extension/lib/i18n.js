/**
 * Translation helpers shared by the shell side, the preferences window and the
 * tests.
 *
 * The lib modules are imported by two processes (GNOME Shell and the
 * preferences app) and by plain gjs in the tests, and each of those offers
 * gettext from a different place. extension.js and prefs.js hand their own
 * gettext over with setTranslator(); until then strings pass through
 * untranslated, which is what the tests expect.
 */

let gettextImpl = message => message;
let ngettextImpl = (singular, plural, n) => (n === 1 ? singular : plural);

/** `source` is an Extension or ExtensionPreferences instance; null restores the identity. */
export function setTranslator(source) {
    if (source) {
        gettextImpl = message => source.gettext(message);
        ngettextImpl = (singular, plural, n) => source.ngettext(singular, plural, n);
    } else {
        gettextImpl = message => message;
        ngettextImpl = (singular, plural, n) => (n === 1 ? singular : plural);
    }
}

export function _(message) {
    return gettextImpl(message);
}

export function ngettext(singular, plural, n) {
    return ngettextImpl(singular, plural, n);
}

/**
 * Fill `%s` / `%d` placeholders in order. Translations may reorder them with
 * `%1$s`, `%2$s`, … the usual gettext way.
 */
export function format(template, ...args) {
    let next = 0;
    return template.replace(/%(?:(\d+)\$)?([sd%])/g, (match, position, type) => {
        if (type === '%')
            return '%';
        const value = position ? args[Number(position) - 1] : args[next++];
        if (value === undefined)
            return match;
        return type === 'd' ? String(Math.trunc(Number(value))) : String(value);
    });
}
