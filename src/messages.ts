// Messages from the host page to the app. The page relays the embed's callbacks, so the payloads
// are the embed protocol's (packages/embed/src/protocol.ts); they are checked and normalized here
// because they cross a bridge as strings.
import type { ErrorPayload, Lang, ReadyPayload, SeatViewPayload, SelectedSeat, SelectionPayload } from './protocol.generated.js'
import { BRIDGE_SOURCE, BRIDGE_VERSION } from './host.js'

export type BridgeMessage =
  /** The host page ran its script and accepts commands. */
  | { type: 'hostReady' }
  | { type: 'ready'; payload: ReadyPayload }
  | { type: 'selectionChanged'; payload: SelectionPayload }
  | { type: 'checkout'; payload: SelectionPayload }
  | { type: 'holdExpired' }
  | { type: 'error'; payload: ErrorPayload }
  /** View mode: a visitor opened the view from a seat. */
  | { type: 'seatView'; payload: SeatViewPayload }

type Json = Record<string, unknown>

const isObject = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v)
const str = (v: unknown, fallback = '') => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : fallback)
const int = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? Math.round(v) : 0)
const strOrNull = (v: unknown) => (typeof v === 'string' && v !== '' ? v : null)

function seat(v: unknown): SelectedSeat | null {
  if (!isObject(v) || typeof v.id !== 'string') return null
  return {
    id: v.id,
    section: str(v.section),
    sectionLabel: str(v.sectionLabel, str(v.section)),
    row: int(v.row),
    number: int(v.number),
    rowLabel: str(v.rowLabel, str(v.row)),
    seatLabel: str(v.seatLabel, str(v.number)),
    tier: str(v.tier),
    tierLabel: str(v.tierLabel, str(v.tier)),
    price: int(v.price),
  }
}

function viewedSeat(v: unknown): SeatViewPayload | null {
  if (!isObject(v) || typeof v.id !== 'string') return null
  return {
    id: v.id,
    section: str(v.section),
    sectionLabel: str(v.sectionLabel, str(v.section)),
    row: int(v.row),
    number: int(v.number),
    rowLabel: str(v.rowLabel, str(v.row)),
    seatLabel: str(v.seatLabel, str(v.number)),
  }
}

function selection(v: unknown): SelectionPayload | null {
  if (!isObject(v)) return null
  const seats = Array.isArray(v.seats) ? v.seats.map(seat).filter((s): s is SelectedSeat => s !== null) : []
  return {
    holdId: strOrNull(v.holdId),
    seats,
    total: int(v.total),
    currency: str(v.currency),
    expiresAt: strOrNull(v.expiresAt),
  }
}

/**
 * Reads a message the host page posted, or returns null for anything else (other pages' messages,
 * malformed JSON, unknown types). Prices stay integers in the currency's minor unit.
 */
export function parseBridgeMessage(data: unknown): BridgeMessage | null {
  let msg: unknown = data
  if (typeof data === 'string') {
    try {
      msg = JSON.parse(data)
    } catch {
      return null
    }
  }
  if (!isObject(msg) || msg.source !== BRIDGE_SOURCE || msg.v !== BRIDGE_VERSION) return null
  const p = msg.payload
  switch (msg.type) {
    case 'hostReady':
      return { type: 'hostReady' }
    case 'holdExpired':
      return { type: 'holdExpired' }
    case 'ready':
      if (!isObject(p)) return null
      return {
        type: 'ready',
        payload: {
          // Empty in view mode when a venue is shown without an event.
          eventId: str(p.eventId),
          eventName: str(p.eventName),
          venueName: str(p.venueName),
          lang: str(p.lang) as Lang,
          // A widget that does not send these yet sells seats, as before.
          mode: p.mode === 'view' ? 'view' : 'book',
          venueId: str(p.venueId),
          layoutId: str(p.layoutId),
        },
      }
    case 'selectionChanged':
    case 'checkout': {
      const payload = selection(p)
      return payload && { type: msg.type, payload }
    }
    case 'error':
      if (!isObject(p)) return null
      return { type: 'error', payload: { code: str(p.code, 'unknown'), message: str(p.message) } }
    case 'seatView': {
      const payload = viewedSeat(p)
      return payload && { type: 'seatView', payload }
    }
    default:
      return null
  }
}
