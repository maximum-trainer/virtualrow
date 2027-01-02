/**
 * What each roll of the dice decides: the salt that keeps one question's
 * answers apart from another's at the same place. A salt changed or reused
 * lays every course out anew.
 */
export const ROLL = {
  cafe: 20, homeRing: 21, terraceDepth: 22, terraceWidth: 23, terraceSlide: 24, terraceGround: 25, gatePath: 26, terraceRaised: 27,
  parasol: 28, parasolYaw: 29, parasolColour: 30,
  driveCar: 31, driveCarTurned: 32, driveCarColour: 33,
  shrubPick: 34, shrubTurned: 35, terraceSteps: 36,
  driveGround: 41, driveSlide: 42,
  carPark: 51,
  trailLeft: 61, trailRight: 67,
  bayTaken: 71, bayNoseIn: 72, bayAskew: 73, bayColour: 74,
  footingWidth: 111, plantStyle: 112, plantSize: 113, plantLength: 114, plantSlide: 115, plantCount: 116, plantKind: 117, plantGap: 118,
  plantTurned: 119, column: 120, columnCorner: 121, columnSize: 122,
  propPick: 81, fingerpost: 82, fingerpostYaw: 83, walkPhase: 84, bench: 85, bin: 86, limitSign: 87, limitSignFacing: 88,
} as const;
