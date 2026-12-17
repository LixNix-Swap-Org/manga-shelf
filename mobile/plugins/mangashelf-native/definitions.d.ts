import type { PluginListenerHandle } from '@capacitor/core';

export interface WebLoginOpenOptions {
  /** https URL whose host is cookieDomain or one of its subdomains. */
  url: string;
  /** Only 'crunchyroll.com' is accepted natively. */
  cookieDomain: string;
  cookieName: string;
  doneWhen: { pathNotContaining: string };
  /** A JavaScript expression evaluated in the page once signed in; its value comes back as String(value) or null. */
  readScript?: string;
  title?: string;
  cancelLabel?: string;
}

export interface WebLoginOpenResult {
  cookie: { value: string; expires: number | null };
  scriptResult: string | null;
}

export interface WebLoginRequestOptions {
  /** https, host www.crunchyroll.com or beta-api.crunchyroll.com */
  url: string;
  method?: 'GET' | 'POST';
  headers?: Record<string, string>;
  body?: string;
}

export interface WebLoginResponse {
  status: number;
  /** lower-case names, repeated headers joined with ', ' */
  headers: Record<string, string>;
  text: string;
  /** Set-Cookie parsed by the platform */
  cookies: { name: string; value: string; expires: number | null }[];
}

/** Rejections carry code 'cancelled' | 'not_allowed' | 'busy' | 'network' | 'failed'. */
export interface WebLoginPlugin {
  open(options: WebLoginOpenOptions): Promise<WebLoginOpenResult>;
  request(options: WebLoginRequestOptions): Promise<WebLoginResponse>;
}

/** iOS only: items the share extension left in the App Group, delivered when the app becomes active. */
export interface SharedInboxPlugin {
  addListener(eventName: 'shareReceived', listener: (share: { text: string; url: string }) => void): Promise<PluginListenerHandle>;
}

/**
 * Android only: the app updates itself from a release of this repository (frontend/src/app/appUpdate). Rejections carry
 * code 'busy' | 'invalid' | 'cancelled' | 'network' | 'space' | 'too_big' | 'checksum' | 'package' | 'older' |
 * 'signature' | 'not_allowed' | 'missing' | 'failed'.
 */
export interface AppUpdatePlugin {
  /** The installed version, whether the person allowed installing from this app, a checked APK waiting in the cache. */
  info(): Promise<{ versionName: string; versionCode: number; canInstall: boolean; ready: string | null }>;
  /** "Install unknown apps" for this app; resolves when the person comes back. */
  openInstallSettings(): Promise<{ canInstall: boolean }>;
  /** url: a release asset of LixNix-Swap-Org/manga-shelf; sha256 from SHA256SUMS.txt; version X.Y.Z. */
  download(options: { url: string; sha256: string; version: string }): Promise<{ version: string; versionCode: number }>;
  cancel(): Promise<void>;
  /** Opens the system installer with the checked APK of that version. */
  install(options: { version: string }): Promise<void>;
  cleanup(): Promise<void>;
  addListener(eventName: 'progress', listener: (event: { loaded: number; total: number }) => void): Promise<PluginListenerHandle>;
}
