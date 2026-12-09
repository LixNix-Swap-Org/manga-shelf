// Short names of a browser or app from its User-Agent header ("Chrome · Windows", "App · Android"), for the push
// subscriptions (services/push.js) and the sign-ins of an account (services/sessions.js). Only these names are stored,
// never the header itself.

// first match wins (Edge, Opera and Samsung also say "Chrome", Chrome also says "Safari")
const UA_BROWSERS = [
    [/\bEdg(e|A|iOS)?\//, 'Edge'],
    [/\b(OPR|Opera)\//, 'Opera'],
    [/\bSamsungBrowser\//, 'Samsung Internet'],
    [/\b(Firefox|FxiOS)\//, 'Firefox'],
    [/\b(Chrome|CriOS|Chromium)\//, 'Chrome'],
    [/\bVersion\/[\d.]+.*\bSafari\//, 'Safari']
];
const UA_SYSTEMS = [
    [/\bWindows\b/, 'Windows'],
    [/\bAndroid\b/, 'Android'],
    [/\b(iPhone|iPad|iPod)\b/, 'iOS'],
    [/\bCrOS\b/, 'ChromeOS'],
    [/\bMac OS X\b|\bMacintosh\b/, 'macOS'],
    [/\bLinux\b/, 'Linux']
];

const headerOf = (userAgent) => (typeof userAgent === 'string' ? userAgent.slice(0, 512) : '');

/** The system of a User-Agent ("Windows", "Android", "iOS" …) or null. */
function systemOf(userAgent) {
    const ua = headerOf(userAgent);
    return (ua && UA_SYSTEMS.find(([re]) => re.test(ua))?.[1]) || null;
}

/** "Chrome · Windows", "Firefox", "Android"; null when neither part is known. */
function deviceOf(userAgent) {
    const ua = headerOf(userAgent);
    if (!ua) return null;
    const browser = UA_BROWSERS.find(([re]) => re.test(ua))?.[1] || null;
    return [browser, systemOf(ua)].filter(Boolean).join(' · ') || null;
}

/** The Manga Shelf apps name their system only: "App · Android", "App · Windows", "App". */
const appDeviceOf = (userAgent) => ['App', systemOf(userAgent)].filter(Boolean).join(' · ');

module.exports = { deviceOf, systemOf, appDeviceOf };
