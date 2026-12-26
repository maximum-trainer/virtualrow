// `treeline-cards` — the strip's leaf cards take crown AO like the card
// trees (crownAo): each crown and mound darker at its foot.
import { describe, expect, it } from 'vitest';
import { shellCards, stripShapes } from '../build-treeline-cards.mjs';
import { CROWN_AO_FLOOR, CROWN_AO_FOOT, cardMesh, crownAo } from '../tree-cards/treeGen.mjs';

describe('treeline cards crown AO', () => {
  const shapes = stripShapes();
  const cards = shellCards(shapes, 400);

  it('gives every card the AO of the shape it sits on', () => {
    for (const card of cards) {
      expect(card.ao).toBeGreaterThanOrEqual(CROWN_AO_FLOOR * CROWN_AO_FOOT - 1e-9);
      expect(card.ao).toBeLessThanOrEqual(1);
    }
    expect(cards.some((c) => c.ao < 0.8)).toBe(true);
    expect(cards.some((c) => c.ao > 0.95)).toBe(true);
  });

  it('shades a crown darker at its foot than at its top', () => {
    const crown = shapes.find((s) => s.kind === 'crown');
    const [x, y, z] = crown.centre;
    const r = crown.radii[1] * 0.9;
    expect(crownAo(crown, [x, y - r, z])).toBeLessThan(crownAo(crown, [x, y + r, z]));
  });

  it('cardMesh writes each card its own AO when no envelope is given', () => {
    const mesh = cardMesh(cards.slice(0, 20));
    expect(mesh.ao).toBeInstanceOf(Uint8Array);
    cards.slice(0, 20).forEach((card, i) => {
      for (let k = 0; k < 8; k += 1) expect(mesh.ao[i * 8 + k]).toBe(Math.round(card.ao * 255));
    });
  });
});
