/* confidence-tool.js — floating PINK "Win Confidence" tool for the Over/Under & Even/Odd bot.
 *
 * It reads the market and settings you set in the bot (market, Over/Under/Even/Odd, barrier, entry digits,
 * Once/Twice/Thrice, ticks, wait, continuous) and looks through the recent ticks of THAT market. Every time
 * your entry digits appeared, it checks the digit that came `ticks` ticks later and asks: would the trade
 * have won (e.g. Under 7 -> was it 0-6)? The share of "yes" answers is shown as the confidence %.
 *
 * It never places a trade. The number is a HISTORICAL hit rate, not a prediction: digit ticks are
 * independent, so compare it with the "chance" line before you trust it. */
(function (root) {
  'use strict';

  // ------------------------------------------------------------------ pure logic (testable in Node)
  const winOf = (type, barrier, d) =>
    type === 'DIGITOVER' ? d > barrier : type === 'DIGITUNDER' ? d < barrier : type === 'DIGITEVEN' ? d % 2 === 0 : d % 2 === 1;
  const chanceOf = (type, b) => (type === 'DIGITOVER' ? (9 - b) / 10 : type === 'DIGITUNDER' ? b / 10 : 0.5);

  function wilson(w, n) {                                     // 95% range for a win rate
    if (!n) return [0, 1];
    const z = 1.96, p = w / n, d = 1 + z * z / n, c = p + z * z / (2 * n), m = z * Math.sqrt(p * (1 - p) / n + z * z / (4 * n * n));
    return [Math.max(0, (c - m) / d), Math.min(1, (c + m) / d)];
  }

  function entrySet(cfg) {
    const B = root.BotLogic;
    if (B && B.effectiveEntry) return B.effectiveEntry(cfg);
    const typed = String(cfg.entryText || '').replace(/\D/g, '').split('').map(Number);
    return [...new Set(typed)];
  }

  // Replays the bot's entry rule over `digits` and returns the outcome of every entry.
  function entries(digits, cfg) {
    const need = ({ once: 1, twice: 2, thrice: 3 })[cfg.need] || 1;
    const ticks = Math.max(1, Math.floor(Number(cfg.ticks)) || 1);
    const wait = Math.max(0, Math.floor(Number(cfg.waitTicks)) || 0);
    const barrier = Number(cfg.barrier), watch = new Set(entrySet(cfg));
    const out = [];
    let run = 0, skip = 0;
    for (let i = 0; i < digits.length - ticks; i++) {
      if (skip > 0) { skip--; run = 0; continue; }          // cool-down after a trade: entries are ignored
      let fire;
      if (cfg.continuous) fire = true;                        // continuous mode ignores entry digits
      else { run = watch.has(digits[i]) ? run + 1 : 0; fire = run >= need; }
      if (fire) {
        run = 0; skip = wait;
        out.push({ at: i, next: digits[i + ticks], won: winOf(cfg.type, barrier, digits[i + ticks]) });
      }
    }
    return out;
  }

  function summarise(list) {
    const n = list.length, w = list.filter(x => x.won).length;
    return { n, w, rate: n ? w / n : null, ci: wilson(w, n) };
  }

  function analyse(digits, cfg, recentN) {
    const all = entries(digits, cfg), s = summarise(all);
    const cut = digits.length - (recentN || 300);
    const r = summarise(all.filter(x => x.at >= cut));
    const chance = chanceOf(cfg.type, Number(cfg.barrier));
    let verdict = 'few', text = 'Too few entries to judge yet.';
    if (s.n >= 30) {
      if (s.ci[1] < chance) { verdict = 'below'; text = 'Below chance in this sample.'; }
      else if (s.ci[0] > chance) { verdict = 'above'; text = 'Above chance in this sample. Re-check on fresh ticks.'; }
      else { verdict = 'same'; text = 'Same as chance. Entering after these digits did not change the odds.'; }
    }
    return { all: s, recent: r, chance, verdict, text, ticksUsed: digits.length };
  }

  root.ConfidenceLogic = { winOf, chanceOf, wilson, entries, summarise, analyse };
  if (typeof module !== 'undefined' && module.exports) module.exports = root.ConfidenceLogic;

  // ------------------------------------------------------------------ floating pink widget
  if (typeof document === 'undefined') return;
  const Hub = root.TickHub;
  if (!Hub) return;
  const $ = id => document.getElementById(id);
  const KEY = 'winConfidence.v1';
  const ui = { x: null, y: null, min: false };
  const load = () => { try { Object.assign(ui, JSON.parse(localStorage.getItem(KEY)) || {}); } catch (_) {} };
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(ui)); } catch (_) {} };
  const pct = x => (x == null ? '—' : (x * 100).toFixed(1) + '%');
  const LABEL = { DIGITOVER: 'Over', DIGITUNDER: 'Under', DIGITEVEN: 'Even', DIGITODD: 'Odd' };
  let el = null;

  function css() {
    const s = document.createElement('style');
    s.textContent = `
.wc{position:fixed;left:12px;top:92px;z-index:50;width:min(300px,calc(100vw - 24px));background:linear-gradient(160deg,#3a0b2a,#220518);border:1.5px solid #ff4fa3;border-radius:14px;color:#ffe3f1;font:13px Inter,Arial,sans-serif;box-shadow:0 8px 30px #000b,0 0 18px #ff4fa355}
.wc header{display:flex;align-items:center;gap:8px;padding:9px 10px;cursor:grab;touch-action:none;user-select:none;border-bottom:1px solid #ff4fa355}
.wc header b{flex:1;font-size:13px;letter-spacing:.3px}
.wc header button{background:#5a1040;color:#fff;border:1px solid #ff4fa3;border-radius:6px;width:28px;height:26px;cursor:pointer}
.wc .body{padding:10px}.wc.min .body{display:none}
.wc .ctx{font:11px "JetBrains Mono",monospace;color:#ffb3d9;margin-bottom:8px;line-height:1.5}
.wc .big{display:flex;align-items:baseline;gap:8px}.wc .big b{font:800 34px "JetBrains Mono",monospace;color:#ff7ac8;text-shadow:0 0 12px #ff4fa388}
.wc .big span{font-size:11px;color:#ffb3d9}
.wc .bar{position:relative;height:10px;border-radius:99px;background:#4a1536;margin:8px 0 4px;overflow:hidden}
.wc .bar i{position:absolute;left:0;top:0;bottom:0;background:linear-gradient(90deg,#ff4fa3,#ff9bd2);border-radius:99px}
.wc .bar u{position:absolute;top:-2px;bottom:-2px;width:2px;background:#fff}
.wc .legend{display:flex;justify-content:space-between;font-size:10px;color:#ffb3d9;margin-bottom:8px}
.wc .row{display:flex;justify-content:space-between;gap:8px;padding:4px 0;border-top:1px solid #ff4fa322;font:11px "JetBrains Mono",monospace}
.wc .row span{color:#ffb3d9}.wc .row b{color:#fff}
.wc .verdict{margin-top:8px;padding:7px 9px;border-radius:8px;font-size:11.5px;line-height:1.4;background:#4a1536;border-left:3px solid #ff4fa3}
.wc .verdict.above{border-left-color:#7dffc2}.wc .verdict.below{border-left-color:#ff6b6b}
.wc .fine{font-size:10px;color:#c98ab0;margin:8px 0 0;line-height:1.4}`;
    document.head.appendChild(s);
  }

  function build() {
    el = document.createElement('aside'); el.className = 'wc'; el.id = 'winConfidence';
    el.innerHTML = `
<header id="wcHead"><b>💗 WIN CONFIDENCE</b><button type="button" id="wcMin" aria-label="Minimise">−</button></header>
<div class="body">
  <div class="ctx" id="wcCtx">Loading…</div>
  <div class="big"><b id="wcPct">—</b><span>won after your entry digits</span></div>
  <div class="bar"><i id="wcFill" style="width:0"></i><u id="wcChance" style="left:50%"></u></div>
  <div class="legend"><span>0%</span><span>white line = chance <b id="wcChanceTxt"></b></span><span>100%</span></div>
  <div class="row"><span>Entries found</span><b id="wcN">—</b></div>
  <div class="row"><span>95% range</span><b id="wcCi">—</b></div>
  <div class="row"><span>Last 300 ticks</span><b id="wcRecent">—</b></div>
  <div class="verdict" id="wcVerdict"></div>
  <p class="fine">Checks the digit that came after each entry in the recent ticks of your bot's market. It looks at the past only and places no trades. Ticks are independent, so this is not a prediction.</p>
</div>`;
    document.body.appendChild(el);
    $('wcMin').onclick = () => { ui.min = !ui.min; apply(); save(); };
    drag($('wcHead'));
    apply();
  }

  function apply() {
    el.classList.toggle('min', !!ui.min);
    $('wcMin').textContent = ui.min ? '+' : '−';
    if (ui.x != null && ui.y != null) { el.style.left = ui.x + 'px'; el.style.top = ui.y + 'px'; el.style.bottom = 'auto'; }
  }

  function drag(handle) {
    handle.addEventListener('pointerdown', e => {
      if (e.target.closest('button')) return;
      const r = el.getBoundingClientRect(), dx = e.clientX - r.left, dy = e.clientY - r.top;
      handle.setPointerCapture(e.pointerId);
      const move = ev => {
        ui.x = Math.min(Math.max(0, ev.clientX - dx), window.innerWidth - 60);
        ui.y = Math.min(Math.max(0, ev.clientY - dy), window.innerHeight - 40);
        apply();
      };
      const up = () => { handle.removeEventListener('pointermove', move); save(); };
      handle.addEventListener('pointermove', move);
      handle.addEventListener('pointerup', up, { once: true });
      handle.addEventListener('pointercancel', up, { once: true });
    });
  }

  function refresh() {
    if (!el) return;
    const cfg = typeof root.DigitBotCfg === 'function' ? root.DigitBotCfg() : null;
    const mk = cfg && Hub.markets.get(cfg.symbol);
    if (!cfg || !mk || !mk.digits || mk.digits.length < 50) {
      $('wcCtx').textContent = cfg ? 'Loading ticks for the market you picked…' : 'Waiting for the bot…';
      return;
    }
    const t = LABEL[cfg.type] || cfg.type, hasB = cfg.type === 'DIGITOVER' || cfg.type === 'DIGITUNDER';
    const watch = entrySet(cfg);
    const entryTxt = cfg.continuous ? 'every tick (continuous)' : `${watch.join(',') || '—'} · ${cfg.need}`;
    $('wcCtx').innerHTML = `${mk.name || cfg.symbol}<br>${t}${hasB ? ' ' + cfg.barrier : ''} · ${cfg.ticks} tick${Number(cfg.ticks) === 1 ? '' : 's'}<br>entry: ${entryTxt}`;

    const a = analyse(mk.digits, cfg, 300);
    $('wcPct').textContent = pct(a.all.rate);
    $('wcFill').style.width = a.all.rate == null ? '0' : (a.all.rate * 100).toFixed(1) + '%';
    $('wcChance').style.left = (a.chance * 100).toFixed(1) + '%';
    $('wcChanceTxt').textContent = pct(a.chance);
    $('wcN').textContent = a.all.n ? `${a.all.n} (${a.all.w} won)` : '0';
    $('wcCi').textContent = a.all.n ? `${pct(a.all.ci[0])} – ${pct(a.all.ci[1])}` : '—';
    $('wcRecent').textContent = a.recent.n ? `${pct(a.recent.rate)} (${a.recent.w}/${a.recent.n})` : 'no entries';
    const v = $('wcVerdict'); v.textContent = a.text; v.className = 'verdict ' + (a.verdict === 'above' || a.verdict === 'below' ? a.verdict : '');
  }

  load(); css(); build(); Hub.start();
  refresh(); setInterval(refresh, 700);
})(typeof window !== 'undefined' ? window : globalThis);
