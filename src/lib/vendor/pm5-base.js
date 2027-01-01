'use strict';

// Minimal PM5 wrapper (extracted and adapted from ergarcade/pm5-base/js/pm5.js)
// This file is included as a vendor copy to provide PM5 parsing and event dispatching.
//
// Original licence (https://github.com/ergarcade/pm5-base/blob/master/LICENSE):
//
// MIT License
//
// Copyright (c) 2019 ergarcade
//
// Permission is hereby granted, free of charge, to any person obtaining a copy
// of this software and associated documentation files (the "Software"), to deal
// in the Software without restriction, including without limitation the rights
// to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
// copies of the Software, and to permit persons to whom the Software is
// furnished to do so, subject to the following conditions:
//
// The above copyright notice and this permission notice shall be included in all
// copies or substantial portions of the Software.
//
// THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
// IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
// FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
// AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
// LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
// OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
// SOFTWARE.

class EventTargetPoly {
  constructor() {
    this.listeners = {};
  }
  addEventListener(type, callback) {
    if (!(type in this.listeners)) this.listeners[type] = [];
    this.listeners[type].push(callback);
  }
  removeEventListener(type, callback) {
    if (!(type in this.listeners)) return;
    const stack = this.listeners[type];
    for (let i = 0; i < stack.length; i++) {
      if (stack[i] === callback) {
        stack.splice(i, 1);
        return;
      }
    }
  }
  dispatchEvent(event) {
    if (!(event.type in this.listeners)) return true;
    const stack = this.listeners[event.type].slice();
    for (let i = 0; i < stack.length; i++) stack[i].call(this, event);
    return !event.defaultPrevented;
  }
}

const services = {
  discovery: { id: 'ce060000-43e5-11e4-916c-0800200c9a66' },
  information: { id: 'ce060010-43e5-11e4-916c-0800200c9a66' },
  control: { id: 'ce060020-43e5-11e4-916c-0800200c9a66' },
  rowing: { id: 'ce060030-43e5-11e4-916c-0800200c9a66' },
};

const characteristics = {
  controlService: {
    transmit: { id: 'ce060021-43e5-11e4-916c-0800200c9a66', service: services.control },
    receive: { id: 'ce060022-43e5-11e4-916c-0800200c9a66', service: services.control },
  },
  rowingService: {
    generalStatus: { id: 'ce060031-43e5-11e4-916c-0800200c9a66', service: services.rowing },
    additionalStatus: { id: 'ce060032-43e5-11e4-916c-0800200c9a66', service: services.rowing },
    additionalStatus2: { id: 'ce060033-43e5-11e4-916c-0800200c9a66', service: services.rowing },
    multiplexedInformation: { id: 'ce060080-43e5-11e4-916c-0800200c9a66', service: services.rowing },
    strokeData: { id: 'ce060035-43e5-11e4-916c-0800200c9a66', service: services.rowing },
    // Where power lives. The PM5 puts stroke power here and nowhere else the
    // app reads, which is why a Concept2 rower saw 0 W for a whole row (#306).
    additionalStrokeData: { id: 'ce060036-43e5-11e4-916c-0800200c9a66', service: services.rowing },
    // End of Workout Summary (0x0039). The PM5 writes one notification here at
    // the end of each row. Carries Drag Factor Average at byte 15 (uint8,
    // dimensionless), which FIT has no native slot for and intervals.icu
    // shows on the row's summary (issue #999 FR3 follow-up).
    endOfWorkoutSummary: { id: 'ce060039-43e5-11e4-916c-0800200c9a66', service: services.rowing },
    // Force Curve (0x003D). The PM5 sends the per-stroke force curve across
    // several notifications here. Byte 0 encodes total packets (high nibble)
    // and this packet's sequence (low nibble); byte 1 is the sample count;
    // bytes 2..N are uint8 force samples in 0.1 lbf. The adapter reassembles
    // the stream and emits the completed stroke curve (issue #1137 FR1).
    forceCurve: { id: 'ce06003d-43e5-11e4-916c-0800200c9a66', service: services.rowing },
    // #1109 FR1 — force against handle travel, sent by 2026 firmware after 0x003D.
    forceCurveDistance: { id: 'ce060043-43e5-11e4-916c-0800200c9a66', service: services.rowing },
    // #1714 FR1 — the PM5's own split/interval and end-of-workout records.
    // Sent once per split (0x0037 + 0x0038) and once at the end of a workout
    // (0x003A + 0x003C), never on a timer.
    splitData: { id: 'ce060037-43e5-11e4-916c-0800200c9a66', service: services.rowing },
    additionalSplitData: { id: 'ce060038-43e5-11e4-916c-0800200c9a66', service: services.rowing },
    additionalWorkoutSummary: { id: 'ce06003a-43e5-11e4-916c-0800200c9a66', service: services.rowing },
    additionalWorkoutSummary2: { id: 'ce06003c-43e5-11e4-916c-0800200c9a66', service: services.rowing },
  },
  // #1714 FR10 — the PM5's Device Information service (read-only strings).
  informationService: {
    modelNumber: { id: 'ce060011-43e5-11e4-916c-0800200c9a66', service: services.information },
    serialNumber: { id: 'ce060012-43e5-11e4-916c-0800200c9a66', service: services.information },
    hardwareRevision: { id: 'ce060013-43e5-11e4-916c-0800200c9a66', service: services.information },
    firmwareRevision: { id: 'ce060014-43e5-11e4-916c-0800200c9a66', service: services.information },
    manufacturerName: { id: 'ce060015-43e5-11e4-916c-0800200c9a66', service: services.information },
  },
};

// Helper function to decode DataView to numbers used in PM5 parsing
function readUintLE(v, offset, length) {
  let result = 0;
  for (let i = 0; i < length; i++) result |= v[offset + i] << (8 * i);
  return result;
}

class PM5 {
  constructor(cb_connecting, cb_connected, cb_disconnected, cb_message) {
    this.idObjectMap = new Map();
    this.eventTarget = new EventTargetPoly();
    this.cb_connecting = cb_connecting;
    this.cb_connected = cb_connected;
    this.cb_disconnected = cb_disconnected;
    this.cb_message = cb_message;
    this.device = null;
    this.server = null;
  }

  // #1627 FR5 — an optional, already-permitted device skips the picker.
  doConnect(device) {
    return this.connect(device)
      .then(() => {
        if (this.cb_connecting) this.cb_connecting();
        return this.addEventListener('multiplexed-information', this.cb_message || (() => {}));
      })
      .then(() => {
        if (this.cb_connected) this.cb_connected();
      })
      .catch((e) => { console.error('PM5 doConnect error', e); throw e; });
  }

  doDisconnect() {
    try {
      if (this.server && this.server.connected) this.device.gatt.disconnect();
      if (this.cb_disconnected) this.cb_disconnected();
    } catch (err) {
      console.error('PM5 doDisconnect', err);
    }
  }

  addEventListener(type, callback) {
    this.eventTarget.addEventListener(type, callback);
    switch (type) {
      case 'general-status':
        return this._addGeneralStatusListener();
      case 'multiplexed-information':
        return this._addMultiplexedInformationListener();
      case 'additional-status':
        return this._addAdditionalStatus();
      case 'additional-status2':
        return this._addAdditionalStatus2();
      case 'stroke-data':
        return this._addStrokeData();
      case 'additional-stroke-data':
        return this._addAdditionalStrokeData();
      case 'end-of-workout-summary':
        return this._addEndOfWorkoutSummary();
      case 'force-curve':
        return this._addForceCurve();
      case 'force-curve-distance':
        return this._addForceCurveDistance();
      case 'split-data':
        return this._setupCharacteristicValueListener(characteristics.rowingService.splitData, this._cbSplitData);
      case 'additional-split-data':
        return this._setupCharacteristicValueListener(characteristics.rowingService.additionalSplitData, this._cbAdditionalSplitData);
      case 'additional-workout-summary':
        return this._setupCharacteristicValueListener(characteristics.rowingService.additionalWorkoutSummary, this._cbAdditionalWorkoutSummary);
      case 'additional-workout-summary2':
        return this._setupCharacteristicValueListener(characteristics.rowingService.additionalWorkoutSummary2, this._cbAdditionalWorkoutSummary2);
      default:
        return Promise.resolve();
    }
  }

  removeEventListener(type, callback) {
    this.eventTarget.removeEventListener(type, callback);
    if (!this.connected()) return Promise.resolve();
    switch (type) {
      case 'general-status':
        return this._removeGeneralStatusListener();
      case 'multiplexed-information':
        return this._removeMultiplexedInformationListener();
      case 'additional-status':
        return this._removeAdditionalStatus();
      case 'additional-status2':
        return this._removeAdditionalStatus2();
      case 'stroke-data':
        return this._removeStrokeData();
      case 'additional-stroke-data':
        return this._removeAdditionalStrokeData();
      case 'end-of-workout-summary':
        return this._removeEndOfWorkoutSummary();
      case 'force-curve':
        return this._removeForceCurve();
      case 'force-curve-distance':
        return this._removeForceCurveDistance();
      case 'split-data':
        return this._teardownCharacteristicValueListener(characteristics.rowingService.splitData, this._cbSplitData);
      case 'additional-split-data':
        return this._teardownCharacteristicValueListener(characteristics.rowingService.additionalSplitData, this._cbAdditionalSplitData);
      case 'additional-workout-summary':
        return this._teardownCharacteristicValueListener(characteristics.rowingService.additionalWorkoutSummary, this._cbAdditionalWorkoutSummary);
      case 'additional-workout-summary2':
        return this._teardownCharacteristicValueListener(characteristics.rowingService.additionalWorkoutSummary2, this._cbAdditionalWorkoutSummary2);
      default:
        return Promise.resolve();
    }
  }

  connect(knownDevice) {
    if (!navigator.bluetooth) return Promise.reject('Bluetooth not available');
    const chosen = knownDevice
      ? Promise.resolve(knownDevice)
      : navigator.bluetooth.requestDevice({
          filters: [{ services: [services.discovery.id] }],
          optionalServices: [services.information.id, services.control.id, services.rowing.id],
        });
    return chosen
      .then((device) => {
        this.device = device;
        this.device.addEventListener('gattserverdisconnected', () => {
          this.idObjectMap.clear();
          this.eventTarget.dispatchEvent({ type: 'disconnect' });
        });
        return device.gatt.connect();
      })
      .then((server) => {
        this.server = server;
        return Promise.resolve();
      });
  }

  disconnect() {
    if (!this.connected()) return;
    this.device.gatt.disconnect();
  }

  connected() {
    return this.device && this.device.gatt && this.device.gatt.connected;
  }

  _getService(service) {
    const cached = this.idObjectMap.get(service.id);
    if (cached) return Promise.resolve(cached);
    return this.server.getPrimaryService(service.id).then((s) => {
      this.idObjectMap.set(service.id, s);
      return s;
    });
  }

  _getCharacteristic(characteristic) {
    const cached = this.idObjectMap.get(characteristic.id);
    if (cached) return Promise.resolve(cached);
    return this._getService(characteristic.service).then((s) => s.getCharacteristic(characteristic.id));
  }

  _setupCharacteristicValueListener(characteristic, callback) {
    return this._getCharacteristic(characteristic)
      .then((c) => c.startNotifications())
      .then((c) => {
        c.addEventListener('characteristicvaluechanged', (e) => callback(this, e));
        return Promise.resolve();
      });
  }
  _teardownCharacteristicValueListener(characteristic, callback) {
    return this._getCharacteristic(characteristic).then((c) => c.stopNotifications()).then((c) => {
      // No-op; the listener was removed when device disconnected
      return Promise.resolve();
    });
  }

  /* Listeners */
  _addGeneralStatusListener() {
    return this._setupCharacteristicValueListener(characteristics.rowingService.generalStatus, this._cbGeneralStatus);
  }
  _removeGeneralStatusListener() {
    return this._teardownCharacteristicValueListener(characteristics.rowingService.generalStatus, this._cbGeneralStatus);
  }
  _addAdditionalStatus() {
    return this._setupCharacteristicValueListener(characteristics.rowingService.additionalStatus, this._cbAdditionalStatus);
  }
  _removeAdditionalStatus() {
    return this._teardownCharacteristicValueListener(characteristics.rowingService.additionalStatus, this._cbAdditionalStatus);
  }
  _addAdditionalStrokeData() {
    return this._setupCharacteristicValueListener(characteristics.rowingService.additionalStrokeData, this._cbAdditionalStrokeData);
  }
  _removeAdditionalStrokeData() {
    return this._teardownCharacteristicValueListener(characteristics.rowingService.additionalStrokeData, this._cbAdditionalStrokeData);
  }
  _addStrokeData() {
    return this._setupCharacteristicValueListener(characteristics.rowingService.strokeData, this._cbStrokeData);
  }
  _removeStrokeData() {
    return this._teardownCharacteristicValueListener(characteristics.rowingService.strokeData, this._cbStrokeData);
  }
  _addAdditionalStatus2() {
    return this._setupCharacteristicValueListener(characteristics.rowingService.additionalStatus2, this._cbAdditionalStatus2);
  }
  _removeAdditionalStatus2() {
    return this._teardownCharacteristicValueListener(characteristics.rowingService.additionalStatus2, this._cbAdditionalStatus2);
  }
  _addEndOfWorkoutSummary() {
    return this._setupCharacteristicValueListener(characteristics.rowingService.endOfWorkoutSummary, this._cbEndOfWorkoutSummary);
  }
  _removeEndOfWorkoutSummary() {
    return this._teardownCharacteristicValueListener(characteristics.rowingService.endOfWorkoutSummary, this._cbEndOfWorkoutSummary);
  }
  _addForceCurve() {
    return this._setupCharacteristicValueListener(characteristics.rowingService.forceCurve, this._cbForceCurve);
  }
  _removeForceCurve() {
    return this._teardownCharacteristicValueListener(characteristics.rowingService.forceCurve, this._cbForceCurve);
  }
  _addForceCurveDistance() {
    return this._setupCharacteristicValueListener(characteristics.rowingService.forceCurveDistance, this._cbForceCurveDistance);
  }
  _removeForceCurveDistance() {
    return this._teardownCharacteristicValueListener(characteristics.rowingService.forceCurveDistance, this._cbForceCurveDistance);
  }
  _addMultiplexedInformationListener() {
    return this._setupCharacteristicValueListener(characteristics.rowingService.multiplexedInformation, this._cbMultiplexedInformation);
  }
  _removeMultiplexedInformationListener() {
    return this._teardownCharacteristicValueListener(characteristics.rowingService.multiplexedInformation, this._cbMultiplexedInformation);
  }

  /* Parsing callbacks */
  _extractGeneralStatus(e, multiplexed = false) {
    const v = new Uint8Array(e.target.value.buffer);
    const o = multiplexed ? 1 : 0;
    // #1714 FR1 — every byte of the 19-byte frame (Concept2 PM5 Bluetooth
    // Smart Interface Definition, 0x0031):
    //   0-2 elapsed time (0.01 s)   3-5 distance (0.1 m)   6 workout type
    //   7 interval type             8 workout state        9 rowing state
    //   10 stroke state             11-13 total work distance (1 m)
    //   14-16 workout duration (0.01 s if time, else 1 m / 1 cal)
    //   17 workout duration type    18 drag factor
    // Checked against a real PM5 capture (#1124 fixture): byte 18 reads 0
    // before the first stroke and 85-102 while rowing; total work distance
    // steps up by each finished interval.
    const data = {
      elapsedTime: (v[o + 0] + (v[o + 1] << 8) + (v[o + 2] << 16)) * 0.01,
      distance: (v[o + 3] + (v[o + 4] << 8) + (v[o + 5] << 16)) * 0.1,
      workoutType: v[o + 6],
      // Concept2 BT spec: byte 7 interval type (2 = rest), byte 8 workout
      // state (3 = interval rest). On an interval workout elapsed time and
      // distance are per interval and keep counting into the rest (#1124).
      intervalType: v[o + 7],
      workoutState: v[o + 8],
      rowingState: v[o + 9],
      strokeState: v[o + 10],
      totalWorkDistance: v[o + 11] + (v[o + 12] << 8) + (v[o + 13] << 16),
      workoutDuration: v[o + 14] + (v[o + 15] << 8) + (v[o + 16] << 16),
      workoutDurationType: v[o + 17],
      strokeDragFactor: v[o + 18],
    };
    return data;
  }

  _cbGeneralStatus(monitor, e, multiplexed = false) {
    const event = { type: multiplexed ? 'multiplexed-information' : 'general-status', source: monitor, raw: e.target.value, data: monitor._extractGeneralStatus(e, multiplexed) };
    monitor.eventTarget.dispatchEvent(event);
  }

  _extractAdditionalStatus(e, multiplexed = false) {
    const v = new Uint8Array(e.target.value.buffer);
    const o = multiplexed ? 1 : 0;
    const r = {
      elapsedTime: (v[o + 0] + (v[o + 1] << 8) + (v[o + 2] << 16)) * 0.01,
      speed: (v[o + 3] + (v[o + 4] << 8)) * 0.001,
      strokeRate: v[o + 5],
      heartRate: v[o + 6],
      currentPace: (v[o + 7] + (v[o + 8] << 8)) * 0.01,
      averagePace: (v[o + 9] + (v[o + 10] << 8)) * 0.01,
      // #1714 FR1 — bytes 11-16. Real capture: rest distance counts up 1-16 m
      // through a 60 s rest and rest time counts down from 6000 (0.01 s).
      restDistance: v[o + 11] + (v[o + 12] << 8),
      restTime: (v[o + 13] + (v[o + 14] << 8) + (v[o + 15] << 16)) * 0.01,
      ergMachineType: v[o + 16],
    };
    return r;
  }

  _cbAdditionalStatus(monitor, e, multiplexed = false) {
    const event = { type: multiplexed ? 'multiplexed-information' : 'additional-status', source: monitor, raw: e.target.value, data: monitor._extractAdditionalStatus(e, multiplexed) };
    monitor.eventTarget.dispatchEvent(event);
  }

  /**
   * Stroke power, and the fields either side of it.
   *
   * Transcribed from `_extractAdditionalStrokeData` in ergarcade/pm5-base
   * `lib/pm5-ble.js`, the upstream this file was adapted from, so the offsets
   * are the upstream's rather than a reading of the spec. `strokePower` is a
   * little-endian uint16 of watts with no multiplier.
   *
   * The multiplexed frame differs in its last field only, and the app does not
   * read that field; it is parsed anyway so the two shapes cannot silently
   * diverge.
   */
  _extractAdditionalStrokeData(e, multiplexed = false) {
    const v = new Uint8Array(e.target.value.buffer);
    const o = multiplexed ? 1 : 0;
    const r = {
      elapsedTime: (v[o + 0] + (v[o + 1] << 8) + (v[o + 2] << 16)) * 0.01,
      strokePower: v[o + 3] + (v[o + 4] << 8),
      strokeCaloricBurnRate: v[o + 5] + (v[o + 6] << 8),
      strokeCount: v[o + 7] + (v[o + 8] << 8),
      projectedWorkTime: v[o + 9] + (v[o + 10] << 8) + (v[o + 11] << 16),
      projectedWorkDistance: v[o + 12] + (v[o + 13] << 8) + (v[o + 14] << 16),
    };
    if (multiplexed) {
      r.workPerStroke = v[o + 15] + (v[o + 16] << 8);
    } else if (v.length >= 18) {
      // Not in the Concept2 spec's 15-byte frame (a real PM5 sends 15 bytes,
      // #1714); kept for the 18-byte frame ergarcade/pm5-base describes.
      r.projectedWorkOther = v[o + 15] + (v[o + 16] << 8) + (v[o + 17] << 16);
    }
    return r;
  }

  _cbAdditionalStrokeData(monitor, e, multiplexed = false) {
    const event = { type: multiplexed ? 'multiplexed-information' : 'additional-stroke-data', source: monitor, raw: e.target.value, data: monitor._extractAdditionalStrokeData(e, multiplexed) };
    monitor.eventTarget.dispatchEvent(event);
  }

  /**
   * Stroke Data (Concept2 BT Interface rev 1.33, characteristic 0x0035).
   *
   * 20 bytes little-endian:
   *   0-2  elapsed time       (0.01 s)
   *   3-5  distance           (0.1 m)
   *   6    drive length       (0.01 m)
   *   7    drive time         (0.01 s)
   *   8-9  stroke recovery    (0.01 s)
   *   10-11 stroke distance   (0.01 m)
   *   12-13 peak drive force  (0.1 lbs)
   *   14-15 average force     (0.1 lbs)
   *   16-17 work per stroke   (0.1 J)
   *   18-19 stroke count      (uint16)
   *
   * Peak and average drive force are converted from pound-force to Newtons
   * (×4.4482216) so FIT and UI see SI units everywhere (issue #999 FR1).
   */
  _extractStrokeData(e, multiplexed = false) {
    const v = new Uint8Array(e.target.value.buffer);
    const o = multiplexed ? 1 : 0;
    const LBF_TO_N = 4.4482216;
    const peakLbf = (v[o + 12] + (v[o + 13] << 8)) * 0.1;
    const avgLbf = (v[o + 14] + (v[o + 15] << 8)) * 0.1;
    return {
      elapsedTime: (v[o + 0] + (v[o + 1] << 8) + (v[o + 2] << 16)) * 0.01,
      distance: (v[o + 3] + (v[o + 4] << 8) + (v[o + 5] << 16)) * 0.1,
      driveLength: v[o + 6] * 0.01,
      driveTime: v[o + 7] * 0.01,
      strokeRecoveryTime: (v[o + 8] + (v[o + 9] << 8)) * 0.01,
      strokeDistance: (v[o + 10] + (v[o + 11] << 8)) * 0.01,
      peakDriveForce: peakLbf * LBF_TO_N,
      averageDriveForce: avgLbf * LBF_TO_N,
      workPerStroke: (v[o + 16] + (v[o + 17] << 8)) * 0.1,
      strokeCount: v[o + 18] + (v[o + 19] << 8),
    };
  }

  _cbStrokeData(monitor, e, multiplexed = false) {
    const event = { type: multiplexed ? 'multiplexed-information' : 'stroke-data', source: monitor, raw: e.target.value, data: monitor._extractStrokeData(e, multiplexed) };
    monitor.eventTarget.dispatchEvent(event);
  }

  /**
   * Additional Status 2 (Concept2 BT Interface rev 1.33, characteristic 0x0033).
   *
   * 17 bytes little-endian:
   *   0-2   elapsed time         (0.01 s)
   *   3     interval count       (uint8)
   *   4-5   average power        (W)
   *   6-7   total calories       (cal)
   *   8-9   split/interval pace  (0.01 s)
   *   10-11 split/interval power (W)
   *   12-13 split/interval cals  (cal/h)
   *   14-16 last split time      (0.01 s — the spec says 0.1 s; a real
   *                               capture reads 15032 for a 2:30.3 500 m)
   *   17-19 last split distance  (1 m)
   */
  _extractAdditionalStatus2(e, multiplexed = false) {
    const v = new Uint8Array(e.target.value.buffer);
    const o = multiplexed ? 1 : 0;
    return {
      elapsedTime: (v[o + 0] + (v[o + 1] << 8) + (v[o + 2] << 16)) * 0.01,
      intervalCount: v[o + 3],
      averagePower: v[o + 4] + (v[o + 5] << 8),
      totalCalories: v[o + 6] + (v[o + 7] << 8),
      splitIntervalAvgPace: (v[o + 8] + (v[o + 9] << 8)) * 0.01,
      splitIntervalAvgPower: v[o + 10] + (v[o + 11] << 8),
      splitIntervalAvgCalories: v[o + 12] + (v[o + 13] << 8),
      lastSplitTime: (v[o + 14] + (v[o + 15] << 8) + (v[o + 16] << 16)) * 0.01,
      lastSplitDistance: v[o + 17] + (v[o + 18] << 8) + (v[o + 19] << 16),
    };
  }

  _cbAdditionalStatus2(monitor, e, multiplexed = false) {
    const event = { type: multiplexed ? 'multiplexed-information' : 'additional-status2', source: monitor, raw: e.target.value, data: monitor._extractAdditionalStatus2(e, multiplexed) };
    monitor.eventTarget.dispatchEvent(event);
  }

  _cbMultiplexedInformation(monitor, e) {
    const event = { type: 'multiplexed-information', source: monitor, raw: e.target.value, data: null };
    monitor.eventTarget.dispatchEvent(event);
  }

  /**
   * End of Workout Summary (Concept2 BT Interface rev 1.33, characteristic
   * 0x0039). The PM5 writes one notification here when a row ends. Reference:
   * ergarcade/pm5-base `lib/pm5-ble.js` (`_extractEndOfWorkoutSummary`),
   * transcribed from the Concept2 spec v1.25 the upstream cites.
   *
   * 20 bytes little-endian:
   *   0-1   log entry date         (uint16)
   *   2-3   log entry time         (uint16)
   *   4-6   elapsed time           (0.01 s, uint24)
   *   7-9   distance               (0.1 m,  uint24)
   *   10    average stroke rate    (uint8)
   *   11    ending heart rate      (uint8)
   *   12    average heart rate     (uint8)
   *   13    min heart rate         (uint8)
   *   14    max heart rate         (uint8)
   *   15    drag factor average    (uint8, dimensionless)   ← what we need
   *   16    recovery heart rate    (uint8)
   *   17    workout type           (uint8)
   *   18-19 average pace           (0.1 s per 500 m, uint16)
   *
   * Every byte is returned (#1714 FR1). Drag factor comes out as a raw
   * uint8 — a typical PM5 reports values between about 90 and 220, and both
   * FIT and intervals.icu treat it as unitless. Elapsed time and distance are
   * the workout's WORK totals (a real 2x500 m + 230 m capture reads 351.70 s
   * and 1230.0 m). The PM5 sends this frame again about a minute after the
   * row with the recovery heart rate filled in.
   */
  _extractEndOfWorkoutSummary(e, multiplexed = false) {
    const v = new Uint8Array(e.target.value.buffer);
    const o = multiplexed ? 1 : 0;
    return {
      elapsedTime: (v[o + 4] + (v[o + 5] << 8) + (v[o + 6] << 16)) * 0.01,
      distance: (v[o + 7] + (v[o + 8] << 8) + (v[o + 9] << 16)) * 0.1,
      avgStrokeRate: v[o + 10],
      endingHeartRate: v[o + 11],
      averageHeartRate: v[o + 12],
      minHeartRate: v[o + 13],
      maxHeartRate: v[o + 14],
      dragFactor: v[o + 15],
      recoveryHeartRate: v[o + 16],
      workoutType: v[o + 17],
      logEntryDate: v[o + 0] + (v[o + 1] << 8),
      logEntryTime: v[o + 2] + (v[o + 3] << 8),
      summaryAveragePace: (v[o + 18] + (v[o + 19] << 8)) * 0.1,
    };
  }

  /**
   * Split/Interval Data (0x0037, #1714 FR1). Sent once when a split or
   * interval ends, about the one that ended. 18 bytes little-endian:
   *   0-2   elapsed time            (0.01 s)
   *   3-5   distance                (0.1 m)
   *   6-8   split/interval time     (0.1 s)
   *   9-11  split/interval distance (1 m)
   *   12-13 interval rest time      (1 s)
   *   14-15 interval rest distance  (1 m)
   *   16    split/interval type
   *   17    split/interval number   (counts from 1)
   */
  _extractSplitData(e) {
    const v = new Uint8Array(e.target.value.buffer);
    return {
      elapsedTime: (v[0] + (v[1] << 8) + (v[2] << 16)) * 0.01,
      distance: (v[3] + (v[4] << 8) + (v[5] << 16)) * 0.1,
      splitTime: (v[6] + (v[7] << 8) + (v[8] << 16)) * 0.1,
      splitDistance: v[9] + (v[10] << 8) + (v[11] << 16),
      splitRestTime: v[12] + (v[13] << 8),
      splitRestDistance: v[14] + (v[15] << 8),
      splitType: v[16],
      splitNumber: v[17],
    };
  }

  _cbSplitData(monitor, e) {
    monitor.eventTarget.dispatchEvent({ type: 'split-data', source: monitor, raw: e.target.value, data: monitor._extractSplitData(e) });
  }

  /**
   * Additional Split/Interval Data (0x0038, #1714 FR1). Sent with 0x0037.
   * 19 bytes little-endian:
   *   0-2   elapsed time             (0.01 s)
   *   3     split avg stroke rate    (spm)
   *   4     split work heart rate    (bpm)
   *   5     split rest heart rate    (bpm)
   *   6-7   split avg pace           (0.1 s / 500 m)
   *   8-9   split total calories     (cal)
   *   10-11 split avg calories       (cal/h)
   *   12-13 split speed              (0.001 m/s)
   *   14-15 split power              (W)
   *   16    split avg drag factor
   *   17    split/interval number
   *   18    erg machine type
   */
  _extractAdditionalSplitData(e) {
    const v = new Uint8Array(e.target.value.buffer);
    return {
      elapsedTime: (v[0] + (v[1] << 8) + (v[2] << 16)) * 0.01,
      splitAvgStrokeRate: v[3],
      splitWorkHeartRate: v[4],
      splitRestHeartRate: v[5],
      splitAvgPace: (v[6] + (v[7] << 8)) * 0.1,
      splitTotalCalories: v[8] + (v[9] << 8),
      splitAvgCaloriesPerHour: v[10] + (v[11] << 8),
      splitSpeed: (v[12] + (v[13] << 8)) * 0.001,
      splitPower: v[14] + (v[15] << 8),
      splitDragFactor: v[16],
      splitNumber: v[17],
      ergMachineType: v[18],
    };
  }

  _cbAdditionalSplitData(monitor, e) {
    monitor.eventTarget.dispatchEvent({ type: 'additional-split-data', source: monitor, raw: e.target.value, data: monitor._extractAdditionalSplitData(e) });
  }

  /**
   * Additional End of Workout Summary (0x003A, #1714 FR1). 19 bytes:
   *   0-1   log entry date   2-3 log entry time
   *   4     split/interval type
   *   5-6   split/interval size (m or s)
   *   7     split/interval count
   *   8-9   total calories   (cal)
   *   10-11 watts            (W, workout average)
   *   12-14 total rest distance (1 m)
   *   15-16 interval rest time  (1 s)
   *   17-18 average calories (cal/h)
   */
  _extractAdditionalWorkoutSummary(e) {
    const v = new Uint8Array(e.target.value.buffer);
    return {
      logEntryDate: v[0] + (v[1] << 8),
      logEntryTime: v[2] + (v[3] << 8),
      summarySplitType: v[4],
      summarySplitSize: v[5] + (v[6] << 8),
      summarySplitCount: v[7],
      summaryTotalCalories: v[8] + (v[9] << 8),
      summaryWatts: v[10] + (v[11] << 8),
      summaryTotalRestDistance: v[12] + (v[13] << 8) + (v[14] << 16),
      summaryIntervalRestTime: v[15] + (v[16] << 8),
      summaryAverageCaloriesPerHour: v[17] + (v[18] << 8),
    };
  }

  _cbAdditionalWorkoutSummary(monitor, e) {
    monitor.eventTarget.dispatchEvent({ type: 'additional-workout-summary', source: monitor, raw: e.target.value, data: monitor._extractAdditionalWorkoutSummary(e) });
  }

  /**
   * Additional End of Workout Summary 2 (0x003C, #1714 FR1). 10 bytes:
   *   0-1 log entry date   2-3 log entry time   4-5 average pace (0.1 s)
   *   6 game id / workout verified   7-8 game score   9 erg machine type
   */
  _extractAdditionalWorkoutSummary2(e) {
    const v = new Uint8Array(e.target.value.buffer);
    return {
      logEntryDate: v[0] + (v[1] << 8),
      logEntryTime: v[2] + (v[3] << 8),
      summaryAveragePace: (v[4] + (v[5] << 8)) * 0.1,
      gameId: v[6],
      gameScore: v[7] + (v[8] << 8),
      ergMachineType: v[9],
    };
  }

  _cbAdditionalWorkoutSummary2(monitor, e) {
    monitor.eventTarget.dispatchEvent({ type: 'additional-workout-summary2', source: monitor, raw: e.target.value, data: monitor._extractAdditionalWorkoutSummary2(e) });
  }

  _cbEndOfWorkoutSummary(monitor, e, multiplexed = false) {
    const event = { type: multiplexed ? 'multiplexed-information' : 'end-of-workout-summary', source: monitor, raw: e.target.value, data: monitor._extractEndOfWorkoutSummary(e, multiplexed) };
    monitor.eventTarget.dispatchEvent(event);
  }

  /**
   * One force-curve notification (0x003D, or 0x0043 for the distance
   * channel). Byte 0 carries the packet count (high nibble) and the 16-bit
   * points in this packet (low nibble); byte 1 is the sequence number; then
   * uint16 points, LSB first, in pounds-force. Reassembly and units are the
   * adapter's `ForceCurveAssembler` (#1137 FR1, #1109 FR1); the wrapper only
   * exposes the raw bytes.
   */
  _extractForceCurve(e) {
    return { forceCurvePacket: new Uint8Array(e.target.value.buffer) };
  }

  _cbForceCurve(monitor, e) {
    const event = { type: 'force-curve', source: monitor, raw: e.target.value, data: monitor._extractForceCurve(e) };
    monitor.eventTarget.dispatchEvent(event);
  }

  _cbForceCurveDistance(monitor, e) {
    const v = e.target.value;
    const data = { forceCurveDistancePacket: new Uint8Array(v.buffer, v.byteOffset, v.byteLength) };
    monitor.eventTarget.dispatchEvent({ type: 'force-curve-distance', source: monitor, raw: v, data });
  }

  /**
   * #1714 FR10 — read the PM5's Device Information service. Every string is
   * optional: a characteristic the monitor lacks, or a read that fails,
   * leaves its key out. Never rejects.
   */
  readDeviceInformation() {
    const info = characteristics.informationService;
    const decoder = new TextDecoder();
    const read = (key, characteristic) =>
      this._getCharacteristic(characteristic)
        .then((c) => c.readValue())
        .then((value) => [key, decoder.decode(value).replace(/\0+$/, '').trim()])
        .catch(() => [key, '']);
    return Promise.all([
      read('modelNumber', info.modelNumber),
      read('serialNumber', info.serialNumber),
      read('hardwareRevision', info.hardwareRevision),
      read('firmwareRevision', info.firmwareRevision),
      read('manufacturerName', info.manufacturerName),
    ]).then((pairs) => Object.fromEntries(pairs.filter(([, value]) => value !== '')));
  }

  // Expose a helper to write to the control transmit characteristic
  writeTransmit(value) {
    return this._getCharacteristic(characteristics.controlService.transmit).then((c) => c.writeValue(value));
  }
}

export default PM5;
