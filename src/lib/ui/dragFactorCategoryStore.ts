/**
 * #1147 FR2 — the rower's chosen drag factor category, kept on this device.
 * The maintainer 2026-12-12: the rower picks a category; until they do, it is seeded
 * from their profile gender (`dragFactorCategoryFor`).
 */
import { isDragFactorCategory, type DragFactorCategory } from '../domain/dragFactorGuide';

export const DRAG_FACTOR_CATEGORY_KEY = 'virtualrow:drag-factor-category';

export function loadDragFactorCategory(): DragFactorCategory | null {
  try {
    const v = globalThis.localStorage?.getItem(DRAG_FACTOR_CATEGORY_KEY);
    return isDragFactorCategory(v) ? v : null;
  } catch {
    return null;
  }
}

export function saveDragFactorCategory(category: DragFactorCategory): void {
  try {
    globalThis.localStorage?.setItem(DRAG_FACTOR_CATEGORY_KEY, category);
  } catch {
    /* storage full or blocked: the pick lasts for this page only */
  }
}
