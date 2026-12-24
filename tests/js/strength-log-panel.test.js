import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Model } from '../../custom_components/strength_log/frontend/strength-log-panel.js';

// Every workout here is made up.
const TODAY = '2026-03-20';
const ZONE = 'Europe/Kyiv'; // of Home Assistant; the browser is in New York (vitest.config.js)
const noon = (day) => new Date(`${day}T10:00:00Z`);
const dayNumber = (day) => Date.parse(`${day}T00:00:00Z`) / 864e5;
const workout = (day, sets, plan = sets, extra = {}) => ({
  id: `w-${day}`,
  start: `${day}T10:00:00Z`,
  end: `${day}T10:15:00Z`,
  exercises: [{ name: 'pullUp', test: false, plan, sets }],
  ...extra,
});
const testDay = (day, sets, plan) => {
  const w = workout(day, sets, plan);
  w.exercises[0].test = true;
  return w;
};
const NEXT = { date: '2026-03-22', validUntil: '2026-04-03', sets: [6, 5, 4], rest: 150, text: 'One rep more' };
const log = (workouts, extra = {}) => ({ workouts, body: {}, ...extra });
const model = (...workouts) => new Model(log(workouts), dayNumber(TODAY), ZONE);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: noon(TODAY) });
  Element.prototype.scrollIntoView = vi.fn(); // jsdom does not have it
});
afterEach(() => {
  document.body.replaceChildren();
  vi.useRealTimers();
});

describe('Model', () => {
  it('counts missed reps set by set: extra reps in one set do not hide a miss in another', () => {
    const w = workout(TODAY, [6, 2], [5, 4, 3]);
    expect(model(w).short(w)).toBe(0 + 2 + 3);
  });

  it('has no shortfall when the plan is done', () => {
    const w = workout(TODAY, [5, 4, 3]);
    expect(model(w).short(w)).toBe(0);
  });

  it('has no shortfall on a test day, whatever the plan says', () => {
    const w = testDay(TODAY, [3], [5, 4, 3]);
    expect(model(w).short(w)).toBe(0);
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
    const m = model(workout('2026-03-10', [5, 4]));
    const day = dayNumber('2026-03-10');
    expect(m.heat('biceps', day)).toBeCloseTo(0.71);
    expect(m.heat('quads', day)).toBe(0);
    expect(m.heat('lats', day - 1)).toBe(0);
  });

  it('shows only known measurements that have points, oldest first', () => {
    const body = { waist: { '2026-03-02': 90, '2026-03-01': 91 }, weight: {}, mood: { '2026-03-01': 5 } };
    const m = new Model(log([workout(TODAY, [5])], { body }), dayNumber(TODAY), ZONE);
    expect(m.body).toEqual([{ name: 'waist', points: [[dayNumber('2026-03-01'), 91], [dayNumber('2026-03-02'), 90]] }]);
  });

  it('counts the day of a workout in the time zone of Home Assistant, not of the browser', () => {
    const night = workout(TODAY, [5], [5], { start: '2026-03-19T22:30:00Z' }); // 00:30 on 20 March in Kyiv
    expect(new Date(night.start).getDate()).toBe(19); // still the evening before in New York
    expect(model(night).list[0].day).toBe(dayNumber(TODAY));
  });
});

describe('strength-log-panel', () => {
  /** Puts the page in the document the way Home Assistant does and sends it the log. */
  function open(data, callWS = vi.fn(async () => ({}))) {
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
    const $$ = (q) => page.shadowRoot.querySelectorAll(q);
    const card = (title) => [...$$('.card')].find((c) => c.querySelector('h2')?.textContent === title);
    /** Home Assistant sets `hass` again on every state change. */
    const stateChange = () => { page.hass = { ...page._hass }; };
    const slide = (day) => {
      $('input[type=range]').value = dayNumber(day);
      $('input[type=range]').dispatchEvent(new Event('input', { bubbles: true }));
    };
    return { page, $, $$, card, send, stateChange, slide, stop, subscribeMessage, callWS, text: () => $('main').textContent };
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

  it('shows how many reps were missed, in words and as outlined bricks', () => {
    const { $, text } = open(log([workout(TODAY, [6, 2], [5, 4, 3])]));
    expect(text()).toContain('До плану забракло 5');
    expect($('.split svg').querySelectorAll('rect[fill="none"][stroke="var(--miss)"]')).toHaveLength(5);
    expect($('.split svg').querySelectorAll('rect[fill="var(--s1)"]')).toHaveLength(8);
  });

  it('says so when the plan is done', () => {
    const { text } = open(log([workout(TODAY, [5, 4])]));
    expect(text()).toContain('План виконано повністю');
    expect(text()).not.toContain('забракло');
  });

  it('shows the maximum on a test day and no shortfall, also in the list', () => {
    const { $, text, card } = open(log([testDay(TODAY, [3], [5, 4])]));
    expect(text()).toContain('Перевірка максимуму: 3');
    expect(text()).not.toContain('забракло');
    $('[data-tab=all]').click();
    expect(card('Тренування').textContent).not.toContain('бракує');
  });

  it('shows a muscle as cold on the slider 7 days after the last work', () => {
    const { $, slide } = open(log([workout(TODAY, [5])]));
    $('[data-tab=all]').click();
    slide('2026-03-26');
    expect($('.muscle').textContent).toContain('Відпочинок 6 днів');
    slide('2026-03-27');
    expect($('.muscle').textContent).toContain('Остигло: 7 днів без навантаження');
  });

  it('moves a slider that stood on today to the new today when the day changes', () => {
    const { $, stateChange } = open(log([workout('2026-03-18', [5])]));
    $('[data-tab=all]').click();
    expect($('.time output').textContent).toBe('Сьогодні');
    vi.setSystemTime(noon('2026-03-21'));
    stateChange();
    expect($('.time output').textContent).toBe('Сьогодні');
    expect(+$('input[type=range]').value).toBe(dayNumber('2026-03-21'));
  });

  it('leaves a slider that stood on another day there when the day changes', () => {
    const { $, stateChange, slide } = open(log([workout('2026-03-18', [5])]));
    $('[data-tab=all]').click();
    slide('2026-03-19');
    vi.setSystemTime(noon('2026-03-21'));
    stateChange();
    expect(+$('input[type=range]').value).toBe(dayNumber('2026-03-19'));
    expect($('.time output').textContent).toContain('19 березня');
  });

  it('shows a workout after midnight in Kyiv under its Kyiv day', () => {
    vi.setSystemTime(new Date('2026-03-19T22:50:00Z'));
    const { $, card } = open(log([workout(TODAY, [5], [5], { start: '2026-03-19T22:30:00Z' })]));
    expect($('.sub').textContent).toContain('20 березня');
    $('[data-tab=all]').click();
    expect(card('Тренування').textContent).toContain('Сьогодні');
  });

  it.each([2, 99, -1])('draws the whole page when program.next is %i in a program of 2 rows', (next) => {
    const program = { rows: [[4, 3], [5, 4]], next };
    const { $, $$ } = open(log([workout('2026-03-18', [4]), workout(TODAY, [5])], { program }));
    $('[data-tab=all]').click();
    expect($$('#climb path')).toHaveLength(2);
    expect($('#climb text')).toBeNull();
    expect($$('#lines .chart')).toHaveLength(1); // drawn after the program
    expect($('.time output').textContent).toBe('Сьогодні'); // and this last
  });

  it('marks the coming row of the program', () => {
    const { $ } = open(log([workout(TODAY, [5])], { program: { rows: [[4, 3], [5, 4]], next: 1 } }));
    $('[data-tab=all]').click();
    expect($('#climb text').textContent).toBe('наступне');
    expect($('#climbcap').textContent).toBe('2-те з 2');
  });

  it('shows the next plan under the newest workout only', () => {
    const { $, card } = open(log([workout('2026-03-18', [4, 3]), workout(TODAY, [5, 4])], { next: NEXT }));
    expect(card('Що далі').textContent).toContain('6, 5, 4');
    expect(card('Що далі').textContent).toContain('One rep more');
    expect(card('Що далі').textContent).toContain('Відпочинок між підходами 2:30');

    $('[data-tab=all]').click();
    $('[data-w="w-2026-03-18"]').click();
    expect($('.big').textContent).toBe('7 повторів');
    expect(card('Що далі')).toBeUndefined();

    $('[data-tab=last]').click(); // the open tab again: back to the newest
    expect($('.big').textContent).toContain('5 за підхід');
    expect(card('Що далі')).toBeDefined();
  });

  it('offers a test instead of the plan once validUntil has passed', () => {
    const data = log([workout(TODAY, [5, 4])], { next: NEXT });
    vi.setSystemTime(noon(NEXT.validUntil));
    const { card, send } = open(data);
    expect(card('Що далі').textContent).toContain('Можна сьогодні');
    expect(card('Що далі').textContent).toContain('6, 5, 4');

    vi.setSystemTime(noon('2026-04-04'));
    send(data);
    expect(card('Що далі').textContent).toContain('Перевірка максимуму');
    expect(card('Що далі').textContent).not.toContain('6, 5, 4');
  });

  it('asks for the QR code when the log is empty', async () => {
    const link = 'strengthlog://connect?url=https%3A%2F%2Fha.example.com%2Fapi%2Fwebhook%2Fabc';
    const callWS = vi.fn(async () => ({ qr: '<svg id="code"></svg>', link }));
    const { $, text } = open(log([]), callWS);
    await settle();
    expect(callWS).toHaveBeenCalledTimes(1);
    expect(callWS).toHaveBeenCalledWith({ type: 'strength_log/pair' });
    expect(text()).toContain('Підключи телефон');
    expect($('.qr #code')).not.toBeNull();
    expect($('.qr a').getAttribute('href')).toBe(link);
  });

  it('explains that the phone needs an https address', async () => {
    const callWS = vi.fn(async () => {
      throw { code: 'no_https_url', message: 'Home Assistant has no external https address' };
    });
    const { $ } = open(log([]), callWS);
    await settle();
    expect($('.qr').textContent).toContain('зовнішня https-адреса');
  });

  it('does not ask for the QR code when there are workouts', async () => {
    const { callWS } = open(log([workout(TODAY, [5])]));
    await settle();
    expect(callWS).not.toHaveBeenCalled();
  });

  it('escapes HTML in exercise names, the reason of the plan and workout ids', () => {
    const evil = `<img src=x onerror="alert('1')">`;
    const w = workout(TODAY, [5], [5], { id: evil });
    w.exercises.push({ name: evil, test: false, plan: [], sets: [8, 7] }); // the first exercise is shown without its name
    const { $, card, text } = open(log([w], { next: { ...NEXT, text: evil } }));
    expect(text()).toContain(`${evil} 8, 7`);
    expect(card('Що далі').textContent).toContain(evil);
    expect($('main img')).toBeNull();

    $('[data-tab=all]').click();
    expect($('main img')).toBeNull();
    expect($('[data-w]').dataset.w).toBe(evil);
  });

  it('escapes HTML in maxPulse and in the sets of the next plan', () => {
    const evil = '<img src=x>';
    const w = workout(TODAY, [5], [5], { maxPulse: evil });
    const { $, card, text } = open(log([w], { next: { ...NEXT, sets: [evil, 4] } }));
    expect(text()).toContain(`Найвищий пульс ${evil}`);
    expect(card('Що далі').textContent).toContain(`${evil}, 4`);
    expect($('main img')).toBeNull();
  });
});
