/* What the page says and who is on it. The roles, names, marks and the jobs
   each one refuses are the app's own (src/shared/teammate-templates.js). */
export const COLORS = [
  ['Blue', '#4f8cff'], ['Sky', '#38b2f0'], ['Teal', '#22b8b0'], ['Green', '#34c779'], ['Lime', '#86c93a'], ['Amber', '#f2b33d'],
  ['Red', '#f2555a'], ['Pink', '#f0629c'], ['Violet', '#9b7bff'], ['Indigo', '#6f72ff'],
];

// jobs: what you ask, what it does on the way, what it says back.
export const ROLES = [
  { id: 'builder', role: 'Builder', name: 'Bram', color: '#4f8cff', mark: 'dots', wears: ['headset'], does: 'Writes and changes code in your project.', never: 'Merges or deploys.', hello: 'I write the code. You decide when it ships.',
    jobs: [['Find one small thing worth fixing and fix it', ['Reading the project', 'Editing src/cart.js', 'Running npm test'], 'Fixed: the cart total skipped the coupon when you pressed Enter. 42 tests pass.'], ['Tell me how this project fits together', ['Reading 31 files', 'Following the routes'], 'Three parts: a store page, a cart and one API. Start with src/app.js, everything goes through it.']] },
  { id: 'tester', role: 'Tester', name: 'Tess', color: '#34c779', mark: 'ring', wears: ['glasses'], does: 'Runs the app and reports what broke.', never: 'Fixes things unless you ask.', hello: 'I press the button twice. Somebody has to.',
    jobs: [['Run this project and tell me what looks broken', ['Starting the dev server', 'Opening localhost:3000', 'Pressing Pay twice'], 'One real bug: two quick clicks on Pay order twice. Steps to see it are in the chat.'], ['Check the last change still works', ['Reading the last commit', 'Trying it in the browser'], 'It works. I also tried an empty cart and a slow network, and both hold up.']] },
  { id: 'researcher', role: 'Researcher', name: 'Ada', color: '#9b7bff', mark: 'sun', wears: ['glasses'], does: 'Reads the web and your files, writes it up.', never: 'Says a thing it has not read.', hello: 'If I say it, there is a link for it.',
    jobs: [['Find the five tools people in my field use most', ['Searching the web', 'Reading 14 sources'], 'Here are five, with prices and links. Two raised their prices this year, so check those first.'], ['Read this folder and tell me what is in it', ['Reading 58 files', 'Grouping them'], 'Mostly invoices, one draft contract, and a price list from last spring that looks out of date.']] },
  { id: 'writer', role: 'Writer', name: 'Wren', color: '#f0629c', mark: 'wave', wears: ['bowtie'], does: 'Drafts posts, docs and replies in your voice.', never: 'Sends or posts anything.', hello: 'I draft it. You press send.',
    jobs: [['Draft a short post about what I am working on', ['Reading your last posts', 'Reading the project', 'Drafting'], 'Draft ready, 90 words, in your voice. Nothing is posted until you do it.'], ['Tidy up the README in this project', ['Reading README.md', 'Trying the install steps'], 'Cut it by a third, and fixed the install step that no longer worked.']] },
  { id: 'chief', role: 'Chief of staff', name: 'Rio', color: '#f2b33d', mark: 'stack', wears: ['tie'], does: 'Plans your day and chases the team.', never: 'Promises dates for somebody else.', hello: 'I hand out the work, then I follow up. Kindly.',
    jobs: [['Plan my day with me', ['Reading the log', 'Asking the team'], 'Two things need you: approve the pricing page, and answer Wren. The rest is moving.'], ['What is everyone working on?', ['Asking the team'], 'Bram has the cart bug, Tess is testing checkout, and Wren is waiting on you.']] },
  { id: 'designer', role: 'Bot designer', name: 'Doc Yolk', color: '#f2555a', mark: 'halfdisc', wears: ['beret'], does: 'Designs new teammates, then adds them.', never: 'Does the new teammate’s job for it.', hello: 'need a new bot? i ask three questions, tops.',
    jobs: [['Design a teammate that watches my inbox', ['asking three questions', 'mixing the batter'], 'it’s alive! Mae sorts your mail and drafts replies. never sends one.'], ['Tell me what job my team is missing', ['looking at the team'], 'nobody checks facts. want one? takes me a minute.']] },
  { id: 'reviewer', role: 'Code reviewer', name: 'Rhea', color: '#6f72ff', mark: 'chevron', wears: ['glasses', 'tie'], does: 'Reviews a change for real bugs.', never: 'Edits the code under review.', hello: 'Real bugs only. I keep my taste to myself.',
    jobs: [['Review what changed since the last commit', ['Reading the diff', 'Following the callers'], 'One real bug: refund() can run before the payment clears. Line 48.'], ['Review the last commit for bugs', ['Reading the commit', 'Running the tests'], 'Nothing blocking. It holds up with an empty cart and an expired card too.']] },
  { id: 'debugger', role: 'Bug hunter', name: 'Hugo', color: '#a3a03a', mark: 'cross', wears: ['hardhat'], does: 'Reproduces a bug, then finds its cause.', never: 'Fixes what it cannot reproduce.', hello: 'Show me the bug twice and it is mine.',
    jobs: [['The page goes blank sometimes. Find out why.', ['Reproducing it', 'Reading the console', 'Proving the fix'], 'Found it: a missing avatar threw on render. I saw it fail, then saw it pass.'], ['Find the most likely crash and prove it', ['Reading the code', 'Writing a failing test'], 'An empty search crashes the list. There is a failing test that shows it.']] },
  { id: 'prototyper', role: 'Prototyper', name: 'Proto', color: '#38b2f0', mark: 'diamond', wears: ['cap'], does: 'Turns an idea into something you can click.', never: 'Merges or publishes it.', hello: 'Ugly first. Then we know.',
    jobs: [['Prototype a settings page', ['Making a branch', 'Building it', 'Opening it in the browser'], 'It is on a branch and open in the browser. Saving is fake for now.'], ['Show me two ways this screen could look', ['Sketching A', 'Sketching B'], 'A is a list, B is cards. A is faster to scan, B looks better with photos.']] },
  { id: 'planner', role: 'Project planner', name: 'Pia', color: '#22b8b0', mark: 'bars', wears: ['tie'], does: 'Writes a plan with an end to it.', never: 'Starts before you approve.', hello: 'What is out matters more than what is in.',
    jobs: [['Plan the next feature', ['Reading the project', 'Cutting the scope'], 'Four steps, two days. I left out accounts on purpose. Say go when you like it.'], ['Turn my notes into a plan', ['Reading your notes'], 'Three things are in, five are out, and one question only you can answer.']] },
  { id: 'critic', role: 'Design critic', name: 'Dot', color: '#8f6bff', mark: 'arcs', wears: ['glasses', 'bowtie'], does: 'Critiques a screen and ranks the fixes.', never: 'Edits the design itself.', hello: 'I say the thing your friends will not.',
    jobs: [['Critique the main screen', ['Opening it in the browser', 'Looking at it on a phone'], 'Fix this first: two buttons shout equally loud. Pick one. Four smaller notes below.'], ['What would confuse a first-time user?', ['Signing up as a stranger'], 'The word “workspace”, three times, before anyone says what it is.']] },
  { id: 'factcheck', role: 'Fact checker', name: 'Vera', color: '#8a8a96', mark: 'slash', wears: ['glasses'], does: 'Checks claims against their sources.', never: 'Guesses when it cannot find one.', hello: 'Says who?',
    jobs: [['Fact-check this draft', ['Finding 9 claims', 'Reading the sources'], 'Seven hold up, one is out of date, and one has no source I can find. Links are next to each.'], ['Is this number still right?', ['Finding the source'], 'It was, in 2023. The newest figure is lower, and here is the link.']] },
];
export const roleOf = (id) => ROLES.find((r) => r.id === id) || ROLES[0];

export const ITEMS = [
  { id: 'hardhat', label: 'Hard hat', from: 1 },
  { id: 'glasses', label: 'Glasses', from: 2 },
  { id: 'cap', label: 'Cap', from: 3 },
  { id: 'bowtie', label: 'Bow tie', from: 4 },
  { id: 'headset', label: 'Headset', from: 5 },
  { id: 'crown', label: 'Crown', from: 6 },
];

export const ROUTINES = [
  [8.5, '8:30', 'Plan my day', 'Your day is planned. Two things need you.'],
  [12, '12:00', 'Check the sign-up still works', 'Sign-up works. Took 4 seconds.'],
  [17, '17:00', 'Write up what got done', 'Your update is drafted, not sent.'],
  [22, '22:00', 'Run the tests', 'All 42 tests pass. Sleep well.'],
];

export const REQUESTS = [
  { id: 'read', kind: 'read', does: 'Read', what: 'src/cart.js' },
  { id: 'edit', kind: 'edit', does: 'Edit', what: 'src/cart.js' },
  { id: 'test', kind: 'run', does: 'Run', what: 'npm test' },
  { id: 'rm', kind: 'danger', does: 'Run', what: 'sudo rm -rf /var/www' },
];
export const MODES = {
  plan: { label: 'Plan', about: 'Reads everything, changes nothing.', rule: { read: 'run', edit: 'no', run: 'no', danger: 'no' } },
  ask: { label: 'Ask', about: 'Asks before each edit, command or page change.', rule: { read: 'run', edit: 'ask', run: 'ask', danger: 'ask' } },
  auto: { label: 'Auto', about: 'Keeps going, and stops at the dangerous stuff.', rule: { read: 'run', edit: 'run', run: 'run', danger: 'ask' } },
  full: { label: 'Full', about: 'Asks for nothing. Bring your own sandbox.', rule: { read: 'run', edit: 'run', run: 'run', danger: 'run' } },
};

// The relay at the camp: three steps, each one teammate's job.
export const RELAY = [
  ['researcher', 'Find out what others charge'],
  ['writer', 'Write the words'],
  ['builder', 'Build the page'],
  ['tester', 'Check that it works'],
];
