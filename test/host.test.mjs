import { test, beforeEach, after } from 'node:test'
import assert from 'node:assert/strict'
import vm from 'node:vm'
import { GlobalRegistrator } from '@happy-dom/global-registrator'
import {
  buildHostHtml,
  inlineScript,
  isAllowedNavigation,
  normalizeOrigin,
  renderConfig,
  scriptJson,
} from '../dist/host.js'
import { EMBED_SCRIPT, DEFAULT_WIDGET_URL } from '../dist/embed-script.generated.js'

// The page runs at the partner's origin, as the WebView's base URL makes it.
GlobalRegistrator.register({ url: 'https://tickets.example.com/' }) // iframes never load: the widget is simulated
after(() => GlobalRegistrator.unregister())

const WIDGET = 'https://widget.test/'
const base = { publicKey: 'pk_test_1', externalEvent: 'show-1', widgetUrl: WIDGET }

const scriptsOf = (html) => [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1])

/** Loads the host page into the DOM the way the WebView does, with a stand-in for the RN bridge. */
function loadHostPage(html) {
  const posted = []
  window.ReactNativeWebView = { postMessage: (m) => posted.push(JSON.parse(m)) }
  document.body.innerHTML = /<body>([\s\S]*)<\/body>/.exec(html)[1] // scripts set via innerHTML stay inert
  for (const script of scriptsOf(html)) vm.runInThisContext(script)
  const iframe = document.querySelector('iframe')
  let widget = null
  if (iframe) {
    widget = { sent: [], postMessage(msg, origin) { this.sent.push({ msg, origin }) } }
    Object.defineProperty(iframe, 'contentWindow', { configurable: true, get: () => widget })
  }
  return { posted, iframe, widget }
}

/** A message from the widget iframe to its parent, as render() expects it. */
function fromWidget(widget, type, payload, origin = 'https://widget.test') {
  window.dispatchEvent(new MessageEvent('message', { data: { source: 'seatmap3d', v: 1, type, payload }, origin, source: widget }))
}

const selection = {
  holdId: 'hld_1',
  seats: [{ id: 'B3-12-7', section: 'B3', sectionLabel: 'Block 3', row: 12, number: 7, rowLabel: '12', seatLabel: '7', tier: 'premium', tierLabel: 'Premium', price: 24900 }],
  total: 24900,
  currency: 'AED',
  expiresAt: '2027-07-14T18:10:00Z',
}

beforeEach(() => {
  delete window.SeatMap3DHost // window.SeatMap3D is a global `var`: the next page redefines it
  document.body.innerHTML = ''
})

test('the generated embed script is the IIFE build and names its default widget URL', () => {
  assert.match(EMBED_SCRIPT, /^var SeatMap3D=/)
  assert.match(DEFAULT_WIDGET_URL, /^https:\/\//)
})

test('the page has the embed script and the bridge, and only the values that were set', () => {
  const html = buildHostHtml(base)
  assert.match(html, /^<!DOCTYPE html>/)
  const scripts = scriptsOf(html)
  assert.equal(scripts.length, 2)
  assert.equal(scripts[0], EMBED_SCRIPT)
  assert.match(scripts[1], /window\.ReactNativeWebView\.postMessage/)
  assert.deepEqual(renderConfig(base), base)
  assert.deepEqual(renderConfig({ ...base, lang: undefined, theme: undefined, accent: undefined, maxSeats: 0 }), base)
  assert.deepEqual(renderConfig({ ...base, lang: 'ar', theme: 'dark', accent: '#0b5fff', maxSeats: 4.7, title: 'Seats' }), {
    ...base,
    lang: 'ar',
    theme: 'dark',
    accent: '#0b5fff',
    maxSeats: 4,
    title: 'Seats',
  })
})

test('mode, venue and layout go to render() only when set', () => {
  assert.deepEqual(renderConfig({ ...base, mode: undefined, venue: '', layout: undefined }), base)
  assert.deepEqual(renderConfig({ ...base, mode: 'view' }), { ...base, mode: 'view' })
  assert.deepEqual(renderConfig({ ...base, mode: 'book' }), { ...base, mode: 'book' })
  const venue = { publicKey: 'pk_test_1', mode: 'view', venue: 'ven_shoham_arts', layout: 'lay_main', widgetUrl: WIDGET }
  assert.deepEqual(renderConfig(venue), venue)
  assert.doesNotMatch(scriptsOf(buildHostHtml(base))[1], /"mode"|"venue"|"layout"/)
})

test('view mode with a venue and no event shows the venue, and the ready payload reaches the app', () => {
  const { posted, iframe, widget } = loadHostPage(
    buildHostHtml({ publicKey: 'pk_test_1', mode: 'view', venue: 'ven_shoham_arts', layout: 'lay_main', maxSeats: 4, widgetUrl: WIDGET }),
  )
  const src = new URL(iframe.src)
  assert.equal(src.searchParams.get('venue'), 'ven_shoham_arts')
  assert.equal(src.searchParams.get('layout'), 'lay_main')
  assert.equal(src.searchParams.get('mode'), 'view')
  assert.equal(src.searchParams.get('event'), null)
  assert.equal(src.searchParams.get('max'), null) // view mode sells nothing
  assert.deepEqual(posted, [{ source: 'seatmap3d-bridge', v: 1, type: 'hostReady', payload: null }])

  const ready = { eventId: '', eventName: '', venueName: 'Shoham Arts', lang: 'he', mode: 'view', venueId: 'ven_shoham_arts', layoutId: 'lay_main' }
  fromWidget(widget, 'ready', ready)
  fromWidget(widget, 'selectionChanged', selection) // never in view mode: render() drops them
  fromWidget(widget, 'checkout', selection)
  fromWidget(widget, 'holdExpired', {})
  const viewed = { id: 'hall-3-א', section: 'hall', sectionLabel: 'Hall', row: 3, number: 1, rowLabel: 'ג', seatLabel: 'א' }
  fromWidget(widget, 'seatView', viewed)
  assert.deepEqual(posted.slice(1).map((m) => [m.type, m.payload]), [['ready', ready], ['seatView', viewed]])
})

test('book mode with only a venue is refused with a message that names view mode', () => {
  for (const options of [{ venue: 'ven_shoham_arts' }, { mode: 'book', venue: 'ven_shoham_arts' }]) {
    const { posted, iframe } = loadHostPage(buildHostHtml({ publicKey: 'pk_test_1', widgetUrl: WIDGET, ...options }))
    assert.equal(iframe, null)
    assert.equal(posted[0].type, 'error')
    assert.equal(posted[0].payload.code, 'invalid_options')
    assert.match(posted[0].payload.message, /view mode \(mode: 'view'\)/)
    assert.equal(posted[1].type, 'hostReady')
  }
  const { posted } = loadHostPage(buildHostHtml({ publicKey: 'pk_test_1', mode: 'view', widgetUrl: WIDGET }))
  assert.deepEqual(posted[0].payload, { code: 'invalid_options', message: 'SeatMap3D: give event, externalEvent or venue' })
})

test('view mode can show an event too, and an unknown mode is reported as it is on the web', async () => {
  const { iframe } = loadHostPage(buildHostHtml({ ...base, mode: 'view' }))
  const src = new URL(iframe.src)
  assert.equal(src.searchParams.get('event'), 'ext:show-1')
  assert.equal(src.searchParams.get('mode'), 'view')

  const { posted, iframe: booking } = loadHostPage(buildHostHtml({ ...base, mode: 'look' }))
  assert.equal(new URL(booking.src).searchParams.get('mode'), null)
  await new Promise((resolve) => queueMicrotask(resolve)) // render() reports it in a microtask
  assert.equal(posted[1].type, 'error')
  assert.equal(posted[1].payload.code, 'invalid_options')
  assert.match(posted[1].payload.message, /mode must be 'book' or 'view'/)
})

test('no lang is passed when none is given, so the dashboard language applies', () => {
  const html = buildHostHtml(base)
  assert.doesNotMatch(scriptsOf(html)[1], /"lang"/)
  assert.match(scriptsOf(buildHostHtml({ ...base, lang: 'fr' }))[1], /"lang":"fr"/)
})

test('values cannot close the script element', () => {
  const title = '</script><script>alert(1)</script><!--'
  const html = buildHostHtml({ ...base, title })
  assert.equal(scriptsOf(html).length, 2)
  assert.doesNotMatch(html, /<script>alert/)
  const { iframe } = loadHostPage(html)
  assert.equal(iframe.title, title)
  assert.equal(inlineScript('a("</script>");b("<!--")'), 'a("<\\/script>");b("<\\x21--")')
  assert.equal(scriptJson({ a: '<b>\u2028' }), '{"a":"\\u003cb>\\u2028"}')
})

test('render() gets the widget URL with the page origin, and widget events reach the app', () => {
  const { posted, iframe, widget } = loadHostPage(buildHostHtml({ ...base, maxSeats: 4, theme: 'light', accent: '#0B5FFF' }))
  const src = new URL(iframe.src)
  assert.equal(src.origin, 'https://widget.test')
  assert.equal(src.searchParams.get('pk'), 'pk_test_1')
  assert.equal(src.searchParams.get('event'), 'ext:show-1')
  assert.equal(src.searchParams.get('origin'), 'https://tickets.example.com')
  assert.equal(src.searchParams.get('embed'), '1')
  assert.equal(src.searchParams.get('max'), '4')
  assert.equal(src.searchParams.get('theme'), 'light')
  assert.equal(src.searchParams.get('accent'), '#0b5fff')
  assert.equal(iframe.style.height, '100%')
  assert.deepEqual(posted, [{ source: 'seatmap3d-bridge', v: 1, type: 'hostReady', payload: null }])

  const ready = { eventId: 'evt_1', eventName: 'Show', venueName: 'Hall', lang: 'he' }
  fromWidget(widget, 'ready', ready)
  fromWidget(widget, 'selectionChanged', selection)
  fromWidget(widget, 'checkout', selection)
  fromWidget(widget, 'holdExpired', {})
  fromWidget(widget, 'error', { code: 'origin_not_allowed', message: 'no' })
  fromWidget(widget, 'checkout', selection, 'https://evil.test') // wrong origin: render() drops it
  fromWidget(widget, 'seatView', { id: 'B3-12-7', row: 12, number: 7 }) // view mode only: render() drops it
  assert.deepEqual(
    posted.slice(1).map((m) => [m.type, m.payload]),
    [
      ['ready', ready],
      ['selectionChanged', selection],
      ['checkout', selection],
      ['holdExpired', null],
      ['error', { code: 'origin_not_allowed', message: 'no' }],
    ],
  )
})

test('commands wait for the widget to be ready, then reach the iframe', () => {
  const { widget } = loadHostPage(buildHostHtml(base))
  window.SeatMap3DHost.setLang('en')
  window.SeatMap3DHost.setTheme('dark')
  window.SeatMap3DHost.setAccent('#e11d48')
  window.SeatMap3DHost.clearSelection()
  assert.deepEqual(widget.sent, [])
  fromWidget(widget, 'ready', { eventId: 'evt_1', eventName: 'Show', venueName: 'Hall', lang: 'he' })
  assert.deepEqual(
    widget.sent.map((s) => [s.msg.type, s.msg.payload, s.origin]),
    [
      ['setLang', 'en', 'https://widget.test'],
      ['setTheme', 'dark', 'https://widget.test'],
      ['setAccent', '#e11d48', 'https://widget.test'],
      ['clearSelection', null, 'https://widget.test'],
    ],
  )
})

test('invalid options are reported as an error, and the page still answers commands', () => {
  const { posted, iframe } = loadHostPage(buildHostHtml({ publicKey: 'pk_test_1', widgetUrl: WIDGET }))
  assert.equal(iframe, null)
  assert.equal(posted[0].type, 'error')
  assert.equal(posted[0].payload.code, 'invalid_options')
  assert.equal(posted[1].type, 'hostReady')
  window.SeatMap3DHost.setLang('en') // no widget: nothing happens, nothing throws
})

test('normalizeOrigin accepts registered https origins and local test origins only', () => {
  assert.equal(normalizeOrigin('https://Tickets.Example.com/'), 'https://tickets.example.com')
  assert.equal(normalizeOrigin('https://tickets.example.com:443'), 'https://tickets.example.com')
  assert.equal(normalizeOrigin('https://tickets.example.com:8443'), 'https://tickets.example.com:8443')
  assert.equal(normalizeOrigin('http://localhost:5173'), 'http://localhost:5173')
  assert.equal(normalizeOrigin('http://127.0.0.1:8080/'), 'http://127.0.0.1:8080')
  assert.equal(normalizeOrigin('http://[::1]:3000'), 'http://[::1]:3000')
  for (const bad of ['http://tickets.example.com', 'https://tickets.example.com/shows', 'tickets.example.com', 'https://', 'https://a.com?x=1', 'https://u:p@a.com', 'file:///index.html', '']) {
    assert.equal(normalizeOrigin(bad), null, bad)
  }
})

test('only the host page and the widget origin may load in the main frame', () => {
  const origin = 'https://tickets.example.com'
  assert.equal(isAllowedNavigation('https://tickets.example.com/', origin, WIDGET), true)
  assert.equal(isAllowedNavigation('https://tickets.example.com', origin, WIDGET), true)
  assert.equal(isAllowedNavigation('about:blank', origin, WIDGET), true)
  assert.equal(isAllowedNavigation('https://widget.test/?pk=pk_test_1&embed=1', origin, WIDGET), true)
  assert.equal(isAllowedNavigation('https://tickets.example.com/other', origin, WIDGET), false)
  assert.equal(isAllowedNavigation('https://www.openstreetmap.org/copyright', origin, WIDGET), false)
  assert.equal(isAllowedNavigation('javascript:alert(1)', origin, WIDGET), false)
})
