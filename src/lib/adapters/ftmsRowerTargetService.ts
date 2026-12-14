/**
 * FTMS implementation of {@link import('../ports').RowerTargetPort} (#445,
 * #1147 FR1).
 *
 * Writes prescribed targets to the connected rower's Fitness Machine Control
 * Point (0x2AD9). Power is preferred: a power target is written as is, and a
 * pace target is turned into watts with Concept2's pace-to-power formula, so
 * a rower that takes Set Target Power holds the prescribed pace. A rower that
 * only takes Set Target Resistance Level gets the prescribed resistance. A
 * rower that takes neither logs once and is left alone.
 *
 * `setTargets` stays fire-and-forget (the port returns void); the write's
 * result is not awaited by the caller.
 */
import type { RowerTargets } from './simulatorRowerTargetService';
import { ftmsBluetoothService, type FTMSBluetoothService } from './ftmsBluetoothService';
import { powerFromPace } from '../domain/concept2';

export type FtmsTargetWriter = Pick<
  FTMSBluetoothService,
  'getControlCapabilities' | 'setTargetPower' | 'setTargetResistance'
>;

export class FtmsRowerTargetService {
  private warned = false;
  private readonly rower: FtmsTargetWriter;

  constructor(rower: FtmsTargetWriter = ftmsBluetoothService) {
    this.rower = rower;
  }

  setTargets(targets: RowerTargets): void {
    const caps = this.rower.getControlCapabilities();
    const watts =
      targets.powerWatts ??
      (targets.paceSecondsPer500 !== undefined ? powerFromPace(targets.paceSecondsPer500) : undefined);

    if (caps.targetPower && watts !== undefined && watts > 0) {
      void this.rower.setTargetPower(watts);
      return;
    }
    if (caps.targetResistance && targets.resistance !== undefined) {
      void this.rower.setTargetResistance(targets.resistance);
      return;
    }
    if (!this.warned) {
      console.warn('This FTMS rower does not accept these targets');
      this.warned = true;
    }
  }

  /** Test helper: forget the one-shot warn state so the next call warns again. */
  resetWarnState(): void {
    this.warned = false;
  }
}

export const ftmsRowerTargetService = new FtmsRowerTargetService();
