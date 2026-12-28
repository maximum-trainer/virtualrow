/**
 * #1520 (UX-12) — the shell's view for a path (which header tab is lit and
 * the `app-layout--<view>` modifier) and the document title every page
 * carries: "<Page> · VirtualRow". Pure.
 */
export type AppView = 'workout' | 'routes' | 'route-search' | 'challenges' | 'profile' | 'progress' | 'training' | 'race';

/** The path inside the app, without the base and any trailing slash: '' for home. */
const inner = (path: string, base: string): string => {
  const rest = path.startsWith(base) ? path.slice(base.length) : path;
  return rest.replace(/\/+$/, '');
};

const under = (rest: string, section: string): boolean => rest === section || rest.startsWith(`${section}/`);

export const appViewFor = (path: string, base: string): AppView => {
  const rest = inner(path, base);
  if (rest === '/row') return 'workout';
  if (rest === '/search') return 'route-search';
  if (rest === '/challenges') return 'challenges';
  if (rest === '/profile') return 'profile';
  if (rest === '/progress') return 'progress';
  if (rest === '/training') return 'training';
  if (under(rest, '/race')) return 'race';
  return 'routes';
};

const PAGE_NAMES: Record<AppView, string> = {
  workout: 'Rowing',
  routes: 'Row',
  'route-search': 'Routes',
  challenges: 'Challenges',
  profile: 'Preferences',
  progress: 'Progress',
  training: 'Training',
  race: 'Race',
};

export const pageTitleFor = (path: string, base: string): string => {
  const rest = inner(path, base);
  const name = under(rest, '/race/mine') ? 'My races' : under(rest, '/race/event') ? 'Regatta event' : PAGE_NAMES[appViewFor(path, base)];
  return `${name} · VirtualRow`;
};
