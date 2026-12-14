// <SeatMap3D> with react-native and react-native-webview replaced by stand-ins
// (node --test --experimental-test-module-mocks), rendered with react-dom into happy-dom.
import { test, mock, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { GlobalRegistrator } from '@happy-dom/global-registrator'

GlobalRegistrator.register({ url: 'https://app.test/' })
globalThis.IS_REACT_ACT_ENVIRONMENT = true

const React = await import('react')
const { act, createElement, createRef, forwardRef, useEffect, useImperativeHandle } = React
const { createRoot } = await import('react-dom/client')

/** What the stand-in WebView saw: its latest props, scripts injected, and how often it mounted. */
const web = { props: null, injected: [], mounts: 0 }
const opened = []

const FakeWebView = forwardRef(function FakeWebView(props, ref) {
  web.props = props
  useImperativeHandle(ref, () => ({ injectJavaScript: (s) => web.injected.push(s) }), [])
  useEffect(() => {
    web.mounts++
  }, [])
  return createElement('div', { 'data-webview': '' })
})

mock.module('react-native', {
  namedExports: {
    View: ({ children }) => createElement('div', null, children),
    Linking: { openURL: async (url) => opened.push(url) },
  },
})
mock.module('react-native-webview', { namedExports: { WebView: FakeWebView }, defaultExport: FakeWebView })

const { SeatMap3D } = await import('../dist/index.js')

let host, root
before(() => {
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})
after(async () => {
  await act(() => root.unmount())
  await GlobalRegistrator.unregister()
})

const base = { publicKey: 'pk_test_1', externalEvent: 'show-1', origin: 'https://tickets.example.com', widgetUrl: 'https://widget.test/' }
const show = (props) => act(() => root.render(createElement(SeatMap3D, { ...base, ...props })))
/** A message from the host page, as react-native-webview delivers it. */
const fromPage = (type, payload = null) =>
  act(() => web.props.onMessage({ nativeEvent: { data: JSON.stringify({ source: 'seatmap3d-bridge', v: 1, type, payload }) } }))
const setLang = (l) => `window.SeatMap3DHost&&window.SeatMap3DHost.setLang("${l}");true;`

test('loads the host page with the registered origin as base URL', async () => {
  await show({ lang: 'he' })
  assert.equal(web.mounts, 1)
  assert.equal(web.props.source.baseUrl, 'https://tickets.example.com/')
  assert.match(web.props.source.html, /"externalEvent":"show-1"/)
  assert.match(web.props.source.html, /"lang":"he"/)
  assert.equal(web.props.javaScriptEnabled, true)
})

test('commands wait for the host page, then run in order', async () => {
  const ref = createRef()
  await show({ lang: 'he', ref })
  web.injected = []
  ref.current.setLang('en')
  ref.current.clearSelection()
  assert.deepEqual(web.injected, [])
  await fromPage('hostReady')
  assert.deepEqual(web.injected, [setLang('en'), 'window.SeatMap3DHost&&window.SeatMap3DHost.clearSelection();true;'])
  ref.current.setTheme('dark')
  assert.equal(web.injected.at(-1), 'window.SeatMap3DHost&&window.SeatMap3DHost.setTheme("dark");true;')
})

test('changing lang or theme switches in place without reloading', async () => {
  const html = web.props.source.html
  web.injected = []
  await show({ lang: 'ar', theme: 'light' })
  assert.equal(web.props.source.html, html)
  assert.equal(web.mounts, 1)
  assert.deepEqual(web.injected, [setLang('ar'), 'window.SeatMap3DHost&&window.SeatMap3DHost.setTheme("light");true;'])
  // Removing lang keeps the language the widget shows.
  await show({ theme: 'light' })
  assert.equal(web.injected.length, 2)
})

test('accent goes into the page and switches in place without reloading', async () => {
  const ref = createRef()
  await show({ lang: 'ar', theme: 'light', accent: '#0b5fff', externalEvent: 'show-accent', ref })
  assert.match(web.props.source.html, /"accent":"#0b5fff"/)
  const html = web.props.source.html
  await fromPage('hostReady')
  web.injected = []
  await show({ lang: 'ar', theme: 'light', accent: '#e11d48', externalEvent: 'show-accent', ref })
  await show({ lang: 'ar', theme: 'light', externalEvent: 'show-accent', ref })
  ref.current.setAccent('#14213d')
  assert.equal(web.props.source.html, html)
  assert.deepEqual(web.injected, [
    'window.SeatMap3DHost&&window.SeatMap3DHost.setAccent("#e11d48");true;',
    'window.SeatMap3DHost&&window.SeatMap3DHost.setAccent(null);true;',
    'window.SeatMap3DHost&&window.SeatMap3DHost.setAccent("#14213d");true;',
  ])
  await show({ lang: 'ar', theme: 'light' })
  await fromPage('hostReady')
})

test('callbacks come from the latest props', async () => {
  const seen = []
  await show({ lang: 'ar', theme: 'light', onSelectionChange: () => seen.push('first') })
  await show({ lang: 'ar', theme: 'light', onSelectionChange: () => seen.push('second'), onCheckout: (p) => seen.push(p.holdId) })
  await fromPage('selectionChanged', { holdId: 'hld_1', seats: [], total: 0, currency: 'ILS', expiresAt: null })
  await fromPage('checkout', { holdId: 'hld_1', seats: [], total: 0, currency: 'ILS', expiresAt: null })
  await fromPage('somethingElse', {})
  assert.deepEqual(seen, ['second', 'hld_1'])
})

test('ready, holdExpired and error reach their callbacks', async () => {
  const seen = []
  await show({ lang: 'ar', theme: 'light', onReady: (p) => seen.push(p.eventId), onHoldExpired: () => seen.push('expired'), onError: (e) => seen.push(e.code) })
  await fromPage('ready', { eventId: 'evt_1', eventName: 'Show', venueName: 'Hall', lang: 'ar' })
  await fromPage('holdExpired')
  await fromPage('error', { code: 'hold_failed', message: 'x' })
  assert.deepEqual(seen, ['evt_1', 'expired', 'hold_failed'])
})

test('a new event reloads the page and drops commands meant for the old one', async () => {
  const ref = createRef()
  await show({ lang: 'ar', theme: 'light', ref })
  const html = web.props.source.html
  await show({ lang: 'ar', theme: 'light', ref, externalEvent: 'show-2' })
  assert.notEqual(web.props.source.html, html)
  assert.match(web.props.source.html, /"externalEvent":"show-2"/)
  web.injected = []
  ref.current.clearSelection() // the new page hasn't said hostReady yet: this waits
  assert.deepEqual(web.injected, [])
  await fromPage('hostReady')
  assert.equal(web.injected.length, 1)
})

test('mode, venue and layout go into the page, and changing any of them reloads it', async () => {
  const ref = createRef()
  const venue = { externalEvent: undefined, mode: 'view', venue: 'ven_shoham_arts', ref }
  await show(venue)
  const first = web.props.source.html
  assert.match(first, /"mode":"view"/)
  assert.match(first, /"venue":"ven_shoham_arts"/)
  assert.doesNotMatch(first, /"layout"|"externalEvent"/)
  await fromPage('hostReady')
  const pages = [first]
  for (const change of [{ layout: 'lay_balcony' }, { venue: 'ven_ashdod_amphi', layout: 'lay_balcony' }, { mode: 'book', venue: undefined, externalEvent: 'show-1' }]) {
    await show({ ...venue, ...change })
    assert.ok(!pages.includes(web.props.source.html), JSON.stringify(change))
    pages.push(web.props.source.html)
  }
  assert.match(web.props.source.html, /"mode":"book"/)
  assert.doesNotMatch(web.props.source.html, /"venue"/)
  // The new page has not said hostReady: commands wait for it.
  web.injected = []
  ref.current.clearSelection()
  assert.deepEqual(web.injected, [])
  await fromPage('hostReady')
  assert.equal(web.injected.length, 1)
  // Back to the props the other tests use.
  await show({ lang: 'ar', theme: 'light', externalEvent: 'show-2' })
  await fromPage('hostReady')
})

test('a viewed seat reaches onSeatView, from the latest props', async () => {
  const seen = []
  await show({ externalEvent: undefined, mode: 'view', venue: 'ven_shoham_arts', onSeatView: () => seen.push('first') })
  await show({ externalEvent: undefined, mode: 'view', venue: 'ven_shoham_arts', onSeatView: (p) => seen.push(`${p.sectionLabel} ${p.rowLabel}/${p.seatLabel}`) })
  await fromPage('seatView', { id: 'hall-3-א', section: 'hall', sectionLabel: 'Hall', row: 3, number: 1, rowLabel: 'ג', seatLabel: 'א' })
  await fromPage('seatView', { row: 1 }) // no id: ignored
  assert.deepEqual(seen, ['Hall ג/א'])
  await show({ lang: 'ar', theme: 'light', externalEvent: 'show-2' })
  await fromPage('hostReady')
})

test('a view-only venue reports ready with no event', async () => {
  const seen = []
  await show({ externalEvent: undefined, mode: 'view', venue: 'ven_shoham_arts', onReady: (p) => seen.push(p) })
  await fromPage('ready', { eventId: '', eventName: '', venueName: 'Shoham Arts', lang: 'he', mode: 'view', venueId: 'ven_shoham_arts', layoutId: 'lay_main' })
  assert.deepEqual(seen, [{ eventId: '', eventName: '', venueName: 'Shoham Arts', lang: 'he', mode: 'view', venueId: 'ven_shoham_arts', layoutId: 'lay_main' }])
  await show({ lang: 'ar', theme: 'light', externalEvent: 'show-2' })
  await fromPage('hostReady')
})

test('links leave for the system browser; the widget iframe loads in place', async () => {
  const allow = (url, isTopFrame = true) => web.props.onShouldStartLoadWithRequest({ url, isTopFrame })
  assert.equal(allow('https://tickets.example.com/'), true)
  assert.equal(allow('https://widget.test/?pk=pk_test_1', false), true)
  assert.equal(allow('https://widget.test/?pk=pk_test_1'), true)
  assert.equal(allow('https://www.openstreetmap.org/copyright'), false)
  web.props.onOpenWindow({ nativeEvent: { targetUrl: 'https://example.org/venue' } })
  assert.equal(allow('intent://evil'), false)
  assert.deepEqual(opened, ['https://www.openstreetmap.org/copyright', 'https://example.org/venue'])
})

test('a dead web content process recreates the WebView, in the language shown since', async () => {
  // The page was built in Arabic; the buyer's app switched it to Russian afterwards.
  await show({ lang: 'ru', theme: 'light', externalEvent: 'show-2' })
  const html = web.props.source.html
  const mounts = web.mounts
  await act(() => web.props.onContentProcessDidTerminate({ nativeEvent: {} }))
  assert.equal(web.mounts, mounts + 1)
  assert.equal(web.props.source.html, html)
  web.injected = []
  await fromPage('hostReady')
  assert.deepEqual(web.injected, [setLang('ru'), 'window.SeatMap3DHost&&window.SeatMap3DHost.setTheme("light");true;'])
})

test('an origin that is not https (or localhost) is reported and nothing loads', async () => {
  const errors = []
  web.props = null
  await show({ origin: 'http://tickets.example.com', onError: (e) => errors.push(e.code) })
  assert.equal(web.props, null)
  assert.deepEqual(errors, ['invalid_options'])
})
