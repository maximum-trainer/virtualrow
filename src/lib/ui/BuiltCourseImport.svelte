<!--
  BuiltCourseImport — #1713 FR1: import a course the rower built on rownative.icu
  from the JSON file its "My courses" page downloads. The route is usable at
  once (live scenery); the Worker queues the course's scenery bake, and the
  next row after it lands draws the pre-baked bundle.
-->
<script lang="ts">
  import { Either } from 'effect';
  import { runEither } from '../entry/runEffect';
  import { rownativeService } from '../adapters/rownativeService';
  import type { WaterRoute } from '../types/index';
  import { importBuiltCourseFile, sharedBuiltCourseService, type BuiltCourseImportError } from './sharedBuiltCourses';

  interface Props {
    onRouteImported: (route: WaterRoute) => void;
    /** Test seam: the import itself. Defaults to the shared Worker service. */
    importFile?: (text: string) => Promise<Either.Either<WaterRoute, BuiltCourseImportError>>;
  }

  let {
    onRouteImported,
    importFile = (text: string) =>
      runEither(importBuiltCourseFile(text, { courses: sharedBuiltCourseService(), rownative: rownativeService })),
  }: Props = $props();

  let busy = $state(false);
  let error = $state<string | null>(null);
  let notice = $state<string | null>(null);

  /** File.text(), or a FileReader where the browser (or jsdom) lacks it. */
  function readText(file: File): Promise<string> {
    if (typeof file.text === 'function') return file.text();
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
      reader.onerror = () => reject(reader.error ?? new Error('read failed'));
      reader.readAsText(file);
    });
  }

  async function handleFile(event: Event & { currentTarget: HTMLInputElement }) {
    const input = event.currentTarget;
    const file = input.files?.[0];
    if (!file) return;
    busy = true;
    error = null;
    notice = null;
    const result = await importFile(await readText(file));
    busy = false;
    input.value = '';
    if (Either.isLeft(result)) {
      error = result.left.message;
      return;
    }
    notice = `${result.right.name} is in your routes. Its scenery is being prepared: it is usually ready within 30 to 40 minutes (at most about an hour), and rows use live scenery until then.`;
    onRouteImported(result.right);
  }
</script>

<div class="built-course-import" data-testid="built-course-import">
  <label class="route-search-hint">
    Built your own course on rownative.icu? Download it from <em>My courses</em> and pick the file here.
    <input
      type="file"
      accept=".json,application/json"
      disabled={busy}
      onchange={handleFile}
      data-testid="built-course-file"
    />
  </label>
  {#if busy}<p class="route-search-hint" role="status">Adding the course…</p>{/if}
  {#if error}<p class="rownative-import-error" role="alert">{error}</p>{/if}
  {#if notice}<p class="route-search-hint" role="status" data-testid="built-course-notice">{notice}</p>{/if}
</div>
