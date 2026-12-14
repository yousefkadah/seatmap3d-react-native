// The host page: a small HTML document that the WebView loads with the partner's registered
// origin as its base URL. It runs the embed's own render(), so the widget URL, the `origin`
// parameter, the postMessage protocol and the checkout behave exactly as on a web page.
//
// Plain string handling only: React Native's URL class implements few of its properties.
import type { Lang, Theme, WidgetMode } from './protocol.generated.js'
import { EMBED_SCRIPT } from './embed-script.generated.js'

/** The object the host page puts on `window` for commands from the app (see commands.ts). */
export const HOST_OBJECT = 'SeatMap3DHost'
/** `source` of every message the host page sends to the app. */
export const BRIDGE_SOURCE = 'seatmap3d-bridge'
export const BRIDGE_VERSION = 1

/** What the host page passes to render(). Leave a value out to get the widget's default. */
export interface HostPageOptions {
  publicKey: string
  event?: string
  externalEvent?: string
  /** `book` (render()'s default) or `view`: show the hall only, with no booking. */
  mode?: WidgetMode
  /** View mode without an event: a venue from the SeatMap3D library (`ven_...`). */
  venue?: string
  /** One of the venue's layouts (`lay_...`); omit for its first layout. */
  layout?: string
  /** Omit to use the language set for the site in the SeatMap3D dashboard. */
  lang?: Lang
  theme?: Theme
  /** The brand colour, `#rrggbb`. Omit to use the colour set for the site in the dashboard. */
  accent?: string
  maxSeats?: number
  widgetUrl?: string
  title?: string
}

interface ParsedUrl {
  scheme: string
  host: string
  port: string
  rest: string
}

function parseUrl(value: string): ParsedUrl | null {
  const m = /^([a-z][a-z0-9+.-]*):\/\/([^/?#]*)(.*)$/i.exec(value.trim())
  if (!m) return null
  const authority = m[2].slice(m[2].lastIndexOf('@') + 1)
  const hp = /^(\[[0-9a-f:.]+\]|[^:]+)(?::(\d*))?$/i.exec(authority)
  if (!hp) return null
  const scheme = m[1].toLowerCase()
  let port = hp[2] ?? ''
  if ((scheme === 'https' && port === '443') || (scheme === 'http' && port === '80')) port = ''
  return { scheme, host: hp[1].toLowerCase(), port, rest: m[3] }
}

const originOf = (u: ParsedUrl) => `${u.scheme}://${u.host}${u.port ? `:${u.port}` : ''}`
const LOCAL_HOSTS = ['localhost', '127.0.0.1', '[::1]']

/**
 * The origin the host page runs at, normalized (`https://tickets.example.com`), or null when
 * `origin` isn't one: it must be `https://host[:port]` with no path, or `http://localhost:<port>`
 * (also 127.0.0.1 and [::1]) for testing with a `pk_test_` key.
 */
export function normalizeOrigin(origin: string): string | null {
  const u = parseUrl(origin)
  if (!u || !u.host || /[\s@]/.test(origin.trim())) return null
  if (u.rest !== '' && u.rest !== '/') return null
  if (u.scheme === 'https') return originOf(u)
  if (u.scheme === 'http' && LOCAL_HOSTS.includes(u.host)) return originOf(u)
  return null
}

/** The base URL to load the host page with: the origin with a trailing slash. */
export const baseUrlFor = (origin: string) => `${origin}/`

/**
 * Whether the WebView may load `url` in its main frame. Only the host page itself (its base URL
 * or about:blank) and the widget's own origin are allowed; anything else, such as a link the
 * buyer taps, belongs in the system browser.
 */
export function isAllowedNavigation(url: string, origin: string, widgetUrl: string): boolean {
  if (/^about:(blank|srcdoc)$/i.test(url)) return true
  const u = parseUrl(url)
  if (!u) return false
  if (originOf(u) === origin && (u.rest === '' || u.rest === '/')) return true
  const widget = parseUrl(widgetUrl)
  return widget !== null && originOf(u) === originOf(widget)
}

/** JSON that is safe inside an inline `<script>`: no `</script>`, no `<!--`, no U+2028/2029. */
export function scriptJson(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029')
}

/** Keeps a script's text from closing its `<script>` element early. */
export function inlineScript(js: string): string {
  return js.replace(/<\/(script)/gi, '<\\/$1').replace(/<!--/g, '<\\x21--')
}

/** The render() options as JSON: only the values that are set, so render() applies its defaults. */
export function renderConfig(options: HostPageOptions): Record<string, string | number> {
  const config: Record<string, string | number> = { publicKey: options.publicKey }
  if (options.event) config.event = options.event
  if (options.externalEvent) config.externalEvent = options.externalEvent
  if (options.mode) config.mode = options.mode
  if (options.venue) config.venue = options.venue
  if (options.layout) config.layout = options.layout
  if (options.lang) config.lang = options.lang
  if (options.theme) config.theme = options.theme
  if (options.accent) config.accent = options.accent
  if (options.maxSeats && options.maxSeats > 0) config.maxSeats = Math.floor(options.maxSeats)
  if (options.widgetUrl) config.widgetUrl = options.widgetUrl
  if (options.title) config.title = options.title
  return config
}

/**
 * The host page's HTML. `embedScript` is the embed's `<script>` build (inlined at build time).
 * Every widget callback is relayed to the app with `window.ReactNativeWebView.postMessage`
 * as `{ source: 'seatmap3d-bridge', v: 1, type, payload }`; `hostReady` says the page can take
 * commands.
 */
export function buildHostHtml(options: HostPageOptions, embedScript: string = EMBED_SCRIPT): string {
  const bridge = `
(function () {
  var config = ${scriptJson(renderConfig(options))};
  function post(type, payload) {
    var message = JSON.stringify({ source: '${BRIDGE_SOURCE}', v: ${BRIDGE_VERSION}, type: type, payload: payload === undefined ? null : payload });
    if (window.ReactNativeWebView) window.ReactNativeWebView.postMessage(message);
  }
  var handle = null;
  try {
    handle = window.SeatMap3D.render(Object.assign({}, config, {
      container: document.getElementById('seatmap3d'),
      height: '100%',
      onReady: function (p) { post('ready', p); },
      onSelectionChange: function (p) { post('selectionChanged', p); },
      onCheckout: function (p) { post('checkout', p); },
      onHoldExpired: function () { post('holdExpired', null); },
      onError: function (p) { post('error', p); },
      onSeatView: function (p) { post('seatView', p); }
    }));
  } catch (e) {
    post('error', { code: 'invalid_options', message: String((e && e.message) || e) });
  }
  window.${HOST_OBJECT} = {
    setLang: function (lang) { if (handle) handle.setLang(lang); },
    setTheme: function (theme) { if (handle) handle.setTheme(theme); },
    setAccent: function (accent) { if (handle) handle.setAccent(accent); },
    clearSelection: function () { if (handle) handle.clearSelection(); }
  };
  post('hostReady', null);
})();`

  return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover">
<style>
html, body { margin: 0; padding: 0; height: 100%; overflow: hidden; background: transparent; -webkit-tap-highlight-color: transparent; }
#seatmap3d { height: 100%; }
</style>
</head>
<body>
<div id="seatmap3d"></div>
<script>${inlineScript(embedScript)}</script>
<script>${inlineScript(bridge)}</script>
</body>
</html>
`
}
