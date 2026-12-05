// Unit tests for the Hackathons backend logic with an in-memory Firestore. Run: node tools/test-hk-logic.cjs
const assert = require('assert');
const L = require('../server-functions/hk-logic');
const { renderEmail, KINDS } = require('../server-functions/hk-templates');

function fakeDb(seed) {
  const data = JSON.parse(JSON.stringify(seed)); let n = 0;
  const col = c => (data[c] = data[c] || {});
  const q = (c, f = []) => ({
    where: (k, op, v) => q(c, [...f, [k, v]]),
    count: () => ({ get: async () => ({ data: () => ({ count: Object.values(col(c)).filter(r => f.every(([k, v]) => r[k] === v)).length }) }) })
  });
  return {
    _data: data,
    collection: c => ({
      doc: id => ({
        get: async () => ({ exists: !!col(c)[id], id, data: () => ({ ...col(c)[id] }) }),
        set: async v => { col(c)[id] = { ...v }; }, update: async v => { assert(col(c)[id], 'update of missing doc ' + c + '/' + id); Object.assign(col(c)[id], v); }
      }),
      add: async v => { const id = 'a' + (++n); col(c)[id] = { ...v }; return { id }; },
      where: (k, op, v) => q(c, [[k, v]]), count: q(c).count
    })
  };
}
const NOW = 1_800_000_000_000;
const hk = { title: 'CodeSprint', hostUid: 'host', hostName: 'Coding Club', brandName: 'Coding Club', startMs: NOW + 864e5, endMs: NOW + 2 * 864e5, mode: 'offline', city: 'Prayagraj', college: 'MNNIT',
  organiser: { name: 'Riya Sharma', designation: 'Secretary', email: 'riya@club.in', phone: '9999999999' }, rounds: [{ name: 'Idea round' }, { name: 'Final' }] };
const reg = { hackathonId: 'h1', uid: 'p1', hostUid: 'host', name: 'Ayush', email: 'ayush@example.com', teamMode: 'team', teamName: 'Null Pointers', status: 'registered', stage: 0 };
const seed = () => ({ hkHackathons: { h1: hk }, hkRegistrations: { h1_p1: reg }, users: { host: { role: 'student' }, admin: { role: 'platformAdmin', isActive: true }, s1: { isActive: true }, s2: { isActive: true }, s3: { isActive: false } },
  groups: { g1: { status: 'approved' }, g2: { status: 'pending' } }, issues: { i1: { status: 'Resolved' }, i2: { status: 'Open' }, i3: { status: 'Resolved' } },
  hkTests: { h1: { hostUid: 'host', title: 'Screening', durationMin: 30, startMs: NOW - 1000, endMs: NOW + 864e5 } },
  hkTestKeys: { h1: { questions: [{ id: 'q1', text: '2+2?', options: ['3', '4'], marks: 2 }, { id: 'q2', text: 'Sky?', options: ['Blue', 'Red'], marks: 1 }], answers: { q1: 1, q2: 0 } } } });

(async () => {
  const sent = []; const send = async m => sent.push(m);
  let db = fakeDb(seed());
  const rej = async (p, code) => { try { await p; assert.fail('should reject ' + code); } catch (e) { assert.strictEqual(e.code, code, `${e.code}: ${e.message}`); } };

  // templates
  for (const k of Object.keys(KINDS)) { const m = renderEmail(k, { hackathon: hk, hackathonId: 'h1', reg, round: 'Final', note: k === 'custom' ? 'Hello <b>x</b>' : '', scheduleText: '20 Nov 10:00 AM IST', meetLink: 'https://meet.google.com/abc-defg-hij' }); assert(m.subject && m.html.includes('Riya Sharma') && m.text.includes('Riya Sharma'), k); }
  const xssMail = renderEmail('custom', { hackathon: hk, reg, note: '<script>alert(1)</script>', scheduleText: '<img src=x onerror=alert(1)>', customSubject: 'Custom Subj <b>test</b>' });
  assert(!xssMail.html.includes('<script>') && !xssMail.html.includes('<img src=x'), 'note & schedule must be escaped');
  assert.strictEqual(xssMail.subject, 'Custom Subj <b>test</b>');
  console.log('templates ok');

  // notify: auth + permissions
  await rej(L.notifyTeamCore({ db, send, auth: null, data: {} }), 'unauthenticated');
  await rej(L.notifyTeamCore({ db, send, auth: { uid: 'stranger' }, data: { registrationId: 'h1_p1', kind: 'shortlisted' } }), 'permission-denied');
  await rej(L.notifyTeamCore({ db, send, auth: { uid: 'host' }, data: { registrationId: 'h1_p1', kind: 'bogus' } }), 'invalid-argument');
  await rej(L.notifyTeamCore({ db, send, auth: { uid: 'host' }, data: { registrationId: 'h1_p1', kind: 'custom', note: '' } }), 'invalid-argument');
  assert.strictEqual(sent.length, 0);
  // notify: success, From is handled by transport; logs + in-app notification written
  const r = await L.notifyTeamCore({ db, send, now: NOW, auth: { uid: 'host' }, data: { registrationId: 'h1_p1', kind: 'shortlisted', note: 'See you at the final!', roundName: 'Final', scheduleText: '21 Nov, 4:00 PM IST', meetLink: 'https://meet.google.com/xyz-1234-abc' } });
  assert.strictEqual(r.ok, true); assert.strictEqual(sent.length, 1); assert.strictEqual(sent[0].to, 'ayush@example.com'); assert.strictEqual(sent[0].replyTo, 'riya@club.in');
  assert(sent[0].html.includes('See you at the final!') && sent[0].html.includes('Riya Sharma') && sent[0].html.includes('Final') && sent[0].html.includes('21 Nov, 4:00 PM IST'));
  assert.strictEqual(db._data.hkRegistrations.h1_p1.mailSent.shortlisted, true);
  assert.strictEqual(Object.keys(db._data.hkMailLog).length, 1); assert.strictEqual(Object.keys(db._data.hkNotifications).length, 1);
  await rej(L.notifyTeamCore({ db, send, now: NOW + 5000, auth: { uid: 'host' }, data: { registrationId: 'h1_p1', kind: 'waitlisted' } }), 'resource-exhausted');
  await L.notifyTeamCore({ db, send, now: NOW + 60000, auth: { uid: 'admin' }, data: { registrationId: 'h1_p1', kind: 'waitlisted' } }); // staff may send
  db._data.hkHackathons.h1.coHostEmails = ['cohost@gmail.com'];
  db._data.hkHackathons.h1.coHostUids = ['co1'];
  await L.notifyTeamCore({ db, send, now: NOW + 120000, auth: { uid: 'co1', token: { email: 'cohost@gmail.com' } }, data: { registrationId: 'h1_p1', kind: 'shortlisted' } });
  // Removing cohost@gmail.com must revoke access immediately even if co1 lingered in coHostUids
  db._data.hkHackathons.h1.coHostEmails = [];
  await rej(L.notifyTeamCore({ db, send, now: NOW + 180000, auth: { uid: 'co1', token: { email: 'cohost@gmail.com' } }, data: { registrationId: 'h1_p1', kind: 'shortlisted' } }), 'permission-denied');
  assert.strictEqual(sent.length, 3);
  console.log('notify team ok');

  // automatic emails
  sent.length = 0; db = fakeDb(seed());
  assert((await L.onRegistrationCreatedCore({ db, send, now: NOW, id: 'h1_p1', reg })).sent); assert(sent[0].subject.startsWith("You're registered"));
  const after = { ...db._data.hkRegistrations.h1_p1, status: 'shortlisted' }; const before = { ...after, status: 'registered' };
  assert.strictEqual((await L.onRegistrationUpdatedCore({ db, send, now: NOW + 99999, id: 'h1_p1', before, after })).kind, 'shortlisted');
  assert.strictEqual((await L.onRegistrationUpdatedCore({ db, send, id: 'h1_p1', before: { ...after, lastMailAtMs: 1 }, after: { ...after, lastMailAtMs: 2 } })).skipped, 'own-write');
  assert.strictEqual((await L.onRegistrationUpdatedCore({ db, send, id: 'h1_p1', before: after, after: { ...after, hostNote: 'x' } })).skipped, 'no-change');
  db._data.hkHackathons.h1.autoEmail = false;
  assert.strictEqual((await L.onRegistrationCreatedCore({ db, send, id: 'h1_p1', reg })).skipped, 'disabled');
  console.log('auto emails ok');

  // tests (single MCQ legacy + multi-type mixed test)
  db = fakeDb(seed());
  await rej(L.startTestCore({ db, now: NOW, auth: { uid: 'nobody' }, data: { hackathonId: 'h1' } }), 'permission-denied');
  const st = await L.startTestCore({ db, now: NOW, auth: { uid: 'p1' }, data: { hackathonId: 'h1' } });
  assert.strictEqual(st.questions.length, 2); assert(!JSON.stringify(st).includes('answers'), 'answer key must never be returned');
  await rej(L.submitTestCore({ db, now: NOW + 31 * 60 * 1000 + 61000, auth: { uid: 'p1' }, data: { hackathonId: 'h1', answers: {} } }), 'deadline-exceeded');
  const sub = await L.submitTestCore({ db, now: NOW + 5 * 60 * 1000, auth: { uid: 'p1' }, data: { hackathonId: 'h1', answers: { q1: 1, q2: 1 } } });
  assert.deepStrictEqual(sub, { score: 2, total: 3 });
  await rej(L.submitTestCore({ db, now: NOW + 6 * 60 * 1000, auth: { uid: 'p1' }, data: { hackathonId: 'h1', answers: { q1: 1, q2: 0 } } }), 'already-exists');
  await rej(L.startTestCore({ db, now: NOW + 6 * 60 * 1000, auth: { uid: 'p1' }, data: { hackathonId: 'h1' } }), 'already-exists');

  // multi-type screening test (mcq, msq, integer, true_false, short)
  db = fakeDb(seed());
  db._data.hkTestKeys.h1 = {
    questions: [
      { id: 'q1', type: 'mcq', text: 'HTTP status OK?', options: ['200', '404', '500'], marks: 2 },
      { id: 'q2', type: 'msq', text: 'Prime numbers?', options: ['2', '3', '4', '5'], marks: 3 },
      { id: 'q3', type: 'integer', text: 'Ports in a byte?', options: [], marks: 2 },
      { id: 'q4', type: 'true_false', text: 'JS is single-threaded?', options: ['True', 'False'], marks: 1 },
      { id: 'q5', type: 'short', text: 'Queue order?', options: [], marks: 2 }
    ],
    answers: { q1: 0, q2: [0, 1, 3], q3: 8, q4: 0, q5: 'FIFO|First In First Out' }
  };
  const st2 = await L.startTestCore({ db, now: NOW, auth: { uid: 'p1' }, data: { hackathonId: 'h1' } });
  assert.deepStrictEqual(st2.questions.map(q => q.type), ['mcq', 'msq', 'integer', 'true_false', 'short']);
  assert(!JSON.stringify(st2).includes('FIFO'), 'answer key must stay stripped');
  // partial MSQ [0, 1] should fail; ' 8 ' and 'first  in first out' should pass
  const sub2 = await L.submitTestCore({ db, now: NOW + 60000, auth: { uid: 'p1' }, data: { hackathonId: 'h1', answers: { q1: 0, q2: [0, 1], q3: ' 8 ', q4: 0, q5: 'first   in first out' } } });
  assert.deepStrictEqual(sub2, { score: 7, total: 10 });
  assert.strictEqual(db._data.hkAttempts.h1_p1.correctCount, 4);
  assert.strictEqual(db._data.hkAttempts.h1_p1.wrongCount, 1);
  assert.strictEqual(db._data.hkAttempts.h1_p1.skippedCount, 0);

  // exact MSQ out-of-order [3, 0, 1] should pass & float integer check
  db = fakeDb(seed());
  db._data.hkTestKeys.h1 = {
    questions: [
      { id: 'q1', type: 'msq', text: 'Even?', options: ['2', '3', '4'], marks: 3 },
      { id: 'q2', type: 'integer', text: 'Pi 2dp?', options: [], marks: 2 },
      { id: 'q3', type: 'short', text: 'Blank?', options: [], marks: 1 }
    ],
    answers: { q1: [0, 2], q2: 3.14, q3: 'yes' }
  };
  await L.startTestCore({ db, now: NOW, auth: { uid: 'p1' }, data: { hackathonId: 'h1' } });
  const sub3 = await L.submitTestCore({ db, now: NOW + 60000, auth: { uid: 'p1' }, data: { hackathonId: 'h1', answers: { q1: [2, 0], q2: '3.14', q3: '' } } });
  assert.deepStrictEqual(sub3, { score: 5, total: 6 });
  assert.strictEqual(db._data.hkAttempts.h1_p1.correctCount, 2);
  assert.strictEqual(db._data.hkAttempts.h1_p1.wrongCount, 0);
  assert.strictEqual(db._data.hkAttempts.h1_p1.skippedCount, 1);

  // submitting within 10s of meta.startMs + unset endMs finite deadline + close window 2-min grace
  db = fakeDb(seed());
  db._data.hkTests.h1 = { hostUid: 'host', title: 'Quick Window', durationMin: 30, startMs: NOW, endMs: 0, resultRevealMs: NOW + 3600000 };
  const stEarly = await L.startTestCore({ db, now: NOW + 5000, auth: { uid: 'p1' }, data: { hackathonId: 'h1' } });
  assert.strictEqual(stEarly.deadlineMs, NOW + 5000 + 30 * 60000, 'unset endMs must yield finite duration deadline');
  assert.strictEqual(stEarly.resultRevealMs, NOW + 3600000);
  const subEarly = await L.submitTestCore({ db, now: NOW + 15000, auth: { uid: 'p1' }, data: { hackathonId: 'h1', answers: { q1: 1, q2: 0 }, submitReason: 'tab_switch' } });
  assert.deepStrictEqual(subEarly, { score: 3, total: 3 });

  // close-window grace: endMs caps deadline; +60s allowed, +121s rejected
  db = fakeDb(seed());
  db._data.hkTests.h1 = { hostUid: 'host', title: 'Closing Window', durationMin: 30, startMs: NOW - 60000, endMs: NOW + 300000 };
  const stClose = await L.startTestCore({ db, now: NOW, auth: { uid: 'p1' }, data: { hackathonId: 'h1' } });
  assert.strictEqual(stClose.deadlineMs, NOW + 300000, 'endMs earlier than duration caps deadlineMs');
  await rej(L.submitTestCore({ db, now: NOW + 300000 + 121000, auth: { uid: 'p1' }, data: { hackathonId: 'h1', answers: { q1: 1 } } }), 'failed-precondition');
  const subGrace = await L.submitTestCore({ db, now: NOW + 300000 + 60000, auth: { uid: 'p1' }, data: { hackathonId: 'h1', answers: { q1: 1, q2: 0 }, submitReason: 'window_closed' } });
  assert.deepStrictEqual(subGrace, { score: 3, total: 3 });
  assert.strictEqual(db._data.hkAttempts.h1_p1.submitReason, 'window_closed');

  // joined teammate via invite code (hkTeamMembers) can start and submit test
  db = fakeDb(seed());
  db._data.hkRegistrations.h1_p1.memberUids = ['tm1'];
  db._data.hkTeamMembers = { h1_tm1: { hackathonId: 'h1', uid: 'tm1', regId: 'h1_p1' } };
  const stTm = await L.startTestCore({ db, now: NOW, auth: { uid: 'tm1' }, data: { hackathonId: 'h1' } });
  assert.strictEqual(stTm.questions.length, 2);
  const subTm = await L.submitTestCore({ db, now: NOW + 60000, auth: { uid: 'tm1' }, data: { hackathonId: 'h1', answers: { q1: 1, q2: 0 } } });
  assert.deepStrictEqual(subTm, { score: 3, total: 3 });

  console.log('tests ok');

  // stats
  db = fakeDb(seed());
  const s = await L.publicStatsCore({ db, now: NOW });
  assert.deepStrictEqual([s.students, s.clubs, s.resolvedIssues], [3, 1, 2]);
  db._data.users.s9 = { isActive: true }; assert.strictEqual((await L.publicStatsCore({ db, now: NOW + 1000 })).students, 3, 'served from cache');
  assert.strictEqual((await L.publicStatsCore({ db, now: NOW + 11 * 60 * 1000 })).students, 4, 'cache expires');
  console.log('stats ok');
  console.log('ALL BACKEND TESTS PASSED');
})().catch(e => { console.error('FAIL', e); process.exit(1); });
