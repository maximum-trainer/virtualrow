<!--
  RownativeRouteImport — add a rownative.icu course (#542 P1, Routes screen).
  Port of the pre-#542 RownativeRouteImport.tsx: same DOM, class names, aria,
  placeholders and copy so the course-import Playwright specs keep passing.
  Reads services from the Svelte services context; the CSS is imported verbatim
  and stays global.

  #1202: the per-course "attach a track" affordance was removed along with the
  generic file-import picker. Routes come from rownative.icu as-is.
-->
<script lang="ts">
  import { getServices } from './servicesContext';
  import {
    RownativeCourseNotFoundError,
    type RownativeCourseSummary,
  } from '../adapters/rownativeService';
  import type { WaterRoute } from '../types/index';
  import './RownativeRouteImport.css';

  const MAX_RESULTS = 30;

  interface Props {
    onRouteImported: (route: WaterRoute) => void;
  }

  let { onRouteImported }: Props = $props();

  const { rownativeService, routeService } = getServices();

  let selector = $state('');
  let isImporting = $state(false);
  let error = $state<string | null>(null);
  let notFoundId = $state<string | null>(null);
  let notice = $state<string | null>(null);

  let query = $state('');
  let results = $state<RownativeCourseSummary[] | null>(null);
  let totalCourses = $state(0);
  let isSearching = $state(false);
  /** #747 FR4 — list only the courses that row a traced path. */
  let tracedOnly = $state(false);
  let importingId = $state<string | null>(null);

  async function importCourseId(courseId: string) {
    const existing = routeService.findRouteByRownativeId(courseId);
    if (existing) {
      notice = `${existing.name} is already in your routes.`;
      onRouteImported(existing);
      return;
    }
    const route = await rownativeService.importCourseById(courseId);
    notice = null;
    onRouteImported(route);
  }

  async function handleImportPasted() {
    error = null;
    notFoundId = null;
    notice = null;

    let courseId: string;
    try {
      courseId = rownativeService.resolveCourseId(selector);
    } catch (e) {
      error =
        e instanceof Error
          ? e.message
          : 'Enter a rownative course ID or a rownative.icu course link.';
      return;
    }

    isImporting = true;
    try {
      await importCourseId(courseId);
      selector = '';
    } catch (e) {
      if (e instanceof RownativeCourseNotFoundError) {
        notFoundId = e.courseId;
        error = e.message;
      } else {
        error = e instanceof Error ? e.message : `Could not load rownative course ${courseId}.`;
      }
    } finally {
      isImporting = false;
    }
  }

  async function runSearch(term: string) {
    isSearching = true;
    error = null;
    try {
      const [found, all] = await Promise.all([
        rownativeService.searchCourses(term, MAX_RESULTS, tracedOnly ? { tracedOnly: true } : undefined),
        rownativeService.getCourseIndex(),
      ]);
      results = found;
      totalCourses = all.length;
    } catch (e) {
      results = null;
      error =
        e instanceof Error ? e.message : 'Unable to load rownative course data. Please try again.';
    } finally {
      isSearching = false;
    }
  }

  async function handleImportResult(course: RownativeCourseSummary) {
    error = null;
    notFoundId = null;
    importingId = course.id;
    try {
      await importCourseId(course.id);
    } catch (e) {
      error = e instanceof Error ? e.message : `Could not load ${course.name}.`;
    } finally {
      importingId = null;
    }
  }
</script>

<div class="rownative-import" role="region" aria-label="Rownative course import">
  <div class="rownative-section">
    <div class="rownative-controls">
      <input
        type="text"
        class="import-name-input"
        placeholder="Course ID or rownative.icu link"
        bind:value={selector}
        onkeydown={(e) => {
          if (e.key === 'Enter' && selector.trim()) void handleImportPasted();
        }}
        aria-label="Rownative course ID or link"
      />
      <button
        type="button"
        class="filter-btn filter-btn--active"
        onclick={() => void handleImportPasted()}
        disabled={isImporting || selector.trim().length === 0}
      >
        {isImporting ? 'Importing…' : 'Import'}
      </button>
    </div>
  </div>

  {#if error}
    <p class="import-error" role="alert">
      ⚠ {error}
      {#if notFoundId}
        <button
          type="button"
          class="rownative-search-shortcut"
          onclick={() => {
            error = null;
            notFoundId = null;
            void runSearch('');
          }}
        >
          Search by name
        </button>
      {/if}
    </p>
  {/if}

  {#if notice}
    <p class="rownative-status" role="status">{notice}</p>
  {/if}

  <div class="rownative-section">
    <div class="rownative-controls">
      <input
        type="search"
        class="import-name-input"
        placeholder="Search rownative courses"
        bind:value={query}
        onkeydown={(e) => {
          if (e.key === 'Enter') void runSearch(query);
        }}
        aria-label="Search rownative courses by name"
      />
      <button
        type="button"
        class="filter-btn"
        onclick={() => void runSearch(query)}
        disabled={isSearching}
      >
        {isSearching ? 'Searching…' : 'Search'}
      </button>
    </div>
    <label class="rownative-traced-filter">
      <input
        type="checkbox"
        bind:checked={tracedOnly}
        onchange={() => {
          if (results) void runSearch(query);
        }}
      />
      Only courses with a traced path
    </label>
  </div>

  {#if results}
    <div class="rownative-results">
      <p class="rownative-status">
        {results.length === 0
          ? `No courses match "${query}". Try a shorter search.`
          : `Showing ${results.length} of ${totalCourses} courses`}
      </p>
      <ul class="rownative-result-list">
        {#each results as course (course.id)}
          <li>
            <button
              type="button"
              class="rownative-result"
              onclick={() => void handleImportResult(course)}
              disabled={importingId !== null}
            >
              <span class="rownative-result-name">{course.name}</span>
              <span class="rownative-result-meta">
                <span>{course.country}</span>
                <span class="rownative-result-distance">
                  {(course.distanceMeters / 1000).toFixed(2)} km
                </span>
                {#if course.status}
                  <span class="badge badge-status badge-status--{course.status}">
                    {course.status}
                  </span>
                {/if}
                {#if course.hasPath}
                  <span
                    class="badge badge-traced-path"
                    title="This course comes with a traced path, so it rows its real shape rather than straight lines between gates."
                  >traced path</span>
                {/if}
              </span>
              {#if importingId === course.id}
                <span class="rownative-result-busy" role="status">Importing…</span>
              {/if}
            </button>
          </li>
        {/each}
      </ul>
    </div>
  {/if}
</div>
