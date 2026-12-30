<!--
  RowerAppearancePicker (#474, ported to Svelte for #542 P1). Lets a rower pick
  the Male / Female / Auto rower (#672, above the disclosure) and the
  clothing, hair, hairstyle, hat and hat colour, inside a `<details>` disclosure
  so the pre-row panel stays compact. The hat-colour row is hidden when the hat
  slot is 'none'. With the puppet crew (`puppet`) it starts with a style (carved
  puppet or person), a build and a wood or skin tone, then matching kits that
  set every colour at once; the clothes gain a jacket and trousers, the boat a
  deck and blades that match the hat. DOM, class names, data-testids and copy are
  kept verbatim so the Playwright selectors keep resolving.
-->
<script lang="ts">
  import {
    TOP_PALETTE,
    SHORTS_PALETTE,
    SHOES_PALETTE,
    HAIR_PALETTE,
    HAT_PALETTE,
    HAIRSTYLE_OPTIONS,
    HAT_OPTIONS,
    BODY_PALETTE,
    TRIM_PALETTE,
    SKIN_PALETTE,
    DECK_PALETTE,
    FIGURE_OPTIONS,
    LOOK_OPTIONS,
    SLEEVES_OPTIONS,
    LEGS_OPTIONS,
    BLADE_MATCH_OPTIONS,
    optionId,
    resolveBoatColors,
    BOAT_SLOT_PALETTE,
    type PaletteOption,
    type HairstyleId,
    type HatId,
  } from '../scene/rowerAppearance';
  import type { RowerAppearancePreference } from '../adapters/rowerAppearanceService';
  import {
    BLADE_PATTERNS,
    BLADE_PATTERN_LABELS,
    bladeAccentAt,
    type BladePatternId,
  } from '../domain/bladePattern';
  import { APPEARANCE_KITS, kitOf, type AppearanceKit } from '../scene/appearanceKits';
  import CrewPicker from './CrewPicker.svelte';
  import type { CrewPreference } from './useCrewPreference.svelte';
  import './RowerAppearancePicker.css';

  interface Props {
    appearance: RowerAppearancePreference;
    onChange: <K extends keyof RowerAppearancePreference>(
      slot: K,
      value: RowerAppearancePreference[K],
    ) => void;
    /** Male / Female / Auto rower (#672). Shown above the disclosure, for everyone. */
    crew?: CrewPreference;
    onCrewChange?: (preference: CrewPreference) => void;
    /** `puppet-rower` — the carved puppets and people row. */
    puppet?: boolean;
    /** Wear a matching kit: every colour in one change. */
    onKit?: (colours: AppearanceKit['colours']) => void;
  }

  let { appearance, onChange, crew, onCrewChange, puppet = false, onKit }: Props = $props();

  const wornKit = $derived(kitOf(appearance)?.id);
  /** The colours that tell a kit from the others: wood, shirt, trim, hull and blades. */
  const kitDots = ({ colours }: AppearanceKit): string[] =>
    [
      // A kit picks the puppet's wood; a person's skin is theirs.
      ...(appearance.look === 'human' ? [] : [[BODY_PALETTE, colours.body]]),
      [TOP_PALETTE, colours.top],
      [TRIM_PALETTE, colours.trim],
      [BOAT_SLOT_PALETTE.hull, colours.hull],
      [BOAT_SLOT_PALETTE.oarBlade, colours.oarBlade],
    ].map(([palette, id]) => hexIn(palette as readonly PaletteOption[], id as string));

  // #1142 FR3 — club blades: pattern chips, and a preview of the spoon.
  const PATTERN_OPTIONS = BLADE_PATTERNS.map((id) => ({ id, label: BLADE_PATTERN_LABELS[id] }));
  const hexIn = (palette: readonly PaletteOption[], id: string): string => (palette.find((o) => o.id === id) ?? palette[0]!).hex;
  const hexOf = (id: string): string => hexIn(BOAT_SLOT_PALETTE.oarBlade, id);
  // The hatchet outline (scripts/build_crew.py HATCHET_OUTLINE), 0.48 x 0.23 m,
  // drawn tip right, 250 px a metre.
  const OUTLINE: readonly (readonly [number, number])[] = [
    [0, 0.018], [0.12, 0.042], [0.3, 0.056], [0.455, 0.06], [0.48, 0.04], [0.48, -0.13],
    [0.462, -0.162], [0.4, -0.17], [0.26, -0.16], [0.15, -0.12], [0.06, -0.06], [0, -0.016],
  ];
  const outlinePoints = OUTLINE.map(([u, v]) => `${(u * 250).toFixed(1)},${((0.06 - v) * 250).toFixed(1)}`).join(' ');
  const COLS = 24;
  const ROWS = 12;
  const accentCells = $derived(
    Array.from({ length: COLS * ROWS }, (_, k) => ({ i: k % COLS, j: Math.floor(k / COLS) })).filter(({ i, j }) =>
      bladeAccentAt(appearance.bladePattern, (i + 0.5) / COLS, 1 - (j + 0.5) / ROWS),
    ),
  );
</script>

{#snippet swatchRow(
  label: string,
  palette: readonly PaletteOption[],
  selected: string,
  onPick: (id: string) => void,
)}
  <div class="rower-appearance-row">
    <span class="rower-appearance-label">{label}</span>
    <div class="rower-appearance-swatches" role="radiogroup" aria-label={label}>
      {#each palette as option (option.id)}
        <button
          type="button"
          role="radio"
          aria-checked={selected === option.id}
          aria-label={option.label}
          title={option.label}
          class="rower-appearance-swatch{selected === option.id ? ' is-selected' : ''}"
          style="background-color: {option.hex};"
          onclick={() => onPick(option.id)}
        ></button>
      {/each}
    </div>
  </div>
{/snippet}

{#snippet textRow(
  label: string,
  options: readonly { readonly id: string; readonly label: string }[],
  selected: string,
  onPick: (id: string) => void,
)}
  <div class="rower-appearance-row">
    <span class="rower-appearance-label">{label}</span>
    <div class="rower-appearance-chips" role="radiogroup" aria-label={label}>
      {#each options as option (option.id)}
        <button
          type="button"
          role="radio"
          aria-checked={selected === option.id}
          aria-label={option.label}
          title={option.label}
          class="rower-appearance-chip{selected === option.id ? ' is-selected' : ''}"
          onclick={() => onPick(option.id)}
        >
          {option.label}
        </button>
      {/each}
    </div>
  </div>
{/snippet}

{#snippet shoesRow()}
  {@render swatchRow('Shoes', SHOES_PALETTE, appearance.shoes, (id) => onChange('shoes', id))}
{/snippet}

{#snippet hairRows()}
  {@render swatchRow('Hair', HAIR_PALETTE, appearance.hair, (id) => onChange('hair', id))}
  {@render textRow('Hairstyle', HAIRSTYLE_OPTIONS, appearance.hairstyle, (id) => onChange('hairstyle', id as HairstyleId))}
{/snippet}

{#snippet hatRows()}
  {@render textRow('Hat', HAT_OPTIONS, appearance.hat, (id) => onChange('hat', id as HatId))}
  {#if appearance.hat !== 'none'}
    {@render swatchRow('Hat colour', HAT_PALETTE, appearance.hatColor, (id) => onChange('hatColor', id))}
  {/if}
{/snippet}

{#snippet bladeColour()}
  {@render swatchRow('Oar blades', BOAT_SLOT_PALETTE.oarBlade, appearance.oarBlade, (id) => onChange('oarBlade', id))}
{/snippet}

{#if puppet}
  {@render textRow('Style', LOOK_OPTIONS, appearance.look, (id) => onChange('look', optionId(LOOK_OPTIONS, id)))}
  {@render textRow('Build', FIGURE_OPTIONS, appearance.figure, (id) => onChange('figure', optionId(FIGURE_OPTIONS, id)))}
  {#if appearance.look === 'human'}
    {@render swatchRow('Skin tone', SKIN_PALETTE, appearance.skin, (id) => onChange('skin', id))}
  {:else}
    {@render swatchRow('Wood', BODY_PALETTE, appearance.body, (id) => onChange('body', id))}
  {/if}
{/if}

{#if puppet && onKit}
  <div class="rower-kits" role="group" aria-label="Matching kits" data-testid="appearance-kits">
    {#each APPEARANCE_KITS as kit (kit.id)}
      <button
        type="button"
        class="rower-kit{wornKit === kit.id ? ' is-selected' : ''}"
        aria-pressed={wornKit === kit.id}
        onclick={() => onKit(kit.colours)}
      >
        <span class="rower-kit-colours" aria-hidden="true">
          {#each kitDots(kit) as hex, i (i)}<span style="background-color: {hex};"></span>{/each}
        </span>
        {kit.label}
      </button>
    {/each}
  </div>
{/if}

{#if crew && onCrewChange && !puppet}
  <!-- Outside the <details>: a closed disclosure hides its content, and the
       rower choice should be one click away (#672). -->
  <CrewPicker preference={crew} onChange={onCrewChange} />
{/if}

<details class="rower-appearance" data-testid="rower-appearance">
  <summary class="rower-appearance-summary">Rower appearance</summary>
  <div class="rower-appearance-rows">
    {#if puppet}
      {@render hatRows()}
      {@render textRow('Top', SLEEVES_OPTIONS, appearance.sleeves, (id) => onChange('sleeves', optionId(SLEEVES_OPTIONS, id)))}
      {@render swatchRow('Top colour', TOP_PALETTE, appearance.top, (id) => onChange('top', id))}
      {@render textRow('Legs', LEGS_OPTIONS, appearance.legs, (id) => onChange('legs', optionId(LEGS_OPTIONS, id)))}
      {@render swatchRow('Legs colour', SHORTS_PALETTE, appearance.shorts, (id) => onChange('shorts', id))}
      {@render hairRows()}
      {@render shoesRow()}
      {@render swatchRow('Trim', TRIM_PALETTE, appearance.trim, (id) => onChange('trim', id))}
    {:else}
      {@render swatchRow('Top', TOP_PALETTE, appearance.top, (id) => onChange('top', id))}
      {@render swatchRow('Shorts', SHORTS_PALETTE, appearance.shorts, (id) => onChange('shorts', id))}
      {@render shoesRow()}
      {@render hairRows()}
      {@render hatRows()}
    {/if}
  </div>
</details>

<!-- #650 FR2 — the scull's colours, beside the rower's (D4-a). -->
<details class="rower-appearance" data-testid="boat-appearance">
  <summary class="rower-appearance-summary">Boat appearance</summary>
  <div class="rower-appearance-rows">
    {@render swatchRow('Hull', BOAT_SLOT_PALETTE.hull, appearance.hull, (id) => onChange('hull', id))}
    {#if puppet}
      {@render swatchRow('Deck', DECK_PALETTE, appearance.deck, (id) => onChange('deck', id))}
      {@render textRow('Blades', BLADE_MATCH_OPTIONS, appearance.bladeMatch, (id) => onChange('bladeMatch', optionId(BLADE_MATCH_OPTIONS, id)))}
      {#if appearance.bladeMatch === 'own'}{@render bladeColour()}{/if}
    {/if}
    {@render swatchRow(
      'Hull underside',
      BOAT_SLOT_PALETTE.hullUnderside,
      appearance.hullUnderside,
      (id) => onChange('hullUnderside', id),
    )}
    {@render swatchRow('Riggers', BOAT_SLOT_PALETTE.riggers, appearance.riggers, (id) => onChange('riggers', id))}
    {@render swatchRow('Oar shafts', BOAT_SLOT_PALETTE.oarShaft, appearance.oarShaft, (id) => onChange('oarShaft', id))}
    {#if !puppet}{@render bladeColour()}{/if}
    {@render textRow(
      'Blade pattern',
      PATTERN_OPTIONS,
      appearance.bladePattern,
      (id) => onChange('bladePattern', id as BladePatternId),
    )}
    {#if appearance.bladePattern !== 'plain'}
      {@render swatchRow(
        'Blade accent',
        BOAT_SLOT_PALETTE.oarBlade,
        appearance.bladeAccent,
        (id) => onChange('bladeAccent', id),
      )}
    {/if}
    <svg
      class="rower-appearance-blade"
      data-testid="blade-preview"
      data-pattern={appearance.bladePattern}
      viewBox="0 0 120 58"
      width="120"
      height="58"
      role="img"
      aria-label="Blade preview: {BLADE_PATTERN_LABELS[appearance.bladePattern]}"
    >
      <defs>
        <clipPath id="rower-appearance-blade-clip"><polygon points={outlinePoints} /></clipPath>
      </defs>
      <g clip-path="url(#rower-appearance-blade-clip)">
        <rect x="0" y="0" width="120" height="58" fill={resolveBoatColors(appearance).oarBlade} />
        {#each accentCells as cell (cell.i * ROWS + cell.j)}
          <rect
            x={(cell.i * 120) / COLS}
            y={(cell.j * 57.5) / ROWS}
            width={120 / COLS + 0.3}
            height={57.5 / ROWS + 0.3}
            fill={hexOf(appearance.bladeAccent)}
          />
        {/each}
      </g>
      <polygon points={outlinePoints} fill="none" stroke="rgba(0,0,0,0.35)" stroke-width="1" />
    </svg>
  </div>
</details>
