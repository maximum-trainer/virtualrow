/**
 * #1141 FR1 — what the scene reports about where the boats land on screen:
 * the player boat's screen box and the HUD's clear area (#733), the race
 * ghost's off-screen marker (#728 FR2) and the per-slot ghost labels
 * (#1191 FR6). The host draws the marker and the labels; the boxes are
 * telemetry for the specs.
 *
 * Split out of `rideScene.ts`; driven once a frame after the camera is set.
 */

import type { Mat4 } from '../math/mat4';
import { clearRect, projectedBounds, type ViewportInsets } from '../math/projectionWithInsets';
import { ghostLabel, ghostMarker, type GhostLabel, type GhostMarker } from '../plan/ghostStyle';
import { ghostLabelColorForSlot } from '../plan/ghostStylePerSlot';
import { gapMeters } from '../../scene/ghost';
import { layoutChips, remoteRowerLabel, type RemoteRowerLabel } from '../plan/remoteRowerLabel';
import type { RemoteLabelSource } from './scullPosing';
import type { PlacementState } from './characterPlacement';
import type { RideFrame } from './rideFrame';
import type { RideSceneOpts } from './rideSceneTypes';
import type { GhostStep } from './scullPosing';
import type { TelemetryHandles } from './telemetry';

/**
 * #733 VP-15 — points on the player boat, in scull space (bow +Z, metres):
 * bow and stern, both blade tips at the catch and the finish, and the
 * rower's head. `__ROWER3D_BOAT.screenBounds` is the box around them.
 */
export const BOAT_FOOTPRINT: readonly (readonly [number, number, number])[] = [
  [0, 0, 4.1],
  [0, 0, -4.1],
  [2.9, 0, 1.4],
  [-2.9, 0, 1.4],
  [2.9, 0, -1.4],
  [-2.9, 0, -1.4],
  [0, 1.15, 0],
];

export interface GhostOverlaysDeps {
  telemetry: TelemetryHandles;
  opts: Pick<RideSceneOpts, 'onGhostMarker' | 'onGhostLabels' | 'onRemoteLabels'>;
  boatPlacement: PlacementState;
  ghostPlacement: PlacementState;
  extraGhostPlacements: readonly PlacementState[];
  /** #438 FR5 — the remote boats drawn this frame. */
  remoteLabels?: () => readonly RemoteLabelSource[];
}

export const createGhostOverlays = (deps: GhostOverlaysDeps) => {
  const { telemetry, opts, boatPlacement, ghostPlacement, extraGhostPlacements } = deps;
  let ghostMarkerKey = '';
  let ghostLabelsKey = '';
  let remoteLabelsKey = '';
  const ghostLabelsScratch: GhostLabel[] = [];

  const update = (
    rideFrame: RideFrame | null,
    ghostInfo: GhostStep['ghostInfo'],
    ghostSuppressed: boolean,
    extraGhostsActive: number,
    viewProj: Mat4,
    width: number,
    height: number,
    viewportInsets: ViewportInsets,
  ): void => {
    // #733 VP-15 FR3 telemetry: where the player boat lands on screen, and
    // the area the HUD leaves clear, so a spec can check one is inside the
    // other in every camera view.
    {
      const c = Math.cos(boatPlacement.heading);
      const sn = Math.sin(boatPlacement.heading);
      const bx = boatPlacement.world[0]!;
      const by = boatPlacement.world[1]!;
      const bz = boatPlacement.world[2]!;
      const pts = BOAT_FOOTPRINT.map(
        ([x, y, z]) => [bx + c * x + sn * z, by + y, bz - sn * x + c * z] as [number, number, number],
      );
      telemetry.boat.screenBounds = projectedBounds(viewProj, pts, width, height);
      telemetry.boat.clearRect = clearRect(width, height, viewportInsets);
    }
    // #728 FR2 — the ghost's marker past 30 m, for the host to draw.
    // #748 D7-a — on reverse traversal the ghost is hidden, so the marker
    // goes away with it.
    {
      const marker: GhostMarker | null = ghostInfo && !ghostSuppressed
        ? ghostMarker({
            ghostWorld: [ghostPlacement.world[0]!, ghostPlacement.world[1]!, ghostPlacement.world[2]!],
            gapMeters: gapMeters(boatPlacement.distanceMeters, ghostInfo.metres),
            viewProj: viewProj,
            width,
            height,
          })
        : null;
      telemetry.ghostMeters.marker = marker;
      // FR2 spec seam: the ghost's box on screen, as for the player boat.
      if (ghostInfo) {
        const c = Math.cos(ghostPlacement.heading);
        const sn = Math.sin(ghostPlacement.heading);
        const [gx, gy, gz] = [ghostPlacement.world[0]!, ghostPlacement.world[1]!, ghostPlacement.world[2]!];
        const pts = BOAT_FOOTPRINT.map(
          ([x, y, z]) => [gx + c * x + sn * z, gy + y, gz - sn * x + c * z] as [number, number, number],
        );
        telemetry.ghostMeters.screenBounds = projectedBounds(viewProj, pts, width, height);
      } else {
        telemetry.ghostMeters.screenBounds = null;
      }
      const key = marker ? `${Math.round(marker.x)},${Math.round(marker.y)},${marker.meters},${marker.ahead}` : '';
      if (key !== ghostMarkerKey) {
        ghostMarkerKey = key;
        opts.onGhostMarker?.(marker);
      }
    }
    // #1191 FR6 — per-slot labels. Each visible ghost within 150 m gets
    // a chip over its hull in its slot hue. Projected through the same
    // view-proj matrix as the marker above so the two paths agree.
    if (opts.onGhostLabels) {
      ghostLabelsScratch.length = 0;
      const labels = rideFrame?.ghostLabels;
      const slot0Text = labels?.[0];
      if (ghostInfo && !ghostSuppressed && slot0Text) {
        const gap = gapMeters(boatPlacement.distanceMeters, ghostInfo.metres);
        const lbl = ghostLabel({
          slot: 0,
          text: slot0Text,
          color: ghostLabelColorForSlot(0),
          ghostWorld: [ghostPlacement.world[0]!, ghostPlacement.world[1]!, ghostPlacement.world[2]!],
          gapMeters: gap,
          viewProj: viewProj,
          width,
          height,
        });
        if (lbl) ghostLabelsScratch.push(lbl);
      }
      if (!ghostSuppressed) {
        for (let i = 0; i < extraGhostsActive; i += 1) {
          const text = labels?.[i + 1];
          if (!text) continue;
          const place = extraGhostPlacements[i]!;
          const slotMetres = telemetry.extraGhostMeters[i]?.value ?? 0;
          const gap = gapMeters(boatPlacement.distanceMeters, slotMetres);
          const lbl = ghostLabel({
            slot: i + 1,
            text,
            color: ghostLabelColorForSlot(i + 1),
            ghostWorld: [place.world[0]!, place.world[1]!, place.world[2]!],
            gapMeters: gap,
            viewProj: viewProj,
            width,
            height,
          });
          if (lbl) ghostLabelsScratch.push(lbl);
        }
      }
      // Cheap key: slot + rounded x/y + text. The host renders a chip
      // per label, so a two-pixel drift still skips the DOM rewrite.
      const lKey = ghostLabelsScratch
        .map((l) => `${l.slot}:${Math.round(l.x)},${Math.round(l.y)}:${l.text}`)
        .join('|');
      if (lKey !== ghostLabelsKey) {
        ghostLabelsKey = lKey;
        opts.onGhostLabels(ghostLabelsScratch.slice());
      }
    }
    // #438 FR5 (maintainer 12-13: chips like the ghost labels) — a name chip over
    // each remote boat within ~200 m, fading with distance and stale-ness.
    if (opts.onRemoteLabels && deps.remoteLabels) {
      const out: RemoteRowerLabel[] = [];
      for (const src of deps.remoteLabels()) {
        const lbl = remoteRowerLabel({
          playerId: src.playerId,
          displayName: src.displayName,
          world: [src.world[0]!, src.world[1]!, src.world[2]!],
          // #1419 (RR-21) FR3 — by route position, in my direction of travel.
          aheadMeters: (src.distanceM - boatPlacement.progress * telemetry.route.totalDistance) * boatPlacement.direction,
          alpha: src.alpha,
          ...(src.colour ? { colour: src.colour } : {}),
          // #1425 (RR-27) FR4 — "Row with" shows this rower's chip at any distance.
          pinned: rideFrame?.pinnedPlayerId === src.playerId,
          viewProj,
          width,
          height,
        });
        if (lbl) out.push(lbl);
      }
      // #1419 FR4 — the nearest six, none overlapping.
      const chips = layoutChips(out);
      const rKey = chips.map((l) => `${l.id}:${Math.round(l.x)},${Math.round(l.y)}:${Math.round(l.opacity * 20)}:${l.text}:${l.colour ?? ''}:${l.pinned ? 1 : 0}`).join('|');
      if (rKey !== remoteLabelsKey) {
        remoteLabelsKey = rKey;
        opts.onRemoteLabels(chips);
      }
    }
  };

  return { update };
};
