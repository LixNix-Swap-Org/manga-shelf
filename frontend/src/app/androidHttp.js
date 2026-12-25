// The Android app's page is https://localhost, and Capacitor answers every GET of fetch() natively through a path of that
// origin (CapacitorHttp in mobile/capacitor.config.ts; WebViewLocalServer.handleCapacitorHttpRequest). Two consequences:
// an <img> of an http server in the home network is blocked as mixed content unless it takes the same path, and an
// answer 304 fails the request, because Android's WebResourceResponse refuses every 3xx status.
export const NATIVE_HTTP_PATH = '/_capacitor_http_interceptor_';

export const isAndroidApp = (win = globalThis.window) => Boolean(import.meta.env)
  && import.meta.env.VITE_APP_MODE === 'app' && win?.mangashelfNative?.platform === 'android';

/** An http address by way of the native request in the Android app; every other address and build stays as it is. */
export function nativeImageUrl(url) {
  return isAndroidApp() && typeof url === 'string' && /^http:\/\//i.test(url)
    ? `${NATIVE_HTTP_PATH}?u=${encodeURIComponent(url)}`
    : url;
}
