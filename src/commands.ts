// Commands from the app to the host page, run with WebView.injectJavaScript.
import type { Lang, Theme } from './protocol.generated.js'
import { HOST_OBJECT, scriptJson } from './host.js'

export type HostCommand =
  | { type: 'setLang'; payload: Lang }
  | { type: 'setTheme'; payload: Theme }
  /** A `#rrggbb` brand colour, or null for the site's colour from the dashboard. */
  | { type: 'setAccent'; payload: string | null }
  | { type: 'clearSelection' }

/**
 * The JavaScript for a command. It does nothing if the host page isn't there, and ends in `true`
 * as react-native-webview asks of injected scripts.
 */
export function commandScript(command: HostCommand): string {
  const arg = 'payload' in command ? scriptJson(command.payload) : ''
  return `window.${HOST_OBJECT}&&window.${HOST_OBJECT}.${command.type}(${arg});true;`
}

export interface CommandQueue {
  /** Runs the command now if the page is ready, else keeps it (only the latest of each type). */
  send(command: HostCommand): void
  /** The page is ready: run what is waiting, then run commands as they come. */
  attach(run: (script: string) => void): void
  /** A new page is loading: forget the old one and anything waiting for it. */
  reset(): void
  readonly attached: boolean
}

export function createCommandQueue(): CommandQueue {
  let run: ((script: string) => void) | null = null
  let pending: HostCommand[] = []
  return {
    send(command) {
      if (run) return run(commandScript(command))
      pending = pending.filter((c) => c.type !== command.type)
      pending.push(command)
    },
    attach(next) {
      run = next
      const queued = pending
      pending = []
      for (const command of queued) next(commandScript(command))
    },
    reset() {
      run = null
      pending = []
    },
    get attached() {
      return run !== null
    },
  }
}
