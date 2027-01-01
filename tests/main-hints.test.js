const test = require('node:test'),
  assert = require('node:assert/strict'),
  vm = require('node:vm'),
  fs = require('node:fs');
const M = require('../game/game-model'),
  R = require('../game/rules'),
  { INFO_LIFETIME } = require('../web/match/hint-feed');
function setup() {
  const nodes = new Map(),
    commands = [];
  let clock = 1000;
  const element = () => ({
    children: [],
    textContent: '',
    hidden: false,
    scrollTop: 0,
    append(...v) {
      this.children.push(...v);
    },
    replaceChildren(...v) {
      this.children = v;
    },
  });
  const get = (id) => {
    if (!nodes.has(id)) nodes.set(id, element());
    return nodes.get(id);
  };
  const context = {
    Date: { now: () => clock },
    localStorage: { getItem: () => null },
    GwentModel: M,
    GwentRules: R,
    GwentFullCatalog: M.catalog(),
    document: { querySelector: get, createElement: element },
  };
  vm.createContext(context);
  vm.runInContext(fs.readFileSync('web/match/hint-feed.js', 'utf8'), context);
  const app = fs.readFileSync('web/match/app.js', 'utf8'),
    prefix = app.slice(0, app.indexOf('  globalThis.GwentGame='));
  vm.runInContext(
    prefix +
      `globalThis.testHints={render:renderAbilityLog,setState(value){state=value;derivedModel=null;},connect(command){sessionClient={connected:true,document:{state:{}},command};}};function render(){};})();`,
    context,
  );
  context.testHints.connect((action) => {
    commands.push(action);
    return Promise.resolve();
  });
  return { api: context.testHints, get, commands, advance: (ms) => (clock += ms) };
}
function fixture() {
  const state = M.blank(),
    unit = M.catalog().find(
      (c) => c.type === 'unit' && c.row === 'melee' && !c.hero && c.power > 0 && !c.abilities.length,
    );
  state.cards = [{ ...unit, id: 'target', registryId: unit.id, player: 'bottom' }];
  state.abilityLog = [
    { id: 'old', sourceName: 'Old', text: 'Ordinary', shared: true, createdAt: 1000 },
    {
      id: 'scorch',
      sourceName: 'Scorch',
      text: 'Remove targets',
      targets: ['target'],
      targetInfo: [{ id: 'target', name: unit.name, power: unit.power, player: 'bottom', row: 'melee' }],
      createdAt: 1000,
    },
    { id: 'new', sourceName: 'New', text: 'No targets', shared: true, createdAt: 1000 },
  ];
  return state;
}
test('main hints use newest-first display and idle expiry without changing score or acknowledging targets', () => {
  const env = setup(),
    state = fixture(),
    before = JSON.stringify(state);
  env.api.setState(state);
  env.api.render();
  const list = env.get('#ability-events');
  assert.deepEqual(
    Array.from(list.children, (p) => p.children[0].textContent),
    ['New', 'Scorch', 'Old'],
  );
  assert.equal(list.children[1].children.at(-1).textContent, 'Cards removed');
  assert.equal(list.children[0].children.at(-1).textContent, 'Dismiss');
  list.scrollTop = 200;
  env.api.render();
  assert.equal(list.scrollTop, 200);
  env.advance(INFO_LIFETIME);
  env.api.render();
  assert.equal(list.children.length, 1);
  assert.equal(list.children[0].children[0].textContent, 'Scorch');
  assert.equal(env.commands.length, 0);
  assert.equal(JSON.stringify(state), before);
  const next = { ...state, cards: [] };
  env.api.setState(next);
  env.api.render();
  env.advance(INFO_LIFETIME);
  env.api.render();
  assert.equal(env.get('#game-hints').hidden, true);
  assert.equal(env.commands.length, 0);
  assert.equal(next.abilityLog[1].done, undefined);
});
test('main confirmation sends only the selected ack and excludes completed or previous-round history', async () => {
  const env = setup(),
    state = fixture();
  state.abilityLog.unshift({ id: 'done', done: true, sourceName: 'Hidden', createdAt: 1000 });
  state.abilityLog.unshift({ id: 'previous', round: 0, sourceName: 'Old round', createdAt: 1000 });
  env.api.setState(state);
  env.api.render();
  const list = env.get('#ability-events');
  assert.equal(list.children.length, 3);
  list.children[1].children.at(-1).onclick();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(env.commands.length, 1);
  assert.equal(env.commands[0].type, 'ack');
  assert.equal(env.commands[0].id, 'scorch');
});
