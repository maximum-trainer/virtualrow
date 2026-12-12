import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/svelte';

const mocks = vi.hoisted(() => {
  return {
    ftmsSimulator: {
      start: vi.fn(),
      stop: vi.fn(),
      reset: vi.fn(),
      updateSettings: vi.fn(),
      isRunning: vi.fn(() => false),
    },
  };
});
vi.mock('../lib/adapters/ftmsSimulatorService', () => ({
  ftmsSimulator: mocks.ftmsSimulator,
}));

import FTMSSimulator from '../lib/ui/FTMSSimulator.svelte';

describe('FTMSSimulator', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.ftmsSimulator.isRunning.mockReturnValue(false);
  });

  it('shows the collapsed header with the controls hidden', () => {
    render(FTMSSimulator, {});
    expect(screen.getByText('FTMS Simulator')).toBeTruthy();
    expect(screen.queryByText('▶ Start Simulator')).toBeNull();
  });

  it('expands to reveal the Start control', async () => {
    render(FTMSSimulator, {});
    await fireEvent.click(screen.getByText('FTMS Simulator'));
    expect(screen.getByText('▶ Start Simulator')).toBeTruthy();
  });

  it('starts the simulator rowing and reports the connection', async () => {
    const onConnected = vi.fn();
    render(FTMSSimulator, { onConnected });
    await fireEvent.click(screen.getByText('FTMS Simulator'));
    await fireEvent.click(screen.getByText('▶ Start Simulator'));
    expect(mocks.ftmsSimulator.start).toHaveBeenCalled();
    expect(mocks.ftmsSimulator.updateSettings).toHaveBeenCalledWith(
      expect.objectContaining({ isRowing: true }),
    );
    expect(onConnected).toHaveBeenCalledWith('FTMS Simulator');
    expect(screen.getByText('ACTIVE')).toBeTruthy();
    expect(screen.getByText('⏹ Stop')).toBeTruthy();
  });

  it('stops the simulator and reports the disconnect', async () => {
    const onDisconnected = vi.fn();
    render(FTMSSimulator, { onDisconnected });
    await fireEvent.click(screen.getByText('FTMS Simulator'));
    await fireEvent.click(screen.getByText('▶ Start Simulator'));
    await fireEvent.click(screen.getByText('⏹ Stop'));
    expect(mocks.ftmsSimulator.stop).toHaveBeenCalled();
    expect(onDisconnected).toHaveBeenCalled();
  });

  // Reported bug: closing the debug panel mid-row unmounted this component
  // and tore down the running FTMS simulator, which froze HUD distance
  // (pace/cadence/power kept ticking from the last payload because the
  // simulator was gone, but `pm5Data.distance` stopped growing).
  it('does not stop the running simulator when the component unmounts', () => {
    mocks.ftmsSimulator.isRunning.mockReturnValue(true);
    const { unmount } = render(FTMSSimulator, {});
    unmount();
    expect(mocks.ftmsSimulator.stop).not.toHaveBeenCalled();
  });
});
