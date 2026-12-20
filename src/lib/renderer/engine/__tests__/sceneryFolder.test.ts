import { describe, expect, it } from 'vitest';
import { sceneryAssetDirFor, sceneryFolderFor } from '../sceneryFolder';

describe('sceneryFolderFor', () => {
  it('serves the kit tiers by their letter', () => {
    expect(sceneryFolderFor('a08-umpire-launch')).toBe('tier-a');
    expect(sceneryFolderFor('e04-english-oak')).toBe('tier-e');
    expect(sceneryFolderFor('l01-barnes-bridge')).toBe('tier-l');
  });

  it('serves the #1146 wildlife and people kit from tier-w', () => {
    expect(sceneryFolderFor('w01-mallard-duck')).toBe('tier-w');
    expect(sceneryFolderFor('w02-mute-swan')).toBe('tier-w');
  });

  it('serves generated, OSM and mountain models from their own folders', () => {
    expect(sceneryFolderFor('r-142-weeks-footbridge')).toBe('tier-r/142');
    expect(sceneryFolderFor('d-osm-terrace-small')).toBe('tier-d-osm');
    expect(sceneryFolderFor('m-03')).toBe('tier-m');
  });

  it('falls back to tier-a for an unknown letter', () => {
    expect(sceneryFolderFor('z99-unknown')).toBe('tier-a');
  });
});

describe('sceneryAssetDirFor (foliage-cards)', () => {
  const cards = new Set(['e01-london-plane', 'e01-london-plane-autumn']);

  it('loads a tree with a card build from flora/tree-cards while the flag is on', () => {
    expect(sceneryAssetDirFor('e01-london-plane', true, cards)).toBe('flora/tree-cards');
    expect(sceneryAssetDirFor('e01-london-plane-autumn', true, cards)).toBe('flora/tree-cards');
  });

  it('keeps the CAD tree with the flag off, and any model without a card build', () => {
    expect(sceneryAssetDirFor('e01-london-plane', false, cards)).toBe('scenery/tier-e');
    expect(sceneryAssetDirFor('e11-reed-bed-clump', true, cards)).toBe('scenery/tier-e');
    expect(sceneryAssetDirFor('d-osm-house', true, cards)).toBe('scenery/tier-d-osm');
  });
});
