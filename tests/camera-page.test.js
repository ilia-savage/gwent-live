const test = require('node:test'),
  assert = require('node:assert/strict'),
  fs = require('node:fs'),
  vm = require('node:vm'),
  M = require('../game/game-model');
function setup(initial = M.blank()) {
  const nodes = {},
    listeners = {},
    events = [],
    commands = [];
  let options,
    state = initial,
    connections = 0;
  const document = {
    getElementById: (id) => (nodes[id] ??= { textContent: '', dataset: {}, classList: { toggle() {} } }),
  };
  const session = {
    connected: true,
    document: null,
    stop() {
      this.stopped = true;
    },
    async command(action) {
      commands.push(action);
      state = M.reduce(state, action);
      publish();
      return this.document;
    },
  };
  function publish() {
    session.document = { state, view: state ? M.view(state) : null };
    options.onState(session.document);
  }
  const details = [];
  const context = {
    document,
    Event: class {
      constructor(type) {
        this.type = type;
      }
    },
    CustomEvent: class {
      constructor(type, options) {
        this.type = type;
        this.detail = options.detail;
      }
    },
    GwentModel: M,
    GwentSession: {
      connect(value) {
        options = value;
        connections++;
        return session;
      },
    },
    addEventListener: (type, fn) => (listeners[type] = fn),
    dispatchEvent: (event) => {
      events.push(event.type);
      details.push(event.detail);
    },
  };
  vm.runInNewContext(fs.readFileSync('web/camera/camera-game.js', 'utf8'), context);
  publish();
  return {
    context,
    nodes,
    listeners,
    events,
    details,
    commands,
    session,
    publish,
    setState(value) {
      state = value;
      publish();
    },
    connections: () => connections,
  };
}
test('camera connects without importing or replacing a saved game; no scoreboard DOM is needed', () => {
  const env = setup();
  assert.equal(env.commands.length, 0);
  assert.equal(env.nodes['camera-top-score'].textContent, 0);
  assert.ok(env.context.GwentGame.registry().some((c) => c.name.includes('Mysterious Elf')));
  env.setState(null);
  assert.match(env.nodes['camera-game-note'].textContent, /Game|Game/);
});
test('camera forwards recognition to shared backend and displays authoritative scores', async () => {
  const env = setup(),
    card = M.catalog().find((c) => c.name === 'Cirilla Fiona Elen Riannon');
  await env.context.GwentGame.applyCameraBatch([{ zoneId: 'bottom-melee', entries: [{ cardId: card.id }] }]);
  assert.equal(env.commands.length, 1);
  assert.equal(env.commands[0].type, 'camera');
  assert.equal(env.nodes['camera-bottom-score'].textContent, 15);
  assert.equal(env.context.GwentGame.getCards().length, 1);
});
test('round/game/board resets from another device reset recognition only once', () => {
  const env = setup(null);
  assert.equal(env.events.length, 0);
  env.setState(M.reduce(M.blank(), { type: 'new-game' }));
  assert.equal(env.details.at(-1).startRound, true);
  env.setState(M.reduce(env.session.document.state, { type: 'finish-round' }));
  assert.deepEqual(env.events, ['gwent-round-reset', 'gwent-round-reset']);
  env.publish();
  assert.equal(env.events.length, 2);
  assert.equal(env.details.at(-1).startRound, false);
  env.setState(M.reduce(env.session.document.state, { type: 'next-round' }));
  assert.equal(env.events.length, 3);
  assert.equal(env.details.at(-1).startRound, true);
  env.setState(M.reduce(env.session.document.state, { type: 'clear-board' }));
  assert.equal(env.events.length, 4);
  assert.equal(env.details.at(-1).startRound, false);
  env.setState(M.reduce(env.session.document.state, { type: 'new-game' }));
  assert.equal(env.events.length, 5);
  assert.equal(env.details.at(-1).startRound, true);
});
test('offline/empty sessions cannot submit recognition; ended rounds are untouched', async () => {
  const env = setup();
  env.session.connected = false;
  await assert.rejects(env.context.GwentGame.applyCamera('top-melee', []), /Disconnected/);
  env.session.connected = true;
  env.setState(null);
  await assert.rejects(env.context.GwentGame.applyCamera('top-melee', []), /Game/);
  env.setState(M.reduce(M.blank(), { type: 'finish-round' }));
  await env.context.GwentGame.applyCameraBatch([{ zoneId: 'top-melee', entries: [] }]);
  assert.equal(env.commands.length, 0);
});
test('camera leader back uses shared camera action and survives tab restoration', async () => {
  const env = setup();
  await env.context.GwentGame.observeLeaderBack('top', 'Nilfgaard');
  assert.equal(env.commands[0].updates[0].zoneId, 'top-leader');
  assert.equal(env.commands[0].updates[0].leaderBack, 'Nilfgaard');
  env.listeners.pagehide();
  assert.equal(env.session.stopped, true);
  env.listeners.pageshow({ persisted: true });
  assert.equal(env.connections(), 2);
});
test('pages have unique IDs, split scripts, and keep all game controls on index', () => {
  const index = fs.readFileSync('web/match/index.html', 'utf8'),
    camera = fs.readFileSync('web/camera/camera.html', 'utf8');
  for (const html of [index, camera]) {
    const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]);
    assert.equal(ids.length, new Set(ids).size, 'Duplicate element IDs');
  }
  for (const file of [
    'calibration.js',
    'recognition.js',
    'geometry.js',
    'occupancy.js',
    'vision-client.js',
  ]) {
    assert.ok(camera.includes('src="./' + file + '"'));
    assert.ok(!index.includes('src="./' + file + '"'));
  }
  for (const id of [
    'camera-start',
    'camera-stop',
    'camera-canvas',
    'mat-canvas',
    'setup-steps',
    'setup-next',
    'tracking-sound',
    'recognition-results',
  ]) {
    assert.ok(camera.includes('id="' + id + '"'));
    assert.ok(!index.includes('id="' + id + '"'));
  }
  for (const id of [
    'ability-events',
    'activate-top-leader',
    'activate-bottom-leader',
    'top-faction',
    'bottom-faction',
    'card-form',
    'library-dialog',
    'sound-toggle',
  ]) {
    assert.ok(index.includes('id="' + id + '"'));
    assert.ok(!camera.includes('id="' + id + '"'));
  }
  assert.ok(!camera.includes('src="./app.js"'));
  assert.ok(!camera.includes('src="./card-audio.js"'));
  for (const file of ['calibration.js', 'recognition.js'])
    for (const match of fs
      .readFileSync(require('../web/assets.json')[file], 'utf8')
      .matchAll(/\$\('([a-z][a-z0-9-]+)'\)/g))
      assert.ok(camera.includes('id="' + match[1] + '"'), file + ' needs #' + match[1]);
  assert.ok(camera.includes('href="./index.html"'));
  assert.ok(index.includes('href="./camera.html"'));
  assert.ok(!camera.includes('target="_blank"'));
  assert.ok(!index.includes('target="_blank"'));
  const calibration = fs.readFileSync('web/camera/calibration.js', 'utf8');
  assert.ok(
    calibration.includes('const project=G.transform(activeCorners(),true);'),
    'Preview must use relocalized corners, not the original calibration',
  );
});

test('leader placement advice stays visible until both match leaders are known', () => {
  const env = setup();
  assert.equal(env.nodes['recognition-leader-tip'].hidden, false);
  const leaders = M.catalog().filter((c) => c.type === 'leader');
  env.setState(
    M.reduce(env.session.document.state, {
      type: 'player',
      player: 'top',
      key: 'leader',
      value: leaders[0].name,
    }),
  );
  assert.equal(env.nodes['recognition-leader-tip'].hidden, false);
  env.setState(
    M.reduce(env.session.document.state, {
      type: 'player',
      player: 'bottom',
      key: 'leader',
      value: leaders[1].name,
    }),
  );
  assert.equal(env.nodes['recognition-leader-tip'].hidden, true);
  env.setState(null);
  assert.equal(env.nodes['recognition-leader-tip'].hidden, false);
});
