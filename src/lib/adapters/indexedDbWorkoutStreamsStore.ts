/**
 * IndexedDB adapter for `WorkoutStreamsPort` (#1131 FR2).
 *
 * One object store, `streams`, keyed by session id. Writes are idempotent —
 * `saveSession` can be called twice (upload re-save) without duplicating
 * records. Date fields on nested `startTime`/`timestamp` values survive the
 * round-trip because IndexedDB preserves JS Dates natively.
 *
 * The adapter opens the database lazily on the first operation. If the
 * engine is missing (`globalThis.indexedDB === undefined`) or the open is
 * blocked, every operation returns `WorkoutStreamsUnavailable` so call-sites
 * can light the summary banner (FR4) without a throw.
 */
import { Effect } from 'effect';
import type { WorkoutStreams } from '../types/index';
import {
  type WorkoutStreamsError,
  type WorkoutStreamsPort,
  WorkoutStreamsMalformed,
  WorkoutStreamsUnavailable,
  WorkoutStreamsWriteFailed,
} from '../ports/workoutStreamsPort';

const DB_NAME = 'virtualrow:workout-streams';
const DB_VERSION = 1;
const STORE_NAME = 'streams';

function openDatabase(name: string): Effect.Effect<IDBDatabase, WorkoutStreamsError> {
  return Effect.async<IDBDatabase, WorkoutStreamsError>((resume) => {
    const idb = globalThis.indexedDB;
    if (!idb) {
      resume(Effect.fail(new WorkoutStreamsUnavailable({ message: 'indexedDB unavailable' })));
      return;
    }
    let request: IDBOpenDBRequest;
    try {
      request = idb.open(name, DB_VERSION);
    } catch (err) {
      resume(
        Effect.fail(
          new WorkoutStreamsUnavailable({
            message: err instanceof Error ? err.message : 'open threw',
          }),
        ),
      );
      return;
    }
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'id' });
      }
    };
    request.onsuccess = () => resume(Effect.succeed(request.result));
    request.onerror = () =>
      resume(
        Effect.fail(
          new WorkoutStreamsUnavailable({
            message: request.error?.message ?? 'open failed',
          }),
        ),
      );
    request.onblocked = () =>
      resume(Effect.fail(new WorkoutStreamsUnavailable({ message: 'open blocked' })));
  });
}

function asStreams(raw: unknown): WorkoutStreams | null {
  if (!raw || typeof raw !== 'object') return null;
  const v = raw as Record<string, unknown>;
  const id = v['id'];
  if (typeof id !== 'string') return null;
  const samples = v['samples'];
  if (!Array.isArray(samples)) return null;
  const splits = v['splits'];
  if (!Array.isArray(splits)) return null;
  return v as unknown as WorkoutStreams;
}

/**
 * Build an adapter against a named database. Tests pass a unique name so each
 * run starts with an empty store; production uses the module default.
 */
export function createIndexedDbWorkoutStreamsStore(
  options: { databaseName?: string } = {},
): WorkoutStreamsPort {
  const dbName = options.databaseName ?? DB_NAME;

  const withStore = <A>(
    mode: IDBTransactionMode,
    body: (store: IDBObjectStore, resume: (eff: Effect.Effect<A, WorkoutStreamsError>) => void) => void,
  ): Effect.Effect<A, WorkoutStreamsError> =>
    openDatabase(dbName).pipe(
      Effect.flatMap((db) =>
        Effect.async<A, WorkoutStreamsError>((resume) => {
          let tx: IDBTransaction;
          try {
            tx = db.transaction(STORE_NAME, mode);
          } catch (err) {
            resume(
              Effect.fail(
                new WorkoutStreamsWriteFailed({
                  message: err instanceof Error ? err.message : 'transaction threw',
                }),
              ),
            );
            return;
          }
          const store = tx.objectStore(STORE_NAME);
          tx.onerror = () =>
            resume(
              Effect.fail(
                new WorkoutStreamsWriteFailed({
                  message: tx.error?.message ?? 'transaction failed',
                }),
              ),
            );
          tx.onabort = () =>
            resume(
              Effect.fail(
                new WorkoutStreamsWriteFailed({
                  message: tx.error?.message ?? 'transaction aborted',
                }),
              ),
            );
          body(store, resume);
        }),
      ),
    );

  return {
    put(streams) {
      return withStore<void>('readwrite', (store, resume) => {
        try {
          const request = store.put(streams);
          request.onsuccess = () => resume(Effect.succeed(undefined));
          request.onerror = () =>
            resume(
              Effect.fail(
                new WorkoutStreamsWriteFailed({
                  message: request.error?.message ?? 'put failed',
                }),
              ),
            );
        } catch (err) {
          resume(
            Effect.fail(
              new WorkoutStreamsWriteFailed({
                message: err instanceof Error ? err.message : 'put threw',
              }),
            ),
          );
        }
      });
    },
    get(id) {
      return withStore<WorkoutStreams | null>('readonly', (store, resume) => {
        const request = store.get(id);
        request.onsuccess = () => {
          const value = request.result;
          if (value === undefined) {
            resume(Effect.succeed(null));
            return;
          }
          const parsed = asStreams(value);
          if (!parsed) {
            resume(
              Effect.fail(new WorkoutStreamsMalformed({ message: `invalid streams record ${id}` })),
            );
            return;
          }
          resume(Effect.succeed(parsed));
        };
        request.onerror = () =>
          resume(
            Effect.fail(
              new WorkoutStreamsWriteFailed({
                message: request.error?.message ?? 'get failed',
              }),
            ),
          );
      });
    },
    delete(id) {
      return withStore<void>('readwrite', (store, resume) => {
        const request = store.delete(id);
        request.onsuccess = () => resume(Effect.succeed(undefined));
        request.onerror = () =>
          resume(
            Effect.fail(
              new WorkoutStreamsWriteFailed({
                message: request.error?.message ?? 'delete failed',
              }),
            ),
          );
      });
    },
    deleteAll() {
      return withStore<void>('readwrite', (store, resume) => {
        const request = store.clear();
        request.onsuccess = () => resume(Effect.succeed(undefined));
        request.onerror = () =>
          resume(
            Effect.fail(
              new WorkoutStreamsWriteFailed({
                message: request.error?.message ?? 'clear failed',
              }),
            ),
          );
      });
    },
  };
}

/** The production singleton. */
export const indexedDbWorkoutStreamsStore = createIndexedDbWorkoutStreamsStore();
