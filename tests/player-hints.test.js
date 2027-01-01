const test = require('node:test'),
  assert = require('node:assert/strict');
const { HintFeed, requiresAction, INFO_LIFETIME } = require('../web/match/players');
const view = (hints) => ({ gameId: 'one', round: 1, hints });
test('new hints lead the list without changing shared server history', () => {
  const hints = [
      { id: 'old', text: 'Horn enabled' },
      { id: 'new', text: 'No targets' },
    ],
    feed = new HintFeed();
  assert.deepEqual(
    feed.visible(view(hints), 100).map((h) => h.id),
    ['new', 'old'],
  );
  assert.deepEqual(
    hints.map((h) => h.id),
    ['old', 'new'],
  );
});
test('informational hints expire while idle and score refreshes do not extend their life', () => {
  const hint = {
      id: 'info',
      text: 'There are no eligible targets for Scorch.',
      ability: 'scorch',
      targets: [],
    },
    feed = new HintFeed();
  assert.equal(feed.visible(view([hint]), 100).length, 1);
  assert.equal(feed.visible(view([hint]), 100 + INFO_LIFETIME - 1).length, 1);
  assert.equal(feed.visible(view([hint]), 100 + INFO_LIFETIME).length, 0);
  assert.equal(feed.visible(view([{ ...hint }]), 100 + INFO_LIFETIME + 1000).length, 0);
  assert.equal(hint.done, undefined, 'Display expiry must not acknowledge or execute an action');
});
test('server creation time keeps informational expiry across reconnects and devices', () => {
  const hint = { id: 'info', text: 'Cow transforms', createdAt: 1000 };
  assert.equal(new HintFeed().visible(view([hint]), 1000 + INFO_LIFETIME + 1).length, 0);
  assert.equal(new HintFeed().visible(view([hint]), 1001).length, 1);
});
test('only scorch targets require confirmation; all other ability notices expire', () => {
  const hints = [
    { id: 'spy', ability: 'spy' },
    { id: 'medic', ability: 'medic' },
    { id: 'muster', ability: 'muster' },
    { id: 'scorch', ability: 'scorch', targets: ['unit'], targetInfo: [{ id: 'unit', present: true }] },
    { id: 'weather', text: 'Remove all weather cards from the board.' },
    { id: 'leader', text: 'Look at three random cards' },
  ];
  assert.deepEqual(
    hints.filter(requiresAction).map((h) => h.id),
    ['scorch'],
  );
  const feed = new HintFeed();
  feed.visible(view(hints), 0);
  assert.deepEqual(
    feed.visible(view(hints), 1000000).map((h) => h.id),
    ['scorch'],
  );
});
test('scorch expires twenty seconds after the last target is removed, not after its creation', () => {
  const feed = new HintFeed(),
    hint = {
      id: 'scorch',
      ability: 'scorch',
      createdAt: 0,
      targets: ['a', 'b'],
      targetInfo: [
        { id: 'a', present: false },
        { id: 'b', present: true },
      ],
    };
  assert.equal(feed.visible(view([hint]), 100000).length, 1);
  hint.targetInfo[1].present = false;
  assert.equal(requiresAction(hint), false);
  assert.equal(feed.visible(view([hint]), 110000).length, 1);
  assert.equal(feed.visible(view([hint]), 110000 + INFO_LIFETIME - 1).length, 1);
  assert.equal(feed.visible(view([hint]), 110000 + INFO_LIFETIME).length, 0);
  assert.equal(hint.done, undefined, 'Expiry must not send a destructive acknowledgement');
});
test('uncertain target status or a returning target keeps scorch visible and restarts its timer', () => {
  const feed = new HintFeed(),
    hint = { id: 'scorch', targets: ['a', 'b'], targetInfo: [{ id: 'a', present: false }] };
  assert.equal(requiresAction(hint), true);
  hint.targetInfo.push({ id: 'b', present: false });
  feed.visible(view([hint]), 1000);
  hint.targetInfo[1].present = true;
  assert.equal(feed.visible(view([hint]), 100000).length, 1);
  assert.equal(requiresAction(hint), true);
  hint.targetInfo[1].present = false;
  assert.equal(feed.visible(view([hint]), 110000).length, 1);
  assert.equal(feed.visible(view([hint]), 110000 + INFO_LIFETIME).length, 0);
});
test('a new match and round reset the legacy first-seen bookkeeping', () => {
  const hint = { id: 'info', text: 'Effect active' },
    feed = new HintFeed();
  feed.visible(view([hint]), 0);
  assert.equal(feed.visible(view([hint]), INFO_LIFETIME).length, 0);
  assert.equal(feed.visible({ ...view([hint]), gameId: 'two' }, INFO_LIFETIME).length, 1);
  assert.equal(feed.visible({ ...view([hint]), round: 2 }, INFO_LIFETIME + 1).length, 1);
});
test('English and Russian screens use the same server hint and frozen Scorch targets', () => {
  const vm = require('node:vm'),
    fs = require('node:fs'),
    model = require('../game/game-model');
  const source = fs.readFileSync(require.resolve('../web/shared/locale'), 'utf8');
  const locale = (language) => {
    const context = { localStorage: { getItem: () => language } };
    vm.runInNewContext(fs.readFileSync('web/locales/ru.js', 'utf8'), context);
    vm.runInNewContext(source, context);
    return context.GwentLocale;
  };
  let state = model.blank();
  const unit = model
    .catalog()
    .find((c) => c.type === 'unit' && !c.hero && c.power > 0 && c.row === 'melee' && !c.abilities.length);
  const scorch = model.catalog().find((c) => c.type === 'special' && c.abilities.includes('scorch'));
  state = model.reduce(state, {
    type: 'camera',
    updates: [
      { zoneId: 'bottom-melee', entries: [{ cardId: unit.id }] },
      { zoneId: 'top-weather', entries: [{ cardId: scorch.id }] },
    ],
  });
  const view = model.view(state),
    hint = view.hints.at(-1),
    before = JSON.stringify(view);
  assert.equal(hint.sourceCardId, scorch.id);
  assert.equal(hint.targetInfo[0].cardId, unit.id);
  assert.equal(locale('ru').hintText(hint), locale('ru').text('Remove the listed cards from the board.'));
  assert.equal(locale('en').hintText(hint), 'Remove the listed cards from the board.');
  assert.equal(locale('en').playerName(view.players.top.name), 'Top player');
  assert.equal(locale('en').playerName('constructor'), 'constructor');
  assert.equal(JSON.stringify(view), before);
  assert.equal(requiresAction(hint), true);
});
test('player screen inserts at the top and hides info on its timer without sending game commands', () => {
  const vm = require('node:vm'),
    fs = require('node:fs'),
    nodes = new Map();
  let receive,
    timer,
    clock = 1000,
    commands = 0;
  const element = () => ({
    children: [],
    textContent: '',
    scrollTop: 0,
    classList: { toggle() {} },
    setAttribute() {},
    toggleAttribute() {},
    querySelector(selector) {
      this.parts ??= new Map();
      if (!this.parts.has(selector)) this.parts.set(selector, element());
      return this.parts.get(selector);
    },
    replaceChildren(...items) {
      this.children = items;
    },
    append(...items) {
      this.children.push(...items);
    },
  });
  const sandbox = {
    Date: { now: () => clock },
    Set,
    Map,
    JSON,
    Number,
    document: {
      getElementById: (id) => {
        if (!nodes.has(id)) nodes.set(id, element());
        return nodes.get(id);
      },
      createElement: element,
    },
    setInterval: (fn) => {
      timer = fn;
    },
    GwentSession: {
      connect: (options) => {
        receive = options.onState;
        return {
          command: () => {
            commands++;
            return Promise.resolve();
          },
        };
      },
    },
  };
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync('web/match/hint-feed.js', 'utf8'), sandbox);
  vm.runInContext(fs.readFileSync('web/match/players.js', 'utf8'), sandbox);
  const old = { id: 'old', sourceName: 'Old', text: 'Effect active', shared: true },
    newest = { id: 'new', sourceName: 'New', text: 'No targets', shared: true },
    required = {
      id: 'required',
      sourceName: 'Scorch',
      ability: 'scorch',
      targets: ['unit'],
      text: 'Remove targets',
      shared: true,
    };
  const doc = (hints) => ({
    view: {
      ...view(hints),
      players: { top: { name: 'A', lives: 2 }, bottom: { name: 'B', lives: 2 } },
      scores: { top: 10, bottom: 20 },
      phase: 'playing',
    },
  });
  receive(doc([old]));
  nodes.get('bottom-hints').scrollTop = 200;
  receive(doc([old, required, newest]));
  for (const side of ['top', 'bottom']) {
    assert.equal(nodes.get(side + '-hints').children[0].children[0].textContent, 'New');
    assert.equal(nodes.get(side + '-hints').scrollTop, 0);
  }
  clock += INFO_LIFETIME;
  timer();
  for (const side of ['top', 'bottom']) {
    const list = nodes.get(side + '-hints');
    assert.equal(list.children.length, 1);
    assert.equal(list.children[0].children[0].textContent, 'Scorch');
  }
  assert.equal(commands, 0);
  assert.equal(nodes.get('bottom-score').textContent, 20);
  const ended = doc([]);
  ended.view.phase = 'match-ended';
  receive(ended);
  assert.equal(nodes.get('new-game').querySelector('.new-match-label').hidden, false);
  assert.equal(nodes.get('new-game').querySelector('.new-match-label').textContent, 'New match');
  receive(doc([]));
  assert.equal(nodes.get('new-game').querySelector('.new-match-label').hidden, true);
});
