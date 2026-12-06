/**
 * TTS — read-aloud via the browser's built-in speech synthesis (keyless).
 *
 * Shape follows tooltip.js: pure core exports (chunk queue state machine,
 * voice pick) plus one `attach` taking the reader's elements. The state
 * machine is driven by engine start/end/error events — never by polling
 * `.speaking` — with a recovery timeout so a stuck engine (the Chrome
 * ~15s-cutoff class of failure) advances the queue instead of wedging.
 *
 * Speech unit: one paragraph per utterance (storage already segments on
 * paragraphs; v3 sanitization keeps the text TTS-clean).
 */

import { wordCharOffsets, nearestWordIndex } from './tokenizer.js';

// ---------------------------------------------------------- pure helpers

/**
 * Centering math for auto-scroll: the scrollTop that puts a word's line in
 * the middle of the scroll container. Pure — offsets/heights in, px out,
 * clamped at 0.
 */
export function centerScrollTop(offsetTop, offsetHeight, clientHeight) {
  return Math.max(0, Math.round(offsetTop - (clientHeight - offsetHeight) / 2));
}

/**
 * Pick a Spanish voice: exact es-es first, then any es-*, else null
 * (the caller sets utterance.lang = 'es-ES' and lets the engine pick).
 * voiceURI is not portable — used only for the live session, never stored.
 */
export function pickSpanishVoice(voices) {
  const list = voices ?? [];
  return (
    list.find((v) => (v.lang ?? '').toLowerCase() === 'es-es') ??
    list.find((v) => (v.lang ?? '').toLowerCase().startsWith('es-')) ??
    null
  );
}

/**
 * Availability decision for the read-aloud controls — pure (exported for
 * tests). Unavailable only when speech synthesis is absent, or the voice
 * inventory is genuinely empty while idle. Engines re-fire voiceschanged,
 * sometimes with an empty list while voices reload — that transient must
 * never disable a session that is already running, and arriving voices
 * re-enable the controls after a slow first load.
 *
 * @returns {{playDisabled: boolean, showMessage: boolean}}
 */
export function availabilityUi({ hasSpeech, voiceCount, sessionActive }) {
  const unavailable = !hasSpeech || (voiceCount === 0 && !sessionActive);
  return { playDisabled: unavailable, showMessage: unavailable };
}

// --------------------------------------------------- queue state machine

/**
 * Playback state machine over a queue of paragraph chunks.
 *
 * Engine contract (injectable — mocked in tests):
 *   speak(chunk, handlers) — chunk {text}; handlers {onstart, onend, onerror,
 *     onboundary(charIndex)}; exactly one utterance at a time.
 *   cancel() — stop now, clear the engine queue.
 *   pause()/resume() — present only when portably resumable.
 *
 * Clock contract: set(fn, ms) → id, clear(id) — injected so tests control
 * time (stuck-engine recovery).
 *
 * @param {object} opts
 * @returns {{play, stop, pause, resume, reposition, getState, getPosition}}
 */
export function createSpeaker({
  engine,
  clock = { set: (fn, ms) => setTimeout(fn, ms), clear: (id) => clearTimeout(id) },
  recoveryMs = 20000,
  resumablePause = true,
  onState = () => {},
  onWord = () => {},
}) {
  let state = 'idle'; // 'idle' | 'speaking' | 'paused'
  let queue = [];
  let pos = { chunkIndex: 0, wordIndex: 0 };
  let epoch = 0; // bump on every (re)start — stale engine events are ignored
  let timer = null;

  function setState(next) {
    if (state === next) return; // re-entering the same state is not a transition
    state = next;
    onState(next);
  }

  function clearRecovery() {
    if (timer !== null) {
      clock.clear(timer);
      timer = null;
    }
  }

  function armRecovery(myEpoch) {
    clearRecovery();
    timer = clock.set(() => {
      // Stuck engine (no end/error — Chrome ~15s cutoff class): advance the
      // queue instead of wedging the UI.
      if (myEpoch === epoch && state === 'speaking') advanceIfCurrent(myEpoch);
    }, recoveryMs);
  }

  /** Speak queue[chunkIndex], sliced from wordIndex when resuming/repositioning. */
  function speakFrom(start) {
    pos = { ...start };
    const chunk = queue[start.chunkIndex];
    if (!chunk) {
      stop();
      return;
    }
    let text = chunk.text;
    let wordShift = 0;
    if (start.wordIndex > 0) {
      const table = wordCharOffsets(chunk.text);
      const at = table[start.wordIndex];
      if (at) {
        text = chunk.text.slice(at.start);
        wordShift = start.wordIndex;
      }
    }
    const myEpoch = ++epoch;
    // Cancel any live utterance first: cancel-fired end/error carry the old
    // epoch and are ignored by their handlers.
    try { engine.cancel(); } catch { /* engine dead — speak below surfaces it */ }
    armRecovery(myEpoch);
    engine.speak({ text }, {
      // Entered speaking at speak-time (Play → speaking per the state
      // machine) — onstart merely re-asserts it; a stuck engine that never
      // fires onstart is still rescued by the recovery timer.
      onstart: () => {
        if (myEpoch !== epoch) return;
        if (state !== 'speaking') setState('speaking');
      },
      onboundary: (charIndex) => {
        if (myEpoch !== epoch) return;
        const sliced = wordCharOffsets(text);
        const wordIndex = nearestWordIndex(sliced, charIndex) + wordShift;
        pos = { chunkIndex: start.chunkIndex, wordIndex };
        onWord({ paraIndex: chunk.paraIndex, wordIndex });
      },
      onend: () => advanceIfCurrent(myEpoch),
      onerror: () => advanceIfCurrent(myEpoch),
    });
    setState('speaking');
  }

  function advanceIfCurrent(myEpoch) {
    if (myEpoch !== epoch) return;
    clearRecovery();
    const next = pos.chunkIndex + 1;
    if (next >= queue.length) {
      stop();
      return;
    }
    speakFrom({ chunkIndex: next, wordIndex: 0 });
  }

  /** Start reading `chunks` from `start`. */
  function play(chunks, start = { chunkIndex: 0, wordIndex: 0 }) {
    queue = chunks ?? [];
    speakFrom({ chunkIndex: start.chunkIndex ?? 0, wordIndex: start.wordIndex ?? 0 });
  }

  function stop() {
    epoch++;
    clearRecovery();
    try { engine.cancel(); } catch { /* already dead */ }
    queue = [];
    pos = { chunkIndex: 0, wordIndex: 0 };
    setState('idle');
  }

  function pause() {
    if (state !== 'speaking') return;
    clearRecovery();
    if (resumablePause) {
      engine.pause();
      setState('paused');
    } else {
      // Pause is not portable here (iOS/Android may act as stop): cancel and
      // remember; resume re-speaks from the remembered chunk/offset.
      epoch++;
      engine.cancel();
      setState('paused');
    }
  }

  function resume() {
    if (state !== 'paused') return;
    if (resumablePause) {
      engine.resume();
      armRecovery(epoch);
      setState('speaking');
    } else {
      speakFrom(pos);
    }
  }

  /** Jump the speech position mid-session (word click during speech). */
  function reposition(start) {
    if (state === 'idle' || !queue.length) return false;
    speakFrom({
      chunkIndex: start.chunkIndex ?? 0,
      wordIndex: start.wordIndex ?? 0,
    });
    return true;
  }

  return {
    play,
    stop,
    pause,
    resume,
    reposition,
    getState: () => state,
    getPosition: () => ({ ...pos }),
  };
}

// -------------------------------------------------------- engine adapter

/** Adapt window.speechSynthesis to the injectable engine contract. */
function webSpeechEngine(synth, pickVoice) {
  return {
    speak(chunk, handlers) {
      const u = new SpeechSynthesisUtterance(chunk.text);
      const voice = pickVoice();
      if (voice) u.voice = voice;
      u.lang = voice?.lang ?? 'es-ES';
      u.onstart = handlers.onstart;
      u.onend = handlers.onend;
      u.onerror = handlers.onerror;
      u.onboundary = (e) => handlers.onboundary(e.charIndex);
      synth.speak(u);
    },
    cancel: () => synth.cancel(),
    pause: () => synth.pause(),
    resume: () => synth.resume(),
  };
}

// ----------------------------------------------------------------- attach

/**
 * Wire read-aloud into the reader: Play/Stop + Pause/Resume in the topbar,
 * word highlighting with centered auto-scroll, word-click repositioning
 * while speaking, and full teardown. Returns { stop } for app-level hooks.
 */
export function attachTts({
  reader,
  contentEl,
  playBtn,
  pauseBtn,
  unavailableEl,
  clock,
  recoveryMs,
  synth = typeof window !== 'undefined' && 'speechSynthesis' in window ? window.speechSynthesis : null,
}) {
  const hasSpeech = !!synth;
  let voices = [];
  let highlighted = null;
  let speaker = null;

  // Degraded state: no speech synthesis — visible message, Play dead.
  function markUnavailable() {
    playBtn.disabled = true;
    if (unavailableEl) unavailableEl.hidden = false;
  }

  function refreshVoices() {
    try { voices = synth.getVoices(); } catch { voices = []; }
    const voice = pickSpanishVoice(voices);
    if (voice) playBtn.title = `Read aloud — ${voice.name}`;
    return voices.length > 0;
  }

  // One availability decision per voices event (see availabilityUi): an
  // empty blip mid-session leaves a running read-aloud alone; voices
  // arriving late re-enable the controls.
  function applyAvailability() {
    const ui = availabilityUi({
      hasSpeech,
      voiceCount: voices.length,
      sessionActive: !!speaker && speaker.getState() !== 'idle',
    });
    playBtn.disabled = ui.playDisabled;
    if (unavailableEl) unavailableEl.hidden = !ui.showMessage;
  }

  if (!hasSpeech) {
    markUnavailable();
  } else {
    refreshVoices();
    synth.addEventListener?.('voiceschanged', () => {
      refreshVoices();
      applyAvailability();
    });
  }

  function clearHighlight() {
    if (highlighted) {
      highlighted.classList.remove('speaking');
      highlighted = null;
    }
  }

  function renderState(s) {
    playBtn.textContent = s === 'idle' ? '▶ Read aloud' : '⏹ Stop';
    pauseBtn.hidden = s === 'idle';
    pauseBtn.textContent = s === 'paused' ? '▶ Resume' : '⏸ Pause';
    if (s === 'idle') clearHighlight();
  }

  function highlightAndCenter(paraIndex, wordIndex) {
    clearHighlight();
    const span = contentEl.querySelector(
      `[data-para="${paraIndex}"][data-word-index="${wordIndex}"]`,
    );
    if (!span) return;
    span.classList.add('speaking');
    highlighted = span;
    contentEl.scrollTop = centerScrollTop(
      span.offsetTop,
      span.offsetHeight,
      contentEl.clientHeight,
    );
  }

  if (hasSpeech) {
    speaker = createSpeaker({
      engine: webSpeechEngine(synth, () => pickSpanishVoice(voices)),
      clock,
      recoveryMs,
      resumablePause: typeof synth.pause === 'function' && typeof synth.resume === 'function',
      onState: renderState,
      onWord: ({ paraIndex, wordIndex }) => highlightAndCenter(paraIndex, wordIndex),
    });

    playBtn.addEventListener('click', () => {
      if (!speaker || playBtn.disabled) return;
      if (speaker.getState() === 'idle') {
        const paras = reader.getParagraphs();
        if (!paras.length) return;
        const from = Math.min(reader.firstVisiblePara(), paras.length - 1);
        speaker.play(
          paras.map((text, paraIndex) => ({ text, paraIndex })),
          { chunkIndex: from, wordIndex: 0 },
        );
      } else {
        speaker.stop();
      }
    });

    pauseBtn.addEventListener('click', () => {
      if (!speaker) return;
      if (speaker.getState() === 'speaking') speaker.pause();
      else if (speaker.getState() === 'paused') speaker.resume();
    });

    // D1 — word click while speaking repositions; idle clicks behave as v3.
    reader.setWordClickHook?.((span) => {
      if (!speaker || speaker.getState() === 'idle') return;
      speaker.reposition({
        chunkIndex: Number(span.dataset.para),
        wordIndex: Number(span.dataset.wordIndex),
      });
    });

    window.addEventListener('pagehide', () => speaker?.stop());
  }

  return { stop: () => speaker?.stop() };
}
