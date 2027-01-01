<!--
  Test fixture (#542 session-summary slice): provides the auth and services
  context SessionSummary reads, then renders it with the given props. Mirrors
  the pre-#542 suite's renderSummary wrapper (AuthContext.Provider +
  ServicesProvider). Lives under src/__tests__ (coverage-excluded).
-->
<script lang="ts">
  import { setAuth } from '../../lib/ui/authContext';
  import { setServices } from '../../lib/ui/servicesContext';
  import { AuthStore } from '../../lib/ui/auth.svelte';
  import SessionSummary from '../../lib/ui/SessionSummary.svelte';
  import type { AuthUser, GeometrySource, WorkoutSession } from '../../lib/types/index';
  import type { Effect } from 'effect';
  import type {
    ActivityUploadError,
    ActivityUploaded,
  } from '../../lib/adapters/intervalsIcuActivityService';
  import type { PartnerPushPreference } from '../../lib/adapters/partnerLinkStore';
  import type { C2AuthService } from '../../lib/adapters/c2AuthService';
  import type { C2PushResult } from '../../lib/adapters/c2PushService';
  import type { StravaPushAuth, StravaPushed, StravaPushError, StravaPushOptions } from '../../lib/adapters/stravaPushService';
  import type { SessionMediaClient } from '../../lib/adapters/sessionMediaClient';
  import type {
    WorkoutStoreSaveFailure,
    onSaveFailure,
    saveCompletedSession,
  } from '../../lib/adapters/localStorageWorkoutStore';

  interface Props {
    session: WorkoutSession;
    onDone: () => void;
    onSaved?: (activityId: string) => void;
    isDemo?: boolean;
    personalBest?: number | null;
    progress?: import('../../lib/adapters/progressStore').RowProgress | null;
    ghost?: { seconds: number | null; label: string } | null;
    routeGeometrySource?: GeometrySource;
    challengeStandingLine?: string | null;
    /** #1514 UX-06 — the race this row was, and its "Full results" button. */
    race?: import('../../lib/ui/raceRowSummary').RaceRowRecord | null;
    onFullResults?: (raceId: string) => void;
    /** The signed-in athlete, or null for a signed-out tree. */
    authUser?: AuthUser | null;
    /** Stubbed uploadActivity the summary's Save button funnels through. */
    uploadActivity?: (...args: unknown[]) => Effect.Effect<ActivityUploaded, ActivityUploadError>;
    /** #999 Phase 5 — stubbed Concept2 push wiring. */
    c2Preference?: Pick<PartnerPushPreference, 'isEnabled'>;
    c2Auth?: Pick<C2AuthService, 'isLinked' | 'hydrateFromStore' | 'freshAccessToken' | 'refreshAccessToken'>;
    c2Push?: {
      push: (session: WorkoutSession, accessToken: string | null, refresh?: () => Promise<string | null>) => Promise<C2PushResult>;
    };
    /** #417 — stubbed Strava push wiring. */
    stravaPreference?: { isEnabled: () => boolean };
    syncStravaPreference?: () => Promise<void>;
    stravaAuth?: StravaPushAuth;
    stravaPush?: {
      push: (
        session: WorkoutSession,
        bytes: Uint8Array,
        auth: StravaPushAuth,
        options?: StravaPushOptions,
      ) => Effect.Effect<StravaPushed, StravaPushError>;
    };
    screenshotFor?: (sessionId: string) => Promise<Blob | null>;
    sessionMedia?: SessionMediaClient;
    /** #1170 — storage-save-failure wiring. */
    subscribeSaveFailures?: typeof onSaveFailure;
    retrySave?: typeof saveCompletedSession;
    reportCrash?: (input: { kind: 'storage.save.failed' }) => void;
    /** #1762 — stubbed activity-fields write, rowing FTP service and max HR. */
    activityFields?: Pick<import('../../lib/adapters/intervalsIcuActivityFieldsService').IntervalsIcuActivityFieldsService, 'writeEstimates'>;
    rowingFtp?: Pick<import('../../lib/adapters/intervalsIcuRowingFtpService').IntervalsIcuRowingFtpService, 'fetchRowingFtp' | 'saveRowingFtp'>;
    maxHr?: number | null;
    estimatesReady?: () => Promise<void>;
    /** #1761 — stubbed VO2max. */
    vo2maxFor?: (session: WorkoutSession) => Promise<import('../../lib/domain/rowVo2max').RowVo2max>;
  }

  let {
    session,
    onDone,
    onSaved,
    isDemo,
    personalBest,
    progress = null,
    ghost,
    routeGeometrySource,
    challengeStandingLine,
    race = null,
    onFullResults,
    authUser = { id: 'i123', name: 'Alex', email: 'alex@example.com' },
    uploadActivity,
    c2Preference,
    c2Auth,
    c2Push,
    stravaPreference = { isEnabled: () => false },
    syncStravaPreference = () => Promise.resolve(),
    stravaAuth,
    stravaPush,
    screenshotFor = () => Promise.resolve(null),
    sessionMedia,
    subscribeSaveFailures,
    retrySave,
    reportCrash,
    activityFields,
    rowingFtp,
    maxHr = null,
    estimatesReady,
    vo2maxFor,
  }: Props = $props();

  // svelte-ignore state_referenced_locally
  const auth = new AuthStore();
  // svelte-ignore state_referenced_locally
  auth.user = authUser ?? null;
  setAuth(auth);

  // svelte-ignore state_referenced_locally
  if (uploadActivity) {
    setServices({
      intervalsIcuActivityService: { uploadActivity } as never,
    });
  } else {
    setServices();
  }
</script>

<SessionSummary
  {session}
  {onDone}
  {onSaved}
  {isDemo}
  {personalBest}
  {progress}
  {ghost}
  {routeGeometrySource}
  {challengeStandingLine}
  {race}
  {onFullResults}
  c2Preference={c2Preference}
  c2Auth={c2Auth}
  c2Push={c2Push}
  {stravaPreference}
  {syncStravaPreference}
  {stravaAuth}
  {stravaPush}
  {screenshotFor}
  {sessionMedia}
  subscribeSaveFailures={subscribeSaveFailures}
  retrySave={retrySave}
  reportCrash={reportCrash}
  {...activityFields ? { activityFields } : {}}
  {...rowingFtp ? { rowingFtp } : {}}
  {maxHr}
  {...estimatesReady ? { estimatesReady } : {}}
  {...vo2maxFor ? { vo2maxFor } : {}}
/>
