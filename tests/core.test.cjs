const {test} = require('node:test');
const assert = require('node:assert/strict');
const C = require('../extension/core.js');
const config = () => ({...structuredClone(C.DEFAULTS), eligible: true, profile: {...C.DEFAULTS.profile, firstName: 'Test', lastName: 'User', email: 'test@example.org'}});
test('storage readback ignores nested object key order but detects content changes', () => {
  const before = {profile: {firstName: 'Test', email: 'test@example.org'}, weekdays: [1, 2, 3], extraFields: {b: '2', a: '1'}};
  const after = {extraFields: {a: '1', b: '2'}, weekdays: [1, 2, 3], profile: {email: 'test@example.org', firstName: 'Test'}};
  assert.notEqual(JSON.stringify(before), JSON.stringify(after));
  assert.equal(C.sameJSON(before, after), true);
  assert.equal(C.sameJSON(before, {...after, weekdays: [3, 2, 1]}), false);
  assert.equal(C.sameJSON(before, {...after, profile: {...after.profile, firstName: 'Other'}}), false);
  assert.equal(C.sameJSON(before, {...after, extra: 'unexpected'}), false);
  assert.equal(C.sameJSON(before, undefined), false);
  assert.equal(C.sameJSON({value: null}, {value: ''}), false);
});
test('German dates reject invalid and ambiguous values', () => {
  assert.equal(C.parseDate('Montag, 02.11.2026'), '2026-11-02');
  assert.equal(C.parseDate('31.02.2026'), null);
  assert.equal(C.parseDate('02.11.2026 03.11.2026'), null);
  assert.equal(C.parseDate('2026-11-02'), '2026-11-02');
  assert.equal(C.parseTime('8:05 - 8:25 Uhr'), '08:05');
});
test('earliest is by date then time, not DOM order', () => {
  const slots = [{date: '2026-11-04', time: '08:00'}, {date: '2026-11-02', time: '10:00'}, {date: '2026-11-02', time: '08:00'}];
  assert.deepEqual(C.choose(slots, config(), '2026-10-30'), slots[2]);
});
test('date bounds, weekday, exclusions and time bounds apply together', () => {
  const {dateRanges, ...legacyConfig} = config();
  const cfg = {...legacyConfig, from: '2026-11-02', until: '2026-11-04', after: '09:00', before: '12:00', excludedDates: ['2026-11-03']};
  assert.deepEqual(C.dateRanges(cfg), [{from: cfg.from, until: cfg.until}]);
  assert.deepEqual(C.validate(cfg), []);
  const slots = [{date: '2026-10-30', time: '10:00'}, {date: '2026-11-02', time: '08:00'}, {date: '2026-11-03', time: '10:00'}, {date: '2026-11-04', time: '10:00'}, {date: '2026-11-07', time: '10:00'}];
  assert.deepEqual(C.choose(slots, cfg, '2026-10-30'), slots[3]);
  assert.equal(C.choose([{date: '2026-11-01', time: '10:00'}], config(), '2026-10-30'), null);
});
test('disjoint ranges include both endpoints and skip the gap in unordered availability', () => {
  const cfg = {...config(), dateRanges: [
    {from: '2027-02-18', until: '2027-02-24'},
    {from: '2026-12-28', until: '2026-12-29'}
  ]};
  const slots = ['2027-02-24', '2027-01-05', '2027-02-18', '2026-12-29', '2026-12-28', '2026-12-25']
    .map(date => ({date, time: '10:00'}));
  const today = '2026-12-07';
  assert.deepEqual(C.validate(cfg), []);
  assert.equal(C.choose(slots, cfg, today), slots[4]);
  for (const index of [0, 2, 3, 4]) assert.equal(C.choose([slots[index]], cfg, today), slots[index]);
  assert.equal(C.choose([slots[1], slots[5]], cfg, today), null);
  assert.equal(C.choose(slots.slice(0, 3), cfg, today), slots[2]);
  assert.equal(C.choose(slots, {...cfg, excludedDates: ['2026-12-28', '2026-12-29'], weekdays: [3]}, today), slots[0]);
  assert.equal(C.choose(slots, {...cfg, after: '11:00'}, today), null);
  assert.equal(C.choose(slots, {...cfg, dateRanges: [{from: slots[3].date, until: slots[3].date}]}, today), slots[3]);
});
test('incomplete or reversed ranges cannot be saved or broaden date selection', () => {
  const first = {from: '2026-12-28', until: '2026-12-29'};
  const cfg = config();
  const slot = {date: first.from, time: '10:00'};
  for (const dateRanges of [
    null, [{from: first.until, until: first.from}], [first, {from: '', until: ''}],
    [first, {from: '2027-02-18', until: ''}], [null], [{from: '2027-02-29', until: '2027-03-01'}]
  ]) {
    const invalid = {...cfg, dateRanges};
    assert.ok(C.validate(invalid).length);
    assert.equal(C.choose([slot], invalid, '2026-12-07'), null);
  }
  const {dateRanges, ...legacy} = cfg;
  const openEnded = {...legacy, until: first.until};
  assert.deepEqual(C.validate(openEnded), []);
  assert.equal(C.choose([slot], openEnded, '2026-12-07'), slot);
  assert.equal(C.choose([{date: '2027-02-18', time: '10:00'}], openEnded, '2026-12-07'), null);
});
test('Berlin calendar date is independent of the host timezone and DST', () => {
  assert.equal(C.berlinToday(new Date('2026-06-01T22:30:00Z')), '2026-06-02');
  assert.equal(C.berlinToday(new Date('2026-10-30T23:30:00Z')), '2026-10-31');
});
test('field matching does not confuse surname, first name, username and email', () => {
  assert.equal(C.fieldKey({name: 'vorname', label: 'Name'}), 'firstName');
  assert.equal(C.fieldKey({name: 'username'}), null);
  assert.equal(C.fieldKey({label: 'E-Mail-Adresse (Wiederholung)'}), 'email');
  assert.equal(C.fieldKey({label: 'Nachname *'}), 'lastName');
  assert.equal(C.fieldKey({label: 'Geburtsdatum'}), 'birthDate');
});
test('incomplete identity, aggressive interval and malformed exclusions cannot start', () => {
  assert.equal(C.validate(config()).length, 0);
  assert.ok(C.validate({...config(), interval: 2}).length);
  assert.ok(C.validate({...config(), weekdays: []}).length);
  assert.ok(C.validate({...config(), eligible: false}).length);
  assert.ok(C.validate({...config(), excludedDates: ['not-a-date']}).length);
  assert.ok(C.validate({...config(), extraFields: {secret: true}}).length);
  assert.ok(C.validate(C.DEFAULTS).length);
});
