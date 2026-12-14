// A ticket screen with the SeatMap3D picker. Drop this file into a React Native app that has
// seatmap3d-react-native and react-native-webview installed (see the package README).
import { useRef, useState } from 'react'
import { Alert, Button, Platform, SafeAreaView, StyleSheet, Text, View } from 'react-native'
import { SeatMap3D, type Lang, type SeatMap3DRef, type SeatViewPayload, type SelectionPayload } from 'seatmap3d-react-native'

const SEATMAP = {
  // The built-in demo key runs without a backend. Use your own pk_live_ / pk_test_ key.
  publicKey: 'pk_test_demo',
  // A registered origin of your site, such as https://tickets.example.com. The app never loads
  // anything from it; the widget only runs as a page of that origin.
  origin: 'http://localhost:8081',
  externalEvent: 'arena-live-2027',
  // The local widget (npm run dev -w @seatmap3d/widget). Leave out for the hosted widget.
  widgetUrl: Platform.select({ android: 'http://10.0.2.2:5173/', default: 'http://localhost:5173/' }),
}

// Your own backend. It verifies the hold with your secret key; the app never has that key.
const API = 'https://api.tickets.example.com'

/** Prices are integers in the currency's minor unit (agorot, fils, cents...). */
function formatPrice(minor: number, currency: string) {
  const format = new Intl.NumberFormat(undefined, { style: 'currency', currency })
  return format.format(minor / 10 ** (format.resolvedOptions().maximumFractionDigits ?? 2))
}

export default function App() {
  const map = useRef<SeatMap3DRef>(null)
  const [selection, setSelection] = useState<SelectionPayload | null>(null)

  async function checkout({ holdId }: SelectionPayload) {
    if (!holdId) return
    // Send only the hold id. The server reads the seats and the price with GET /v1/holds/{hold_id}.
    const res = await fetch(`${API}/checkout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ holdId }),
    }).catch(() => null)
    if (!res?.ok) {
      Alert.alert('Checkout', 'Could not reserve these seats. Please try again.')
      return
    }
    const order: { id: string } = await res.json()
    Alert.alert('Checkout', `Order ${order.id} created. Continue to payment.`)
  }

  const lang = (next: Lang) => () => map.current?.setLang(next)

  return (
    <SafeAreaView style={styles.screen}>
      <SeatMap3D
        ref={map}
        {...SEATMAP}
        theme="dark"
        accent="#fca311"
        maxSeats={6}
        style={styles.map}
        onReady={(info) => console.log('ready', info.eventName, info.lang)}
        onSelectionChange={setSelection}
        onCheckout={checkout}
        onHoldExpired={() => Alert.alert('Your seats were released', 'Please pick them again.')}
        onError={(e) => console.warn('SeatMap3D', e.code, e.message)}
      />
      <View style={styles.bar}>
        <Text style={styles.text}>
          {selection?.seats.length
            ? `${selection.seats.length} seats · ${formatPrice(selection.total, selection.currency)}`
            : 'Pick your seats'}
        </Text>
        <Button title="עב" onPress={lang('he')} />
        <Button title="EN" onPress={lang('en')} />
        <Button title="عر" onPress={lang('ar')} />
        <Button title="Clear" onPress={() => map.current?.clearSelection()} />
      </View>
    </SafeAreaView>
  )
}

/**
 * View only: a hall from the SeatMap3D library in 3D, with the view from any seat and no prices or
 * booking. Show it on a venue page; use `externalEvent` instead of `venue` for an event's hall.
 */
export function HallPreview() {
  // The seat whose view is showing.
  const [viewed, setViewed] = useState<SeatViewPayload | null>(null)
  return (
    <SafeAreaView style={styles.screen}>
      <SeatMap3D
        publicKey={SEATMAP.publicKey}
        origin={SEATMAP.origin}
        widgetUrl={SEATMAP.widgetUrl}
        mode="view"
        venue="ven_shoham_arts"
        theme="dark"
        style={styles.map}
        onReady={(info) => console.log('hall', info.venueName, info.layoutId)}
        onError={(e) => console.warn('SeatMap3D', e.code, e.message)}
        onSeatView={setViewed}
      />
      <View style={styles.bar}>
        <Text style={styles.text}>
          {viewed ? `${viewed.sectionLabel}, row ${viewed.rowLabel}, seat ${viewed.seatLabel}` : 'Pick a seat to see its view'}
        </Text>
      </View>
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#07080b' },
  map: { flex: 1 },
  bar: { flexDirection: 'row', alignItems: 'center', gap: 4, padding: 12 },
  text: { flex: 1, color: '#fff' },
})
