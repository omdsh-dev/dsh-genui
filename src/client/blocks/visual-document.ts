import type { LocaleId } from '../i18n/runtime.ts'
import { fingerprint } from '../interaction-store.ts'

/** The outer document owns the child's navigation policy. A fragment can
 * replace its own document, so a policy in the fragment alone is insufficient. */
export const VISUAL_BRIDGE = 'dsh-genui:visual'
export const VISUAL_MAX_STATE_BYTES = 16 * 1024
export const VISUAL_MAX_STATE_DEPTH = 4
export const VISUAL_MAX_ACTION_PAYLOAD_BYTES = 4 * 1024
export const VISUAL_ACTION_MIN_INTERVAL_MS = 1500
export const VISUAL_ACTION_MAX_PER_MINUTE = 10

const LOCAL_POLICY = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; font-src data:; media-src data:; connect-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'"

function escapeAttribute(text: string): string {
  return text.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
}

/** Stable state slot for a visual node: changing html starts from a clean slate. */
export function visualStateSlot(id: string, html: string): string {
  return `${id}@${fingerprint(html)}`
}

function utf8ByteLength(text: string): number {
  if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(text).length
  return text.length * 2
}

function isPlainJsonValue(value: unknown, depth: number, maxDepth: number, seen: Set<object>): boolean {
  if (value === null || typeof value === 'boolean' || typeof value === 'string') return true
  if (typeof value === 'number') return Number.isFinite(value)
  if (typeof value !== 'object') return false
  if (depth >= maxDepth) return false
  if (seen.has(value)) return false
  seen.add(value)
  try {
    if (Array.isArray(value)) {
      return value.every(item => isPlainJsonValue(item, depth + 1, maxDepth, seen))
    }
    const proto = Object.getPrototypeOf(value)
    if (proto !== Object.prototype && proto !== null) return false
    for (const entry of Object.values(value as Record<string, unknown>)) {
      if (entry === undefined) continue
      if (!isPlainJsonValue(entry, depth + 1, maxDepth, seen)) return false
    }
    return true
  } finally {
    seen.delete(value)
  }
}

/** Validate that a visual state or action payload is plain JSON within depth & byte limits. */
export function validateVisualJsonValue(
  value: unknown,
  maxDepth: number,
  maxBytes: number,
): { ok: true; serialized: string; parsed: unknown } | { ok: false; reason: 'invalid' | 'too-large' } {
  if (!isPlainJsonValue(value, 0, maxDepth, new Set())) {
    return { ok: false, reason: 'invalid' }
  }
  let serialized: string
  try {
    serialized = JSON.stringify(value)
  } catch {
    return { ok: false, reason: 'invalid' }
  }
  if (typeof serialized !== 'string') return { ok: false, reason: 'invalid' }
  if (utf8ByteLength(serialized) > maxBytes) return { ok: false, reason: 'too-large' }
  return { ok: true, serialized, parsed: JSON.parse(serialized) as unknown }
}

// Message-source checks and size/error reporting are adapted from
// dsh-webui-live-html's frame bridge (MIT, see THIRD_PARTY_NOTICES.md).
const contentBridge = `(() => {
  const bridge = '${VISUAL_BRIDGE}';
  const send = (type, value) => parent.postMessage({ bridge, type, value }, '*');
  let restored = undefined;
  let hasRestored = false;
  let lastTrustedGestureAt = 0;
  const restoreListeners = new Set();
  const markGesture = event => { if (event && event.isTrusted) lastTrustedGestureAt = Date.now(); };
  addEventListener('pointerdown', markGesture, true);
  addEventListener('click', markGesture, true);
  addEventListener('keydown', markGesture, true);
  const isUserActivated = () => {
    const ua = navigator && navigator.userActivation;
    if (ua && typeof ua.isActive === 'boolean') return ua.isActive;
    return Date.now() - lastTrustedGestureAt <= 1000;
  };
  Object.defineProperty(window, 'dshVisual', {
    configurable: false,
    writable: false,
    value: Object.freeze({
      saveState(state) {
        send('saveState', state);
      },
      onRestoreState(listener) {
        if (typeof listener !== 'function') return () => {};
        restoreListeners.add(listener);
        if (hasRestored) {
          try { listener(restored); } catch {}
        }
        return () => { restoreListeners.delete(listener); };
      },
      emitAction(action, payload) {
        if (typeof action !== 'string' || !action.trim()) return false;
        if (!isUserActivated()) return false;
        send('emitAction', { action: action.trim(), payload: payload === undefined ? {} : payload, userActivated: true });
        return true;
      },
    }),
  });
  addEventListener('error', event => send('error', String(event.message || 'Error').slice(0, 800)));
  addEventListener('unhandledrejection', event => send('error', String(event.reason).slice(0, 800)));
  addEventListener('message', event => {
    const data = event.data;
    if (event.source !== parent || data?.bridge !== bridge) return;
    if (data.type === 'theme' && data.value && typeof data.value === 'object') {
      const style = document.documentElement.style;
      for (const [key, value] of Object.entries(data.value)) style.setProperty(key, value);
    } else if (data.type === 'restoreState') {
      restored = data.value;
      hasRestored = true;
      for (const listener of restoreListeners) {
        try { listener(restored); } catch {}
      }
      dispatchEvent(new CustomEvent('dsh-visual:restore-state', { detail: restored }));
    }
  });
  addEventListener('DOMContentLoaded', () => {
    let lastHeight;
    function resize() {
      const height = Math.ceil(Math.max(document.body.scrollHeight, document.body.getBoundingClientRect().height));
      if (height !== lastHeight) { lastHeight = height; send('height', height); }
    }
    new ResizeObserver(resize).observe(document.body);
    addEventListener('load', resize);
    send('ready');
    resize();
  });
})();`

const relay = `(() => {
  const child = document.querySelector('iframe');
  addEventListener('message', event => {
    const data = event.data;
    if (data?.bridge !== '${VISUAL_BRIDGE}') return;
    if (event.source === child.contentWindow && event.origin === 'null') {
      if (data.type === 'ready' || data.type === 'height' || data.type === 'error' || data.type === 'saveState' || data.type === 'emitAction') {
        parent.postMessage(data, '*');
      }
    } else if (event.source === parent && (data.type === 'theme' || data.type === 'restoreState')) {
      child.contentWindow.postMessage(data, '*');
    }
  });
})();`

const contentStyle = `
:root {
  color-scheme: light dark;
  --foreground: CanvasText; --background: Canvas; --primary: Highlight;
  --muted-foreground: GrayText; --border: color-mix(in srgb, CanvasText 20%, transparent);
  --viz-series-1: var(--primary); --font-size-base: 14px;
}
* { box-sizing: border-box; }
body { display: flow-root; margin: 0; background: transparent; color: var(--foreground);
  font: var(--font-size-base)/1.5 system-ui, sans-serif; overflow-wrap: anywhere; }
img, svg, canvas, video { max-width: 100%; }
button, input, select, textarea { font: inherit; accent-color: var(--primary); }
`

export function buildVisualDocument(html: string, label: string, locale: LocaleId): string {
  const lang = locale === 'zh' ? 'zh-CN' : 'en'
  const head = (frames: string) => `<!doctype html><html lang="${lang}"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${LOCAL_POLICY}; frame-src ${frames}">
<meta name="referrer" content="no-referrer"><meta name="viewport" content="width=device-width,initial-scale=1">`
  const content = `${head("'none'")}<style>${contentStyle}</style><script>${contentBridge}</script></head><body>${html}</body></html>`
  return `${head('about:')}<style>html,body,iframe{margin:0;width:100%;height:100%;border:0;display:block}html{color-scheme:light dark}</style></head>
<body><iframe sandbox="allow-scripts" referrerpolicy="no-referrer" title="${escapeAttribute(label)}" srcdoc="${escapeAttribute(content)}"></iframe><script>${relay}</script></body></html>`
}
