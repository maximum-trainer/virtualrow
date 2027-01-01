/**
 * Matching outfits for the figure and its boat: one press sets every colour,
 * and each can still be changed after. Seventeen palettes of colours leave a
 * rower to find for themselves which go together; these are the ones that do.
 *
 * Each kit is three colours and a timber: the kit's colour on the shirt and
 * again on the blades, a quiet one below it, and the trim that ties the boat in.
 * It leaves what is worn, the hair and a person's skin alone.
 */
import type { RowerAppearancePreference } from '../adapters/rowerAppearanceService';

export type KitColours = Pick<
  RowerAppearancePreference,
  'body' | 'top' | 'shorts' | 'shoes' | 'trim' | 'hatColor' | 'hull' | 'deck' | 'hullUnderside' | 'riggers' | 'oarShaft' | 'oarBlade' | 'bladePattern' | 'bladeAccent' | 'bladeMatch'
>;

export interface AppearanceKit {
  readonly id: string;
  readonly label: string;
  readonly colours: KitColours;
}

export const APPEARANCE_KITS: readonly AppearanceKit[] = [
  { id: 'classic', label: 'Classic navy', colours: { body: 'beech', top: 'navy', shorts: 'navy', shoes: 'black', trim: 'white', hatColor: 'navy', hull: 'ivory', deck: 'cedar', hullUnderside: 'carbon', riggers: 'chrome', oarShaft: 'carbon', oarBlade: 'club-red', bladePattern: 'plain', bladeAccent: 'white', bladeMatch: 'own' } },
  { id: 'terracotta', label: 'Terracotta', colours: { body: 'birch', top: 'terracotta', shorts: 'charcoal', shoes: 'tan', trim: 'cream', hatColor: 'cream', hull: 'ivory', deck: 'spruce', hullUnderside: 'carbon', riggers: 'carbon', oarShaft: 'spruce', oarBlade: 'terracotta', bladePattern: 'tipBand', bladeAccent: 'cream', bladeMatch: 'own' } },
  { id: 'boathouse', label: 'Sage and cedar', colours: { body: 'cherry', top: 'sage', shorts: 'forest', shoes: 'tan', trim: 'cream', hatColor: 'cream', hull: 'cedar', deck: 'mahogany', hullUnderside: 'racing-green', riggers: 'bronze', oarShaft: 'spruce', oarBlade: 'cream', bladePattern: 'chevron', bladeAccent: 'racing-green', bladeMatch: 'own' } },
  { id: 'ochre', label: 'Ochre and ink', colours: { body: 'walnut', top: 'ochre', shorts: 'navy', shoes: 'navy', trim: 'cream', hatColor: 'navy', hull: 'oxford-blue', deck: 'walnut', hullUnderside: 'white', riggers: 'gold', oarShaft: 'carbon', oarBlade: 'ochre', bladePattern: 'stripe', bladeAccent: 'oxford-blue', bladeMatch: 'own' } },
  { id: 'lagoon', label: 'Lagoon', colours: { body: 'beech', top: 'teal', shorts: 'charcoal', shoes: 'white', trim: 'ochre', hatColor: 'teal', hull: 'white', deck: 'spruce', hullUnderside: 'cambridge-blue', riggers: 'carbon', oarShaft: 'white', oarBlade: 'teal', bladePattern: 'tipBand', bladeAccent: 'ochre', bladeMatch: 'own' } },
  { id: 'henley', label: 'Red and white', colours: { body: 'birch', top: 'white', shorts: 'red', shoes: 'white', trim: 'red', hatColor: 'red', hull: 'white', deck: 'mahogany', hullUnderside: 'club-red', riggers: 'chrome', oarShaft: 'white', oarBlade: 'white', bladePattern: 'quartered', bladeAccent: 'club-red', bladeMatch: 'own' } },
  { id: 'plum', label: 'Plum and sky', colours: { body: 'ebony', top: 'plum', shorts: 'plum', shoes: 'white', trim: 'sky', hatColor: 'white', hull: 'plum', deck: 'white', hullUnderside: 'white', riggers: 'chrome', oarShaft: 'carbon', oarBlade: 'purple', bladePattern: 'tipBand', bladeAccent: 'white', bladeMatch: 'own' } },
  { id: 'graphite', label: 'Graphite', colours: { body: 'driftwood', top: 'charcoal', shorts: 'black', shoes: 'white', trim: 'yellow', hatColor: 'black', hull: 'carbon', deck: 'carbon', hullUnderside: 'black', riggers: 'carbon', oarShaft: 'carbon', oarBlade: 'black', bladePattern: 'tipBand', bladeAccent: 'sunburst', bladeMatch: 'own' } },
];

/** The kit these colours are, or undefined once one of them has been changed. */
export const kitOf = (appearance: RowerAppearancePreference): AppearanceKit | undefined =>
  APPEARANCE_KITS.find(({ colours }) =>
    Object.entries(colours).every(([slot, id]) => Reflect.get(appearance, slot) === id),
  );
