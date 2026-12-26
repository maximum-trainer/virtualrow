<!--
  Challenges screen (#415 Phase 2). Browse rownative Speed Orders, pick a
  course to row. The import + ghost-pick + leaderboard arrive in Phase 3.
  The route is a thin shell: all state lives on ChallengesList, which reads
  the ChallengesPort through the services context.
-->
<script lang="ts">
  import { goto } from '$app/navigation';
  import { base } from '$app/paths';
  import ChallengesList from '$lib/ui/ChallengesList.svelte';
  import { getRoutesStore } from '$lib/ui/routesContext';
  import { getRideSession } from '$lib/ui/rideSessionContext';
  import { getServices } from '$lib/ui/servicesContext';
  import { paceOf, type Challenge, type ChallengeResult } from '$lib/adapters/challengesService';
  import RouteOfTheWeekCard from '$lib/ui/RouteOfTheWeekCard.svelte';
  import { RouteOfTheWeekService, type RouteOfTheWeekWeek } from '$lib/adapters/routeOfTheWeekService';
  import { authService } from '$lib/adapters/authService';

  const services = getServices();
  const routes = getRoutesStore();
  const ride = getRideSession();
  // #1654 — VirtualRow's own weekly challenge, read from the Worker.
  const routeOfTheWeek = new RouteOfTheWeekService({ getAccessToken: () => authService.getAccessToken() });

  /**
   * AC3.1 / AC3.2 / AC3.3 — "Row this course" imports the course the
   * challenge names, reusing an already-imported one via
   * `findRouteByRownativeId`. A course missing from the mirror is reported
   * next to the card; the rest of the challenge stays readable (AC3.3).
   * The window is never a gate on rowing (AC3.4): we don't check it here.
   */
  async function selectCourseFor(challenge: Pick<Challenge, 'courseId'>): Promise<boolean> {
    const existing = services.routeService.findRouteByRownativeId(challenge.courseId);
    if (existing) {
      routes.selectRoute(existing);
      return true;
    }
    try {
      const route = await services.rownativeService.importCourseById(challenge.courseId);
      routes.routeImported(route);
      return true;
    } catch {
      // The mirror lacks the course. The card above stays readable (AC3.3);
      // the Row/Race button just does nothing.
      return false;
    }
  }

  /**
   * Snapshot the leaderboard this row is being rowed against (#415 Phase 4
   * / AC5.1), so the SessionSummary can rank the row against the field
   * even if the leaderboard moves on while the rower is rowing.
   */
  async function markChallengeInProgress(challenge: Challenge) {
    const results = await services.challengesService.challengeResults(challenge.id);
    ride.challengeInProgress = {
      challengeName: challenge.name,
      courseDistanceMeters: challenge.distanceMeters,
      results,
    };
  }

  async function rowChallenge(challenge: Challenge): Promise<boolean> {
    // Rowing without a ghost: clear any prior pace-with-name so the HUD
    // doesn't still read "on Sander Roosendaal" for a free row.
    ride.ghostChoice = { kind: 'none' };
    await markChallengeInProgress(challenge);
    const ok = await selectCourseFor(challenge);
    if (ok) void goto(`${base}/`);
    return ok;
  }

  /**
   * #415 Phase 3 — race a leaderboard time as a pace ghost (#338). The
   * raw time is what is raced (AC4.3): a corrected time is a scoring
   * adjustment for a boat class, never the ghost. The HUD label names the
   * athlete (AC4.4) via `displayName` on the GhostChoice.
   */
  async function raceResult(challenge: Challenge, result: ChallengeResult): Promise<boolean> {
    const pace = paceOf(result, challenge.distanceMeters);
    if (pace === null) return false;
    ride.ghostChoice = { kind: 'pace', paceSPer500: pace, displayName: result.displayName };
    await markChallengeInProgress(challenge);
    const ok = await selectCourseFor(challenge);
    if (ok) void goto(`${base}/`);
    return ok;
  }

  /** #1654 FR8 — "Row it": a free row of this week's course (no ghost, no rownative standing). */
  async function rowRouteOfTheWeek(week: RouteOfTheWeekWeek): Promise<boolean> {
    ride.ghostChoice = { kind: 'none' };
    ride.challengeInProgress = null;
    const ok = await selectCourseFor({ courseId: week.routeId });
    if (ok) void goto(`${base}/`);
    return ok;
  }
</script>

<ChallengesList onRowChallenge={rowChallenge} onRaceResult={raceResult}>
  {#snippet lead(view: 'active' | 'upcoming' | 'past')}
    <RouteOfTheWeekCard service={routeOfTheWeek} {view} onRow={rowRouteOfTheWeek} />
  {/snippet}
</ChallengesList>
