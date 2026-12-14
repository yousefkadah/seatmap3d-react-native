import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { Linking, View, type DimensionValue, type StyleProp, type ViewStyle } from 'react-native'
import { WebView, type WebViewMessageEvent, type WebViewProps } from 'react-native-webview'
import type { ErrorPayload, Lang, ReadyPayload, SeatViewPayload, SelectionPayload, Theme, WidgetMode } from './protocol.generated.js'
import { createCommandQueue } from './commands.js'
import { DEFAULT_WIDGET_URL } from './embed-script.generated.js'
import { baseUrlFor, buildHostHtml, isAllowedNavigation, normalizeOrigin } from './host.js'
import { parseBridgeMessage } from './messages.js'

export interface SeatMap3DProps {
  /** Publishable key (`pk_live_...` or `pk_test_...`). */
  publicKey: string
  /** SeatMap3D event id. Give this or `externalEvent` (or, in view mode, `venue`). */
  event?: string
  /** Your own id for the event (the `external_id` you set when creating it). */
  externalEvent?: string
  /**
   * `book` (the default) sells seats. `view` only shows the hall: visitors look around and see the
   * view from any seat, with no prices, availability, holds or checkout. In view mode
   * `onSelectionChange`, `onCheckout` and `onHoldExpired` never run, and `maxSeats` is ignored.
   * Any other value is reported to `onError` (`invalid_options`) and `book` is used.
   */
  mode?: WidgetMode
  /**
   * View mode without an event: a venue from the SeatMap3D library (`ven_...`, listed on the
   * dashboard's Venues page). Ignored when `event` or `externalEvent` is given.
   */
  venue?: string
  /** One of the venue's layouts (`lay_...`); without it, the venue's first layout. */
  layout?: string
  /**
   * One of the origins registered for your site in the SeatMap3D dashboard, such as
   * `https://tickets.example.com`. The widget runs as a page of that origin, so the API accepts
   * your publishable key. With a `pk_test_` key, `http://localhost:<port>` works too.
   */
  origin: string
  /** Omit to use the language set for your site in the SeatMap3D dashboard. */
  lang?: Lang
  /** `auto` (the widget's default) follows the buyer's device. */
  theme?: Theme
  /**
   * Your brand colour as `#rrggbb`, for the widget's buttons, links and highlights in light and
   * dark. Overrides the colour set for your site in the dashboard; omit it to use that one
   * (SeatMap3D gold by default). Other values are ignored and reported to `onError`
   * (`invalid_options`).
   */
  accent?: string
  /** Upper limit on seats per order, below the event's own limit. */
  maxSeats?: number
  /** Height of the widget. Default 640. Pass `style={{ flex: 1 }}` to fill the parent instead. */
  height?: DimensionValue
  /** Override the hosted widget's URL (staging, self-hosting, local development). */
  widgetUrl?: string
  /** Accessible name of the widget. */
  title?: string
  style?: StyleProp<ViewStyle>
  /** Extra props for the underlying WebView, such as `webviewDebuggingEnabled`. */
  webViewProps?: Omit<WebViewProps, 'source' | 'onMessage' | 'onShouldStartLoadWithRequest' | 'onOpenWindow'>
  onReady?: (payload: ReadyPayload) => void
  onSelectionChange?: (payload: SelectionPayload) => void
  /** The buyer pressed "Continue". Send `payload.holdId` to your server, which verifies and books it. */
  onCheckout?: (payload: SelectionPayload) => void
  onHoldExpired?: () => void
  onError?: (payload: ErrorPayload) => void
  /**
   * View mode: a visitor opened the view from a seat (from the list, the row strip or the 3D map).
   * `rowLabel` and `seatLabel` are as the venue's chart prints them. Never runs in book mode.
   */
  onSeatView?: (payload: SeatViewPayload) => void
}

/** What a `ref` on `<SeatMap3D>` gives you. */
export interface SeatMap3DRef {
  setLang(lang: Lang): void
  setTheme(theme: Theme): void
  /** A brand colour (`#rrggbb`), or null for the site's colour from the dashboard. */
  setAccent(accent: string | null): void
  clearSelection(): void
}

function openExternally(url: string) {
  if (/^https?:\/\//i.test(url)) Linking.openURL(url).catch(() => {})
}

/**
 * The SeatMap3D seat picker in a WebView.
 *
 * - Changing `publicKey`, `event`, `externalEvent`, `mode`, `venue`, `layout`, `origin`,
 *   `widgetUrl`, `maxSeats` or `title` reloads the widget.
 * - Changing `lang`, `theme` or `accent` switches in place; removing `accent` goes back to the
 *   dashboard colour.
 * - Callbacks are always read from the latest props, so inline functions never reload.
 */
export const SeatMap3D = forwardRef<SeatMap3DRef, SeatMap3DProps>(function SeatMap3D(props, ref) {
  const { publicKey, event, externalEvent, mode, venue, layout, origin, widgetUrl, maxSeats, title, lang, theme } = props
  const accent = props.accent || undefined
  const latest = useRef(props)
  useLayoutEffect(() => {
    latest.current = props
  })

  // `object`, not the default `undefined`, which would make the WebView's props `never`.
  const webView = useRef<WebView<object>>(null)
  const queue = useMemo(() => createCommandQueue(), [])
  /** Bumped to recreate the WebView after its web content process died. */
  const [generation, setGeneration] = useState(0)

  const pageOrigin = normalizeOrigin(origin)
  // `lang`, `theme` and `accent` go into a new page as it is built, and are switched in place afterwards.
  const page = useMemo(
    () =>
      pageOrigin === null
        ? null
        : {
            origin: pageOrigin,
            html: buildHostHtml({
              publicKey,
              event,
              externalEvent,
              mode,
              venue,
              layout,
              lang,
              theme,
              accent,
              maxSeats,
              widgetUrl,
              title,
            }),
            lang,
            theme,
            accent,
          },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [pageOrigin, publicKey, event, externalEvent, mode, venue, layout, maxSeats, widgetUrl, title],
  )
  /** The language, theme and brand colour the widget shows, or was last told to show. */
  const shown = useRef({ lang, theme, accent })
  /** The brand colour the current page was built with. */
  const builtAccent = useRef(page?.accent)

  const firstPage = useRef(page)
  useEffect(() => {
    if (page === firstPage.current) return
    // A new page: commands for the old one are moot, and it starts with the current lang/theme.
    queue.reset()
    shown.current = { lang: page?.lang, theme: page?.theme, accent: page?.accent }
    builtAccent.current = page?.accent
  }, [page, queue])

  useEffect(() => {
    if (lang !== undefined && lang !== shown.current.lang) {
      queue.send({ type: 'setLang', payload: lang })
      shown.current.lang = lang
    }
  }, [lang, queue])

  useEffect(() => {
    if (theme !== undefined && theme !== shown.current.theme) {
      queue.send({ type: 'setTheme', payload: theme })
      shown.current.theme = theme
    }
  }, [theme, queue])

  useEffect(() => {
    // Removing `accent` goes back to the site's colour from the dashboard.
    if (accent !== shown.current.accent) {
      queue.send({ type: 'setAccent', payload: accent ?? null })
      shown.current.accent = accent
    }
  }, [accent, queue])

  useEffect(() => {
    if (pageOrigin === null) {
      const message = `SeatMap3D: origin must be https://host[:port] (registered for your site) or http://localhost:<port>; got "${origin}"`
      if (latest.current.onError) latest.current.onError({ code: 'invalid_options', message })
      else console.error(message)
    }
  }, [pageOrigin, origin])

  const onMessage = useCallback(
    (e: WebViewMessageEvent) => {
      const message = parseBridgeMessage(e.nativeEvent.data)
      if (!message) return
      const current = latest.current
      switch (message.type) {
        case 'hostReady':
          queue.attach((script) => webView.current?.injectJavaScript(script))
          break
        case 'ready':
          shown.current.lang = message.payload.lang
          current.onReady?.(message.payload)
          break
        case 'selectionChanged':
          current.onSelectionChange?.(message.payload)
          break
        case 'checkout':
          current.onCheckout?.(message.payload)
          break
        case 'holdExpired':
          current.onHoldExpired?.()
          break
        case 'error':
          current.onError?.(message.payload)
          break
        case 'seatView':
          current.onSeatView?.(message.payload)
          break
      }
    },
    [queue],
  )

  const recreate = useCallback(() => {
    queue.reset()
    // The new WebView loads the page as it was built: bring back the language and theme shown since.
    const { lang: shownLang, theme: shownTheme, accent: shownAccent } = shown.current
    if (shownLang) queue.send({ type: 'setLang', payload: shownLang })
    if (shownTheme) queue.send({ type: 'setTheme', payload: shownTheme })
    if (shownAccent !== builtAccent.current) queue.send({ type: 'setAccent', payload: shownAccent ?? null })
    setGeneration((g) => g + 1)
  }, [queue])

  useImperativeHandle(
    ref,
    () => ({
      setLang(next) {
        queue.send({ type: 'setLang', payload: next })
        shown.current.lang = next
      },
      setTheme(next) {
        queue.send({ type: 'setTheme', payload: next })
        shown.current.theme = next
      },
      setAccent(next) {
        queue.send({ type: 'setAccent', payload: next || null })
        shown.current.accent = next || undefined
      },
      clearSelection() {
        queue.send({ type: 'clearSelection' })
      },
    }),
    [queue],
  )

  const containerStyle = [{ height: props.height ?? 640 }, props.style]
  if (!page) return <View style={containerStyle} />

  const widgetBase = widgetUrl ?? DEFAULT_WIDGET_URL
  return (
    <View style={containerStyle} accessibilityLabel={title}>
      <WebView
        {...props.webViewProps}
        key={generation}
        ref={webView}
        source={{ html: page.html, baseUrl: baseUrlFor(page.origin) }}
        onMessage={onMessage}
        onShouldStartLoadWithRequest={(request) => {
          // Frames inside the page (the widget iframe) load freely; the page itself stays put.
          if (request.isTopFrame === false || isAllowedNavigation(request.url, page.origin, widgetBase)) return true
          openExternally(request.url)
          return false
        }}
        onOpenWindow={(e) => openExternally(e.nativeEvent.targetUrl)}
        onContentProcessDidTerminate={recreate}
        onRenderProcessGone={recreate}
        javaScriptEnabled
        bounces={false}
        scrollEnabled={false}
        overScrollMode="never"
        style={[{ flex: 1, backgroundColor: 'transparent' }, props.webViewProps?.style]}
      />
    </View>
  )
})

export default SeatMap3D
