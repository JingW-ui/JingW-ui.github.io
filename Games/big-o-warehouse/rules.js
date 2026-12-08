// Big-O Warehouse rules. Pure: no DOM, no Math.random, no Date. The kernel passes seeded tools.
// One run = a shift of trucks. Each truck's crates are sorted by playing one algorithm card; the
// robot's battery pays one charge per key comparison, counted by running the real algorithm.
// Sources for every rule are in design/knowledge.json (CLRS 3rd ed., Knuth TAOCP vol. 3).
(() => {
  const CARDS = ['insert', 'merge', 'quick', 'heap', 'count', 'runs', 'bubble', 'select', 'rquick'];
  const ADAPTIVE = new Set(['insert', 'runs', 'bubble']);
  const QUADRATIC = new Set(['insert', 'bubble', 'select']);
  const NLOGN = new Set(['merge', 'heap', 'rquick', 'quick']);
  const REDRAW_COST = 3;
  const HOLD_COST = 1;

  // ---------- deterministic helpers ----------
  function prng(seed) {
    let a = seed >>> 0;
    return () => {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  const rint = (r, lo, hi) => lo + Math.floor(r() * (hi - lo + 1));
  function shuffle(arr, r) {
    for (let i = arr.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [arr[i], arr[j]] = [arr[j], arr[i]]; }
    return arr;
  }
  // ceil(lg n!) — the fewest comparisons any comparison sort can guarantee for n keys (CLRS Thm 8.1).
  function lgFact(n) { let s = 0; for (let i = 2; i <= n; i++) s += Math.log2(i); return Math.ceil(s - 1e-9); }

  // ---------- the algorithms (exact comparison counts; optional trace for the view) ----------
  // Trace events: ['c', i, j] compare positions i and j; ['s', i, j] swap; ['w', i, key] write a key.
  function insertion(a, tr) {
    let c = 0;
    for (let j = 1; j < a.length; j++) {
      let i = j;
      while (i > 0) {
        c++; if (tr) tr.push(['c', i - 1, i]);
        if (a[i - 1] > a[i]) { [a[i - 1], a[i]] = [a[i], a[i - 1]]; if (tr) tr.push(['s', i - 1, i]); i--; }
        else break;
      }
    }
    return c;
  }
  function bubble(a, tr) {
    let c = 0;
    for (let p = 0; p < a.length - 1; p++) {
      let swapped = false;
      for (let i = 0; i < a.length - 1 - p; i++) {
        c++; if (tr) tr.push(['c', i, i + 1]);
        if (a[i] > a[i + 1]) { [a[i], a[i + 1]] = [a[i + 1], a[i]]; swapped = true; if (tr) tr.push(['s', i, i + 1]); }
      }
      if (!swapped) break;
    }
    return c;
  }
  function selection(a, tr) {
    let c = 0;
    for (let i = 0; i < a.length - 1; i++) {
      let m = i;
      for (let j = i + 1; j < a.length; j++) { c++; if (tr) tr.push(['c', m, j]); if (a[j] < a[m]) m = j; }
      if (m !== i) { [a[i], a[m]] = [a[m], a[i]]; if (tr) tr.push(['s', i, m]); }
    }
    return c;
  }
  function mergeRange(a, lo, mid, hi, tr) {
    const L = a.slice(lo, mid), R = a.slice(mid, hi);
    let i = 0, j = 0, k = lo, c = 0;
    while (i < L.length && j < R.length) {
      c++; if (tr) tr.push(['c', lo + i, mid + j]);
      a[k] = L[i] <= R[j] ? L[i++] : R[j++]; if (tr) tr.push(['w', k, a[k]]); k++;
    }
    while (i < L.length) { a[k] = L[i++]; if (tr) tr.push(['w', k, a[k]]); k++; }
    while (j < R.length) { a[k] = R[j++]; if (tr) tr.push(['w', k, a[k]]); k++; }
    return c;
  }
  function mergeSort(a, tr, lo = 0, hi = a.length) {
    if (hi - lo < 2) return 0;
    const mid = (lo + hi) >> 1;
    return mergeSort(a, tr, lo, mid) + mergeSort(a, tr, mid, hi) + mergeRange(a, lo, mid, hi, tr);
  }
  function naturalMerge(a, tr) {
    let c = 0;
    const starts = [0];
    for (let i = 1; i < a.length; i++) { c++; if (tr) tr.push(['c', i - 1, i]); if (a[i - 1] > a[i]) starts.push(i); }
    let runs = starts.map((s, k) => [s, k + 1 < starts.length ? starts[k + 1] : a.length]);
    while (runs.length > 1) {
      const next = [];
      for (let k = 0; k < runs.length; k += 2) {
        if (k + 1 === runs.length) { next.push(runs[k]); continue; }
        c += mergeRange(a, runs[k][0], runs[k][1], runs[k + 1][1], tr);
        next.push([runs[k][0], runs[k + 1][1]]);
      }
      runs = next;
    }
    return c;
  }
  // Lomuto partition, last element as pivot (CLRS 7.1). `pick` (randomized quicksort, CLRS 7.3)
  // returns an offset in [0, len) that is swapped into the pivot slot first.
  function quickSort(a, tr, pick) {
    let c = 0;
    const stack = [[0, a.length - 1]];
    while (stack.length) {
      const [lo, hi] = stack.pop();
      if (lo >= hi) continue;
      if (pick) {
        const p = lo + pick(hi - lo + 1);
        if (p !== hi) { [a[p], a[hi]] = [a[hi], a[p]]; if (tr) tr.push(['s', p, hi]); }
      }
      const x = a[hi];
      let i = lo - 1;
      for (let j = lo; j < hi; j++) {
        c++; if (tr) tr.push(['c', j, hi]);
        if (a[j] <= x) { i++; if (i !== j) { [a[i], a[j]] = [a[j], a[i]]; if (tr) tr.push(['s', i, j]); } }
      }
      if (i + 1 !== hi) { [a[i + 1], a[hi]] = [a[hi], a[i + 1]]; if (tr) tr.push(['s', i + 1, hi]); }
      stack.push([i + 2, hi], [lo, i]);
    }
    return c;
  }
  function heapSort(a, tr) {
    let c = 0;
    const heapify = (i, size) => {
      for (;;) {
        const l = 2 * i + 1, r = l + 1;
        let m = i;
        if (l < size) { c++; if (tr) tr.push(['c', l, m]); if (a[l] > a[m]) m = l; }
        if (r < size) { c++; if (tr) tr.push(['c', r, m]); if (a[r] > a[m]) m = r; }
        if (m === i) return;
        [a[i], a[m]] = [a[m], a[i]]; if (tr) tr.push(['s', i, m]);
        i = m;
      }
    };
    for (let i = (a.length >> 1) - 1; i >= 0; i--) heapify(i, a.length);
    for (let end = a.length - 1; end > 0; end--) {
      [a[0], a[end]] = [a[end], a[0]]; if (tr) tr.push(['s', 0, end]);
      heapify(0, end);
    }
    return c;
  }
  // Counting sort (CLRS 8.2): no comparisons; keys must be integers in 1..bins.
  function countingSort(a, tr) {
    const cnt = {};
    for (const k of a) cnt[k] = (cnt[k] || 0) + 1;
    let i = 0;
    for (const k of Object.keys(cnt).map(Number).sort((x, y) => x - y)) {
      for (let r = 0; r < cnt[k]; r++) { a[i] = k; if (tr) tr.push(['w', i, k]); i++; }
    }
    return 0;
  }

  // Whether the card can run on this truck with the robot's current floor slots and bins.
  function fits(card, keys, S) {
    if (card === 'merge' || card === 'runs') return keys.length <= S.slots;
    if (card === 'count') return Math.max(...keys) <= S.bins;
    return true;
  }
  // Exact run of a card. `pick` is used only by randomized quicksort.
  function run(card, keys, opts = {}) {
    const a = keys.slice();
    const tr = opts.trace ? [] : null;
    let cmp;
    switch (card) {
      case 'insert': cmp = insertion(a, tr); break;
      case 'bubble': cmp = bubble(a, tr); break;
      case 'select': cmp = selection(a, tr); break;
      case 'merge': cmp = mergeSort(a, tr); break;
      case 'runs': cmp = naturalMerge(a, tr); break;
      case 'quick': cmp = quickSort(a, tr); break;
      case 'rquick': cmp = quickSort(a, tr, opts.pick); break;
      case 'heap': cmp = heapSort(a, tr); break;
      case 'count': cmp = countingSort(a, tr); break;
      default: throw new Error('unknown card ' + card);
    }
    return { cmp, out: a, trace: tr };
  }
  // Cost the player would pay. A card that does not fit spills the truck: every crate is picked up off the
  // floor and set back on the belt (SPILL charges per crate) and nothing is sorted.
  const SPILL = 2;
  // Costs are pure functions of (card, keys, fit); memoised because tags are asked for often.
  const costMemo = new Map();
  function cost(card, keys, S) {
    if (!fits(card, keys, S)) return SPILL * keys.length;
    const memo = card + '|' + keys.join(',');
    if (costMemo.has(memo)) return costMemo.get(memo);
    if (costMemo.size > 20000) costMemo.clear();
    const value = rawCost(card, keys);
    costMemo.set(memo, value);
    return value;
  }
  function rawCost(card, keys) {
    if (card === 'rquick') {
      // Expected cost from 12 fixed pivot streams (deterministic preview; play uses the kernel RNG).
      let total = 0;
      for (let s = 0; s < 12; s++) { const r = prng(9173 + s * 7919); total += run('rquick', keys, { pick: (len) => Math.floor(r() * len) }).cmp; }
      return Math.round(total / 12);
    }
    return run(card, keys).cmp;
  }
  function inversions(keys) {
    let inv = 0;
    for (let i = 0; i < keys.length; i++) for (let j = i + 1; j < keys.length; j++) if (keys[i] > keys[j]) inv++;
    return inv;
  }

  // ---------- late crates: binary search versus a walk along the sorted shelf ----------
  function slotCosts(shelf, key) {
    // Binary search for the insertion point after equal keys (upper bound): ceil(lg(m+1)) or floor(lg m)+1.
    let lo = 0, hi = shelf.length, bin = 0;
    while (lo < hi) { const mid = (lo + hi) >> 1; bin++; if (shelf[mid] <= key) lo = mid + 1; else hi = mid; }
    const pos = lo;
    // Walk from the right end: compare until a crate not heavier than the newcomer is found.
    const right = Math.min(shelf.length, shelf.length - pos + (pos > 0 ? 1 : 0));
    // Walk from the left end: compare until a heavier crate is found.
    const left = Math.min(shelf.length, pos + (pos < shelf.length ? 1 : 0));
    return { pos, binary: Math.max(1, bin), left: Math.max(1, left), right: Math.max(1, right) };
  }

  // ---------- run generation ----------
  // Each shift is a fixed ramp of truck sizes; each slot draws its load shape from a small pool.
  const DIFF = {
    0: { trucks: [6, 8, 10, 12, 12, 14], battery: 70, pay: 1.3, slots: 16, bins: 8, late: { 4: 2 } },
    1: { trucks: [6, 8, 10, 12, 14, 16, 18], battery: 60, pay: 1.2, slots: 16, bins: 8, late: { 4: 2, 6: 2 } },
    2: { trucks: [6, 8, 10, 12, 14, 16, 18, 22], battery: 55, pay: 1.1, slots: 16, bins: 8, late: { 4: 2, 6: 2, 7: 3 } },
    3: { trucks: [8, 10, 12, 14, 16, 18, 22, 24, 28], battery: 45, pay: 1.0, slots: 16, bins: 6, late: { 4: 3, 6: 3, 8: 3 } },
  };
  const DEFAULT_DIFFICULTY = 2;
  // Load shapes per truck slot. The first truck always arrives nearly in order (the opening lesson).
  const SLOT_POOLS = [
    ['nearly'], ['small'], ['random'], ['reversed'], ['sorted'],
    ['runs', 'random', 'dupwide'], ['sorted', 'nearly'], ['nearly', 'reversed', 'runs'],
    ['dupwide', 'nearly'], ['random', 'reversed'],
  ];

  function makeKeys(shape, n, r, bins) {
    const distinct = (lo, hi) => {
      const pool = []; for (let k = lo; k <= hi; k++) pool.push(k);
      return shuffle(pool, r).slice(0, n);
    };
    let keys;
    switch (shape) {
      case 'sorted': keys = distinct(10, 99).sort((x, y) => x - y); break;
      case 'nearly': {
        // A returns truck: in order except a few neighbouring crates swapped.
        keys = distinct(10, 99).sort((x, y) => x - y);
        const swaps = Math.max(1, Math.round(n / 7));
        for (let s = 0; s < swaps; s++) { const i = rint(r, 0, n - 2); [keys[i], keys[i + 1]] = [keys[i + 1], keys[i]]; }
        if (keys.every((k, i) => i === 0 || keys[i - 1] <= k)) [keys[0], keys[1]] = [keys[1], keys[0]];
        break;
      }
      case 'reversed': keys = distinct(10, 99).sort((x, y) => y - x); break;
      case 'random': keys = distinct(10, 99); break;
      case 'small': keys = Array.from({ length: n }, () => rint(r, 1, Math.min(bins, 6))); break;
      case 'dupwide': {
        const vals = shuffle([20, 30, 40, 50, 60, 70, 80, 90], r).slice(0, 3);
        keys = Array.from({ length: n }, () => vals[rint(r, 0, 2)]);
        break;
      }
      case 'runs': {
        const parts = n >= 18 ? 3 : 2;
        const all = distinct(10, 99);
        keys = [];
        const size = Math.ceil(n / parts);
        for (let p = 0; p < parts; p++) keys.push(...all.slice(p * size, (p + 1) * size).sort((x, y) => x - y));
        break;
      }
      default: throw new Error('shape ' + shape);
    }
    // Make sure a "shuffled" truck is not accidentally in order.
    if ((shape === 'random' || shape === 'small' || shape === 'dupwide') && keys.every((k, i) => i === 0 || keys[i - 1] <= k)) keys.reverse();
    return keys;
  }

  function planTrucks(seed, difficulty) {
    const D = DIFF[difficulty];
    const r = prng((seed * 2654435761) ^ (difficulty * 40503 + 7));
    return D.trucks.map((size, i) => {
      const pool = SLOT_POOLS[Math.min(i, SLOT_POOLS.length - 1)];
      const shape = pool[Math.floor(r() * pool.length)];
      const keys = makeKeys(shape, size, r, D.bins);
      const late = Array.from({ length: D.late[i] || 0 }, () => rint(r, 10, 99));
      return { n: size, shape, keys, late };
    });
  }

  const STARTER = ['insert', 'quick', 'merge', 'insert', 'merge', 'heap', 'count', 'bubble', 'quick'];

  function newRun(S, seed, difficulty) {
    const D = DIFF[difficulty];
    const r = prng((seed ^ 0x5bd1e995) + difficulty * 977);
    S.difficulty = difficulty;
    S.plan = planTrucks(seed, difficulty);
    S.trucks = S.plan.length;
    S.truck = 0;
    S.battery = D.battery;
    S.batteryStart = D.battery;
    S.pay = D.pay;
    S.slots = D.slots;
    S.bins = D.bins;
    S.stage = 'sort';
    S.dead = false;
    S.delivered = 0;
    S.spent = 0;
    S.earned = 0;
    // Opening hand is fixed (insertion, quicksort, merge sort); the rest of the deck is shuffled.
    S.deck = STARTER.slice();
    S.hand = STARTER.slice(0, 3);
    S.draw = shuffle(STARTER.slice(3), r);
    S.discard = [];
    S.keys = S.plan[0].keys.slice();
    S.shelf = [];
    S.lateQueue = [];
    S.offers = [];
    S.last = null;
    S.log = [];
    S.events = [];
    S.best = null;
    S.worst = null;
    S.history = [];
    updatePressure(S);
  }

  // ---------- turn helpers ----------
  function drawHand(S, t) {
    S.discard.push(...S.hand);
    S.hand = [];
    while (S.hand.length < 3) {
      if (!S.draw.length) {
        if (!S.discard.length) break;
        S.draw = S.discard.splice(0);
        for (let i = S.draw.length - 1; i > 0; i--) { const j = Math.floor(t.rand() * (i + 1)); [S.draw[i], S.draw[j]] = [S.draw[j], S.draw[i]]; }
      }
      S.hand.push(S.draw.shift());
    }
  }
  function payFor(n, S) { return Math.round(lgFact(n) * S.pay); }
  function spend(S, amount) {
    if (amount > S.battery) { S.spent += S.battery; S.battery = 0; S.dead = true; return false; }
    S.battery -= amount; S.spent += amount; return true;
  }

  const OFFER_POOL = [
    'add-insert', 'add-merge', 'add-heap', 'add-count', 'add-runs', 'add-rquick', 'add-quick',
    'scrap-select', 'scrap-bubble', 'scrap-quick', 'scrap-insert', 'slots', 'bins', 'charge',
  ];
  function makeOffers(S, t) {
    const pool = OFFER_POOL.filter((o) => {
      if (o.startsWith('scrap-')) return S.deck.includes(o.slice(6)) && S.deck.length > 4;
      if (o === 'bins') return S.bins < 12;
      if (o === 'slots') return S.slots < 32;
      return true;
    });
    const out = [];
    while (out.length < 3 && pool.length) out.push(pool.splice(Math.floor(t.rand() * pool.length), 1)[0]);
    return out;
  }
  function startTruck(S, t) {
    const T = S.plan[S.truck];
    S.keys = T.keys.slice();
    S.shelf = [];
    S.lateQueue = [];
    S.stage = 'sort';
    drawHand(S, t);
  }
  function finishTruck(S, t) {
    const T = S.plan[S.truck];
    const pay = payFor(T.n, S) + T.late.reduce((sum, _, i) => sum + Math.round(Math.ceil(Math.log2(T.n + i + 1)) * S.pay), 0);
    S.battery += pay; S.earned += pay;
    S.delivered += 1;
    S.events.push({ kind: 'delivered', truck: S.truck, pay });
    S.history.push({ truck: S.truck, n: T.n, shape: T.shape, card: S.last?.card ?? null, cost: S.truckCost, pay });
    if (S.delivered >= S.trucks) { S.stage = 'done'; return; }
    S.discard.push(...S.hand); S.hand = [];
    S.offers = makeOffers(S, t);
    S.stage = 'draft';
  }

  function legalSorts(S) {
    const seen = new Set();
    return S.hand.filter((c) => (seen.has(c) ? false : seen.add(c)));
  }

  function actions(S) {
    if (S.stage === 'sort') {
      return [
        ...legalSorts(S).map((c) => ({ id: `sort-${c}`, type: 'sort', card: c, at: 'hand' })),
        { id: 'redraw', idle: true, type: 'redraw' },
      ];
    }
    if (S.stage === 'late') {
      return [
        { id: 'slot-binary', type: 'slot', at: 'late' },
        { id: 'slot-left', type: 'slot', at: 'late' },
        { id: 'slot-right', type: 'slot', at: 'late' },
        { id: 'hold', idle: true, type: 'hold' },
      ];
    }
    if (S.stage === 'draft') {
      return [
        ...S.offers.map((o, i) => ({ id: `pick-${i}`, type: 'pick', offer: o, at: 'offers' })),
        { id: 'skip', idle: true, type: 'skip' },
      ];
    }
    return [];
  }

  function apply(S, a, t) {
    applyAction(S, a, t);
    updatePressure(S);
  }
  function applyAction(S, a, t) {
    S.events = [];
    if (a.id === 'redraw') {
      if (!spend(S, REDRAW_COST)) { S.events.push({ kind: 'shutdown', cause: 'redraw' }); return; }
      S.truckCost = (S.truckCost || 0) + REDRAW_COST;
      drawHand(S, t);
      S.events.push({ kind: 'redraw' });
      return;
    }
    if (a.type === 'sort') {
      const card = a.card;
      const T = S.plan[S.truck];
      const before = S.keys.slice();
      const ok = fits(card, before, S);
      const pivots = [];
      const res = ok ? run(card, before, { pick: (len) => { const p = Math.floor(t.rand() * len); pivots.push(p); return p; } }) : null;
      const need = ok ? res.cmp : SPILL * before.length;
      const lower = lgFact(before.length);
      // Move the played card to the discard pile.
      S.hand.splice(S.hand.indexOf(card), 1);
      S.discard.push(card);
      const alive = spend(S, need);
      S.truckCost = (S.truckCost || 0) + (alive ? need : 0);
      S.last = { card, before, cost: need, ok, alive, pivots, lower, inv: inversions(before), truck: S.truck };
      if (!alive) { S.events.push({ kind: 'shutdown', cause: card, cost: need }); return; }
      if (!ok) {
        S.events.push({ kind: 'spill', card, cost: need });
        if (!S.hand.length) drawHand(S, t);
        return;
      }
      S.keys = res.out;
      S.events.push({ kind: 'sorted', card, cost: need, lower });
      const rec = { card, cost: need, n: before.length, truck: S.truck };
      if (!S.best || need - lower < S.best.cost - lgFact(S.best.n)) S.best = rec;
      if (!S.worst || need - lower > S.worst.cost - lgFact(S.worst.n)) S.worst = rec;
      if (T.late.length) { S.shelf = S.keys.slice(); S.lateQueue = T.late.slice(); S.stage = 'late'; return; }
      finishTruck(S, t);
      return;
    }
    if (a.type === 'slot' || a.id === 'hold') {
      if (a.id === 'hold') {
        if (!spend(S, HOLD_COST)) { S.events.push({ kind: 'shutdown', cause: 'hold' }); return; }
        S.truckCost = (S.truckCost || 0) + HOLD_COST;
        S.events.push({ kind: 'hold' });
        return;
      }
      const key = S.lateQueue[0];
      const c = slotCosts(S.shelf, key);
      const how = a.id.slice(5);
      const need = c[how];
      S.last = { card: a.id, key, cost: need, pos: c.pos, shelf: S.shelf.slice(), truck: S.truck, costs: c };
      if (!spend(S, need)) { S.events.push({ kind: 'shutdown', cause: a.id, cost: need }); return; }
      S.truckCost = (S.truckCost || 0) + need;
      S.shelf.splice(c.pos, 0, key);
      S.keys = S.shelf.slice();
      S.lateQueue.shift();
      S.events.push({ kind: 'slotted', how, cost: need, pos: c.pos });
      if (!S.lateQueue.length) finishTruck(S, t);
      return;
    }
    if (a.type === 'pick' || a.id === 'skip') {
      if (a.type === 'pick') {
        const o = a.offer;
        if (o.startsWith('add-')) { const c = o.slice(4); S.deck.push(c); S.discard.push(c); }
        else if (o.startsWith('scrap-')) {
          const c = o.slice(6);
          S.deck.splice(S.deck.indexOf(c), 1);
          for (const pile of [S.draw, S.discard]) { const i = pile.indexOf(c); if (i >= 0) { pile.splice(i, 1); break; } }
        } else if (o === 'slots') S.slots += 8;
        else if (o === 'bins') S.bins += 4;
        else if (o === 'charge') { S.battery += 20; S.earned += 20; }
        S.events.push({ kind: 'picked', offer: o });
      } else S.events.push({ kind: 'skipped' });
      S.offers = [];
      S.truck += 1;
      S.truckCost = 0;
      startTruck(S, t);
    }
  }

  // Share of the charge the current truck's guaranteed minimum would take: ceil(lg n!) / (battery + ceil(lg n!)).
  function updatePressure(S) {
    const n = S.plan[Math.min(S.truck, S.plan.length - 1)].n;
    const need = lgFact(n);
    S.pressure = S.dead ? 1 : Math.round(1000 * need / (S.battery + need)) / 1000;
  }
  function status(S) {
    if (S.dead) return 'lost';
    if (S.delivered >= S.trucks) return 'won';
    return 'playing';
  }
  function progress(S) {
    if (S.dead) return 0;
    return (S.delivered + Math.min(0.9, S.battery / 240)) / (S.trucks + 1);
  }

  // ---------- knowledge tags ----------
  // A play is wasteful when it costs at least 1.5 times the cheapest card in hand plus 4 charges.
  function sortTags(S, card) {
    const keys = S.keys;
    const n = keys.length;
    const costs = Object.fromEntries(legalSorts(S).map((c) => [c, cost(c, keys, S)]));
    const fitting = Object.keys(costs).filter((c) => fits(c, keys, S));
    const best = Math.min(...fitting.map((c) => costs[c]));
    const mine = costs[card];
    const bestCards = fitting.filter((c) => costs[c] === best);
    const tags = [];
    if (card === 'count') { tags.push(fits('count', keys, S) ? 'K4:follow' : 'K4:violate'); return tags; }
    if ((card === 'merge' || card === 'runs') && !fits(card, keys, S)) return ['K7:violate'];
    const wasteful = mine >= 1.5 * best + 4;
    if (wasteful) {
      if (card === 'quick' && mine >= 0.4 * n * (n - 1) / 2) tags.push('K2:violate');
      else if (QUADRATIC.has(card)) tags.push('K3:violate');
      else if (NLOGN.has(card) && bestCards.some((c) => ADAPTIVE.has(c))) tags.push('K1:violate');
      else if (card === 'runs' && bestCards.some((c) => NLOGN.has(c))) tags.push('K3:violate');
    } else if (mine <= best * 1.1 + 1) {
      if (ADAPTIVE.has(card) && best < lgFact(n)) tags.push('K1:follow');
      else if (NLOGN.has(card) && n >= 8) tags.push(card === 'quick' ? 'K2:follow' : 'K3:follow');
    }
    return tags;
  }
  function tags(S, a) {
    if (a.type === 'sort') return sortTags(S, a.card);
    if (a.type === 'slot') {
      const c = slotCosts(S.shelf, S.lateQueue[0]);
      const mine = c[a.id.slice(5)];
      const best = Math.min(c.binary, c.left, c.right);
      if (a.id !== 'slot-binary' && mine >= c.binary + 3) return ['K5:violate'];
      if (mine === best) return ['K5:follow'];
      return [];
    }
    return [];
  }

  // Beat ids follow design/levels.json: the share of the shift already delivered.
  function phase(S) {
    const f = S.truck / S.trucks;
    if (S.truck < 3) return 'dock-a';
    if (S.truck < 6 && f < 0.75) return 'dock-b';
    if (S.truck < S.trucks - 1) return 'dock-c';
    return 'night-rush';
  }

  // ---------- environment hooks ----------
  const SHAPES_PUBLIC = ['sort', 'late', 'draft', 'done'];
  const counts = (list) => Object.fromEntries(CARDS.map((c) => [c, list.filter((x) => x === c).length]));
  function observe(S) {
    const T = S.plan[Math.min(S.truck, S.plan.length - 1)];
    return {
      stage: SHAPES_PUBLIC.includes(S.stage) ? S.stage : 'done',
      truck: S.truck,
      trucks: S.trucks,
      battery: S.battery,
      slots: S.slots,
      bins: S.bins,
      keys: S.keys.slice(),
      hand: S.hand.slice(),
      deck: counts(S.deck),
      drawCount: S.draw.length,
      lateKey: S.stage === 'late' ? S.lateQueue[0] : 0,
      lateLeft: S.stage === 'late' ? S.lateQueue.length : 0,
      lateTotal: T.late.length,
      offers: S.offers.slice(),
    };
  }

  window.GAME_RULES = {
    init(seed) {
      const S = {};
      newRun(S, seed, DEFAULT_DIFFICULTY);
      return S;
    },
    actions, apply, status, progress, tags, phase,
    // Exposed for the view (replaying traces) and the package's own tools.
    algos: { run, cost, fits, lgFact, slotCosts, inversions, makeKeys, prng, planTrucks, CARDS, DIFF },
    env: {
      observe,
      reward(S) {
        const e = S.events.find((x) => x.kind === 'delivered');
        if (S.dead) return -1;
        if (status(S) === 'won') return 1;
        return e ? 0.05 : 0;
      },
      task({ difficulty }) { return { difficulty, trucks: DIFF[difficulty].trucks.length, battery: DIFF[difficulty].battery }; },
      setup(S, task) {
        const keep = { _rng: S._rng, seed: S.seed, turn: S.turn, log: S.log };
        for (const k of Object.keys(S)) delete S[k];
        Object.assign(S, keep);
        newRun(S, task.seed, task.difficulty);
      },
      verify(S) {
        const outcome = status(S);
        return { success: outcome === 'won', outcome, score: S.delivered + (outcome === 'won' ? S.battery / 100 : 0),
          metrics: { delivered: S.delivered, battery: S.battery, spent: S.spent } };
      },
      counterfactual(S) {
        const variants = [];
        // Future trucks change; the current truck, hand and piles stay the same.
        if (S.truck + 1 < S.plan.length) {
          const v = JSON.parse(JSON.stringify(S));
          for (let i = S.truck + 1; i < v.plan.length; i++) v.plan[i].keys = v.plan[i].keys.slice().reverse();
          variants.push(v);
        }
        // Draw order changes (the pile's contents are public; its order is not).
        if (S.draw.length > 1) { const v = JSON.parse(JSON.stringify(S)); v.draw.reverse(); if (JSON.stringify(v.draw) !== JSON.stringify(S.draw)) variants.push(v); }
        variants.push({ ...JSON.parse(JSON.stringify(S)), _rng: (S._rng ^ 0x9e3779b9) >>> 0 });
        // Later late crates change; only the first queued crate is visible.
        if (S.lateQueue.length > 1) { const v = JSON.parse(JSON.stringify(S)); v.lateQueue[1] = v.lateQueue[1] === 50 ? 51 : 50; variants.push(v); }
        return variants;
      },
    },
  };
})();
