import { render, screen, fireEvent, waitFor } from '@testing-library/svelte';
import { Either } from 'effect';
import { describe, expect, it, vi } from 'vitest';
import BuiltCourseImport from '../lib/ui/BuiltCourseImport.svelte';
import { BuiltCourseRefused } from '../lib/adapters/builtCourseService';
import type { WaterRoute } from '../lib/types/index';

// #1713 FR1 — the course-file picker on the Routes screen.

const ROUTE = { id: 'r1', name: 'Reservoir 2 km', externalId: `built-${'a'.repeat(64)}` } as unknown as WaterRoute;
const pick = (text: string) => {
  const input = screen.getByTestId('built-course-file');
  const file = new File([text], 'course.json', { type: 'application/json' });
  Object.defineProperty(input, 'files', { value: [file], configurable: true });
  return fireEvent.change(input);
};

describe('BuiltCourseImport.svelte', () => {
  it('imports the picked file, hands the route on and says the scenery is being prepared', async () => {
    const onRouteImported = vi.fn();
    const importFile = vi.fn(async () => Either.right(ROUTE));
    render(BuiltCourseImport, { props: { onRouteImported, importFile } });
    await pick('{"name":"x"}');
    await waitFor(() => expect(onRouteImported).toHaveBeenCalledWith(ROUTE));
    expect(importFile).toHaveBeenCalledWith('{"name":"x"}');
    expect(screen.getByTestId('built-course-notice').textContent).toMatch(/Reservoir 2 km.*scenery is being prepared/);
  });

  it('shows why a file was refused, and imports nothing', async () => {
    const onRouteImported = vi.fn();
    const importFile = vi.fn(async () =>
      Either.left(new BuiltCourseRefused({ message: 'This file is not a rownative course.', reason: 'schema' })),
    );
    render(BuiltCourseImport, { props: { onRouteImported, importFile } });
    await pick('nope');
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('This file is not a rownative course.'));
    expect(onRouteImported).not.toHaveBeenCalled();
  });
});
