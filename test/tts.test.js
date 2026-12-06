// v4 TTS tests — pure core with a mock engine and injected clock:
// offset tables, boundary mapping, centering math, voice pick, and the
// playback state machine (queue advance, recovery, pause fallbacks,
// repositioning, stale-event epochs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  centerScrollTop,
  pickSpanishVoice,
  availabilityUi,
  createSpeaker,
} from '../js/tts.js';
import { tokenize, nearestWordIndex, wordCharOffsets } from '../js/tokenizer.js';

// ------------------------------------------------------------ helpers

/** Mock engine: records speak calls; tests fire its handlers. */
function mockEngine() {
  let current = null;
  return {
    calls: [],
    speak(chunk, handlers) {
      current = { chunk, handlers };
      this.calls.push({ type: 'speak', text: chunk.text });
    },
    cancel() {
      this.calls.push({ type: 'cancel' });
      current = null;
    },
    pause() { this.calls.push({ type: 'pause' }); },
    resume() { this.calls.push({ type: 'resume' }); },
    fire(event, arg) { current?.handlers[event]?.(arg); },
  };
}

/** Injected clock: tests control time explicitly. */
function mockClock() {
  const pending = [];
  let now = 0;
  return {
    set(fn, ms) {
      const id = { fn, at: now + ms };
      pending.push(id);
      return id;
    },
    clear(id) {
      const i = pending.indexOf(id);
      if (i >= 0) pending.splice(i, 1);
    },
    tick(ms) {
      now += ms;
      for (const id of [...pending]) {
        if (id.at <= now) {
          pending.splice(pending.indexOf(id), 1);
          id.fn();
        }
      }
    },
    pendingCount: () => pending.length,
  };
}

function states(speaker, log) {
  // onState is fixed at construction — recreate instead.
  return log;
}

// --------------------------------------------------------- pure helpers

test('wordCharOffsets gives char ranges aligned with tokenize words', () => {
  const text = 'Hola, mundo. ¿Qué tal?';
  const table = wordCharOffsets(text);
  const words = tokenize(text).filter((t) => t.type === 'word').map((t) => t.text);
  assert.equal(table.length, words.length);
  assert.deepEqual(
    table.map((r) => text.slice(r.start, r.end)),
    words,
  );
  assert.deepEqual(table[0], { start: 0, end: 4 });
  assert.deepEqual(table[1], { start: 6, end: 11 });
});

test('nearestWordIndex maps a boundary charIndex to the containing or preceding word', () => {
  const table = wordCharOffsets('Hola mundo cruel');
  // starts: Hola@0, mundo@5, cruel@11
  assert.equal(nearestWordIndex(table, 0), 0);   // at word start
  assert.equal(nearestWordIndex(table, 2), 0);   // mid-word
  assert.equal(nearestWordIndex(table, 4), 0);   // space before next word
  assert.equal(nearestWordIndex(table, 5), 1);
  assert.equal(nearestWordIndex(table, 13), 2);  // mid "cruel"
  assert.equal(nearestWordIndex(table, 99), 2);  // past the end
});

test('centerScrollTop centers the spoken line and clamps at 0', () => {
  assert.equal(centerScrollTop(100, 20, 200), 10);  // 100 - (200-20)/2
  assert.equal(centerScrollTop(50, 20, 200), 0);    // negative clamps
  assert.equal(centerScrollTop(0, 20, 200), 0);
  assert.equal(centerScrollTop(10.4, 20, 200), 0);  // rounds, never negative
});

test('availabilityUi: absent speech or an idle empty voice inventory is unavailable', () => {
  assert.deepEqual(availabilityUi({ hasSpeech: false, voiceCount: 0, sessionActive: false }),
    { playDisabled: true, showMessage: true });
  assert.deepEqual(availabilityUi({ hasSpeech: true, voiceCount: 0, sessionActive: false }),
    { playDisabled: true, showMessage: true });
  // Voices loaded — controls enabled, message hidden.
  assert.deepEqual(availabilityUi({ hasSpeech: true, voiceCount: 3, sessionActive: false }),
    { playDisabled: false, showMessage: false });
});

test('availabilityUi: a transient empty voices event mid-session never disables a running read-aloud', () => {
  // Chrome refires voiceschanged with an empty list while reloading voices;
  // a session that is already speaking keeps its controls.
  assert.deepEqual(availabilityUi({ hasSpeech: true, voiceCount: 0, sessionActive: true }),
    { playDisabled: false, showMessage: false });
});

test('pickSpanishVoice prefers es-es, then any es-*, else null', () => {
  const voices = [
    { lang: 'en-US', name: 'English' },
    { lang: 'es-MX', name: 'Spanish Mexico' },
    { lang: 'es-ES', name: 'Spanish Spain' },
  ];
  assert.equal(pickSpanishVoice(voices).name, 'Spanish Spain');
  assert.equal(pickSpanishVoice(voices.slice(0, 2)).name, 'Spanish Mexico');
  assert.equal(pickSpanishVoice(voices.slice(0, 1)), null);
  assert.equal(pickSpanishVoice([]), null);
  assert.equal(pickSpanishVoice(null), null);
});

// ------------------------------------------------------- state machine

function makeSpeaker(engine, clock, extra = {}) {
  const stateLog = [];
  const wordLog = [];
  const speaker = createSpeaker({
    engine,
    clock,
    onState: (s) => stateLog.push(s),
    onWord: (w) => wordLog.push(w),
    ...extra,
  });
  return { speaker, stateLog, wordLog };
}

const CHUNKS = [
  { text: 'Primera línea.', paraIndex: 0 },
  { text: 'Segundo párrafo aquí.', paraIndex: 1 },
  { text: 'Y un tercero.', paraIndex: 2 },
];

test('play speaks the first chunk; end events advance the queue to idle', () => {
  const engine = mockEngine();
  const clock = mockClock();
  const { speaker, stateLog } = makeSpeaker(engine, clock);

  speaker.play(CHUNKS);
  engine.fire('onstart');
  assert.equal(speaker.getState(), 'speaking');
  assert.equal(engine.calls.find((c) => c.type === 'speak')?.text, 'Primera línea.');

  engine.fire('onend'); // → chunk 2
  assert.equal(engine.calls.at(-1).text, 'Segundo párrafo aquí.');
  engine.fire('onstart');
  engine.fire('onend'); // → chunk 3
  assert.equal(engine.calls.at(-1).text, 'Y un tercero.');
  engine.fire('onstart');
  engine.fire('onend'); // → queue exhausted
  assert.equal(speaker.getState(), 'idle');
  assert.deepEqual(stateLog, ['speaking', 'idle']);
});

test('a stuck engine (no end/error) is rescued by the recovery timer, never wedged', () => {
  const engine = mockEngine();
  const clock = mockClock();
  const { speaker } = makeSpeaker(engine, clock, { recoveryMs: 20000 });

  speaker.play(CHUNKS);
  // No onstart/onend ever fires — the Chrome ~15s cutoff shape.
  clock.tick(20000);
  assert.equal(engine.calls.at(-1).text, 'Segundo párrafo aquí.');
  clock.tick(20000);
  assert.equal(engine.calls.at(-1).text, 'Y un tercero.');
  clock.tick(20000);
  assert.equal(speaker.getState(), 'idle'); // past the last chunk
});

test('an ended utterance clears the recovery timer', () => {
  const engine = mockEngine();
  const clock = mockClock();
  makeSpeaker(engine, clock, { recoveryMs: 20000 });
  const { speaker } = makeSpeaker(engine, clock, { recoveryMs: 20000 });

  speaker.play(CHUNKS);
  engine.fire('onend');
  assert.equal(clock.pendingCount(), 1); // exactly one armed timer for chunk 2
});

test('errors advance the queue too — one failed utterance never ends the session', () => {
  const engine = mockEngine();
  const clock = mockClock();
  const { speaker } = makeSpeaker(engine, clock);

  speaker.play(CHUNKS);
  engine.fire('onerror');
  assert.equal(engine.calls.at(-1).text, 'Segundo párrafo aquí.');
  engine.fire('onerror');
  assert.equal(engine.calls.at(-1).text, 'Y un tercero.');
  engine.fire('onerror');
  assert.equal(speaker.getState(), 'idle');
});

test('resumable pause: engine pause/resume, same utterance continues', () => {
  const engine = mockEngine();
  const clock = mockClock();
  const { speaker } = makeSpeaker(engine, clock, { resumablePause: true });

  speaker.play(CHUNKS);
  engine.fire('onstart');
  speaker.pause();
  assert.equal(speaker.getState(), 'paused');
  speaker.pause(); // no-op outside speaking
  speaker.resume();
  assert.equal(speaker.getState(), 'speaking');
  assert.deepEqual(engine.calls.filter((c) => c.type === 'pause').length, 1);
  assert.deepEqual(engine.calls.filter((c) => c.type === 'resume').length, 1);
});

test('non-portable pause: cancel + remember, resume re-speaks from the word offset', () => {
  const engine = mockEngine();
  const clock = mockClock();
  const { speaker } = makeSpeaker(engine, clock, { resumablePause: false });

  speaker.play(CHUNKS);
  engine.fire('onstart');
  // Advance the word position via boundary events first.
  engine.fire('onboundary', 8); // "Segundo párrafo…" chunk not active — chunk 1 text "Primera línea.", char 8 lands in "línea"
  engine.fire('onend');         // advances to chunk 2 regardless
  engine.fire('onstart');
  engine.fire('onboundary', 9); // mid "párrafo" in chunk 2
  speaker.pause();
  assert.equal(speaker.getState(), 'paused');
  engine.fire('onend'); // stale event from cancel — must be ignored
  assert.equal(speaker.getState(), 'paused');

  speaker.resume();
  const last = engine.calls.at(-1);
  assert.equal(last.type, 'speak');
  // "Segundo párrafo aquí." — word 1 ("párrafo") starts at char 8.
  assert.equal(last.text, 'párrafo aquí.');
});

test('reposition during speech cancels and speaks from the clicked word', () => {
  const engine = mockEngine();
  const clock = mockClock();
  const { speaker, wordLog } = makeSpeaker(engine, clock);

  speaker.play(CHUNKS);
  engine.fire('onstart');
  assert.equal(speaker.reposition({ chunkIndex: 2, wordIndex: 1 }), true);
  const last = engine.calls.at(-1);
  assert.equal(last.type, 'speak');
  assert.equal(last.text, 'un tercero.'); // "Y un tercero." sliced from word 1
  // Boundary events in the sliced chunk report the shifted word index.
  engine.fire('onboundary', 0); // start of "un" → original wordIndex 1
  assert.deepEqual(wordLog.at(-1), { paraIndex: 2, wordIndex: 1 });
});

test('stale events after stop are ignored (epoch guard)', () => {
  const engine = mockEngine();
  const clock = mockClock();
  const { speaker, stateLog } = makeSpeaker(engine, clock);

  speaker.play(CHUNKS);
  engine.fire('onstart');
  speaker.stop();
  assert.equal(speaker.getState(), 'idle');
  engine.fire('onend');   // stale
  engine.fire('onstart'); // stale
  assert.equal(speaker.getState(), 'idle');
  assert.deepEqual(stateLog, ['speaking', 'idle']);
  assert.equal(engine.calls.filter((c) => c.type === 'speak').length, 1);
});

test('stop from paused works and reposition is refused when idle', () => {
  const engine = mockEngine();
  const clock = mockClock();
  const { speaker } = makeSpeaker(engine, clock);

  assert.equal(speaker.reposition({ chunkIndex: 0, wordIndex: 0 }), false);
  speaker.play(CHUNKS);
  engine.fire('onstart');
  speaker.pause();
  speaker.stop();
  assert.equal(speaker.getState(), 'idle');
});

test('boundary charIndex maps to the nearest word (never exact matching)', () => {
  const engine = mockEngine();
  const clock = mockClock();
  const { speaker, wordLog } = makeSpeaker(engine, clock);

  speaker.play([{ text: 'Hola mundo cruel', paraIndex: 0 }]);
  engine.fire('onstart');
  engine.fire('onboundary', 6);  // lands between words — nearest is "mundo" (1)
  assert.deepEqual(wordLog.at(-1), { paraIndex: 0, wordIndex: 1 });
  engine.fire('onboundary', 13); // mid "cruel" → 2
  assert.deepEqual(wordLog.at(-1), { paraIndex: 0, wordIndex: 2 });
  assert.equal(speaker.getPosition().wordIndex, 2);
});
