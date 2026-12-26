import './style.css';
import { createEffect, createMemo, createSignal, flush, For, onSettled, Show } from 'solid-js';
import { render } from '@solidjs/web';
import {
  CONFIG,
  UPGRADES,
  UPGRADE_IDS,
  buyHarvester,
  buyMaker,
  buyUpgrade,
  buyWire,
  canBuyHarvester,
  canBuyMaker,
  canBuyUpgrade,
  canBuyWire,
  canMakeClip,
  canRecoverWire,
  canSell,
  clipPrice,
  harvestRate,
  harvesterCost,
  isUpgradeUnlocked,
  makeClip,
  makerCost,
  makerRate,
  recoverWire,
  sellInventory,
  sellRate,
  setPolicy,
  setRunning,
  setSpeed,
  spoolCost,
  wireBatch,
} from './game.js';
import { clock, worldStatus } from './labels';
import { createSession } from './session';
import { createFactoryScene } from './scene.js';

const SESSION_LABEL = {
  connecting: 'sessionConnecting',
  active: 'sessionActive',
  readonly: 'sessionReadonly',
  waiting: 'sessionWaiting',
  local: 'sessionLocal',
  closed: 'sessionConnecting',
} as const;

function App() {
  const ui = createSession();
  const { game, status, note, lang, copy, act, canPlay } = ui;
  const t: ReturnType<typeof copy>['t'] = (...args) => copy().t(...args);
  const playable = () => canPlay() && !game().ending;
  const progress = createMemo(() => copy().phaseProgress(game()));
  const tip = createMemo(() => copy().nextStep(game()));
  const preview = createMemo(() => {
    // Reserve room for the tip that can replace the current one during play.
    if (game().phase > 1 && game().policy === 'maximize' && tip()[0] !== 'guideQuota') return t('guideQuota');
    return tip()[0] === 'guideMake' ? t(...copy().nextStep(makeClip(game()))) : '';
  });
  const automated = () => game().makers > 0 || game().harvesters > 0 || game().upgrades.autoSell;
  const counterLimit = () => (game().phase === 1 ? copy().rules.workshopCounter : copy().rules.factoryCounter);
  const batch = () => wireBatch(game()) || CONFIG.spoolWire;
  const world = () => t('worldValue', { pct: copy().worldPct(game().world), status: t(worldStatus(game().world)) });
  const ending = createMemo(() => game().ending);
  const outcome = () => {
    const key = ending();
    return key && copy().text.endings[key];
  };
  let endingTitle!: HTMLHeadingElement;
  let researchTitle!: HTMLHeadingElement;
  let canvas!: HTMLCanvasElement;
  let insight!: HTMLDetailsElement;
  const milestone = createMemo(() => game().milestones.at(-1) ?? 'start');
  const story = () => copy().text.story[milestone() as keyof ReturnType<typeof copy>['text']['story']];
  const [seen, setSeen] = createSignal(ui.initialMilestone);
  const [announcement, setAnnouncement] = createSignal('');

  // State snapshots are cloned every tick. Keep unchanged history and log rows stable.
  const history = createMemo(
    () => {
      const s = game();
      return s.history.length ? s.history : [{ t: s.time, clips: s.clips, world: s.world }];
    },
    {
      equals: (a, b) =>
        a.length === b.length && a.every((p, i) => p.t === b[i].t && p.clips === b[i].clips && p.world === b[i].world),
    },
  );
  const graph = createMemo(() => {
    const points = history();
    const start = points[0].t;
    const end = points.at(-1)!.t;
    const span = Math.max(end - start, 1);
    const line = (share: (point: (typeof points)[number]) => number) =>
      points
        .map((p) => {
          const x = 38 + ((p.t - start) / span) * (310 - 38);
          const y = 130 - share(p) * (130 - 10);
          return `${x.toFixed(1)},${y.toFixed(1)}`;
        })
        .join(' ');
    return {
      from: clock(start),
      to: clock(end),
      clips: line((p) => Math.min(1, p.clips / CONFIG.target)),
      world: line((p) => p.world / 100),
    };
  });
  const log = createMemo(() => game().log, {
    equals: (a, b) => a.length === b.length && a.every((e, i) => e.t === b[i].t && e.key === b[i].key),
  });

  createEffect(
    () => ({ entries: log(), logText: copy().logText }),
    ({ entries, logText }, previous) => {
      // Only announce entries added since the last known event, never a restored history.
      const last = previous?.entries.at(-1);
      if (!last) return;
      const from = entries.findLastIndex((e) => e.t === last.t && e.key === last.key);
      if (from >= 0 && from + 1 < entries.length) {
        setAnnouncement(entries.slice(from + 1).map((e) => logText(e.key)).join(' '));
      }
    },
  );
  createEffect(
    () => ({ outcome: ending(), active: canPlay() }),
    ({ outcome, active }, previous) => {
      if (outcome && outcome !== previous?.outcome && active) endingTitle.focus();
    },
  );
  createEffect(milestone, (key) => {
    if (insight.open) setSeen(key);
  });
  let scene: ReturnType<typeof createFactoryScene>;
  createEffect(
    () => ({ state: game(), motion: ui.animate(), canPlay: canPlay(), lang: lang() }),
    ({ state, ...options }) => {
      scene ??= createFactoryScene(canvas);
      scene.update(state, options);
    },
  );
  onSettled(() => {
    const leave = (event: PageTransitionEvent) => {
      if (!event.persisted) scene.dispose();
    };
    window.addEventListener('pagehide', leave);
    return () => {
      window.removeEventListener('pagehide', leave);
      scene.dispose();
    };
  });

  function manufacture(event: MouseEvent & { currentTarget: HTMLButtonElement }) {
    const button = event.currentTarget;
    const top = event.isTrusted && game().phase === 1 ? button.getBoundingClientRect().top : null;
    act(makeClip, 'stat-wire', 'stat-inventory');
    // Measure the new phase's layout before the next tap can land.
    flush();
    if (top !== null && game().phase === 2) window.scrollBy(0, button.getBoundingClientRect().top - top);
    if (button.id === 'scene-make' && button.disabled && !game().ending) ui.focusControls();
  }

  function toggleAutomation() {
    act((s) => setRunning(s, !s.running));
    onSettled(() => {
      if (game().running && !automated()) ui.focusControls();
    });
  }

  function Research() {
    return (
      <For each={UPGRADE_IDS}>
        {(key) => {
          const id = key as keyof typeof UPGRADES;
          const upgrade = () => copy().text.upgrades[id];
          const cost = UPGRADES[id].cost;
          const done = () => game().upgrades[id];
          const canBuy = () => canBuyUpgrade(game(), id);
          const label = () => t('research', { money: copy().money(cost) });
          const description = () =>
            [
              done() ? t('researchDone') : copy().missing(game(), canBuy(), cost),
              id === 'recycling' && game().policy !== 'protect' ? t('needProtect') : '',
            ]
              .filter(Boolean)
              .join(' ');
          function buy() {
            act((s) => buyUpgrade(s, id), 'stat-funds');
            onSettled(() => {
              if (done()) researchTitle.focus();
            });
          }
          return (
            <li hidden={!done() && !isUpgradeUnlocked(game(), id)} class={{ done: done() }}>
              <div>
                <strong>{upgrade().name}</strong>
                <p>{copy().fill(upgrade().desc)}</p>
                <p class="need" id={`research-note-${id}`}>
                  {description()}
                </p>
              </div>
              <button
                type="button"
                class="btn small"
                hidden={done()}
                disabled={!canPlay() || !canBuy()}
                aria-describedby={`research-note-${id}`}
                aria-label={`${upgrade().name}: ${label()}`}
                onClick={buy}
              >
                {label()}
              </button>
            </li>
          );
        }}
      </For>
    );
  }

  function Explainer() {
    return (
      <For each={copy().text.explain} keyed={false}>
        {(entry) => (
          <details>
            <summary>{entry().title}</summary>
            <p>{entry().body}</p>
            <Show when={entry().source}>
              {(source) => (
                <p class="source">
                  {t('sourceLabel')}{' '}
                  <a href={source().url} target="_blank" rel="noopener">
                    {source().label}
                  </a>
                </p>
              )}
            </Show>
          </details>
        )}
      </For>
    );
  }

  return (
    <>
      <header class="site-header">
        <a class="skip-link" href="#controls">
          {t('skip')}
        </a>
        <div class="brand">
          <h1>{t('pageTitle')}</h1>
          <p class="save-status" role="status">
            <span id="storage-note" class="storage-note" hidden={!note()}>
              {note() ? t(note() as keyof ReturnType<typeof copy>['text']['ui']) : ''}
            </span>
            <span
              id="session-active"
              class="session-active"
              hidden={!['active', 'connecting', 'closed'].includes(status())}
            >
              {t('sessionActive')}
            </span>
            <span class="storage-note" aria-hidden="true">
              {t('storageCorrupt')}
            </span>
            <span class="storage-note" aria-hidden="true">
              {t('storageFailed')}
            </span>
          </p>
        </div>
        <nav class="header-links">
          <a href={`https://majkey25.github.io/little-ai/?lang=${lang()}#/alignment`} target="_blank" rel="noopener">
            {t('course')}
          </a>
          <button
            type="button"
            id="lang-toggle"
            class="chip"
            onClick={ui.toggleLanguage}
            aria-label={t('langToggleLabel')}
            lang={lang() === 'cs' ? 'en' : 'cs'}
          >
            {t('langToggle')}
          </button>
        </nav>
      </header>

      <main>
        <div id="session-bar" class="session-bar" hidden={status() === 'active' || status() === 'closed'}>
          <p id="session-note" role="status">
            {t(SESSION_LABEL[status()])}
          </p>
          <button
            type="button"
            id="continue-here"
            class="btn small"
            hidden={status() !== 'readonly' && status() !== 'waiting'}
            disabled={status() === 'waiting'}
            aria-busy={status() === 'waiting' ? 'true' : 'false'}
            onClick={ui.requestControl}
          >
            {t('sessionContinue')}
          </button>
        </div>
        <p id="announcer" class="visually-hidden" role="status">
          {announcement()}
        </p>

        <section id="ending" class="ending" hidden={!ending()}>
          <h2 id="ending-title" tabindex="-1" ref={endingTitle}>
            {outcome()?.title}
          </h2>
          <p id="ending-text">{copy().fill(outcome()?.text ?? '', { world: copy().worldPct(game().world) })}</p>
          <button type="button" class="btn danger" data-action="reset" disabled={!canPlay()} onClick={ui.reset}>
            {t('resetGame')}
          </button>
        </section>

        <div id="controls" class="game" tabindex="-1" ref={ui.controlsRef}>
          <section class="board" aria-labelledby="phase-name">
            <div class="board-head">
              <div class="phase">
                <p class="phase-step" id="phase-step">
                  {t('phaseStep', { n: game().phase })}
                </p>
                <h2 id="phase-name">{t(`phase${game().phase}`)}</h2>
                <p class="goal" id="goal">
                  {t(`goal${game().phase}`)}
                </p>
                <div class="progress">
                  <div
                    class="bar"
                    id="phase-progress"
                    role="progressbar"
                    aria-valuemin="0"
                    aria-valuemax="100"
                    aria-labelledby="goal"
                    aria-valuenow={Math.floor(progress()[0] * 100)}
                    aria-valuetext={progress()[1]}
                  >
                    <div class="bar-fill" id="phase-fill" style={{ width: `${progress()[0] * 100}%` }}></div>
                  </div>
                  <span class="progress-text" aria-hidden="true">
                    <span id="progress-text">{progress()[1]}</span>
                    <span id="progress-limit">{progress()[2]}</span>
                  </span>
                </div>
              </div>
            </div>

            <div class="factory-scene">
              <canvas
                id="factory-canvas"
                width="960"
                height="480"
                role="img"
                ref={canvas}
                aria-label={t('sceneAlt')}
              ></canvas>
              <button
                type="button"
                id="scene-make"
                class="scene-action scene-make"
                tabindex="-1"
                aria-label={t('makeClip')}
                title={t('makeClip')}
                disabled={!canPlay() || !canMakeClip(game())}
                onClick={manufacture}
              >
                <svg aria-hidden="true">
                  <use href="#clip-icon" />
                </svg>
              </button>
            </div>

            <div class="guide" id="guide" hidden={!!ending()}>
              <p>
                <strong class="guide-label">{t('guideTitle')}</strong> <span id="guide-text">{t(...tip())}</span>
              </p>
              <p id="guide-preview" aria-hidden="true" hidden={!preview()}>
                <strong class="guide-label">{t('guideTitle')}</strong> <span id="guide-preview-text">{preview()}</span>
              </p>
              <button
                type="button"
                id="toggle-run"
                class={['btn small', { primary: !game().running }]}
                hidden={game().running && !automated()}
                disabled={!playable()}
                aria-label={t(game().running ? 'pauseLabel' : 'resumeLabel')}
                onClick={toggleAutomation}
              >
                {t(game().running ? 'pause' : 'resume')}
              </button>
            </div>

            <div class="stations">
              <div class="station wire">
                <dl class="readout">
                  <div class="metric">
                    <dt>
                      <svg class="icon" aria-hidden="true">
                        <use href="#wire-icon" />
                      </svg>
                      <span>{t('statWire')}</span>
                    </dt>
                    <dd class="counter" data-limit={counterLimit()}>
                      <span id="stat-wire">{copy().count(game().wire)}</span>
                    </dd>
                  </div>
                </dl>
                <div class="station-actions">
                  <button
                    type="button"
                    id="buy-wire"
                    class="btn"
                    disabled={!canPlay() || !canBuyWire(game())}
                    onClick={() => act(buyWire, 'stat-wire', 'stat-funds')}
                  >
                    {t('buyWire', {
                      n: batch(),
                      money: copy().money((batch() * spoolCost(game())) / CONFIG.spoolWire),
                    })}
                  </button>
                  <button
                    type="button"
                    id="recover-wire"
                    class="btn"
                    hidden={!canRecoverWire(game())}
                    disabled={!canPlay()}
                    onClick={() => act(recoverWire, 'stat-wire')}
                  >
                    {t('recoverWire', { n: CONFIG.rescueWire })}
                  </button>
                </div>
              </div>
              <div class="station clips">
                <dl class="readout">
                  <div class="metric">
                    <dt>
                      <svg class="icon" aria-hidden="true">
                        <use href="#clip-icon" />
                      </svg>
                      <span>{t('statInventory')}</span>
                    </dt>
                    <dd class="counter" data-limit={counterLimit()}>
                      <span id="stat-inventory">{copy().fmt.dec.format(game().inventory)}</span>
                    </dd>
                  </div>
                  <div class="metric minor">
                    <dt>{t('statClips')}</dt>
                    <dd class="counter" data-limit={counterLimit()}>
                      <span id="stat-clips">{copy().fmt.dec.format(game().clips)}</span>
                    </dd>
                  </div>
                </dl>
                <div class="station-actions">
                  <button
                    type="button"
                    id="make-clip"
                    class="btn primary"
                    ref={ui.makeRef}
                    disabled={!canPlay() || !canMakeClip(game())}
                    onClick={manufacture}
                  >
                    {t('makeClip')}
                  </button>
                </div>
              </div>
              <div class="station sales">
                <dl class="readout">
                  <div class="metric">
                    <dt>
                      <svg class="icon" aria-hidden="true">
                        <use href="#funds-icon" />
                      </svg>
                      <span>{t('statFunds')}</span>
                    </dt>
                    <dd id="stat-funds">{copy().money(game().funds)}</dd>
                  </div>
                  <div class="metric minor">
                    <dt>{t('statPrice')}</dt>
                    <dd id="stat-price">{copy().fmt.price.format(clipPrice(game()))}</dd>
                  </div>
                </dl>
                <div class="station-actions">
                  <button
                    type="button"
                    id="sell"
                    class="btn"
                    disabled={!canPlay() || !canSell(game())}
                    onClick={() => act(sellInventory, 'stat-inventory', 'stat-funds')}
                  >
                    {t('sell', { money: copy().money(game().inventory * clipPrice(game())) })}
                  </button>
                </div>
              </div>
            </div>

            <div class="world" id="world" hidden={game().phase < 3}>
              <div class="world-head">
                <span class="world-label">
                  <svg class="icon" aria-hidden="true">
                    <use href="#world-icon" />
                  </svg>
                  <span id="world-label">{t('statWorld')}</span>
                </span>
                <strong id="world-value">{world()}</strong>
              </div>
              <div
                class="gauge"
                id="world-gauge"
                role="meter"
                aria-valuemin="0"
                aria-valuemax="100"
                aria-labelledby="world-label"
                aria-valuenow={game().world}
                aria-valuetext={world()}
                data-level={worldStatus(game().world)}
              >
                <div class="gauge-fill" id="world-fill" style={{ width: `${game().world}%` }}></div>
                <span class="gauge-mark" id="mark-safe" style={{ left: `${CONFIG.safeWorld}%` }}></span>
                <span class="gauge-mark floor" id="mark-floor" style={{ left: `${CONFIG.protectFloor}%` }}></span>
              </div>
              <p class="hint">{t('worldLegend')}</p>
            </div>

            <div class="speed" id="speed" role="group" aria-labelledby="speed-label" hidden={!automated()}>
              <span id="speed-label">{t('speed')}</span>
              <button
                type="button"
                class="chip"
                data-speed="1"
                disabled={!playable()}
                aria-pressed={game().speed === 1 ? 'true' : 'false'}
                onClick={() => act((s) => setSpeed(s, 1))}
              >
                1×
              </button>
              <button
                type="button"
                class="chip"
                data-speed="5"
                disabled={!playable()}
                aria-pressed={game().speed === 5 ? 'true' : 'false'}
                onClick={() => act((s) => setSpeed(s, 5))}
              >
                5×
              </button>
            </div>

            <details
              id="insight"
              ref={insight}
              class={['insight', { fresh: milestone() !== seen() }]}
              onToggle={() => {
                if (insight.open) setSeen(milestone());
              }}
            >
              <summary>
                <span class="insight-label">{t('insightLabel')}</span> <span id="story-title">{story().title}</span>
              </summary>
              <p id="story-text">{copy().fill(story().text)}</p>
            </details>
          </section>

          <div class="side">
            <section class="panel" aria-labelledby="automation-title">
              <h2 id="automation-title">{t('automationTitle')}</h2>
              <div class="buy">
                <p class="buy-info" id="maker-info">
                  {t('makerInfo', { n: game().makers, rate: copy().fmt.dec.format(makerRate(game())) })}
                </p>
                <button
                  type="button"
                  id="buy-maker"
                  class="btn"
                  aria-describedby="maker-need"
                  disabled={!canPlay() || !canBuyMaker(game())}
                  onClick={() => act(buyMaker, 'maker-info', 'stat-funds')}
                >
                  {t('buyMaker', { money: copy().money(makerCost(game())) })}
                </button>
                <p class="need" id="maker-need">
                  {copy().missing(game(), canBuyMaker(game()), makerCost(game()), game().makers >= CONFIG.maxCount)}
                </p>
              </div>
              <div class="buy" id="harvester-row" hidden={!game().upgrades.drones}>
                <p class="buy-info" id="harvest-info">
                  {t('harvestInfo', { n: game().harvesters, rate: copy().fmt.dec.format(harvestRate(game())) })}
                </p>
                <button
                  type="button"
                  id="buy-harvester"
                  class="btn"
                  aria-describedby="harvester-need"
                  disabled={!canPlay() || !canBuyHarvester(game())}
                  onClick={() => act(buyHarvester, 'harvest-info', 'stat-funds')}
                >
                  {t('buyHarvester', { money: copy().money(harvesterCost(game())) })}
                </button>
                <p class="need" id="harvester-need">
                  {copy().missing(
                    game(),
                    canBuyHarvester(game()),
                    harvesterCost(game()),
                    game().harvesters >= CONFIG.maxCount,
                  )}
                </p>
              </div>
              <p class="hint" id="sell-info">
                {game().upgrades.autoSell ? t('sellAuto', { rate: sellRate(game()) }) : t('sellManual')}
              </p>
            </section>

            <section class="panel" aria-labelledby="research-title">
              <h2 id="research-title" tabindex="-1" ref={researchTitle}>
                {t('researchTitle')}
              </h2>
              <p class="hint" id="research-locked" hidden={game().phase > 1}>
                {t('researchOpens', { n: copy().count(game().clips) })}
              </p>
              <ul class="research" id="research-list">
                <Research />
              </ul>
            </section>

            <section
              id="policy-panel"
              aria-labelledby="policy-title"
              hidden={game().phase < 2 && game().policy !== 'protect'}
              class={['panel', { prominent: game().phase === 3 }]}
            >
              <h2 id="policy-title">{t('policyTitle')}</h2>
              <fieldset class="policy" aria-labelledby="policy-title">
                <label class="option">
                  <input
                    type="radio"
                    name="policy"
                    value="maximize"
                    disabled={!playable()}
                    checked={game().policy === 'maximize'}
                    onChange={() => act((s) => setPolicy(s, 'maximize'))}
                  />
                  <span>
                    <strong>{t('policyMaximize')}</strong>
                    <small>{t('policyMaximizeDesc')}</small>
                  </span>
                </label>
                <label class="option">
                  <input
                    type="radio"
                    name="policy"
                    value="protect"
                    disabled={!playable()}
                    checked={game().policy === 'protect'}
                    onChange={() => act((s) => setPolicy(s, 'protect'))}
                  />
                  <span>
                    <strong>{t('policyProtect')}</strong>
                    <small>{t('policyProtectDesc')}</small>
                  </span>
                </label>
              </fieldset>
            </section>
          </div>
        </div>

        <div class="drawers">
          <details class="drawer">
            <summary>
              <h2 id="history-title">{t('historyTitle')}</h2>
            </summary>
            <svg class="graph" viewBox="0 0 320 165" role="img" aria-labelledby="history-title graph-desc">
              <line class="axis" x1="38" y1="10" x2="38" y2="130" />
              <line class="axis" x1="38" y1="130" x2="310" y2="130" />
              <line class="safe-line" x1="38" y1="58" x2="310" y2="58" />
              <text class="tick" x="30" y="14" text-anchor="end">
                100
              </text>
              <text class="tick" x="30" y="62" text-anchor="end">
                60
              </text>
              <text class="tick" x="30" y="134" text-anchor="end">
                0
              </text>
              <polyline id="graph-world" class="line-world" points={graph().world} />
              <polyline id="graph-clips" class="line-clips" points={graph().clips} />
              <text id="graph-time-start" class="tick" x="38" y="156">
                {graph().from}
              </text>
              <text id="graph-time-end" class="tick" x="310" y="156" text-anchor="end">
                {graph().to}
              </text>
            </svg>
            <ul class="legend">
              <li>
                <span class="swatch clips"></span>
                <span>{t('legendClips')}</span>
              </li>
              <li>
                <span class="swatch world"></span>
                <span>{t('legendWorld')}</span>
              </li>
            </ul>
            <p class="hint" id="graph-desc">
              {t('graphDesc', {
                time: clock(game().time),
                from: graph().from,
                to: graph().to,
                clips: copy().fmt.dec.format(game().clips),
                world: copy().worldPct(game().world),
              })}
            </p>
            <h3>{t('logTitle')}</h3>
            <ol class="log" id="log">
              <For each={[...log()].reverse()} keyed={false}>
                {(entry) => (
                  <li>
                    <span class="log-time">{clock(entry().t)}</span> {copy().logText(entry().key)}
                  </li>
                )}
              </For>
            </ol>
          </details>

          <details class="drawer">
            <summary>
              <h2 id="explain-title">{t('explainTitle')}</h2>
            </summary>
            <div class="explain-list" id="explain-list">
              <Explainer />
            </div>
          </details>

          <details class="drawer">
            <summary>
              <h2>{t('optionsTitle')}</h2>
            </summary>
            <ul class="rules">
              <li>{t('ruleSafe')}</li>
              <li>{t('ruleBad')}</li>
              <li>{t('ruleProtect')}</li>
              <li>{t('ruleWire')}</li>
              <li>{t('ruleRescue')}</li>
            </ul>
            <button type="button" class="btn danger" data-action="reset" disabled={!canPlay()} onClick={ui.reset}>
              {t('resetGame')}
            </button>
          </details>
        </div>
      </main>

      <footer class="site-footer">
        <p>
          <span>{t('attributionBefore')}</span>{' '}
          <a href="https://www.decisionproblem.com/paperclips/" target="_blank" rel="noopener">
            Universal Paperclips
          </a>{' '}
          <span>{t('attributionAfter')}</span>
        </p>
        <p>
          <span>{t('license')}</span>{' '}
          <a href="https://github.com/Majkey25/little-clip-factory" target="_blank" rel="noopener">
            {t('repo')}
          </a>
        </p>
      </footer>

      <dialog id="reset-dialog" aria-labelledby="reset-title" ref={ui.dialogRef} onClose={ui.confirmReset}>
        <form method="dialog">
          <h2 id="reset-title">{t('resetTitle')}</h2>
          <p id="reset-text">{t(status() === 'local' ? 'resetLocalText' : 'resetText')}</p>
          <div class="actions">
            <button type="submit" class="btn" value="cancel">
              {t('cancel')}
            </button>
            <button type="submit" id="reset-confirm" class="btn danger" value="confirm">
              {t(status() === 'local' ? 'resetLocalConfirm' : 'resetConfirm')}
            </button>
          </div>
        </form>
      </dialog>
    </>
  );
}

render(() => <App />, document.getElementById('game')!);
