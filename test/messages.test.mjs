import { test } from 'node:test'
import assert from 'node:assert/strict'
import vm from 'node:vm'
import { parseBridgeMessage } from '../dist/messages.js'
import { commandScript, createCommandQueue } from '../dist/commands.js'

const wire = (type, payload = null, extra = {}) => JSON.stringify({ source: 'seatmap3d-bridge', v: 1, type, payload, ...extra })

const seat = { id: 'B3-12-7', section: 'B3', sectionLabel: 'Block 3', row: 12, number: 7, rowLabel: '12', seatLabel: '7', tier: 'premium', tierLabel: 'Premium', price: 24900 }

test('parses every widget event', () => {
  assert.deepEqual(parseBridgeMessage(wire('hostReady')), { type: 'hostReady' })
  assert.deepEqual(parseBridgeMessage(wire('holdExpired')), { type: 'holdExpired' })
  assert.deepEqual(parseBridgeMessage(wire('ready', { eventId: 'evt_1', eventName: 'Show', venueName: 'Hall', lang: 'hi', mode: 'book', venueId: 'ven_1', layoutId: 'lay_1' })), {
    type: 'ready',
    payload: { eventId: 'evt_1', eventName: 'Show', venueName: 'Hall', lang: 'hi', mode: 'book', venueId: 'ven_1', layoutId: 'lay_1' },
  })
  const selection = { holdId: 'hld_1', seats: [seat], total: 24900, currency: 'ILS', expiresAt: '2027-07-14T18:10:00Z' }
  assert.deepEqual(parseBridgeMessage(wire('selectionChanged', selection)), { type: 'selectionChanged', payload: selection })
  assert.deepEqual(parseBridgeMessage(wire('checkout', selection)), { type: 'checkout', payload: selection })
  assert.deepEqual(parseBridgeMessage(wire('error', { code: 'hold_failed', message: 'Seat taken' })), {
    type: 'error',
    payload: { code: 'hold_failed', message: 'Seat taken' },
  })
})

test('a view-only venue is ready without an event; an older widget is read as selling seats', () => {
  const venue = { eventId: '', eventName: '', venueName: 'Shoham Arts', lang: 'he', mode: 'view', venueId: 'ven_shoham_arts', layoutId: 'lay_main', extra: 1 }
  assert.deepEqual(parseBridgeMessage(wire('ready', venue)).payload, {
    eventId: '',
    eventName: '',
    venueName: 'Shoham Arts',
    lang: 'he',
    mode: 'view',
    venueId: 'ven_shoham_arts',
    layoutId: 'lay_main',
  })
  assert.deepEqual(parseBridgeMessage(wire('ready', { eventId: 'evt_1', eventName: 'Show', venueName: 'Hall', lang: 'en' })).payload, {
    eventId: 'evt_1',
    eventName: 'Show',
    venueName: 'Hall',
    lang: 'en',
    mode: 'book',
    venueId: '',
    layoutId: '',
  })
  assert.equal(parseBridgeMessage(wire('ready', { mode: 'other' })).payload.mode, 'book')
})

test('an empty selection has no hold and a zero total in the event currency', () => {
  const msg = parseBridgeMessage(wire('selectionChanged', { holdId: null, seats: [], total: 0, currency: 'AED', expiresAt: null }))
  assert.deepEqual(msg.payload, { holdId: null, seats: [], total: 0, currency: 'AED', expiresAt: null })
})

test('payloads are normalized: integer minor units, labels fall back, bad seats dropped', () => {
  const msg = parseBridgeMessage(
    wire('checkout', { holdId: 'hld_2', seats: [{ id: 'A-1-1', row: 1, number: 1, price: 12000.4 }, { nope: true }, 'x'], total: '12000', currency: 'AED' }),
  )
  assert.deepEqual(msg.payload, {
    holdId: 'hld_2',
    seats: [{ id: 'A-1-1', section: '', sectionLabel: '', row: 1, number: 1, rowLabel: '1', seatLabel: '1', tier: '', tierLabel: '', price: 12000 }],
    total: 0,
    currency: 'AED',
    expiresAt: null,
  })
})

test('a viewed seat carries its printed labels, which fall back to the numbers', () => {
  const viewed = { id: 'hall-3-א', section: 'hall', sectionLabel: 'Hall', row: 3, number: 1, rowLabel: 'ג', seatLabel: 'א' }
  assert.deepEqual(parseBridgeMessage(wire('seatView', { ...viewed, somethingNew: true })), { type: 'seatView', payload: viewed })
  assert.deepEqual(parseBridgeMessage(wire('seatView', { id: 'B-12-7', section: 'B', row: 12, number: 7 })), {
    type: 'seatView',
    payload: { id: 'B-12-7', section: 'B', sectionLabel: 'B', row: 12, number: 7, rowLabel: '12', seatLabel: '7' },
  })
})

test('anything else is ignored', () => {
  for (const raw of [
    'not json',
    '"string"',
    'null',
    JSON.stringify({ type: 'checkout', payload: {} }),
    wire('checkout', {}, { source: 'seatmap3d' }),
    wire('checkout', {}, { v: 2 }),
    wire('somethingNew', {}),
    wire('checkout', null),
    wire('ready', 'he'),
    wire('error', null),
    wire('seatView', null),
    wire('seatView', { row: 1, number: 1 }),
  ]) {
    assert.equal(parseBridgeMessage(raw), null, raw)
  }
})

test('command scripts call the host page and end in true', () => {
  assert.equal(commandScript({ type: 'setLang', payload: 'ar' }), 'window.SeatMap3DHost&&window.SeatMap3DHost.setLang("ar");true;')
  assert.equal(commandScript({ type: 'setTheme', payload: 'dark' }), 'window.SeatMap3DHost&&window.SeatMap3DHost.setTheme("dark");true;')
  assert.equal(commandScript({ type: 'setAccent', payload: '#0b5fff' }), 'window.SeatMap3DHost&&window.SeatMap3DHost.setAccent("#0b5fff");true;')
  assert.equal(commandScript({ type: 'setAccent', payload: null }), 'window.SeatMap3DHost&&window.SeatMap3DHost.setAccent(null);true;')
  assert.equal(commandScript({ type: 'clearSelection' }), 'window.SeatMap3DHost&&window.SeatMap3DHost.clearSelection();true;')
  assert.equal(commandScript({ type: 'setLang', payload: '</script>' }), 'window.SeatMap3DHost&&window.SeatMap3DHost.setLang("\\u003c/script>");true;')

  const calls = []
  const window = { SeatMap3DHost: { setLang: (l) => calls.push(['setLang', l]), clearSelection: () => calls.push(['clearSelection']) } }
  assert.equal(vm.runInNewContext(commandScript({ type: 'setLang', payload: 'ru' }), { window }), true)
  vm.runInNewContext(commandScript({ type: 'clearSelection' }), { window })
  assert.deepEqual(calls, [['setLang', 'ru'], ['clearSelection']])
  // Before the page has loaded there is no host object; the script is a no-op.
  assert.equal(vm.runInNewContext(commandScript({ type: 'clearSelection' }), { window: {} }), true)
})

test('the queue holds the latest command of each type until the page is ready', () => {
  const queue = createCommandQueue()
  const ran = []
  queue.send({ type: 'setLang', payload: 'en' })
  queue.send({ type: 'clearSelection' })
  queue.send({ type: 'setLang', payload: 'ar' })
  assert.equal(queue.attached, false)
  queue.attach((s) => ran.push(s))
  assert.deepEqual(ran, [commandScript({ type: 'clearSelection' }), commandScript({ type: 'setLang', payload: 'ar' })])
  queue.send({ type: 'setTheme', payload: 'light' })
  assert.equal(ran.at(-1), commandScript({ type: 'setTheme', payload: 'light' }))

  queue.reset()
  queue.send({ type: 'setLang', payload: 'he' })
  assert.equal(ran.length, 3)
  queue.reset()
  queue.attach((s) => ran.push(s))
  assert.equal(ran.length, 3) // reset dropped what waited for the old page
})
