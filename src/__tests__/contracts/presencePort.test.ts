// #438 Phase 1 (AC10): the canned-feed stub satisfies the port contract.
import { PresenceService, type RemoteRower } from '../../lib/adapters/presenceService';
import type { PresencePort } from '../../lib/ports/index';
import { describePresencePortContract } from './PresencePort.contract';

const makeRower = (partial: Partial<RemoteRower>): RemoteRower => {
  const base: RemoteRower = {
    playerId: partial.playerId ?? 'intervals:demo',
    displayName: partial.displayName ?? 'Demo',
    routeId: partial.routeId ?? 'contract-route',
    distanceM: partial.distanceM ?? 0,
    speedMps: partial.speedMps ?? 4,
    tClient: partial.tClient ?? 0,
    tReceived: partial.tReceived ?? 0,
  };
  return partial.strokeRate === undefined ? base : { ...base, strokeRate: partial.strokeRate };
};

const port: PresencePort = new PresenceService();

describePresencePortContract('PresenceService stub', () => port, makeRower);
