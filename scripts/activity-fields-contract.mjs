// ============================================================================
// #1761 / #1762 — the live contract for writing computed estimates (VO2max,
// FTP) onto an intervals.icu activity, as intervalsIcuActivityFieldsService
// does it:
//   - GET athlete custom-item; POST the ACTIVITY_FIELD definition when the
//     field is missing (kept afterwards, as a rower's account keeps it),
//   - PUT /activity/{id} with { code: value },
//   - GET the activity and check the value came back.
//
// The definition below is the one the app builds for VO2max
// (activityFieldDefinition in src/lib/domain/activityEstimates.ts); a unit
// test keeps the two equal. `runActivityFieldsContract` takes injected
// requests so it is unit-tested against a fake intervals.icu.
// ============================================================================

export const CONTRACT_FIELD_CODE = 'VirtualRowVO2max';
export const CONTRACT_VALUE = 52.3;

export const CONTRACT_FIELD_DEFINITION = {
  type: 'ACTIVITY_FIELD',
  visibility: 'PRIVATE',
  name: 'VO2max (est.)',
  description: 'VO2max estimated by VirtualRow from rows of 2 km or more (ml/kg/min).',
  content: {
    code: CONTRACT_FIELD_CODE,
    name: 'VO2max (est.)',
    type: 'numeric',
    inline: true,
    units: 'ml/kg/min',
    suffix: 'ml/kg/min',
    number_format: '.1f',
  },
};

const hasField = (items, code) =>
  Array.isArray(items) && items.some((i) => i?.type === 'ACTIVITY_FIELD' && i?.content?.code === code);

/**
 * athlete(method, path, body) calls /api/v1/athlete/{id}{path};
 * activity(method, id, body) calls /api/v1/activity/{id}.
 * Returns a list of problems; empty means intervals.icu kept the value.
 */
export async function runActivityFieldsContract({ athlete, activity, activityId, log = () => {} }) {
  const items = await athlete('GET', '/custom-item');
  if (hasField(items, CONTRACT_FIELD_CODE)) {
    log(`activity field ${CONTRACT_FIELD_CODE} already defined`);
  } else {
    await athlete('POST', '/custom-item', CONTRACT_FIELD_DEFINITION);
    log(`activity field ${CONTRACT_FIELD_CODE} defined`);
  }
  await activity('PUT', activityId, { [CONTRACT_FIELD_CODE]: CONTRACT_VALUE });
  const stored = await activity('GET', activityId);
  const got = stored?.[CONTRACT_FIELD_CODE];
  return got === CONTRACT_VALUE ? [] : [`${CONTRACT_FIELD_CODE} read back as ${JSON.stringify(got)}, expected ${CONTRACT_VALUE}`];
}
