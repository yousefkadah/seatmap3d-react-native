## 0.3.0

First release on npm, with the same features as the iOS and Android SDKs 0.3.0.

- `SeatMap3D`, a React Native component for iOS and Android through `react-native-webview`, with `onReady`, `onSelectionChange`, `onCheckout`, `onHoldExpired` and `onError`, and a ref with `clearSelection()`, `setLang()`, `setTheme()` and `setAccent()`.
- View-only mode: `mode="view"` shows the hall and the view from any seat, with no prices, availability, holds or checkout; the selection, checkout and hold-expired callbacks never run and `maxSeats` is ignored. `venue` (`ven_...`) and `layout` (`lay_...`) show a venue from the SeatMap3D library without an event.
- `onSeatView` gets a `SeatViewPayload` (`id`, `section`, `sectionLabel`, `row`, `number`, `rowLabel`, `seatLabel`) each time a visitor opens the view from a seat. It never runs in book mode.
- `accent`: the widget's brand colour, `#rrggbb`. Without it the widget uses the colour set for the site in the dashboard.
- The embed script and its types are built in: the package depends only on React, React Native and `react-native-webview`.
