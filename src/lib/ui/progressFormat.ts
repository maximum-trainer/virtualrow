// #1144 — how a piece result reads: a distance piece as its time (m:ss.t or
// h:mm:ss.t), a time piece as its metres.
import { STANDARD_PIECES, type BestEffort } from '../domain/bestEfforts';

export const formatTenths = (seconds: number): string => {
  const tenths = Math.round(seconds * 10);
  const h = Math.floor(tenths / 36_000);
  const m = Math.floor((tenths % 36_000) / 600);
  const s = Math.floor((tenths % 600) / 10);
  const t = tenths % 10;
  const ss = `${String(s).padStart(2, '0')}.${t}`;
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
};

export const formatPieceResult = (effort: Pick<BestEffort, 'pieceId' | 'seconds' | 'metres'>): string => {
  const piece = STANDARD_PIECES.find((p) => p.id === effort.pieceId);
  return piece?.kind === 'time' ? `${Math.floor(effort.metres).toLocaleString('en-GB')} m` : formatTenths(effort.seconds);
};
