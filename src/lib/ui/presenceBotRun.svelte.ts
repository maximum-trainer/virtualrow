/**
 * The tab's running free-row bots (#1424 RR-26 FR3), kept outside the Debug
 * panel: closing the panel unmounts `MultiplayerSimulator`, and the bots must
 * keep rowing until "Stop bots" (laptop run, 15 Dec 2026).
 */
export interface BotRun {
  readonly stop: () => void;
  readonly bots: number;
}

class PresenceBotRun {
  current = $state<BotRun | null>(null);

  /** Replace any running bots with these. */
  start(run: BotRun): void {
    this.current?.stop();
    this.current = run;
  }

  stop(): void {
    this.current?.stop();
    this.current = null;
  }
}

export const presenceBotRun = new PresenceBotRun();
