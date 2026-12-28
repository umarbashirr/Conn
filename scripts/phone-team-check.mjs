// The phone's team view (src/main/phone-team.js): a chat that went on after
// its plan's limit reset is in it, newest first, and the list stays short.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const { createPhoneTeam } = createRequire(import.meta.url)('../src/main/phone-team.js');
const none = () => [];
const team = createPhoneTeam({
  describe: (chat) => ({ chat, session: `s-${chat}`, teammate: null, project: '/shop', title: 'New chat' }),
  routines: () => ({ routines: [], open: [] }),
  teammates: none, openCards: none, liveChats: none, teammateTags: none, projects: none,
  stillPending: () => true, runById: () => null, headChat: () => ({ chat: null, session: null }),
});
assert.deepEqual(team.snapshot().resumed, []);
for (let i = 1; i <= 12; i += 1) team.carriedOn(`c${i}`, `Chat ${i}`);
const { resumed } = team.snapshot();
assert.equal(resumed.length, 10);
assert.deepEqual([resumed[0].chat, resumed[0].title, resumed[0].session], ['c12', 'Chat 12', 's-c12']);
assert.ok(resumed[0].at > 0);
team.stop();
console.log('PASS a chat the reset set going again is told to the phone');
