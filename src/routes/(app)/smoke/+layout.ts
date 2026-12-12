import { error } from '@sveltejs/kit';
import { DEBUG_TOOLS } from '../../../lib/deployEnv';

// #1047: the engine smoke pages are developer tools. A production build does
// not prerender them and answers 404; every other build keeps them.
export const prerender = DEBUG_TOOLS;

export const load = (): void => {
  if (!DEBUG_TOOLS) error(404, 'Not found');
};
