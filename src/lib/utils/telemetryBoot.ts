import { openTelemetry, recordTelemetry } from './sceneTelemetryLog';

// ============================================================================
// START RECORDING, AND CATCH WHAT NOBODY ELSE DOES
//
// The scene records its own lifecycle — a context made, lost, restored, a
// boundary tripped. What it cannot record is the thing that stops it running:
// an uncaught error, or a rejected promise nobody handled. Those are what a
// crash usually leaves behind, so they are picked up here at the top.
// ============================================================================

/** So a hot reload or a double call does not install two listeners. */
let started = false;

/**
 * The listeners, kept so they can be taken off again.
 *
 * Only tests need that, but they need it badly: these append to a log that is
 * module state, so a test file that starts telemetry and never stops it goes on
 * writing into another file's log for the rest of the process. That is what
 * turned this into a failure that only appeared on CI, where the worker
 * assignment differs.
 */
let installed: Array<[string, EventListener]> = [];

/**
 * Begin the telemetry log for this tab, recovering whatever the last run left.
 *
 * `sessionStorage` by choice: it survives the reload a killed renderer
 * produces, which is the case worth catching, and it goes when the tab does.
 */
export const startTelemetry = (storage: Storage | null = safeSessionStorage()): void => {
  if (started) return;
  started = true;

  openTelemetry(storage);

  const listen = (type: string, handler: EventListener): void => {
    window.addEventListener(type, handler);
    installed.push([type, handler]);
  };

  try {
    listen('error', (event) => {
      const error = event as ErrorEvent;
      if (isResizeObserverLoopWarning(error.message)) {
        // A benign browser warning dispatched as an error: a ResizeObserver
        // callback produced layout that would have tripped another notify
        // cycle, so the browser aborted it. Nothing is broken; recording it
        // just drowns real faults in the D1 triage.
        return;
      }
      if (isAndroidBridgeGone(error.message)) {
        // The host app's Java bridge, not ours (#1690): see below.
        return;
      }
      recordTelemetry('error', {
        message: error.message,
        source: error.filename
          ? `${error.filename}:${error.lineno}:${error.colno}`
          : undefined,
      });
    });

    listen('unhandledrejection', (event) => {
      const reason = (event as PromiseRejectionEvent).reason;
      const message = reason instanceof Error ? reason.message : String(reason).slice(0, 200);
      if (isAndroidBridgeGone(message)) return;
      recordTelemetry('unhandled-rejection', { message });
    });

    // Whether the tab went away tidily or was taken away. A log that ends
    // without this line ended in something worse than a closed tab.
    listen('pagehide', () => recordTelemetry('page-hide'));
  } catch {
    // No window, or a browser refusing listeners. The log still works.
  }
};

/**
 * The two wordings browsers use for the ResizeObserver loop warning. Chromium
 * says "…completed with undelivered notifications."; Safari says "…limit
 * exceeded". Neither is a fault.
 */
const isResizeObserverLoopWarning = (message: string | undefined): boolean =>
  typeof message === 'string' && message.startsWith('ResizeObserver loop');

/**
 * An Android in-app browser (a social or mail app's WebView) injects a Java
 * object into every page it shows and calls it through `postMessage`. When the
 * app destroys that object - the WebView is closing or navigating away - its
 * next call throws "Java object is gone" into our window (#1690). VirtualRow
 * has no Java bridge of its own, so this is the host app's fault, and recording
 * it only puts noise into the D1 triage. The wording is Android's own
 * (`WebViewChromium`), so nothing we write can match it by accident.
 */
const isAndroidBridgeGone = (message: string | undefined): boolean =>
  typeof message === 'string' && message.includes('Java object is gone');

/** `sessionStorage`, or nothing, without throwing in a private window. */
function safeSessionStorage(): Storage | null {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

/**
 * Stop recording and take the listeners off again.
 *
 * For tests. Without it, one test file's listeners write into the next file's
 * log for the rest of the process, and which files share a process depends on
 * how many cores the machine has - so it passes on a developer's machine and
 * fails on CI.
 */
export const stopTelemetryForTests = (): void => {
  for (const [type, handler] of installed) {
    try {
      window.removeEventListener(type, handler);
    } catch {
      // Nothing to do about it.
    }
  }
  installed = [];
  started = false;
};
