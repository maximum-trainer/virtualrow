/**
 * The app's one Concept2 Logbook link (#999). Its D1 token mirror
 * authenticates with the athlete's intervals.icu bearer, which a reload or the
 * OAuth callback's full-page return restores asynchronously: wait for it, or
 * the mirror write is skipped and the link is gone next session.
 */
import { authService } from '../adapters/authService';
import { getC2AuthService, type C2AuthService } from '../adapters/c2AuthService';
import { awaitAccessToken } from '../adapters/profileSync';

export const sharedC2Auth = (): C2AuthService => getC2AuthService(() => awaitAccessToken(authService));
