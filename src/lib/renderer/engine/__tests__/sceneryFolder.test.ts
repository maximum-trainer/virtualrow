import { describe, expect, it } from 'vitest';
import { sceneryFolderFor } from '../sceneryFolder';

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
