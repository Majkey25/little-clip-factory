import { createEffect, createMemo, createSignal, onSettled } from 'solid-js';
import { advance, createState, type GameState } from './game.js';
import { createGameSession, createStore, SAVE_KEY } from './storage.js';
import { labels, type Language } from './labels';
import { approvedParentOrigin } from './embed.js';

const framed = window.parent !== window;
const parentOrigin = framed
  ? approvedParentOrigin(window.location.href, document.referrer, window.parent === window.top)
  : null;
if (framed && !parentOrigin) {
  const link = document.createElement('a');
  link.href = window.location.href;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  link.textContent =
    new URLSearchParams(window.location.search).get('lang') === 'cs'
      ? 'Otevři hru přímo. Na této stránce ji nelze vložit.'
      : 'Open the game directly. It cannot be embedded on this page.';
  document.body.replaceChildren(link);
  document.body.hidden = false;
  throw new Error('Unapproved game embedding');
}

const TICK_MS = 200;
const SAVE_MS = 2000;
const MAX_REAL_SECONDS = 1;
const POP = [{ transform: 'scale(1)' }, { transform: 'scale(var(--pop-scale, 1.12))' }, { transform: 'scale(1)' }];
const params = new URLSearchParams(location.search);
const embedded = params.get('embed') === '1';

export function createSession() {
  const store = createStore();
  const session = createGameSession(store, {
    locks: navigator.locks,
    channelFactory:
      typeof BroadcastChannel === 'function' ? () => new BroadcastChannel(`${SAVE_KEY}:session`) : undefined,
    onChange() {
      const wasWaiting = previousStatus === 'waiting';
      previousStatus = session.status;
      setGame(session.state);
      setStatus(session.status);
      setNote(session.note);
      if (!session.canPlay && dialog.open) dialog.close('cancel');
      if (wasWaiting && session.status === 'active') onSettled(() => controls.focus());
    },
  });
  let previousStatus = session.status;
  let dialog: HTMLDialogElement;
  let controls: HTMLDivElement;
  let makeButton: HTMLButtonElement;
  const [game, setGame] = createSignal(session.state);
  const [status, setStatus] = createSignal(session.status);
  const [note, setNote] = createSignal(session.note);
  const canPlay = () => status() === 'local' || status() === 'active';
  const [lang, setLang] = createSignal(readLanguage());
  const copy = createMemo(() => labels(lang()));
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
  const [motion, setMotion] = createSignal(params.get('motion') !== 'off');
  const [reduce, setReduce] = createSignal(reduced.matches);
  const animate = () => motion() && !reduce();

  function readLanguage(): Language {
    const current = new URLSearchParams(location.search);
    return current.get('lang') === 'cs' || (!current.has('lang') && store.loadLang() === 'cs') ? 'cs' : 'en';
  }

  function preferences(language: Language, enabled?: boolean) {
    setLang(language);
    const url = new URL(location.href);
    url.searchParams.set('lang', language);
    if (enabled !== undefined) {
      setMotion(enabled);
      if (enabled) url.searchParams.delete('motion');
      else url.searchParams.set('motion', 'off');
    }
    history.replaceState(history.state, '', url);
  }

  function toggleLanguage() {
    const next = lang() === 'cs' ? 'en' : 'cs';
    if (session.shared) store.saveLang(next);
    preferences(next);
  }

  function reset() {
    if (!session.canPlay) return;
    dialog.returnValue = '';
    dialog.showModal();
  }

  function confirmReset() {
    if (dialog.returnValue !== 'confirm' || !session.canPlay) return;
    session.commit(createState());
    session.save();
    onSettled(() => makeButton.focus());
  }

  function act(action: (state: GameState) => GameState, ...targets: string[]) {
    if (!session.canPlay) return;
    // The lock owner has the latest committed action, even during a batched UI update.
    const next = action(session.state);
    if (!session.commit(next)) return;
    if (animate()) {
      for (const id of targets) document.getElementById(id)?.animate(POP, { duration: 260 });
    }
  }

  createEffect(
    () => ({ language: lang(), title: copy().t('pageTitle') }),
    ({ language, title }) => {
      document.documentElement.lang = language;
      document.title = title;
    },
  );
  createEffect(motion, (enabled) => {
    document.body.classList.toggle('motion-off', !enabled);
  });
  createEffect(status, (mode) => {
    document.body.classList.toggle('connecting', mode === 'connecting' || mode === 'closed');
  });

  onSettled(() => {
    document.body.classList.toggle('embed', embedded);
    document.body.hidden = false;
    const controller = new AbortController();
    const { signal } = controller;

    reduced.addEventListener('change', () => setReduce(reduced.matches), { signal });
    window.addEventListener('popstate', () => setLang(readLanguage()), { signal });
    document.addEventListener(
      'visibilitychange',
      () => {
        if (document.visibilityState === 'hidden') session.save();
      },
      { signal },
    );
    window.addEventListener(
      'storage',
      (event) => {
        if (event.key === SAVE_KEY) session.refresh();
      },
      { signal },
    );
    window.addEventListener('pagehide', () => session.stop(), { signal });
    let last = performance.now();
    window.addEventListener(
      'pageshow',
      () => {
        last = performance.now();
        session.start();
      },
      { signal },
    );
    session.start();

    const ticks = setInterval(() => {
      const now = performance.now();
      // A sleeping tab must never fast-forward the world.
      const real = Math.min((now - last) / 1000, MAX_REAL_SECONDS);
      last = now;
      if (session.canPlay) session.commit(advance(session.state, real * session.state.speed));
    }, TICK_MS);
    const saves = setInterval(() => session.save(), SAVE_MS);

    if (embedded && parentOrigin) {
      window.addEventListener(
        'message',
        (event) => {
          if (
            event.source !== window.parent ||
            event.origin !== parentOrigin ||
            event.data?.type !== 'little-ai:preferences' ||
            !['en', 'cs'].includes(event.data.lang) ||
            typeof event.data.motion !== 'boolean'
          )
            return;
          preferences(event.data.lang, event.data.motion);
        },
        { signal },
      );
      window.parent.postMessage({ type: 'little-clip-factory:ready' }, parentOrigin);
    }
    return () => {
      clearInterval(ticks);
      clearInterval(saves);
      controller.abort();
      session.stop();
    };
  });

  return {
    initialMilestone: session.state.milestones.at(-1) ?? 'start',
    game,
    canPlay,
    status,
    note,
    lang,
    copy,
    animate,
    act,
    toggleLanguage,
    reset,
    confirmReset,
    requestControl: session.requestControl,
    focusControls: () => controls.focus({ preventScroll: true }),
    dialogRef: (el: HTMLDialogElement) => {
      dialog = el;
    },
    controlsRef: (el: HTMLDivElement) => {
      controls = el;
    },
    makeRef: (el: HTMLButtonElement) => {
      makeButton = el;
    },
  };
}
