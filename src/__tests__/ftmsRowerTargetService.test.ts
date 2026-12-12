import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { FtmsRowerTargetService, type FtmsTargetWriter } from '../lib/adapters/ftmsRowerTargetService';
import { powerFromPace } from '../lib/domain/concept2';

const writer = (caps: { targetPower: boolean; targetResistance: boolean }) => ({
  getControlCapabilities: vi.fn(() => ({ controlPoint: caps.targetPower || caps.targetResistance, ...caps })),
  setTargetPower: vi.fn(async () => 'success' as const),
  setTargetResistance: vi.fn(async () => 'success' as const),
});

describe('FtmsRowerTargetService (#445, #1147 FR1)', () => {
  let warn: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    warn = vi.fn();
    vi.spyOn(console, 'warn').mockImplementation(warn);
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('writes a power target to a rower that takes Set Target Power', () => {
    const w = writer({ targetPower: true, targetResistance: false });
    new FtmsRowerTargetService(w as unknown as FtmsTargetWriter).setTargets({ powerWatts: 200 });
    expect(w.setTargetPower).toHaveBeenCalledWith(200);
  });

  it('turns a pace target into watts with the Concept2 formula', () => {
    const w = writer({ targetPower: true, targetResistance: false });
    new FtmsRowerTargetService(w as unknown as FtmsTargetWriter).setTargets({ paceSecondsPer500: 120 });
    expect(w.setTargetPower).toHaveBeenCalledWith(powerFromPace(120));
  });

  it('falls back to resistance on a rower that only takes resistance', () => {
    const w = writer({ targetPower: false, targetResistance: true });
    new FtmsRowerTargetService(w as unknown as FtmsTargetWriter).setTargets({ powerWatts: 200, resistance: 6 });
    expect(w.setTargetPower).not.toHaveBeenCalled();
    expect(w.setTargetResistance).toHaveBeenCalledWith(6);
  });

  it('logs exactly once and writes nothing to a rower that takes no targets', () => {
    const w = writer({ targetPower: false, targetResistance: false });
    const svc = new FtmsRowerTargetService(w as unknown as FtmsTargetWriter);
    svc.setTargets({ paceSecondsPer500: 111 });
    svc.setTargets({ powerWatts: 200 });
    svc.setTargets({ resistance: 4 });
    expect(warn).toHaveBeenCalledTimes(1);
    expect(w.setTargetPower).not.toHaveBeenCalled();
    expect(w.setTargetResistance).not.toHaveBeenCalled();
  });

  it('setTargets returns void and never throws', () => {
    const w = writer({ targetPower: true, targetResistance: true });
    const svc = new FtmsRowerTargetService(w as unknown as FtmsTargetWriter);
    expect(svc.setTargets({ paceSecondsPer500: 111 })).toBeUndefined();
  });

  it('resetWarnState re-arms the one-shot warn (test-helper contract)', () => {
    const w = writer({ targetPower: false, targetResistance: false });
    const svc = new FtmsRowerTargetService(w as unknown as FtmsTargetWriter);
    svc.setTargets({ powerWatts: 200 });
    svc.resetWarnState();
    svc.setTargets({ powerWatts: 220 });
    expect(warn).toHaveBeenCalledTimes(2);
  });
});
