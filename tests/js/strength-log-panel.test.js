import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Model } from '../../custom_components/strength_log/frontend/strength-log-panel.js';
import month from '../fixtures/two_groups.json';
import oldMonth from '../fixtures/month.json';

// Every workout here is made up.
const TODAY = '2026-03-20';
const ZONE = 'Europe/Kyiv'; // of Home Assistant; the browser is in New York (vitest.config.js)
const noon = (day) => new Date(`${day}T10:00:00Z`);
const dayNumber = (day) => Date.parse(`${day}T00:00:00Z`) / 864e5;
const exercise = (name, sets, extra = {}) => ({ name, test: false, plan: sets, sets, ...extra });
/** Pull-ups, or any exercises when a list of them is given. */
const workout = (day, sets, plan = sets, extra = {}) => ({
  id: `w-${day}`,
  start: `${day}T10:00:00Z`,
  end: `${day}T10:15:00Z`,
  exercises: typeof sets[0] === 'object' ? sets : [exercise('pullUp', sets, { plan })],
  ...extra,
});
const testDay = (day, sets, plan) => workout(day, [exercise('pullUp', sets, { test: true, plan })]);
const NEXT = { date: '2026-03-22', validUntil: '2026-04-03', exercise: 'pullUp', sets: [6, 5, 4], rest: 150, text: 'One rep more' };
const COMING = [
  { date: '2026-03-21', exercises: [{ name: 'pushUp', variant: 'knees', sets: [], rest: 120, text: 'Stop early' }, { name: 'squat', variant: 'chair', sets: [9, 8], rest: 90 }] },
  { date: '2026-03-23', exercises: [{ name: 'pullUp' }, { name: 'kneeRaise', variant: 'knees' }] },
  { date: '2026-03-24', exercises: [{ name: 'pushUp' }] },
];
const log = (workouts, extra = {}) => ({ workouts, body: {}, ...extra });
const model = (...workouts) => new Model(log(workouts), dayNumber(TODAY), ZONE);
const planned = (today, extra) => new Model(log([workout(TODAY, [5])], extra), dayNumber(today), ZONE);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: noon(TODAY) });
});
afterEach(() => {
  document.body.replaceChildren();
  vi.useRealTimers();
});

describe('Model', () => {
  it('counts missed reps set by set: extra reps in one set do not hide a miss in another', () => {
    expect(model(workout(TODAY, [5])).short(exercise('pullUp', [6, 2], { plan: [5, 4, 3] }))).toBe(0 + 2 + 3);
  });

  it('has no shortfall when the plan is done, when there is no plan and on a test', () => {
    const m = model(workout(TODAY, [5]));
    expect(m.short(exercise('pullUp', [5, 4, 3]))).toBe(0);
    expect(m.short(exercise('pushUp', [9, 8], { plan: [] }))).toBe(0);
    expect(m.short(exercise('pullUp', [3], { plan: [5, 4, 3], test: true }))).toBe(0);
  });

  it('cools a muscle down to zero in 7 days', () => {
    const m = model(workout('2026-03-10', [5, 4]));
    const day = dayNumber('2026-03-10');
    expect(m.heat('lats', day)).toBe(1);
    expect(m.heat('lats', day + 3)).toBeCloseTo(4 / 7);
    expect(m.heat('lats', day + 6)).toBeGreaterThan(0);
    expect(m.heat('lats', day + 7)).toBe(0);
    expect(m.heat('lats', day + 30)).toBe(0);
  });

  it('heats a muscle by its share of the work, and only from the day of the workout', () => {
    const m = model(workout('2026-03-10', [exercise('pullUp', [5]), exercise('squat', [9])]));
    const day = dayNumber('2026-03-10');
    expect(m.heat('biceps', day)).toBeCloseTo(0.6);
    expect(m.heat('glutes', day)).toBeCloseTo(0.3);
    expect(m.heat('triceps', day)).toBe(0);
    expect(m.heat('lats', day - 1)).toBe(0);
  });

  it('knows that lunges and Bulgarian squats load other muscles than a squat on two legs', () => {
    const heat = (variant, name = 'squat') => {
      const m = model(workout(TODAY, [exercise(name, [9], variant ? { variant } : {})]));
      return Object.fromEntries(['quads', 'glutes', 'hams', 'calves', 'erector'].map((k) => [k, m.heat(k, dayNumber(TODAY))]));
    };
    const squat = { quads: 1, glutes: 0.3, hams: 0, calves: 0.2, erector: 0.3 };
    for (const variant of [undefined, 'regular', 'chair', 'somethingNew']) expect(heat(variant)).toEqual(squat);
    expect(heat('lunge')).toEqual({ quads: 1, glutes: 0.5, hams: 0.3, calves: 0.35, erector: 0.3 });
    expect(heat('split')).toEqual({ quads: 1, glutes: 0.4, hams: 0.25, calves: 0.2, erector: 0.3 });
    // What only the exercise loads and this way of doing it does not, stays cold
    expect(heat('oneLeg', 'bridge').erector).toBe(0.75);
    expect(heat('split', 'lunge')).toEqual({ quads: 0, glutes: 0, hams: 0, calves: 0, erector: 0 });
  });

  it('counts the sets of 7 days for the muscles that work hard, without empty sets', () => {
    const m = model(
      workout('2026-03-13', [exercise('pushUp', [9, 9, 9])]), // the eighth day back
      workout('2026-03-14', [exercise('pushUp', [9, 8, 0])]),
      workout(TODAY, [exercise('pullUp', [5, 4]), exercise('pushUp', [9])]),
    );
    expect(m.sets('chest', dayNumber(TODAY))).toBe(2 + 1); // pull-ups help the chest too little to count
    expect(m.sets('lats', dayNumber(TODAY))).toBe(2);
    expect(m.sets('lats', dayNumber('2026-03-19'))).toBe(0);
    expect(m.lastDay('chest', dayNumber(TODAY))).toBe(dayNumber(TODAY));
    expect(m.lastDay('chest', dayNumber('2026-03-19'))).toBe(dayNumber('2026-03-14'));
    expect(m.lastDay('chest', dayNumber('2026-03-19'), 'pullUp')).toBeUndefined();
  });

  it('compares records only within one exercise and variant, also between two workouts of a day', () => {
    const first = workout(TODAY, [exercise('pushUp', [12], { variant: 'knees' })], [], { id: 'first' });
    const second = workout(TODAY, [exercise('pushUp', [7], { variant: 'regular' }), exercise('pullUp', [3])], [], { id: 'second' });
    const third = workout(TODAY, [exercise('pushUp', [7], { variant: 'regular' }), exercise('pullUp', [4])], [], { id: 'third' });
    const m = model(first, second, third);
    const records = m.list.map((w) => w.exercises.map((e) => m.record(w, e)));
    expect(records).toEqual([[false], [false, false], [false, true]]);
  });

  it('has no record before there is something to beat', () => {
    const first = workout('2026-03-18', [7]), missed = workout('2026-03-19', [exercise('squat', [0])]), next = workout(TODAY, [exercise('squat', [9]), exercise('pullUp', [8])]);
    const m = model(first, missed, next);
    expect(m.list.map((w) => w.exercises.map((e) => m.record(w, e)))).toEqual([[false], [false], [false, true]]);
  });

  it('counts the day of a workout in the time zone of Home Assistant, not of the browser', () => {
    const night = workout(TODAY, [5], [5], { start: '2026-03-19T22:30:00Z' }); // 00:30 on 20 March in Kyiv
    expect(new Date(night.start).getDate()).toBe(19); // still the evening before in New York
    expect(model(night).list[0].day).toBe(dayNumber(TODAY));
  });

  it('takes `coming`, and `next` only without it', () => {
    expect(planned(TODAY, { coming: COMING, next: NEXT }).plans.map((p) => p.day)).toEqual(['2026-03-21', '2026-03-23', '2026-03-24'].map(dayNumber));
    expect(planned(TODAY, { next: NEXT }).plans).toMatchObject([{ day: dayNumber('2026-03-22'), exercises: [{ name: 'pullUp', sets: [6, 5, 4] }] }]);
    expect(planned(TODAY, { coming: [], next: NEXT }).plans).toEqual([]);
    expect(planned(TODAY, {}).plans).toEqual([]);
  });

  it('moves a workout that is late to today and makes up no days for the ones after it', () => {
    expect(planned('2026-03-21', { coming: COMING }).plans[0]).toMatchObject({ day: dayNumber('2026-03-21'), late: false });
    const { plans } = planned('2026-03-22', { coming: COMING });
    expect(plans[0]).toMatchObject({ day: dayNumber('2026-03-22'), late: true });
    expect(plans.slice(1).map((p) => p.day)).toEqual([null, null]);
  });

  it('keeps `next` until validUntil, and `coming` for as long as it takes', () => {
    expect(planned('2026-04-04', { coming: COMING }).stale).toBe(false);
    expect(planned('2026-04-03', { next: NEXT }).stale).toBe(false);
    expect(planned('2026-04-04', { next: NEXT })).toMatchObject({ stale: true, plans: [] });
    expect(planned('2026-04-04', {}).stale).toBe(false);
  });
});

/** The last workouts of both groups, and the plan the phone made right after them. */
const both = (extra = {}) => log([
  workout('2026-03-19', [exercise('pushUp', [12, 10], { variant: 'knees' }), exercise('squat', [15, 15]), exercise('plank', [30], { unit: 's' })]),
  workout(TODAY, [exercise('pullUp', [5, 4]), exercise('kneeRaise', [9, 8]), exercise('bridge', [10])]),
], { coming: [
  { date: '2026-03-23', exercises: [{ name: 'pushUp', variant: 'regular', sets: [13, 11], rest: 120, text: 'One rep more' }, { name: 'squat', sets: [16, 16], rest: 120 }, { name: 'plank', sets: [35], unit: 's' }] },
  { date: '2026-03-24', exercises: [{ name: 'pullUp', sets: [6, 4], rest: 180 }, { name: 'kneeRaise', sets: [10, 9], rest: 90 }, { name: 'hang', sets: [], unit: 's' }] },
  { date: '2026-03-26', exercises: [{ name: 'pushUp' }, { name: 'squat' }, { name: 'plank', unit: 's' }] },
], ...extra });
const on = (day, data = both()) => new Model(data, dayNumber(day), ZONE);
/** What the phone sends when it is opened during the break: it knows about it. */
const FRESH = [
  { date: '2026-03-30', exercises: [{ name: 'pushUp', variant: 'knees', sets: [9, 8], rest: 120, text: 'Після перерви: коротко й легко' }, { name: 'squat', sets: [12, 12], rest: 120, text: 'Після перерви: коротко й легко' }] },
  { date: '2026-03-31', exercises: [{ name: 'pullUp', sets: [4, 3], rest: 180, text: 'Після перерви: коротко й легко' }] },
];

describe('Model after a break', () => {
  it('takes the plan as it was sent for seven days without training', () => {
    expect(on('2026-03-27').plans[0]).toMatchObject({ late: true, exercises: both().coming[0].exercises });
    expect(on('2026-03-27').plans.some((p) => p.light)).toBe(false);
  });

  it('knows from the eighth day that the workout will be light, but not how light', () => {
    for (const day of ['2026-03-28', '2026-04-20']) {
      const { plans, stale } = on(day);
      expect(stale).toBe(false);
      expect(plans[0]).toEqual({ date: '2026-03-23', day: dayNumber(day), late: true, light: true, exercises: [{ name: 'pushUp', rest: 120 }, { name: 'squat', rest: 120 }] });
      expect(plans[1]).toEqual({ date: '2026-03-24', day: null, light: true, exercises: [{ name: 'pullUp', rest: 180 }, { name: 'kneeRaise', rest: 90 }] });
    }
  });

  it('leaves out what he has never done, and a group that is all new stays as it was sent', () => {
    const first = both().workouts[1];
    first.exercises = [exercise('pullUp', [5, 4]), exercise('kneeRaise', [0])];
    const { plans } = on('2026-03-28', { ...both(), workouts: [first] });
    expect(plans[0]).toMatchObject({ exercises: both().coming[0].exercises });
    expect(plans[0].light).toBeUndefined();
    expect(plans[1]).toMatchObject({ light: true, exercises: [{ name: 'pullUp' }] });
  });

  it('believes a plan that was made during the break, however long that lasts', () => {
    for (const day of ['2026-03-30', '2026-04-20']) {
      const { plans, stale } = on(day, both({ coming: FRESH }));
      expect(stale).toBe(false);
      expect(plans.map((p) => p.exercises)).toEqual(FRESH.map((p) => p.exercises));
      expect(plans.some((p) => p.light)).toBe(false);
    }
  });

  it('does not take small work for training', () => {
    const data = both();
    data.workouts.push(workout('2026-03-25', [exercise('bridge', [12]), exercise('facePull', [15]), exercise('hang', [20], { unit: 's' })]), workout('2026-03-26', [exercise('pullUp', [0])]));
    expect(on('2026-03-28', data).plans[0].light).toBe(true);
    data.workouts.push(workout('2026-03-27', [exercise('pullUp', [4])]));
    expect(on('2026-03-28', data).plans[0].light).toBeUndefined();
  });
});

describe('strength-log-panel', () => {
  /** Puts the page in the document the way Home Assistant does and sends it the log. */
  function open(data, callWS = vi.fn(async () => ({ qr: '<svg id="code"></svg>', link: 'x:' }))) {
    const page = document.createElement('strength-log-panel');
    const stop = vi.fn();
    let send;
    const subscribeMessage = vi.fn(async (listener) => {
      send = listener;
      return stop;
    });
    document.body.append(page);
    page.hass = { config: { time_zone: ZONE }, themes: { darkMode: false }, connection: { subscribeMessage }, callWS };
    send(data);
    const $ = (q) => page.shadowRoot.querySelector(q);
    const $$ = (q) => [...page.shadowRoot.querySelectorAll(q)];
    /** Home Assistant sets `hass` again on every state change. */
    const stateChange = () => { page.hass = { ...page._hass }; };
    const day = (d) => $(`.day[data-d="${dayNumber(d)}"]`);
    const chosen = () => $$('.day[aria-pressed=true]').map((b) => +b.dataset.d);
    const row = (m) => $(`.row[data-m=${m}]`);
    const chart = (name) => $$('.tr').find((c) => c.querySelector('p').textContent === name);
    const bricks = (c = '') => $$(`.now .cols i[class="${c}"]`).length;
    /** The texts of an element with a space between them, the way they are read. */
    const words = (el) => {
      const texts = [], walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      while (walk.nextNode()) texts.push(walk.currentNode.data);
      return texts.join(' ').replace(/\s+/g, ' ').trim();
    };
    return { page, $, $$, send, stateChange, day, chosen, row, chart, bricks, words, stop, subscribeMessage, callWS, card: () => words($('.now')), next: () => words($('.next')) };
  }
  const settle = () => new Promise((done) => setTimeout(done));

  it('subscribes once and unsubscribes when it leaves the document', async () => {
    const { page, stateChange, subscribeMessage, stop } = open(log([workout(TODAY, [5])]));
    stateChange();
    expect(subscribeMessage).toHaveBeenCalledTimes(1);
    expect(subscribeMessage.mock.calls[0][1]).toEqual({ type: 'strength_log/subscribe' });
    page.remove();
    await settle();
    expect(stop).toHaveBeenCalledTimes(1);
  });

  describe('with one workout of pull-ups', () => {
    const sparse = () => log([workout('2026-03-19', [7, 5, 2], [7, 5, 4], { maxPulse: 151, pulseDrop: 24, pain: true, painAt: ['elbow', 'back'] })], {
      coming: COMING, program: { rows: [[4, 3], [5, 4], [5, 5]], next: 1 }, body: { weight: { '2026-03-18': 80.25 } },
    });

    it('opens on today, also when the last workout was before it', () => {
      const { chosen, card, $ } = open(sparse());
      expect(chosen()).toEqual([dayNumber(TODAY)]);
      expect($('.body h2').textContent).toBe('М’язи сьогодні');
      expect(card()).toBe('Відпочинок Пʼятниця, 20 березня');
    });

    it('opens on the workout that is late, because it is shown on today', () => {
      vi.setSystemTime(noon('2026-03-24'));
      const { chosen, card } = open(sparse());
      expect(chosen()).toEqual([dayNumber('2026-03-24')]);
      expect(card()).toContain('Груди і ноги Вівторок, 24 березня, за планом');
    });

    it('names a workout after what was done', () => {
      const { day, card, bricks, $ } = open(sparse());
      day('2026-03-19').click();
      expect($('.body h2').textContent).toBe('М’язи 19 березня');
      expect($('.now h2').textContent).toBe('Спина');
      expect(card()).toContain('Четвер, 19 березня');
      expect(card()).toContain('7, 5, 2');
      expect([bricks(), bricks('miss'), bricks('o')]).toEqual([14, 2, 0]);
    });

    it('lists the facts of the workout', () => {
      const { $$, day } = open(sparse());
      day('2026-03-19').click();
      expect($$('.facts span').map((f) => f.textContent)).toEqual([
        'Підтягування: до плану забракло 2',
        'Найвищий пульс 151',
        'За хвилину відпочинку пульс упав на 24',
        'Боліло: лікоть, поперек',
      ]);
    });

    it('shows the next two workouts, with the rest and the reason of the nearest', () => {
      const { next, card, $, $$ } = open(sparse());
      expect($$('.next .plan')).toHaveLength(2);
      expect(next()).toContain('Груди і ноги');
      expect(next()).toContain('Завтра, 21 березня');
      expect(next()).toContain('Віджимання: скільки зможеш');
      expect(next()).toContain('Присідання: 2 підходи');
      expect(next()).toContain('Віджимання: stop early');
      expect(next()).toContain('Відпочинок між підходами: віджимання 2:00, присідання 1:30');
      expect(next()).toContain('Спина і прес');
      expect(next()).toContain('Понеділок, 23 березня');
      expect(next()).not.toContain('Підтягування:'); // the count is not known yet
      $('.next [data-d]').click();
      expect(card()).toContain('9, 8'); // the reps of every set are on the day itself
    });

    it('says "as many as you can" once per exercise, not again as the reason', () => {
      const plan = (text) => ['pushUp', 'squat'].map((name) => ({ name, variant: 'regular', sets: [], rest: 120, text }));
      const { next, card, $, send } = open(log([workout(TODAY, [5])], { coming: [{ date: '2026-03-21', exercises: plan('Перший підхід: скільки зможеш') }] }));
      expect(next()).toBe('Далі Груди і ноги Завтра, 21 березня Віджимання: скільки зможеш Присідання: скільки зможеш Відпочинок між підходами 2:00');
      $('.next [data-d]').click();
      expect(card().match(/скільки зможеш/g)).toHaveLength(2);
      send(log([workout(TODAY, [5])], { coming: [{ date: '2026-03-21', exercises: plan('Була перерва, тому знову скільки зможеш') }] }));
      expect(next()).toContain('скільки зможеш Була перерва, тому знову скільки зможеш Відпочинок'); // a real reason stays, once for all
    });

    it('names both groups of a day on the strip', () => {
      const { day } = open(sparse());
      const name = (d) => day(d).querySelector(':scope > span:last-child').textContent;
      expect(name('2026-03-19')).toBe('Спина');
      expect(name('2026-03-20')).toBe('');
      expect(name('2026-03-21')).toBe('Груди і\u00a0ноги'); // breaks before «і», not after it
      expect(name('2026-03-23')).toBe('Спина і\u00a0прес');
    });

    it('shows a planned day with outlined bars and bricks, and a day with nothing as rest', () => {
      const { $, day, card, bricks } = open(sparse());
      expect(day('2026-03-21').querySelector('.bars').classList).toContain('plan');
      expect(day('2026-03-21').getAttribute('aria-label')).toBe('Субота, 21 березня, груди і ноги, за планом');
      expect(day('2026-03-20').getAttribute('aria-current')).toBe('date');
      $('.next [data-d]').click();
      expect($('.now h2').textContent).toBe('Груди і ноги');
      expect(card()).toContain('Субота, 21 березня, за планом');
      expect(card()).toContain('з колін');
      expect([bricks(), bricks('o')]).toEqual([0, 17]);
      day('2026-03-23').click();
      expect(card()).toContain('кількість ще невідома');
      day('2026-03-22').click();
      expect(card()).toBe('Відпочинок Неділя, 22 березня');
    });

    it('ends the choice of days with the last planned one', () => {
      const { day, $$ } = open(sparse());
      expect(day('2026-03-24').disabled).toBe(false);
      expect(day('2026-03-25').disabled).toBe(true);
      expect(+$$('.day')[0].dataset.d).toBe(dayNumber('2026-03-16'));
    });

    it('shows progress only of what was done or measured', () => {
      const { $, $$, chart, words } = open(sparse());
      expect($('.trends h2').textContent).toBe('Прогрес');
      expect($$('.tr p:first-child').map((p) => p.textContent)).toEqual(['Підтягування', 'Вага']);
      expect(words(chart('Підтягування'))).toBe('Підтягування 14 повторів за тренування Найкращий підхід 7, крок програми 2 з 3');
      expect(words(chart('Вага'))).toBe('Вага 80,3 кг 18 березня');
      expect(chart('Підтягування').textContent).toContain('програми\u00a02\u00a0з\u00a03'); // never broken over two lines
    });

    it('has no progress to show while nothing was done or measured', () => {
      const { $, send } = open(log([workout(TODAY, [0, 0], [5, 4])]));
      expect($('.trends').hidden).toBe(true);
      send(sparse());
      expect($('.trends').hidden).toBe(false);
    });

    it('follows the theme, and the system while Home Assistant has not told the theme', () => {
      const { page } = open(sparse());
      const set = (themes) => { page.hass = { ...page._hass, themes }; return page.hasAttribute('dark'); };
      expect(set({ darkMode: true })).toBe(true);
      expect(set({ darkMode: false })).toBe(false);
      // Themes that arrive before the config leave `darkMode` out, though Home Assistant is already dark
      vi.stubGlobal('matchMedia', (query) => ({ matches: query === '(prefers-color-scheme: dark)' }));
      expect(set({})).toBe(true);
      expect(set({ darkMode: false })).toBe(false);
      vi.unstubAllGlobals();
    });

    it('names the exercises for a muscle that were not done yet', () => {
      const { $$, row } = open(sparse());
      row('chest').click();
      expect($$('.muscle p').map((p) => p.textContent)).toEqual(['Віджимання: головний м’яз, ще не робив', 'Підтягування: трохи допомагає, 19 березня', 'Повільне опускання: трохи допомагає, ще не робив']);
    });

    it('counts sets for the muscles that work hard and tells when they last did', () => {
      const { row, words, day } = open(sparse());
      expect(words(row('lats'))).toBe('Спина 3 19 бер');
      expect(words(row('chest'))).toBe('Груди 0 лише трохи'); // pull-ups warm the chest in the figure, but do not count here
      expect(words(row('triceps'))).toBe('Трицепси 0 ще ні');
      day('2026-03-18').click();
      expect(words(row('chest'))).toBe('Груди 0 ще ні');
      day('2026-03-20').click();
      expect(words(row('biceps'))).toBe('Біцепси 3 19 бер'); // the same date from every day
    });

    it('says in which days the sets are counted, unless they end today', () => {
      const { $, day } = open(sparse());
      expect($('.week h3').textContent).toBe('Підходів за 7 днів');
      day('2026-03-19').click();
      expect($('.week h3').textContent).toBe('Підходів з 13 по 19 березня');
    });

    it('names both months when the days of the sets are in two', () => {
      const { $, day } = open(log([workout('2026-03-03', [5])]));
      day('2026-03-03').click();
      expect($('.week h3').textContent).toBe('Підходів з 25 лютого по 3 березня');
    });

    it('keeps the muscles of today while a day that is still to come is chosen', () => {
      const { $, $$, day, row, words, card } = open(sparse());
      const state = () => [$('.body h2').textContent, $('.week h3').textContent, words(row('lats')), ...$$('.m').map((g) => g.style.fill)];
      day('2026-03-20').click();
      const today = state();
      expect(today.slice(0, 3)).toEqual(['М’язи сьогодні', 'Підходів за 7 днів', 'Спина 3 19 бер']);
      day('2026-03-23').click();
      expect(card()).toContain('Понеділок, 23 березня, за планом');
      expect(state()).toEqual(today); // only the phone knows what will be done until then
    });
  });

  describe('with a month of two groups', () => {
    const TUESDAY = '2026-03-31';
    beforeEach(() => vi.setSystemTime(noon(TUESDAY)));

    it('shows both exercises of the last workout and compares the trend within the last variant', () => {
      const { $, $$, chart, words, card, day } = open(month);
      day('2026-03-30').click();
      expect($('.now h2').textContent).toBe('Спина і прес');
      expect($$('.now .cols')).toHaveLength(2);
      expect(card()).toContain('коліна до грудей');
      const push = month.workouts.flatMap((w) => w.exercises).filter((e) => e.variant === 'regular' && e.name === 'pushUp');
      const total = (e) => e.sets.reduce((a, b) => a + b);
      expect(push).toHaveLength(5);
      expect(words(chart('Віджимання'))).toBe(`Віджимання ${total(push.at(-1))} повтори за тренування Звичайні, спочатку ${total(push[0])}, найкращий підхід 11`); // before them were push-ups from the knees
      expect(words(chart('Присідання'))).toBe('Присідання 70 повторів за тренування Спочатку 52, найкращий підхід 18'); // always the regular ones
      expect(words(chart('Підтягування'))).toContain('крок програми 10 з 30');
    });

    it('reads the value under the pointer and goes back to the last one', () => {
      const { chart, words } = open(month);
      const push = chart('Віджимання'), svg = push.querySelector('svg'), before = words(push);
      svg.getBoundingClientRect = () => ({ left: 100, width: 200 });
      svg.dispatchEvent(new MouseEvent('pointermove', { bubbles: true, composed: true, clientX: 101 }));
      expect(words(push)).toBe('Віджимання 30 повторів за тренування 16 березня: 8, 8, 7, 7');
      svg.dispatchEvent(new MouseEvent('pointerout', { bubbles: true, composed: true }));
      expect(words(push)).toBe(before);
    });

    it('never says that a muscle got too few sets, only where 10 is', () => {
      const { $, $$, row, words, day } = open(month);
      day('2026-03-30').click();
      expect(words($('.goal'))).toContain('для росту 10');
      expect(words(row('lats'))).toBe('Спина 15 30 бер');
      expect($$('.row').map((r) => [...r.classList])).toEqual(Array(9).fill(['row']));
      expect($('.week').style.getPropertyValue('--goal')).toBe('62.5%'); // 10 of 15 + 1
    });

    it('shows a muscle in the figure and in the table at once, and again nothing', () => {
      const { $, $$, row, words } = open(month);
      expect(words($('.muscle'))).toBe('Вибери м’яз на малюнку або в таблиці');
      row('chest').click();
      expect($$('.m[aria-pressed=true]').map((g) => g.dataset.m)).toEqual(['chest']);
      // Pull-ups warmed the chest that day, but too little to count in the table: the panel says so for each exercise
      expect(words(row('chest'))).toBe('Груди 8 28 бер');
      expect($$('.muscle > *').map((p) => p.textContent)).toEqual(['Груди', 'Віджимання: головний м’яз, 28 березня', 'Підтягування: трохи допомагає, 30 березня', 'Повільне опускання: трохи допомагає, ще не робив']);
      const abs = $('.m[data-m=abs]');
      abs.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, composed: true }));
      expect(row('abs').getAttribute('aria-pressed')).toBe('true');
      expect(row('chest').getAttribute('aria-pressed')).toBe('false');
      abs.dispatchEvent(new MouseEvent('click', { bubbles: true, composed: true }));
      expect($$('[data-m][aria-pressed=true]')).toHaveLength(0);
    });

    it('explains a muscle right under its row too: on a phone the figure is out of sight', () => {
      const { $, $$, row, words } = open(month);
      expect($('.here').hidden).toBe(true);
      row('chest').click();
      expect(row('chest').nextElementSibling).toBe($('.here'));
      expect($$('.here > *').map((p) => p.textContent)).toEqual(['Віджимання: головний м’яз, 28 березня', 'Підтягування: трохи допомагає, 30 березня', 'Повільне опускання: трохи допомагає, ще не робив']); // the row has the name
      row('quads').click();
      expect(row('quads').nextElementSibling).toBe($('.here'));
      expect(words($('.here'))).toMatch(/^Квадрицепси Присідання/); // the row says «Стегна»
      row('quads').click();
      expect($('.here').hidden).toBe(true);
      $('.m[data-m=calves]').dispatchEvent(new MouseEvent('click', { bubbles: true, composed: true })); // has no row
      expect($('.here').hidden).toBe(true);
    });

    it('names a variant only when it is not the regular one', () => {
      const { card, day } = open(month);
      day('2026-03-28').click();
      expect(card()).toContain('Віджимання 11, 11, 10, 10');
      expect(card()).not.toMatch(/звичайні/i);
      day('2026-03-04').click();
      expect(card()).toContain('з колін');
      expect(card()).not.toMatch(/звичайні/i);
    });

    it('walks over the days with the arrow keys', () => {
      const { page, chosen, day, $ } = open(month);
      day('2026-03-30').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true, composed: true }));
      expect(chosen()).toEqual([dayNumber('2026-03-29')]);
      expect(page.shadowRoot.activeElement).toBe(day('2026-03-29'));
      expect($('.now h2').textContent).toBe('Відпочинок');
    });
  });

  describe('with a log of version 0.1.1', () => {
    beforeEach(() => vi.setSystemTime(noon('2026-12-25')));

    it('shows the one planned workout and the program', () => {
      const { $, $$, next, chart, day, words } = open({ ...oldMonth, updated_at: '2026-12-24T18:00:00+00:00' });
      day('2026-12-24').click();
      expect($('.now h2').textContent).toBe('Спина');
      expect($$('.next .plan')).toHaveLength(1);
      expect(next()).toContain('Завтра, 26 грудня');
      expect(next()).toContain('Підтягування: 5 підходів');
      expect(next()).toContain('Відпочинок між підходами 3:30');
      expect(words(chart('Підтягування'))).toContain('крок програми 23 з 35');
      day('2026-11-20').click();
      expect(words($('.facts'))).toContain('Підтягування: перевірка максимуму');
      expect(words($('.facts'))).not.toContain('забракло');
    });
  });

  it('shows both workouts of a day with their time', () => {
    const evening = workout(TODAY, [exercise('squat', [9, 8])], [], { id: 'evening', start: `${TODAY}T17:30:00Z` });
    const { $$, card, day } = open(log([workout(TODAY, [5, 4]), evening]));
    expect($$('.now h2').map((h) => h.textContent)).toEqual(['Спина', 'Ноги']);
    expect(card()).toContain('Пʼятниця, 20 березня о 12:00');
    expect(card()).toContain('Пʼятниця, 20 березня о 19:30');
    expect(day(TODAY).querySelectorAll('.bars i')).toHaveLength(4);
    expect(day(TODAY).getAttribute('aria-label')).toContain('спина і ноги');
  });

  it('shows an exercise it does not know under the name it came with', () => {
    const { $, card, chart, words, $$ } = open(log([workout(TODAY, [exercise('lunge', [40], { variant: 'side' })])]));
    expect($('.now h2').textContent).toBe('lunge');
    expect(card()).toContain('side');
    expect(words(chart('lunge'))).toBe('lunge 40 повторів за тренування Side, найкращий підхід 40');
    expect($$('.row b').map((b) => b.textContent)).toEqual(Array(9).fill('0'));
    expect($('.next').hidden).toBe(true);
  });

  it('names the exercises with a band and which band it was, each group of a day once', () => {
    const pull = exercise('facePull', [15, 14, 12], { variant: 'light' }), hinge = exercise('bandHinge', [12, 12, 11], { variant: 'heavy' });
    const { $, card, chart, words, day, row } = open(log([
      workout('2026-03-19', [exercise('pushUp', [9]), exercise('squat', [15]), hinge]),
      workout(TODAY, [exercise('pullUp', [5]), exercise('kneeRaise', [8]), pull]),
    ]));
    expect($('.now h2').textContent).toBe('Спина і прес');
    expect(card()).toContain('Тяга до обличчя');
    expect(card()).toContain('легка резинка');
    expect(words(chart('Нахили з резинкою'))).toBe('Нахили з резинкою 35 повторів за тренування Важка резинка, найкращий підхід 12');
    // The front of the shoulder pushes, the back of it pulls
    expect(words(row('delts'))).toBe('Плечі спереду 1 19 бер');
    expect(words(row('rearDelts'))).toBe('Плечі ззаду 4 сьогодні');
    day('2026-03-19').click();
    expect($('.now h2').textContent).toBe('Груди і ноги');
    expect(card()).toContain('важка резинка');
    expect(words(row('glutes'))).toBe('Сідниці 3 19 бер');
  });

  it('names the bridge, on two legs or one, and shows the back of the thighs as worked', () => {
    const { card, chart, words, $, row } = open(log([
      workout('2026-03-19', [exercise('bridge', [20, 20, 20], { variant: 'bothLegs' })]),
      workout(TODAY, [exercise('pushUp', [9]), exercise('squat', [15]), exercise('bridge', [12, 10, 10], { variant: 'oneLeg' })]),
    ]));
    expect($('.now h2').textContent).toBe('Груди і ноги');
    expect(card()).toContain('Сідничний місток');
    expect(card()).toContain('на одній нозі');
    expect(words(chart('Сідничний місток'))).toBe('Сідничний місток 32 повтори за тренування На одній нозі, найкращий підхід 12');
    // Squats without a weight are little work for the glutes: only the bridges count
    expect(words(row('glutes'))).toBe('Сідниці 6 сьогодні');
  });

  it('gives lunges a line of their own under a muscle once they are done, with their own day', () => {
    const list = [workout('2026-03-17', [exercise('squat', [20], { variant: 'regular' })]), workout('2026-03-19', [exercise('squat', [10, 8], { variant: 'lunge' })])];
    const lines = (workouts, m) => {
      const { $$, row } = open(log(workouts));
      row(m).click();
      return $$('.muscle p').map((p) => p.textContent).filter((t) => t.startsWith('Присідання'));
    };
    expect(lines(list, 'glutes')).toEqual(['Присідання: трохи допомагає, 17 березня', 'Присідання, випади: працює помірно, 19 березня']);
    expect(lines(list.slice(0, 1), 'glutes')).toEqual(['Присідання: трохи допомагає, 17 березня']);
  });

  it('names lunges and slow lowering, which is no training on its own', () => {
    const list = [
      workout('2026-03-19', [exercise('pushUp', [9]), exercise('squat', [10, 8], { variant: 'lunge' })]),
      workout(TODAY, [exercise('pullUp', [5]), exercise('negative', [3, 3]), exercise('kneeRaise', [8])]),
    ];
    const { $, card, day, row, words } = open(log(list));
    expect($('.now h2').textContent).toBe('Спина і прес');
    expect(card()).toContain('Повільне опускання');
    expect(words(row('lats'))).toBe('Спина 3 сьогодні'); // one set of pull-ups and two of lowering
    day('2026-03-19').click();
    expect($('.now h2').textContent).toBe('Груди і ноги');
    expect(card()).toContain('випади');
    const alone = both();
    alone.workouts.push(workout('2026-03-27', [exercise('negative', [3])]));
    expect(on('2026-04-01', alone).plans[0].light).toBe(true);
  });

  it('shows a hang and a plank in seconds: five of them are one brick', () => {
    const hang = (sets, plan = sets) => exercise('hang', sets, { unit: 's', plan });
    const { $, card, chart, words, day, row, next } = open(log([
      workout('2026-03-18', [exercise('pullUp', [5]), hang([32, 20], [])]),
      workout('2026-03-19', [exercise('pushUp', [9]), exercise('squat', [15]), exercise('plank', [40, 40], { unit: 's' })]),
      workout(TODAY, [exercise('pullUp', [5]), exercise('kneeRaise', [8]), hang([35, 23], [35, 30])]),
    ], { coming: [{ date: '2026-03-21', exercises: [{ name: 'plank', unit: 's', sets: [45, 40], rest: 90 }] }] }));
    // Both are small, they do not name the day.
    expect($('.now h2').textContent).toBe('Спина і прес');
    expect(card()).toContain('35, 23 с');
    expect(card()).toContain('Вис: рекорд, 35 с, до плану забракло 7 с');
    const cols = [...document.querySelectorAll('strength-log-panel')][0].shadowRoot.querySelectorAll('.now .exs>div:nth-child(3) .cols div');
    expect([...cols].map((c) => [c.querySelectorAll('i:not(.miss)').length, c.querySelectorAll('.miss').length])).toEqual([[7, 0], [4, 2]]);
    expect(words(chart('Вис'))).toBe('Вис 58 с за тренування Спочатку 52, найкращий підхід 35 с');
    expect(next()).toContain('Планка: 2 підходи');
    // Seconds are not reps: 40 of them are no higher on the strip than eight reps.
    const height = (d, i) => parseFloat(day(d).querySelectorAll('.bars i')[i].style.height);
    expect(height('2026-03-19', 2)).toBeCloseTo(height(TODAY, 1));
    day('2026-03-19').click();
    expect($('.now h2').textContent).toBe('Груди і ноги');
    expect(card()).toContain('Планка');
    expect(words(row('abs'))).toBe('Прес 2 19 бер');
  });

  it('says after a break that the day is light, and no numbers it does not know', () => {
    vi.setSystemTime(noon('2026-04-10'));
    const { next, card, day, $, send } = open(both());
    expect(next()).toBe('Далі Груди і ноги Можна сьогодні, легкий день після перерви Віджимання Присідання Скільки робити, покаже додаток Відпочинок між підходами 2:00 Спина і прес Потім, легкий день після перерви Підтягування Підйом колін');
    expect(day('2026-04-10').querySelectorAll('.bars.plan i')).toHaveLength(6);
    $('.next [data-d]').click();
    expect(card()).toContain('10 квітня, легкий день після перерви');
    expect(day('2026-04-10').getAttribute('aria-label')).toBe('Пʼятниця, 10 квітня, груди і ноги, за планом');
    expect(card()).not.toMatch(/13|16|One rep more/);

    // The phone was opened during the break: now the numbers are known, and one reason for all is said once.
    send(both({ coming: FRESH }));
    expect(next()).toBe('Далі Груди і ноги Можна сьогодні Віджимання: 2 підходи Присідання: 2 підходи Після перерви: коротко й легко Відпочинок між підходами 2:00 Спина Потім Підтягування: 2 підходи');
  });

  it('says what to do instead of a plan of an old app that is out of date', () => {
    const data = log([workout(TODAY, [5, 4])], { next: NEXT });
    vi.setSystemTime(noon('2026-04-03'));
    const { next, send, day } = open(data);
    expect(next()).toContain('Можна сьогодні');
    expect(day('2026-04-03').querySelectorAll('.bars.plan i').length).toBeGreaterThan(0);

    vi.setSystemTime(noon('2026-04-04'));
    send(data);
    expect(next()).toContain('Перевірка максимуму');
    expect(next()).not.toContain('Підтягування');
    expect(day('2026-04-04').querySelectorAll('.bars i')).toHaveLength(0);
  });

  it('shows the workout of today as soon as it comes, but does not leave a day that was chosen', () => {
    const data = log([workout('2026-03-18', [5])]), more = log([workout('2026-03-18', [5]), workout(TODAY, [6])]);
    const { send, chosen, day, card } = open(data);
    expect(card()).toContain('Відпочинок');
    send(more);
    expect(chosen()).toEqual([dayNumber(TODAY)]);
    expect(card()).toContain('Підтягування 6');
    day('2026-03-19').click();
    send(data);
    vi.setSystemTime(noon('2026-03-21'));
    send(more);
    expect(chosen()).toEqual([dayNumber('2026-03-19')]);
  });

  it('goes to the new today when the day changes, also after today was clicked', () => {
    const { $, stateChange, chosen, day } = open(log([workout('2026-03-18', [5])]));
    const passes = (d) => { vi.setSystemTime(noon(d)); stateChange(); };
    expect(+$('[aria-current]').dataset.d).toBe(dayNumber(TODAY));
    passes('2026-03-21');
    expect(+$('[aria-current]').dataset.d).toBe(dayNumber('2026-03-21'));
    expect(chosen()).toEqual([dayNumber('2026-03-21')]);
    day('2026-03-18').click();
    day('2026-03-21').click();
    passes('2026-03-22');
    expect(chosen()).toEqual([dayNumber('2026-03-22')]);
  });

  it('shows a workout after midnight in Kyiv under its Kyiv day', () => {
    vi.setSystemTime(new Date('2026-03-19T22:50:00Z'));
    const { card, $ } = open(log([workout(TODAY, [5], [5], { start: '2026-03-19T22:30:00Z' })]));
    expect(card()).toContain('Пʼятниця, 20 березня');
    expect($('.body h2').textContent).toBe('М’язи сьогодні');
  });

  it('keeps the strip short and adds older days on request', () => {
    const { $, $$, day } = open(log([workout('2025-08-10', [5]), workout(TODAY, [6])]));
    expect($$('.day').length).toBeLessThan(100);
    expect(day('2025-08-10')).toBeNull();
    while ($('.more')) $('.more').click();
    expect(+$$('.day')[0].dataset.d).toBe(dayNumber('2025-08-07'));
    day('2025-08-10').click();
    expect($('.body h2').textContent).toBe('М’язи 10 серпня');
  });

  it('fits many reps and sets on the strip and in the card', () => {
    const { $$ } = open(log([workout(TODAY, [exercise('squat', [100, 40]), exercise('pushUp', [40, 30, 30, 30, 30, 30])])]));
    expect(Math.max(...$$('.day .bars i').map((b) => parseFloat(b.style.height)))).toBeLessThanOrEqual(62);
    expect($$('.bars.many')).toHaveLength(1);
    expect($$('.now .cols i').length).toBeLessThan(20); // whole columns instead of 300 bricks
  });

  it.each([2, 99, -1, null])('draws the whole page when program.next is %s in a program of 2 rows', (next) => {
    const { chart, words } = open(log([workout(TODAY, [5])], { program: { rows: [[4, 3], [5, 4]], next }, body: { waist: { [TODAY]: 90 } } }));
    expect(words(chart('Підтягування'))).toBe('Підтягування 5 повторів за тренування Найкращий підхід 5');
    expect(chart('Талія')).toBeDefined(); // drawn last
  });

  it('asks for the QR code when the log is empty', async () => {
    const link = 'strengthlog://connect?url=https%3A%2F%2Fha.example.com%2Fapi%2Fwebhook%2Fabc';
    const callWS = vi.fn(async () => ({ qr: '<svg id="code"></svg>', link }));
    const { $, send } = open(log([]), callWS);
    await settle();
    expect(callWS).toHaveBeenCalledTimes(1);
    expect(callWS).toHaveBeenCalledWith({ type: 'strength_log/pair' });
    expect($('main').textContent).toContain('Підключи телефон');
    expect($('.qr #code')).not.toBeNull();
    expect($('.qr a').getAttribute('href')).toBe(link);
    send(log([workout(TODAY, [5])])); // the phone has connected
    expect($('.now h2').textContent).toBe('Спина');
  });

  it('explains that the phone needs an https address', async () => {
    const callWS = vi.fn(async () => {
      throw { code: 'no_https_url', message: 'Home Assistant has no external https address' };
    });
    const { $ } = open(log([]), callWS);
    await settle();
    expect($('.qr').textContent).toContain('зовнішня https-адреса');
  });

  it('leaves connecting another phone to the settings when there are workouts', async () => {
    const { callWS, $ } = open(log([workout(TODAY, [5])]));
    await settle();
    expect(callWS).not.toHaveBeenCalled();
    expect($('.qr')).toBeNull();
    expect($('main').textContent).not.toMatch(/телефон/i);
  });

  it('escapes HTML in everything the phone sends', () => {
    const evil = `<img src=x onerror="alert('1')">`;
    const bad = { name: evil, variant: evil, test: false, plan: [], sets: [8, 7] };
    const w = workout(TODAY, [bad], [], { id: evil, maxPulse: evil, pain: true, painAt: [evil] });
    const coming = [{ date: '2026-03-21', exercises: [{ name: evil, variant: evil, sets: [evil, 4], text: evil }] }];
    const { $, card, next, chart } = open(log([w], { coming }));
    expect(card()).toContain(`Найвищий пульс ${evil}`);
    expect(card()).toContain(`Боліло: ${evil}`);
    expect(next()).toContain(`${evil}: 2 підходи`);
    expect(chart(evil)).toBeDefined();
    $('.next [data-d]').click();
    expect(card()).toContain(`${evil}, 4`);
    expect($('main img')).toBeNull();
  });
});
