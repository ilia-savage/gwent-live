const test = require('node:test'),
  assert = require('node:assert/strict');
const {
  filesFor,
  playSequence,
  ManifestCache,
  decodePcmWav,
  fallbackCue,
  EFFECTS,
} = require('../web/shared/card-audio');
const M = require('../game/game-model');
test('Villentretenmerth and every ability/hero play an effect then the attached voice', async () => {
  for (const card of M.catalog().filter(
    (c) =>
      c.type === 'unit' &&
      (c.hero ||
        c.ability === 'hero' ||
        c.abilities?.some((a) => ['scorch', 'horn', 'spy', 'medic'].includes(a))),
  )) {
    const event = { ...card, cardId: card.id, kind: 'card' },
      files = filesFor(event, { cards: { [card.id]: { custom: true, files: ['media/voice.wav'] } } }),
      played = [];
    assert.equal(files.length, 2, card.name);
    assert.equal(files[1], 'media/voice.wav', card.name);
    let finishEffect;
    const running = playSequence(files, {
      load: async (file) => file,
      play: async (file) => {
        played.push(file);
        if (played.length === 1)
          await new Promise((resolve) => {
            finishEffect = resolve;
          });
      },
    });
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(played, [files[0]], card.name);
    finishEffect();
    await running;
    assert.deepEqual(played, files, card.name);
  }
});
test('voice preload failure is observed, effect failure does not discard a valid voice', async () => {
  const played = [],
    errors = [];
  await playSequence(['effect', 'voice'], {
    load: async (f) => {
      if (f === 'effect') throw Error('decode');
      return f;
    },
    play: async (f) => played.push(f),
    onError: (e, f) => errors.push(f),
  });
  assert.deepEqual(played, ['voice']);
  assert.deepEqual(errors, ['effect']);
});
test('every bundled fallback is audible and a missing voice has no substitute', () => {
  const context = {
    sampleRate: 48000,
    createBuffer: (_channels, frames) => {
      const samples = new Float32Array(frames);
      return { getChannelData: () => samples };
    },
  };
  const files = [
    ...Object.values(EFFECTS).map((file) => 'Sounds/' + file),
    ...filesFor({ kind: 'berserker-transform' }, {}),
  ];
  for (const file of files) {
    const samples = fallbackCue(file, context).getChannelData(0);
    assert.ok(
      samples.some((value) => Math.abs(value) > 0.1),
      file,
    );
    assert.equal(samples[0], 0, file);
    assert.equal(Math.abs(samples.at(-1)), 0, file);
    assert.ok(
      samples.every((value) => Number.isFinite(value) && Math.abs(value) <= 0.3),
      file,
    );
  }
  assert.equal(fallbackCue('media/missing-voice.mp3', context), null);
});
test('new manifest is fetched after invalidation, including invalidation during an old request', async () => {
  let resolveOld,
    calls = 0,
    now = 0;
  const cache = new ManifestCache(
    () =>
      ++calls === 1
        ? new Promise((resolve) => {
            resolveOld = resolve;
          })
        : Promise.resolve({ new: true }),
    () => now,
  );
  const first = cache.get();
  await Promise.resolve();
  cache.invalidate();
  resolveOld({ old: true });
  assert.deepEqual(await first, { new: true });
  assert.equal(calls, 2);
  await cache.get();
  assert.equal(calls, 2);
  now = 6000;
  await cache.get();
  assert.equal(calls, 3);
});
test('24-bit PCM WAV fallback decodes signed stereo without native decodeAudioData', () => {
  const bytes = new ArrayBuffer(56),
    v = new DataView(bytes),
    tag = (p, s) => [...s].forEach((c, i) => v.setUint8(p + i, c.charCodeAt(0)));
  tag(0, 'RIFF');
  v.setUint32(4, 48, true);
  tag(8, 'WAVE');
  tag(12, 'fmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 2, true);
  v.setUint32(24, 48000, true);
  v.setUint32(28, 288000, true);
  v.setUint16(32, 6, true);
  v.setUint16(34, 24, true);
  tag(36, 'data');
  v.setUint32(40, 12, true);
  for (const [i, n] of [8388607, -8388608, 0, 4194304].entries())
    for (let b = 0; b < 3; b++) v.setUint8(44 + i * 3 + b, (n >> (8 * b)) & 255);
  const ctx = {
    createBuffer: (channels, frames, rate) => {
      const data = Array.from({ length: channels }, () => new Float32Array(frames));
      return { sampleRate: rate, getChannelData: (i) => data[i] };
    },
  };
  const out = decodePcmWav(bytes, ctx);
  assert.equal(out.sampleRate, 48000);
  assert.ok(out.getChannelData(0)[0] > 0.999);
  assert.equal(out.getChannelData(1)[0], -1);
  assert.equal(out.getChannelData(1)[1], 0.5);
  assert.throws(() => decodePcmWav(bytes.slice(0, 50), ctx), /Truncated/);
});
