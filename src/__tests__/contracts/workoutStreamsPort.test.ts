/**
 * The IndexedDB `WorkoutStreamsPort` adapter against the shared contract
 * (#1131 FR2). Each test gets a unique database name so the suite has no
 * cross-test state.
 */
import 'fake-indexeddb/auto';
import { createIndexedDbWorkoutStreamsStore } from '../../lib/adapters/indexedDbWorkoutStreamsStore';
import { describeWorkoutStreamsPortContract } from './WorkoutStreamsPort.contract';

let counter = 0;

describeWorkoutStreamsPortContract('IndexedDB adapter (fake-indexeddb)', () => {
  counter += 1;
  return createIndexedDbWorkoutStreamsStore({
    databaseName: `virtualrow:workout-streams:test:${counter}`,
  });
});
