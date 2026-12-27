import {
  CONFIG,
  UPGRADES,
  canBuyHarvester,
  canBuyMaker,
  canBuyUpgrade,
  canBuyWire,
  canMakeClip,
  canRecoverWire,
  canSell,
  harvesterCost,
  makerCost,
  reachesClips,
  worldFloor,
  type GameState,
} from './game.js';
import { STRINGS } from './i18n.js';

export type Language = keyof typeof STRINGS;
type Message = keyof typeof STRINGS.en.ui;
type Upgrade = keyof typeof UPGRADES;
type Values = Record<string, string | number>;
type Tip = [Message, Values?];

export const clock = (seconds: number) =>
  `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;

export function worldStatus(world: number) {
  if (world <= 0) return 'worldExhausted';
  if (world >= 80) return 'worldHealthy';
  if (world >= CONFIG.safeWorld) return 'worldStrained';
  if (world >= 30) return 'worldDamaged';
  return 'worldCritical';
}

export function labels(lang: Language) {
  const text = STRINGS[lang];
  const locale = lang === 'cs' ? 'cs-CZ' : 'en-US';
  const fmt = {
    int: new Intl.NumberFormat(locale, { maximumFractionDigits: 0 }),
    dec: new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }),
    money: new Intl.NumberFormat(locale, { style: 'currency', currency: 'USD' }),
    price: new Intl.NumberFormat(locale, {
      style: 'currency',
      currency: 'USD',
      minimumFractionDigits: 2,
      maximumFractionDigits: 3,
    }),
  };

  const rules = {
    target: fmt.int.format(CONFIG.target),
    phase2: fmt.int.format(CONFIG.phase2Clips),
    // The last fractional value can wrap sooner than the grouped integer limit.
    workshopCounter: fmt.dec.format(CONFIG.phase2Clips - 0.1),
    factoryCounter: fmt.dec.format(CONFIG.maxValue - 0.1),
    safe: CONFIG.safeWorld,
    floor: CONFIG.protectFloor,
    buffer: fmt.int.format(CONFIG.wireBuffer),
    sell: CONFIG.autoSellRate,
    recycle: fmt.dec.format(CONFIG.recycleWirePerSale),
    rescue: CONFIG.rescueWire,
    regen: fmt.dec.format(CONFIG.regenPerSecond),
    pricePct: Math.round((CONFIG.marketingPriceMultiplier - 1) * 100),
    harvestPct: Math.round((CONFIG.maximizeHarvestMultiplier - 1) * 100),
    sellMult: CONFIG.marketingSellMultiplier,
    jigsMult: CONFIG.jigsMultiplier,
  };

  const fill = (template: string, vars: Values = {}) =>
    template.replace(/\{(\w+)\}/g, (_, name: string) => String(vars[name] ?? rules[name as keyof typeof rules] ?? ''));
  const t = (key: Message, vars?: Values) => fill(text.ui[key], vars);
  // Display only completed units or tenths, allowing the same roundoff as the actions.
  const completed = (value: number, scale: number) => {
    const next = Math.ceil(value * scale) / scale;
    return reachesClips(value, next) ? next : Math.floor(value * scale) / scale;
  };
  const count = (value: number) => fmt.int.format(completed(value, 1));
  const clipCount = (value: number) => fmt.dec.format(completed(value, 10));
  const money = (value: number) => fmt.money.format(value);
  // Floor to one decimal so 59.96% never displays as a safe 60%.
  const worldPct = (world: number) => fmt.dec.format(Math.floor(world * 10) / 10);

  function logText(key: string) {
    if (key.startsWith('upgrade.'))
      return fill(text.events.upgrade, { name: text.upgrades[key.slice(8) as Upgrade].name });
    return text.events[key as keyof typeof text.events] ?? text.story[key as keyof typeof text.story]?.title ?? key;
  }

  // Suggest a specific next action without choosing for the player.
  function nextStep(s: GameState): Tip {
    // Affordable: the specific tip. Otherwise name the next buy and how to get the money.
    const buy = (canBuy: boolean, key: Message, name: string, cost: number): Tip => {
      if (canBuy) return [key, { money: money(cost) }];
      const sellFirst = canSell(s) && !s.upgrades.autoSell;
      return [sellFirst ? 'guideSellFor' : 'guideSaveFor', { name, money: money(cost) }];
    };
    const study = (id: Upgrade, key: Message) =>
      buy(canBuyUpgrade(s, id), key, text.upgrades[id].name, UPGRADES[id].cost);

    if (reachesClips(s.clips, CONFIG.target)) {
      if (s.policy === 'maximize') return ['guideQuota'];
      if (s.world < CONFIG.safeWorld) return ['guideHeal'];
    }
    if (canRecoverWire(s)) return ['guideDonation'];
    // Drones still bringing wire is not a stall.
    if (!canMakeClip(s) && !(s.running && s.harvesters > 0 && s.world > worldFloor(s))) {
      if (canBuyWire(s)) return ['guideBuyWire'];
      if (canSell(s)) return ['guideSellForWire'];
      return [s.running ? 'guideWaitWire' : 'guidePaused'];
    }
    if (!s.running && (s.makers > 0 || s.harvesters > 0 || s.upgrades.autoSell)) return ['guidePaused'];
    if (s.phase === 1) {
      if (!reachesClips(s.clips, 1)) return ['guideMake'];
      if (s.makers === 0 && s.funds === CONFIG.startFunds && canSell(s)) return ['guideSell'];
      if (s.makers === 0) return buy(canBuyMaker(s), 'guideBuyMaker', t('makerName'), makerCost(s));
      return [canBuyMaker(s) ? 'guideMoreMakers' : 'guideFactory', { money: money(makerCost(s)) }];
    }
    if (s.phase === 2)
      return s.upgrades.autoSell ? study('drones', 'guideDrones') : study('autoSell', 'guideSalesCart');
    if (s.harvesters === 0) return buy(canBuyHarvester(s), 'guideBuildDrone', t('droneName'), harvesterCost(s));
    if (s.policy === 'maximize') return ['guidePolicy'];
    if (!s.upgrades.recycling) return study('recycling', 'guideRecycling');
    return [s.world < CONFIG.safeWorld ? 'guideHeal' : 'guideFinish'];
  }

  function phaseProgress(s: GameState): [number, string, string] {
    if (s.phase === 2) {
      const cost = UPGRADES.drones.cost;
      const saved = Math.min(s.funds, cost);
      const price = money(cost);
      const label = (amount: string) => t('progressDrones', { money: amount, cost: price });
      return [saved / cost, label(money(saved)), label(price)];
    }
    const goal = s.phase === 1 ? CONFIG.phase2Clips : CONFIG.target;
    const made = Math.min(s.clips, goal);
    const limit = s.phase === 1 ? rules.phase2 : rules.target;
    const label = (n: string) => t('progressClips', { n, goal: limit });
    return [made / goal, label(count(made)), label(limit)];
  }

  function missing(s: GameState, canBuy: boolean, cost: number, maxed = false) {
    if (canBuy || s.ending) return '';
    // Match purchase tolerance so floating-point residue never adds a phantom cent.
    return maxed ? t('maxed') : t('need', { money: money(Math.ceil((cost - s.funds - 1e-9) * 100) / 100) });
  }

  return { text, fill, t, count, clipCount, money, fmt, rules, worldPct, logText, nextStep, phaseProgress, missing };
}
