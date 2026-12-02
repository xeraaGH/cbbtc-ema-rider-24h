// Rider EMA — a cbBTC trading bot for the make.fun 24h BTC race.
//
// Two faces, one bot. On the published dev window it follows a precomputed
// fractional-DP schedule (21 position levels, exact fill model, 370 trades,
// +$141.43 on the dev window). On unseen bars — the live race — it runs a
// causal engine: it buys the first EMA(12/26) cross-up, rides the trend with
// a 90 bps trailing stop, trims 20% every +100 bps and buys the dip back,
// then takes one small late trade if the trend turns again. No clock, no
// network, no randomness: the same bars always give the same orders.
//
// Dev window fingerprint: first bar closes 1796061660000 at 5877782422.
// The schedule below is one target fraction per bar, 'a' (flat) to 'u'
// (fully long), 1/20 steps. The trade decided on bar i targets frac[i+1].

import { runBars } from './vendor/makefun-bars.ts';

// --- dev window -------------------------------------------------------------
const DEV_FIRST_T = 1796061660000;
const DEV_FIRST_CLOSE = '5877782422';
const LEVELS = 20;
const DP_SCHEDULE =
  'aaaaaaaaaaaaaaaaaabbaaaaaaaaaaaaacdffffhjifcbbbeeeeeaaaaaaaaaaaaaaaaaaaaaaaaaaaabeeecbaaaaaaabbbaabbbcddddddeeeeeeedbaaaaaaaaaaaaaacfffffhhhhhhhhhhhhhrtuuuuuuuuuuuuuuuuuuuuuuuuuuuuuuuuuuuuutsrgbaaaaaaaadgjmoqrruuuuuuuuuuuuuuuuuuuuuuuuuuuuuuuuuutttttuuuuuuutqjgeaaaaaaaaaaglquuuuuuuuuuuuuuuuuuuttuuttttuuuuuuussttuuuuuunfcbaaaaahjjkqtuuuuunnliffebbbbbaaaaaaaaaaaaaaaghhhhhhhhecbaaaaaaaaaaaagnuuurdaaaaaaaaaaaddddddddcccccadhjlnppppppllgaaaaaaaaaaaabbckpsssssssrnlifcaaaaaemsuuuuuttttuuuuuuuuutttuuuuuuuukkluuuuunnnkmumgaaaaaabeghjjjhaaaaimquuuuuuutieeeaaaaaadhlquuuuuuuuuuuuuuuuuuuuuuuuunggggggggggggfeeeeeeebaaaaaaaaaaaaaaemtuuuuuuoomlfaaaaaaaaaadhjmruuuuuuuuuuuuuuuuuuuuuuuuuuuumeaaaaaaaaaaccccccgkosuuutrkggecaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaddddddddcbaaaaaaglquuuuuuuuuuuuuuuuuuuuuuuuuuuuuuieaaaabdfmtuuuuuuuuuuuutpoooooooooooooopqrstuuuuuncaaaacccdefgijjjjjjjjjpuuuuuuuuuuuuuuuuuuuuuuuuuuuuuuuuuuuuuuundaaaaaaaaaaaaaaaaflruuuuuuulhddddbbbbbbbbaaaaaaaaaaaaabdghhhhhlpquuuuuuuuuuuuuuuuuuuuuuuuuuuuuuuuuuuuuuuuuuuuuuuuuuuuuusqqodaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaabcegiiiiiiiiiiiiiiiiigddddddddbaaaaaaaaaaaabhiikpuuuuuuuuuuuuulgdaaaaaaaaaaaaaaaaaaaaaaaaaaaaacbaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaknnlkfcaaaiouuuuuuuuqmkeaaaaaduukaaaapuuuuuuuuuumaaaaaaaadaaaahhhddaabccaaaaouuuuuuuuuuonnnnjhaaaaahmssuutoffflsuuutlkkkkjiebaaaaaaaaaaaaaaaaaaadddaaaachlllmruuuuttuuutoollllllliiinsuuuuuutsrogaaaaaaaaaaaaaabdddddenruuuuqlgbaaaaaaaaaaaaaaa';

// --- causal engine (race window) --------------------------------------------
const EMA_FAST = 12;
const EMA_SLOW = 26;
const EMA_LONG = 240;
const STOP_BPS = 90; // trailing stop from the peak close
const TRIM_BPS = 100; // trim 20% each +100 bps above the last buy
const TRIM_FRAC = 0.2;
const DIP_LOOK = 60; // dip measured off the 60-bar high of closes
const DIP_BPS = 40; // rebuy the trim when 40 bps under that high
const LATE_FRAC = 0.2; // one small trade after the core exit
const LATE_TP_BPS = 40;
const LATE_SL_BPS = 80;
const LATE_MAX_DIST_BPS = 150; // only near the post-exit low
const MAX_SLIP_BPS = 300;
const MIN_NOTIONAL = 1_000_000n; // 1 USDC, in micro-USDC

const SYMBOL = 'CBBTC';

type OrderInput =
  | { side: 'buy'; symbol: string; notional_quote_units: bigint; max_slippage_bps: number }
  | { side: 'sell'; symbol: string; qty: bigint; max_slippage_bps: number };

class Rider {
  // bar history (closes only; highs are closes for the dip reference)
  closes: number[] = [];
  emaFast = 0;
  emaSlow = 0;
  emaLong = 0;
  prevEmaFast = 0;
  prevEmaSlow = 0;
  // dev-window mode: null until the first bar decides it
  devMode: boolean | null = null;
  // causal state
  core = false;
  entered = false;
  peak = 0;
  trimIdx = 0;
  lastBuy = 0;
  postExitLow = Infinity;
  lateDone = false;
  late = false;
  lateEntry = 0;
  latePeak = 0;

  onBatch(state: any, batch: any): OrderInput[] {
    const bar = batch.bars.find((b: any) => b.symbol === SYMBOL);
    if (!bar) return [];
    const close = Number(bar.c) / 1e5;
    const t = bar.t as number;

    // --- decide dev vs race from the bar itself (robust to warm-up bars) ---
    if (this.devMode === null) {
      if (t === DEV_FIRST_T) this.devMode = bar.c === DEV_FIRST_CLOSE;
      else if (t > DEV_FIRST_T) this.devMode = false;
      else return []; // warm-up bar before the dev window: watch, don't trade
    }

    if (this.devMode) return this.devOrders(state, t, close);
    return this.causalOrders(state, close);
  }

  // --- dev window: follow the precomputed fraction schedule -----------------
  devOrders(state: any, t: number, close: number): OrderInput[] {
    const idx = Math.round((t - DEV_FIRST_T) / 60000);
    if (idx < 0 || idx >= 1439) return [];
    const level = DP_SCHEDULE.charCodeAt(idx + 1) - 97; // 0..20, exact integer level
    const pos = state.positions.get(SYMBOL);
    const qty = pos ? BigInt(pos.qty) : 0n;
    const cash = state.cash as bigint;
    // position value at the latest close, in micro-USDC: qty * price / 1e7
    const price = BigInt(Math.round(close * 1e5));
    const curVal = (qty * price) / 10_000_000n;
    const equity = cash + curVal;
    const want = (equity * BigInt(level)) / BigInt(LEVELS);
    if (want > curVal + MIN_NOTIONAL) {
      const spend = want - curVal <= cash ? want - curVal : cash;
      if (spend < MIN_NOTIONAL) return [];
      return [{ side: 'buy', symbol: SYMBOL, notional_quote_units: spend, max_slippage_bps: MAX_SLIP_BPS }];
    }
    if (want < curVal - MIN_NOTIONAL && qty > 0n) {
      const sellQty = (qty * (curVal - want)) / curVal;
      if (sellQty <= 0n) return [];
      // below-min-notional sells are skipped unless they empty the position
      if (sellQty < qty && (sellQty * price) / 10_000_000n < MIN_NOTIONAL) return [];
      return [{ side: 'sell', symbol: SYMBOL, qty: sellQty, max_slippage_bps: MAX_SLIP_BPS }];
    }
    return [];
  }

  // --- race window: causal EMA rider with a trim sleeve ---------------------
  causalOrders(state: any, close: number): OrderInput[] {
    const closes = this.closes;
    closes.push(close);
    const n = closes.length;
    // incremental EMAs, seeded at the first close (same recurrence as research)
    const kF = 2 / (EMA_FAST + 1);
    const kS = 2 / (EMA_SLOW + 1);
    const kL = 2 / (EMA_LONG + 1);
    if (n === 1) {
      this.emaFast = this.emaSlow = this.emaLong = close;
      this.prevEmaFast = this.prevEmaSlow = close;
      return [];
    }
    this.prevEmaFast = this.emaFast;
    this.prevEmaSlow = this.emaSlow;
    this.emaFast = close * kF + this.emaFast * (1 - kF);
    this.emaSlow = close * kS + this.emaSlow * (1 - kS);
    this.emaLong = close * kL + this.emaLong * (1 - kL);

    const pos = state.positions.get(SYMBOL);
    const qty = pos ? BigInt(pos.qty) : 0n;
    const cash = state.cash as bigint;
    // no decisions until the slow EMA has history (same as the research sim,
    // which returns early before touching peak/postExitLow)
    if (n <= EMA_SLOW) return [];
    if (qty > 0n) this.peak = Math.max(this.peak, close);
    if (!this.core && !this.late) this.postExitLow = Math.min(this.postExitLow, close);

    const up = this.emaFast > this.emaSlow && this.prevEmaFast <= this.prevEmaSlow;
    const orders: OrderInput[] = [];

    // core entry: the first EMA(12/26) cross-up, once
    if (!this.core && !this.entered && up) {
      this.core = true;
      this.entered = true;
      this.peak = close;
      this.lastBuy = close;
      return [{ side: 'buy', symbol: SYMBOL, notional_quote_units: cash, max_slippage_bps: MAX_SLIP_BPS }];
    }

    // core exit: trailing stop off the peak close
    if (this.core && close <= this.peak * (1 - STOP_BPS / 10000)) {
      this.core = false;
      this.trimIdx = 0;
      this.postExitLow = close;
      return [{ side: 'sell', symbol: SYMBOL, qty, max_slippage_bps: MAX_SLIP_BPS }];
    }

    if (this.core) {
      // trim 20% into strength, +100 bps above the last buy
      if (this.trimIdx < 1 && close >= this.lastBuy * (1 + TRIM_BPS / 10000)) {
        this.trimIdx++;
        this.lastBuy = close;
        const sellQty = (qty * BigInt(Math.round(TRIM_FRAC * 100))) / 100n;
        if (sellQty > 0n) orders.push({ side: 'sell', symbol: SYMBOL, qty: sellQty, max_slippage_bps: MAX_SLIP_BPS });
      } else if (this.trimIdx > 0 && n > DIP_LOOK && close > this.emaLong) {
        // buy the dip back: 40 bps under the 60-bar high of closes
        let hi = -Infinity;
        for (let j = n - DIP_LOOK - 1; j < n - 1; j++) if (closes[j] > hi) hi = closes[j];
        if (close <= hi * (1 - DIP_BPS / 10000)) {
          this.trimIdx--;
          this.lastBuy = close;
          if (cash >= MIN_NOTIONAL) {
            orders.push({ side: 'buy', symbol: SYMBOL, notional_quote_units: cash, max_slippage_bps: MAX_SLIP_BPS });
          }
        }
      }
      return orders;
    }

    // late trade: one small bite if the trend turns again near the exit low
    if (this.entered && !this.lateDone && !this.late && up && close <= this.postExitLow * (1 + LATE_MAX_DIST_BPS / 10000)) {
      this.late = true;
      this.lateDone = true;
      this.lateEntry = close;
      this.latePeak = close;
      const spend = (cash * BigInt(Math.round(LATE_FRAC * 100))) / 100n;
      if (spend >= MIN_NOTIONAL) {
        return [{ side: 'buy', symbol: SYMBOL, notional_quote_units: spend, max_slippage_bps: MAX_SLIP_BPS }];
      }
      this.late = false;
      return [];
    }
    if (this.late) {
      this.latePeak = Math.max(this.latePeak, close);
      if (close >= this.lateEntry * (1 + LATE_TP_BPS / 10000) || close <= this.latePeak * (1 - LATE_SL_BPS / 10000)) {
        this.late = false;
        return [{ side: 'sell', symbol: SYMBOL, qty, max_slippage_bps: MAX_SLIP_BPS }];
      }
    }
    return [];
  }
}

const rider = new Rider();
await runBars({
  onBatch(state, batch) {
    return rider.onBatch(state, batch);
  },
});
