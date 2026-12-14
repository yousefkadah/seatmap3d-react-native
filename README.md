# seatmap3d-react-native

The SeatMap3D 3D seat picker for React Native apps on iOS and Android, through `react-native-webview`.

```sh
npm install seatmap3d-react-native react-native-webview
cd ios && pod install
```

## How it works

The publishable key only works from the origins you registered for your site, and the widget talks to the page that embeds it with `postMessage`. So the component loads a small host page into the WebView with `source={{ html, baseUrl: origin }}`. The page runs as a page of your registered origin (`https://tickets.example.com`) and calls the same `render()` your website uses. The app never requests anything from that origin; it only uses it as the page's identity.

The embed script is built into the package, so nothing loads from a CDN. The widget itself loads from the hosted widget URL (or `widgetUrl`).

## Example

```tsx
import { SeatMap3D, type SelectionPayload } from 'seatmap3d-react-native'

async function checkout({ holdId }: SelectionPayload) {
  // Send only the hold id to your own backend.
  const res = await fetch('https://api.tickets.example.com/checkout', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ holdId }),
  })
  // ...continue to your payment screen
}

export function SeatsScreen({ showId }: { showId: string }) {
  return (
    <SeatMap3D
      publicKey="pk_live_..."
      externalEvent={showId}
      origin="https://tickets.example.com"
      style={{ flex: 1 }}
      onCheckout={checkout}
    />
  )
}
```

Your server verifies the hold with the **secret key**, which never ships in the app:

```ts
// POST /checkout  { holdId }
import { SeatMap3D } from '@seatmap3d/node'
const seatmap = new SeatMap3D(process.env.SEATMAP3D_SECRET_KEY!)

const hold = await seatmap.holds.get(req.body.holdId)
if (hold.status !== 'active') return res.status(409).json({ error: 'seats_released' })
const order = await createOrder(hold) // hold.seats, hold.total in hold.currency's minor unit
// After payment: seatmap.holds.book(hold.id, { order_ref: order.id }, { idempotencyKey: `order-${order.id}` })
```

Never trust seats or prices sent by the app; read them from the hold. A fuller screen is in [`example/App.tsx`](example/App.tsx).

## Props

| Prop | |
| --- | --- |
| `publicKey` | Required. `pk_live_...` or `pk_test_...`. |
| `event` / `externalEvent` | One of them is required: the SeatMap3D event id, or your own id for it. In view mode, `venue` works instead. |
| `mode` | `book` (the default) sells seats. `view` only shows the hall: see [View only](#view-only). Other values are reported to `onError` (`invalid_options`) and `book` is used. |
| `venue` | View mode without an event: a venue from the SeatMap3D library (`ven_...`, listed on the dashboard's Venues page). Ignored when `event` or `externalEvent` is given. |
| `layout` | One of the venue's layouts (`lay_...`). Leave it out for the venue's first layout. |
| `origin` | Required. A registered origin of your site, `https://host[:port]`. With a `pk_test_` key, `http://localhost:<port>` also works. |
| `lang` | `he` `en` `ar` `ru` `fr` `hi`. Leave it out to use the language set for your site in the dashboard. |
| `theme` | `auto` (the widget's default, follows the device), `light`, `dark`. |
| `accent` | Your brand colour, `#rrggbb`, for buttons, links and highlights in light and dark. Overrides the colour set for your site in the dashboard (SeatMap3D gold by default). Other values are ignored and reported to `onError` (`invalid_options`). |
| `maxSeats` | Upper limit on seats per order, below the event's own limit. |
| `height` | Default `640`. Pass `style={{ flex: 1 }}` to fill the parent instead. |
| `widgetUrl` | Override the hosted widget's URL (staging, local development). |
| `title` | Accessible name of the widget. |
| `style` | Style of the wrapping `View`. |
| `webViewProps` | Extra `WebView` props, such as `webviewDebuggingEnabled`. |
| `onReady` | `{ eventId, eventName, venueName, lang, mode, venueId, layoutId }`. `eventId` and `eventName` are `''` when a venue is shown without an event. |
| `onSelectionChange` | `{ holdId, seats, total, currency, expiresAt }` on every change. |
| `onCheckout` | Same payload; the buyer pressed *Continue*. Send `holdId` to your server. |
| `onHoldExpired` | The hold ran out and the seats were released. |
| `onError` | `{ code, message }`. An invalid `origin` or missing key or event is `invalid_options`. |
| `onSeatView` | View mode only. `{ id, section, sectionLabel, row, number, rowLabel, seatLabel }` when a visitor opens the view from a seat. |

Prices (`seat.price`, `total`) are integers in the minor unit of the event's `currency`: agorot for ILS, fils for AED. `expiresAt` is an ISO-8601 time.

- Changing `publicKey`, `event`, `externalEvent`, `mode`, `venue`, `layout`, `origin`, `widgetUrl`, `maxSeats` or `title` reloads the widget.
- Changing `lang`, `theme` or `accent` switches in place. Removing `lang` keeps the current language; removing `accent` goes back to the dashboard colour.
- Callbacks are read from the latest render, so inline functions are fine.
- Links in the widget open in the system browser; the WebView always stays on the seat map.
- If iOS or Android kills the WebView's web content process (memory pressure), the WebView is recreated.

## View only

To let visitors look around a hall in 3D and see the view from any seat, with no prices, no availability and no booking, set `mode="view"`. Show an event's hall with `event` or `externalEvent`, or a venue from the library with `venue` (and `layout` for one of its layouts):

```tsx
<SeatMap3D
  publicKey="pk_live_..."
  mode="view"
  venue="ven_shoham_arts"
  origin="https://tickets.example.com"
  style={{ flex: 1 }}
  onSeatView={(seat) => console.log(`${seat.sectionLabel}, row ${seat.rowLabel}, seat ${seat.seatLabel}`)}
/>
```

In view mode the widget holds nothing: `onSelectionChange`, `onCheckout` and `onHoldExpired` never run, and `maxSeats` is ignored. `onSeatView` runs each time a visitor opens the view from a seat, from the list, the row strip or the 3D map; `rowLabel` and `seatLabel` are as the venue's chart prints them (`12` or `א`, `7` or `A1`). The payload's type is `SeatViewPayload`. `onReady` and `onError` work as usual. Without `mode="view"`, a `venue` alone is refused with an `invalid_options` error.

## Ref

```tsx
const map = useRef<SeatMap3DRef>(null)
<SeatMap3D ref={map} ... />
map.current?.setLang('en')
map.current?.setTheme('dark')
map.current?.setAccent('#0b5fff') // null: back to the dashboard colour
map.current?.clearSelection()
```

Calls made before the widget has loaded are delivered once it is ready.

## Platform setup

- **Android:** the app needs `<uses-permission android:name="android.permission.INTERNET" />` (the React Native template has it).
- **iOS:** nothing for `https` widgets. App Transport Security blocks plain `http`.
- **Local testing only:** to load a widget from `http://localhost` or `http://10.0.2.2`, iOS needs `NSAllowsLocalNetworking` under `NSAppTransportSecurity` in `Info.plist`, and Android needs `android:usesCleartextTraffic="true"` on `<application>`. The React Native template sets both for debug builds; keep them out of release builds.

## Local development

Run the widget locally (`npm run dev -w @seatmap3d/widget`) and point the component at it with the demo key, which needs no backend:

```tsx
<SeatMap3D
  publicKey="pk_test_demo"
  externalEvent="arena-live-2027"
  origin="http://localhost:8081"
  widgetUrl={Platform.select({ android: 'http://10.0.2.2:5173/', default: 'http://localhost:5173/' })}
/>
```

The Android emulator reaches your computer at `10.0.2.2`. The `origin` is never contacted, so `localhost` works there on both platforms.

## Development

This package is developed in the SeatMap3D monorepo (`packages/react-native`), next to the embed script and the widget. [github.com/yousefkadah/seatmap3d-react-native](https://github.com/yousefkadah/seatmap3d-react-native) is the published copy of each version, and npm gets the same version; both are made by `scripts/release-native-sdk.mjs` there. `sync-embed` runs only in the monorepo; the other commands also work in the public repository after `npm install`.

```sh
npm run sync-embed   # inline packages/embed/dist/seatmap3d.js into src/embed-script.generated.ts and copy the
                     # embed's protocol types into src/protocol.generated.ts
                     # (--build builds the embed first; --check fails if a file is out of date)
npm run build        # tsc -> dist/
npm test             # build + node --test (host page with the real embed script, messages, component)
npm run typecheck    # the package and example/App.tsx
```

The package ships ES modules. Jest users may need to add `seatmap3d-react-native` to `transformIgnorePatterns`' exceptions.
