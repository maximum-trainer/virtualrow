// Overpass fallback (option 1, the maintainer 12-13): read the OSM objects `osmium cat
// -f opl,add_metadata=false` prints, one object per line:
//
//   n1 Tname=A%20%b x-71 y42
//   w10 Twaterway=river Nn1,n2
//   r20 Ttype=multipolygon Mw10@outer,n2@
//
// Space, comma, `=`, `@` and `%` inside a value are written as `%<hex>%`
// (the Unicode code point). https://osmcode.org/opl-file-format/

export interface OsmTags { [key: string]: string }

export interface OsmNode {
  readonly id: number;
  readonly lat: number;
  readonly lon: number;
  readonly tags?: OsmTags;
}

export interface OsmWay {
  readonly id: number;
  readonly nodes: readonly number[];
  readonly tags?: OsmTags;
}

export type OsmMemberType = 'node' | 'way' | 'relation';

export interface OsmMember {
  readonly type: OsmMemberType;
  readonly ref: number;
  readonly role: string;
}

export interface OsmRelation {
  readonly id: number;
  readonly members: readonly OsmMember[];
  readonly tags?: OsmTags;
}

/** The OSM objects of one area, by id. */
export interface OsmStore {
  readonly nodes: Map<number, OsmNode>;
  readonly ways: Map<number, OsmWay>;
  readonly relations: Map<number, OsmRelation>;
}

export const emptyStore = (): OsmStore => ({ nodes: new Map(), ways: new Map(), relations: new Map() });

/** Undo OPL's `%<hex>%` escaping. */
export const decodeOpl = (text: string): string =>
  text.includes('%') ? text.replace(/%([0-9a-fA-F]+)%/g, (_, hex: string) => String.fromCodePoint(Number.parseInt(hex, 16))) : text;

const parseTags = (field: string): OsmTags | undefined => {
  if (field.length === 0) return undefined;
  const tags: OsmTags = {};
  for (const pair of field.split(',')) {
    const eq = pair.indexOf('=');
    if (eq < 0) continue;
    tags[decodeOpl(pair.slice(0, eq))] = decodeOpl(pair.slice(eq + 1));
  }
  return Object.keys(tags).length > 0 ? tags : undefined;
};

const MEMBER_TYPES: Record<string, OsmMemberType> = { n: 'node', w: 'way', r: 'relation' };

const withTags = <T extends object>(object: T, tags: OsmTags | undefined): T => (tags ? { ...object, tags } : object);

/** Add one OPL line to the store. Blank lines and lines it does not know are ignored. */
export const addOplLine = (store: OsmStore, line: string): void => {
  const fields = line.trim().split(' ');
  const head = fields[0];
  if (!head || head.length < 2) return;
  const kind = head[0];
  const id = Number(head.slice(1));
  if (!Number.isFinite(id)) return;
  let tags: OsmTags | undefined;
  let lat = Number.NaN;
  let lon = Number.NaN;
  let nodes: number[] = [];
  let members: OsmMember[] = [];
  for (const field of fields.slice(1)) {
    const value = field.slice(1);
    switch (field[0]) {
      case 'T':
        tags = parseTags(value);
        break;
      case 'x':
        lon = value.length > 0 ? Number(value) : Number.NaN;
        break;
      case 'y':
        lat = value.length > 0 ? Number(value) : Number.NaN;
        break;
      case 'N':
        nodes = value.length > 0 ? value.split(',').map((ref) => Number(ref.slice(1))) : [];
        break;
      case 'M':
        members = value.length > 0
          ? value.split(',').flatMap((entry) => {
            const at = entry.indexOf('@');
            const type = MEMBER_TYPES[entry[0] ?? ''];
            if (!type || at < 0) return [];
            return [{ type, ref: Number(entry.slice(1, at)), role: decodeOpl(entry.slice(at + 1)) }];
          })
          : [];
        break;
      default:
        break;
    }
  }
  if (kind === 'n') {
    // A node osmium kept without a location (outside the extract) is no use here.
    if (Number.isFinite(lat) && Number.isFinite(lon)) store.nodes.set(id, withTags({ id, lat, lon }, tags));
  } else if (kind === 'w') {
    store.ways.set(id, withTags({ id, nodes }, tags));
  } else if (kind === 'r') {
    store.relations.set(id, withTags({ id, members }, tags));
  }
};

/** A whole OPL text as a store. */
export const parseOpl = (text: string, store: OsmStore = emptyStore()): OsmStore => {
  for (const line of text.split('\n')) addOplLine(store, line);
  return store;
};
