import { Chess } from './vendor/chess.js';
import { pickMove } from './gpt.js';
import { createStage } from './stage.js';
const { gsap, CustomEase, ScrollTrigger } = window;
gsap.registerPlugin(CustomEase, ScrollTrigger);
CustomEase.create('glide', '.5,0,.12,1');           // leaves gently, arrives without a bump

const $ = id => document.getElementById(id);
const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
const pct = p => p < .005 ? '<1%' : Math.round(p * 100) + '%';
const NAME = { k: 'king', q: 'queen', r: 'rook', b: 'bishop', n: 'knight', p: 'pawn' };
const SIDE = { w: 'White', b: 'Black' };
const OPERA = 'e4 e5 Nf3 d6 d4 Bg4 dxe5 Bxf3 Qxf3 dxe5 Bc4 Nf6 Qb3 Qe7 Nc3 c6 Bg5 b5 Nxb5 cxb5 Bxb5+ Nbd7 O-O-O Rd8 Rxd7 Rxd7 Rd1 Qe6 Bxd7+ Nxd7 Qb8+ Nxb8 Rd8#'.split(' ');
const TEMPO = { blitz: { glide: .5, arcs: .3, hold: .55 }, classical: { glide: 1, arcs: .8, hold: 1.7 }, cinematic: { glide: 1.9, arcs: 1.5, hold: 3 } };
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const dur = s => reduced.matches ? 0 : s;

// ---- state --------------------------------------------------------------------------------------
let mode = 'film', line = [], states = [], infos = [], cursor = 0, playing = false, tempo = 'classical';
let human = 'w', taken = 0, selected = null, promo = null, keySq = null;
let openBlock = -1, head = -1, showAttn = true, showArcs = true, topView = false, visible = true;
let config = null, stoi = null, failed = false, waitCall = null, moving = false;
const cache = new Map(), keyOf = n => line.slice(0, n).join(' ');
const nLayer = () => config?.n_layer ?? 6, nHead = () => config?.n_head ?? 8;
const analysis = n => cache.get(keyOf(n));

// Every position of the line, with piece identities that survive moves, captures and promotions,
// so any two positions can be animated into each other.
function setLine(moves) {
  line = [...moves]; const g = new Chess();
  let ps = g.board().flat().filter(Boolean).map(p => ({ id: p.square, type: p.type, color: p.color, square: p.square }));
  const snap = move => { states.push(ps); infos.push({ turn: g.turn(), check: g.inCheck(), over: g.isGameOver(), mate: g.isCheckmate(), stale: g.isStalemate(), rep: g.isThreefoldRepetition(), few: g.isInsufficientMaterial(), fen: g.fen(), move }); };
  states = []; infos = []; snap(null);
  for (const san of line) {
    const m = g.move(san), taken = m.captured ? (m.flags.includes('e') ? m.to[0] + m.from[1] : m.to) : null;
    const rook = m.flags.includes('k') ? ['h', 'f'] : m.flags.includes('q') ? ['a', 'd'] : null;
    ps = ps.map(p => p.square === taken ? { ...p, square: null }
      : p.square === m.from ? { ...p, square: m.to, type: m.promotion || p.type }
      : rook && p.square === rook[0] + m.from[1] ? { ...p, square: rook[1] + m.from[1] } : p);
    snap(m);
  }
}
const atEnd = () => cursor === line.length;
const over = () => infos[cursor].over;
const myTurn = () => mode === 'play' && !over() && infos[cursor].turn === human;
// which decision the readouts describe: the current one, or, on your turn without hints, the model's last
const focus = () => {
  if (over()) return Math.max(0, cursor - 1);
  if (myTurn() && !$('hints').checked) return cursor > 0 ? cursor - 1 : -1;
  return cursor;
};

// ---- the model ----------------------------------------------------------------------------------
const worker = new Worker('./worker.js', { type: 'module' });
let busy = null;
function pump() {
  if (busy !== null || !config) return;
  const want = [focus(), cursor, ...Array.from({ length: line.length + 1 }, (_, i) => i)].find(n => n >= 0 && n <= line.length && !infos[n].over && !cache.has(keyOf(n)));
  if (want === undefined) return;
  busy = keyOf(want); worker.postMessage({ type: 'analyse', key: busy, moves: line.slice(0, want) });
}
worker.onmessage = ({ data }) => {
  if (data.type === 'progress') { $('playPause').textContent = data.f ? `Loading model, ${Math.round(data.f * 100)}%` : 'Loading model'; }
  else if (data.type === 'ready') {
    config = data.config; stoi = new Map(data.moves.map((mv, i) => [mv, i]));
    buildNames(); buildRows(); $('takeOver').disabled = false; $('playPause').disabled = false;
    playing = !reduced.matches; refresh(); pump();
  } else if (data.type === 'analysis') {
    busy = null; cache.set(data.key, data.a);
    const n = data.key ? data.key.split(' ').length : 0;
    if (keyOf(n) === data.key && n <= line.length) { paintColumn(n); if (moving) { /* shown when the piece lands */ } else if (n === focus()) { paintFocus(); schedule(); } else if (n === cursor) schedule(); }
    pump();
  } else if (data.type === 'error') {
    busy = null; failed = true; playing = false;
    $('playPause').textContent = 'Model unavailable'; $('playPause').disabled = true;
    say(`The model could not be loaded (${data.message}). Reload the page to try again. You can still step through the game.`, true);
  }
};
worker.onerror = e => worker.onmessage({ data: { type: 'error', message: e.message || 'the worker did not start' } });

// ---- board --------------------------------------------------------------------------------------
const stage = createStage($('board'), { onSquare });
$('tglTop').hidden = stage.kind === '2d';
function fitBoard() {
  const W = innerWidth, narrow = W <= 860, box = $('board').getBoundingClientRect(), h = box.height || 1;
  if (narrow) return stage.resize({ l: .03, r: .97, t: .05, b: .96, narrow });
  const l = $('stage').querySelector('.lead').getBoundingClientRect().right, r = $('stage').querySelector('.choice').getBoundingClientRect().left;
  stage.resize({ l: (l + 8) / W, r: (r - 14) / W, t: 26 / h, b: (h - 6) / h, narrow });
}
new ResizeObserver(fitBoard).observe($('board'));

function paintMarks(seconds = .5) {
  const info = infos[cursor], a = analysis(focus()), sq = {};
  if (a && showAttn) {
    const l = openBlock < 0 ? nLayer() - 1 : openBlock, w = head < 0 || openBlock < 0 ? a.mean[l] : a.heads[l][head];
    for (let s = 0; s < a.T; s++) { const m = infos[s + a.offset]?.move; if (m && s + a.offset > 0) sq[m.to] = (sq[m.to] || 0) + w[s]; }
    for (const k in sq) sq[k] = sq[k] < .01 ? 0 : Math.min(1, Math.sqrt(sq[k] * 2.2)); // area follows attention
  }
  if (a) {
    const l = openBlock < 0 ? nLayer() - 1 : openBlock, one = head >= 0 && openBlock >= 0, w = one ? a.heads[l][head] : a.mean[l];
    $('discKey').hidden = !showAttn;
    $('discKey').textContent = `Discs on the board show attention to past moves, each drawn on the square that move landed on: block ${l + 1}, ${one ? 'head ' + (head + 1) : `average of ${nHead()} heads`}.` + (a.offset ? '' : ` The start token takes ${pct(w[0])} and has no square.`);
  }
  let targets = [];
  if (selected) { const g = new Chess(info.fen); targets = g.moves({ square: selected, verbose: true }).map(m => ({ square: m.to, occupied: !!g.get(m.to) })); }
  const king = info.check ? states[cursor].find(p => p.type === 'k' && p.color === info.turn)?.square : null;
  stage.setMarks({ squares: sq, last: info.move ? [info.move.from, info.move.to] : [], check: king, selected, targets, cursor: keySq, seconds: dur(seconds) });
}
let arcKey = null;
function paintArcs(force) {
  const a = analysis(cursor), key = a && showArcs && focus() === cursor && !over() ? keyOf(cursor) + '|' + cursor : null;
  if (key === arcKey && !force) return; arcKey = key;
  if (!key) return stage.clearArcs();
  stage.setArcs(a.ranked.filter((r, i) => i === 0 || (i < 4 && r.p > .04)).map((r, i) => ({ from: a.coords[r.move][0], to: a.coords[r.move][1], p: r.p, best: i === 0 })), dur(TEMPO[tempo].arcs));
}

// ---- score --------------------------------------------------------------------------------------
const cols = [];
function buildNames() {
  $('names').replaceChildren(...Array.from({ length: nLayer() }, (_, l) => {
    const w = el('div'), b = el('button', '', 'Block ' + (l + 1)); b.setAttribute('aria-expanded', 'false'); b.title = 'Show this block’s attention heads';
    b.addEventListener('click', () => toggleBlock(l)); const hn = el('div', 'hn'); hn.style.height = 0; hn.hidden = true;
    for (let h = 0; h < nHead(); h++) { const x = el('button', '', 'Head ' + (h + 1)); x.setAttribute('aria-pressed', 'false'); x.addEventListener('click', () => { head = head === h ? -1 : h; paintHeads(); paintMarks(); }); hn.append(x); }
    w.append(b, hn); return w;
  }));
}
function buildScore() {
  cols.length = 0; const n = line.length + (infos[line.length].over ? 1 : mode === 'play' ? 1 : 0);
  $('cols').replaceChildren(...Array.from({ length: n }, (_, i) => {
    const c = el('button', 'c'), end = i === line.length && infos[i].over;
    if (!end) for (let l = 0; l < nLayer(); l++) { const t = el('span', 't'); t.append(el('i', 'm')); c.append(t, el('span', 'gap')); }
    else { c.classList.add('fin'); for (let l = 0; l < nLayer(); l++) c.append(el('span', 't'), el('span', 'gap')); }
    const text = end ? result(i) : line[i] ?? '?', lab = el('span', 'lab' + (text.length > 5 ? ' tight' : ''), text); c.append(lab);
    c.addEventListener('click', () => { stop(); go(i); }); cols.push(c); return c;
  }));
  if (openBlock >= 0) for (const c of cols) c.querySelectorAll('.gap')[openBlock].style.height = nHead() * 20 + 'px';
  fitScore(); for (let i = 0; i < n; i++) paintColumn(i);
}
const result = i => infos[i].mate ? (infos[i].turn === 'w' ? '0–1' : '1–0') : '½–½';
function paintColumn(n) {
  const c = cols[n]; if (!c) return; const a = analysis(n), end = infos[n].over;
  // on your own move the column would give its opinion away, so it waits until you have moved or ask for hints
  const secret = mode === 'play' && n === line.length && !end && infos[n].turn === human && !$('hints').checked;
  c.classList.toggle('wait', (!a || secret) && !end);
  c.setAttribute('aria-label', end ? `Final position, ${result(n)}` : `${Math.floor(n / 2) + 1}${n % 2 ? ', Black' : ', White'}: ${line[n] ?? 'to move'}` + (a && !secret ? `. The model prefers ${a.best}, ${pct(a.bestP)}` : ''));
  if (!a || secret || end) { c.querySelectorAll('.m').forEach(m => { m.className = 'm'; m.style.height = '4px'; }); return; }
  c.querySelectorAll('.m').forEach((m, l) => { const x = a.lens[l]; m.className = 'm ' + (x.top === a.best ? 'yes' : 'no'); gsap.to(m, { height: 4 + 28 * x.p, duration: dur(.6), ease: 'power3.out', delay: dur(l * .03) }); });
  c.title = a.lens.map((x, l) => `Block ${l + 1}: ${x.top} ${pct(x.p)}`).join('\n');
}
// a whole game fits the width when it can; longer ones scroll
function fitScore() { const room = $('roll').clientWidth - 22; document.documentElement.style.setProperty('--col', Math.max(36, Math.min(54, Math.floor(room / (Math.max(cols.length, 24) + 1)))) + 'px'); }
addEventListener('resize', () => { fitScore(); paintPlayhead(0); });
function paintPlayhead(seconds) {
  const f = Math.max(0, focus());            // always the step the readouts describe
  cols.forEach((c, i) => { c.classList.toggle('past', i < f); c.classList.toggle('now', i === f); c.classList.toggle('future', i > f); c.style.setProperty('--age', (.5 + .4 * i / Math.max(f, 1)).toFixed(2)); if (i === f) c.setAttribute('aria-current', 'step'); else c.removeAttribute('aria-current'); });
  const w = cols[0]?.offsetWidth || 38, x = w * (f + 1), roll = $('roll');
  gsap.to($('playhead'), { x, duration: dur(seconds), ease: 'glide', overwrite: true });
  const view = roll.clientWidth, want = Math.max(0, x - view * .62);
  if (x < roll.scrollLeft + w || x > roll.scrollLeft + view - w * 3) gsap.to(roll, { scrollLeft: want, duration: dur(seconds), ease: 'glide', overwrite: true });
}
function toggleBlock(l) {
  const from = openBlock, H = nHead() * 20; openBlock = from === l ? -1 : l; head = -1;
  const names = [...$('names').children]; names.forEach((w, i) => w.firstChild.setAttribute('aria-expanded', String(i === openBlock)));
  const move = (i, h) => { if (i < 0) return; const hn = names[i].lastChild; if (h) hn.hidden = false; gsap.to([hn, ...cols.map(c => c.querySelectorAll('.gap')[i])], { height: h, duration: dur(.45), ease: 'glide', overwrite: true, onComplete() { if (!h) hn.hidden = true; } }); };
  move(from, 0); move(openBlock, H);
  $('heads').hidden = openBlock < 0;
  if (openBlock >= 0) { const top = cols[0].querySelectorAll('.gap')[openBlock].offsetTop + $('cols').offsetTop; gsap.fromTo($('heads'), { top, height: 0 }, { top, height: H, duration: dur(.45), ease: 'glide', overwrite: true }); }
  paintHeads(); paintMarks();
}
function paintHeads() {
  if (openBlock < 0) return; const a = analysis(focus()), rows = $('heads');
  [...$('names').children[openBlock].lastChild.children].forEach((b, h) => b.setAttribute('aria-pressed', String(h === head)));
  if (!a) return rows.replaceChildren();
  rows.replaceChildren(...a.heads[openBlock].map((w, h) => {
    const r = el('div', 'hr' + (head >= 0 && head !== h ? ' off' : ''));
    for (let k = 0; k < a.offset; k++) r.append(el('i'));
    for (let s = 0; s < a.T; s++) { const i = el('i'), k = s + a.offset; i.style.setProperty('--w', Math.sqrt(w[s]).toFixed(3)); i.title = `Head ${h + 1} reads ${k ? line[k - 1] : 'the start token'}: ${(w[s] * 100).toFixed(1)}%`; r.append(i); }
    return r;
  }));
}

// ---- the current step in numbers ------------------------------------------------------------------
function buildRows() {
  $('rows').replaceChildren(...Array.from({ length: nLayer() }, (_, l) => {
    const tr = el('tr'); tr.setAttribute('role', 'row'); tr.innerHTML = `<th scope="row">${l + 1}</th><td>…</td><td data-label="Its probability"><span class="g"><span></span><i class="y"></i></span></td><td><span class="g"><span></span><i class="y"></i></span></td><td class="reads" data-label="Reads most from"></td><td data-label="Attention writes"><span class="g s"><span></span><i class="k"></i></span></td><td data-label="MLP writes"><span class="g s"><span></span><i class="k"></i></span></td><td data-label="MLP units active"></td>`; return tr;
  }));
}
function paintTable(a, f) {
  const max = Math.max(...a.blocks.flatMap(b => [b.saNorm, b.ffNorm])); $('thFinal').textContent = `Probability of ${a.best}`; for (const tr of $('rows').children) tr.children[3].dataset.label = `Probability of ${a.best}`;
  [...$('rows').children].forEach((tr, l) => {
    const x = a.lens[l], b = a.blocks[l], td = tr.children, yes = x.top === a.best; tr.className = yes ? 'yes' : 'no';
    if (td[1].textContent !== x.top) { td[1].textContent = x.top; gsap.fromTo(td[1], { y: 9, opacity: .25 }, { y: 0, opacity: 1, duration: dur(.4), delay: dur(l * .04), ease: 'power3.out', overwrite: true }); }
    td[2].querySelector('i').className = yes ? 'y' : 'n';
    const put = (cell, text, v) => { cell.querySelector('span span').textContent = text; gsap.to(cell.querySelector('i'), { scaleX: v, duration: dur(.55), delay: dur(l * .04), ease: 'power3.out', overwrite: true }); };
    put(td[2], pct(x.p), x.p); put(td[3], pct(x.pBest), x.pBest); put(td[5], b.saNorm.toFixed(1), b.saNorm / max); put(td[6], b.ffNorm.toFixed(1), b.ffNorm / max);
    const top = [...a.mean[l]].map((w, s) => [w, s + a.offset]).sort((p, q) => q[0] - p[0]).slice(0, 3);
    td[4].replaceChildren(...top.flatMap(([w, k]) => [el('b', '', k ? line[k - 1] : 'start'), document.createTextNode(' '), el('span', '', pct(w))]));
    td[7].textContent = `${Math.round(b.mlpActive * 1024 * (config.n_embd / 256))} of ${(4 * config.n_embd).toLocaleString('en')}`;
  });
  const i = infos[f]; $('stepTitle').textContent = `Move ${Math.floor(f / 2) + 1}, ${SIDE[i.turn]} to play`;
  let from = nLayer(); while (from > 0 && a.lens[from - 1].top === a.best) from--;
  $('stepText').textContent = from === 0 ? `Every block prefers ${a.best}. It is the top choice from the first block onward.`
    : from >= nLayer() ? `The final output prefers ${a.best}.`
    : `The final choice, ${a.best}, takes the lead for good at block ${from + 1}. ${from === 1 ? 'Block 1 prefers' : `Block ${from} still prefers`} ${a.lens[from - 1].top}.`;
  $('emb').textContent = `Going in, the deciding token is the sum of a move vector (length ${a.emb.tok.toFixed(1)}), a position vector (${a.emb.pos.toFixed(1)})` + (a.emb.board ? ` and a board vector (${a.emb.board.toFixed(1)}).` : '.');
}
function paintChoice(a, f) {
  const best = $('best'), actual = line[f], swap = best.textContent !== a.best;
  $('choiceTitle').textContent = `As ${SIDE[infos[f].turn]} it would play`;
  best.textContent = a.best; best.dataset.len = Math.max(5, Math.min(8, a.best.length));
  if (swap) gsap.fromTo(best, { clipPath: 'inset(0 100% -10% 0)' }, { clipPath: 'inset(0 -10% -10% 0)', duration: dur(.55), ease: 'power3.out', overwrite: true });
  $('cands').replaceChildren(...a.ranked.slice(0, 5).map(r => { const li = el('li', r.move === actual ? 'on' : ''); li.append(el('span', '', r.move), el('span', '', pct(r.p))); return li; }));
  const k = a.ranked.findIndex(r => r.move === actual), th = ['first', 'second', 'third', 'fourth', 'fifth'][k];
  const who = mode === 'film' || f < taken ? (infos[f].turn === 'w' ? 'Morphy' : 'His opponents') : infos[f].turn === human ? 'You' : 'It';
  $('fact').textContent = !actual ? '' : k < 0 ? `${who} played ${actual}, a move outside its vocabulary.` : `${who} played ${actual}, ${who === 'It' ? 'its' : 'the model’s'} ${th ?? (k + 1) + 'th'} choice at ${pct(a.ranked[k].p)}.`;
}
function paintFocus() {
  const f = focus(), a = f >= 0 ? analysis(f) : null;
  if (a) { paintChoice(a, f); paintTable(a, f); }
  else if (f < 0) { $('choiceTitle').textContent = 'You move first'; $('best').textContent = '?'; $('best').dataset.len = 5; $('cands').replaceChildren(); $('fact').textContent = 'Its reading appears after its first move.'; }
  paintHeads(); paintMarks(); paintArcs();
}

// ---- tokens -----------------------------------------------------------------------------------------
function gloss(m) {
  if (m.flags.includes('k')) return `${SIDE[m.color]} castles kingside`; if (m.flags.includes('q')) return `${SIDE[m.color]} castles queenside`;
  return `${SIDE[m.color]} ${NAME[m.piece]} from ${m.from} to ${m.to}` + (m.captured ? `, takes ${NAME[m.captured]}` : '') + (m.promotion ? `, promotes to ${NAME[m.promotion]}` : '') + (m.san.includes('#') ? ', checkmate' : m.san.includes('+') ? ', check' : '');
}
function buildTape() {
  $('tape').replaceChildren(...['<s>', ...line].map((t, i) => {
    const li = el('li'), b = el('button', i && i % 2 === 0 ? 'b' : '', t), id = i ? stoi?.get(t) : config?.START;
    const tell = () => { $('gloss').textContent = (i ? `${t}: ${gloss(infos[i].move)}.` : 'Start of game. The model begins here.') + (id != null ? ` Token ${id.toLocaleString('en')} of 10,433.`.replace('10,433', config.vocab_size.toLocaleString('en')) : config ? ' Not in the vocabulary.' : ''); };
    b.addEventListener('pointerenter', tell); b.addEventListener('focus', tell); b.addEventListener('click', tell); li.append(b); return li;
  }));
}
const paintTape = () => [...$('tape').children].forEach((li, i) => { li.classList.toggle('cur', i === cursor); li.firstChild.classList.toggle('later', i > cursor); });

// ---- moving through the line ------------------------------------------------------------------------
function say(text, show) { $('say').textContent = text; if (show) $('status').textContent = text; }
function describe() {
  const i = infos[cursor], last = i.move ? `${SIDE[i.move.color]} played ${i.move.san}. ` : '';
  if (failed) return;
  let s = '';
  if (i.mate) s = mode === 'play' ? (i.turn === human ? 'Checkmate. The transformer wins.' : 'Checkmate. You win.') : 'Checkmate. Morphy wins.';
  else if (i.stale) s = 'Draw by stalemate.'; else if (i.rep) s = 'Draw by repetition.'; else if (i.few) s = 'Draw: not enough material to mate.'; else if (i.over) s = 'Draw by the 50-move rule.';
  else if (mode === 'play') s = myTurn() ? (i.check ? 'You are in check. ' : '') + (atEnd() ? 'Your move. Click a piece, then a square.' : 'Move from here and the later moves are replaced.') : 'The transformer is choosing.';
  $('status').textContent = s; $('say').textContent = last + s;
}
function refresh() {
  const n = line.length; $('first').disabled = $('prev').disabled = cursor === 0; $('next').disabled = $('last').disabled = cursor === n;
  if (config && !failed) { $('playPause').textContent = playing ? 'Pause' : cursor >= n ? 'Replay' : cursor ? 'Resume' : 'Play'; $('playPause').disabled = false; }
  $('takeOver').textContent = over() ? 'Play a new game' : `Take over as ${SIDE[infos[cursor].turn]}`;
  $('undo').disabled = !line.some((_, k) => infos[k].turn === human);
  $('board').classList.toggle('mine', myTurn()); describe();
}
function go(n, { seconds } = {}) {
  n = Math.max(0, Math.min(line.length, n)); const step = Math.abs(n - cursor), fwd = n > cursor;
  gsap.killTweensOf(advance); gsap.killTweensOf(reply); waitCall?.kill(); selected = null; promo = null; $('promo').hidden = true;
  cursor = n; const d = dur(seconds ?? (step > 1 ? .8 : TEMPO[tempo].glide));
  stage.clearArcs(); arcKey = null;
  stage.setPieces(states[n], { duration: d });
  if (infos[n].mate && fwd) { const k = states[n].find(p => p.type === 'k' && p.color === infos[n].turn); gsap.delayedCall(d + .35, () => { if (cursor === n && infos[n]?.mate && !reduced.matches) stage.topple(k.id); }); }
  paintPlayhead(Math.max(d, dur(.35))); paintTape(); refresh();
  moving = true; waitCall = gsap.delayedCall(d * .82, () => { moving = false; paintFocus(); schedule(); }); pump();
}
// Decide what happens next, once this position has been read and shown.
function schedule() {
  gsap.killTweensOf(advance); gsap.killTweensOf(reply);
  if (moving) return;
  const t = TEMPO[tempo];
  if (mode === 'film') { stage.sway(playing && tempo === 'cinematic'); if (!playing || !visible || !analysis(cursor) && !over()) return; if (atEnd()) { playing = false; return refresh(); } gsap.delayedCall(t.arcs + t.hold, advance); }
  else if (!over() && atEnd() && !myTurn() && analysis(cursor)) gsap.delayedCall(dur(TEMPO.classical.arcs) + .5, reply);
}
function advance() { if (mode === 'film' && playing) go(cursor + 1); }
function reply() { if (mode !== 'play' || !atEnd() || myTurn() || over()) return; commit(pickMove(analysis(cursor).ranked, Number($('temp').value))); }
function stop() { playing = false; gsap.killTweensOf(advance); stage.sway(false); refresh(); }
function relay() { buildScore(); buildTape(); }

// ---- playing ----------------------------------------------------------------------------------------
function commit(san) { const at = cursor; setLine([...line.slice(0, at), san]); relay(); go(at + 1, { seconds: .75 }); }
function setMode(m) {
  mode = m; $('filmControls').hidden = m !== 'film'; $('playControls').hidden = m !== 'play'; $('blurb').hidden = m === 'play'; $('stage').classList.toggle('playing', m === 'play');
  $('asWhite').setAttribute('aria-pressed', String(human === 'w')); $('asBlack').setAttribute('aria-pressed', String(human === 'b')); stage.setSide(m === 'play' ? human : 'w');
}
function newGame() { stop(); taken = 0; setMode('play'); setLine([]); relay(); cursor = 0; go(0, { seconds: .8 }); }
$('takeOver').addEventListener('click', () => {
  if (over()) return newGame(); stop(); human = infos[cursor].turn; const at = taken = cursor; setMode('play'); setLine(line.slice(0, at)); relay(); go(at, { seconds: .3 }); $('board').focus({ preventScroll: true });
});
$('newGame').addEventListener('click', newGame);
for (const [id, c] of [['asWhite', 'w'], ['asBlack', 'b']]) $(id).addEventListener('click', () => { human = c; newGame(); });
$('undo').addEventListener('click', () => { let k = line.length - 1; while (k >= 0 && infos[k].turn !== human) k--; if (k < 0) return; taken = Math.min(taken, k); setLine(line.slice(0, k)); relay(); cursor = Math.min(cursor, k); go(k, { seconds: .6 }); });
$('backToFilm').addEventListener('click', () => { setMode('film'); setLine(OPERA); relay(); cursor = 0; go(0, { seconds: .9 }); });
$('hints').addEventListener('change', () => { paintColumn(line.length); paintPlayhead(.4); paintFocus(); });
function tempHint() { const t = Number($('temp').value); $('tempHint').textContent = t === 0 ? 'Always its favourite: the same game every time.' : t < .7 ? 'Mostly its favourites, with some variety.' : t < 1.05 ? 'As varied as it believes strong players are.' : 'Tries moves it finds unlikely. Expect chaos.'; }
$('temp').addEventListener('input', tempHint); tempHint();

function onSquare(sq) {
  if (!myTurn() || !config) return; if (!sq) { selected = null; return paintMarks(.2); }
  const g = new Chess(infos[cursor].fen);
  if (selected) {
    const ms = g.moves({ square: selected, verbose: true }).filter(m => m.to === sq);
    if (ms.length === 1) return commit(ms[0].san);
    if (ms.length > 1) { promo = ms; $('promo').hidden = false; $('promo').querySelector('button').focus(); return; }
  }
  const p = g.get(sq); selected = p && p.color === human && sq !== selected ? sq : null; $('promo').hidden = true; promo = null; paintMarks(.2);
}
$('promo').addEventListener('click', e => { const m = promo?.find(x => x.promotion === e.target.dataset.p); if (m) { commit(m.san); $('board').focus({ preventScroll: true }); } });

// ---- controls ---------------------------------------------------------------------------------------
$('playPause').addEventListener('click', () => { if (playing) return stop(); playing = true; if (atEnd()) go(0); else { refresh(); schedule(); } });
for (const b of document.querySelectorAll('[data-tempo]')) b.addEventListener('click', () => { tempo = b.dataset.tempo; document.querySelectorAll('[data-tempo]').forEach(x => x.setAttribute('aria-pressed', String(x === b))); schedule(); });
for (const [id, f] of [['first', () => 0], ['prev', () => cursor - 1], ['next', () => cursor + 1], ['last', () => line.length]]) $(id).addEventListener('click', () => { stop(); go(f()); });
const toggle = (id, f) => $(id).addEventListener('click', e => e.currentTarget.setAttribute('aria-pressed', String(f())));
toggle('tglAttn', () => { showAttn = !showAttn; paintMarks(); return showAttn; });
toggle('tglArcs', () => { showArcs = !showArcs; paintArcs(); return showArcs; });
toggle('tglTop', () => { topView = !topView; stage.setView(topView ? 'top' : 'angle'); return topView; });

$('board').addEventListener('keydown', e => {
  if (!myTurn()) return; const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[e.key];
  if (d) { const k = human === 'b' ? -1 : 1, s = keySq ?? (human === 'w' ? 'e2' : 'e7'), f = s.charCodeAt(0) - 97 + (keySq ? d[0] * k : 0), r = Number(s[1]) + (keySq ? d[1] * k : 0); if (f >= 0 && f < 8 && r > 0 && r < 9) keySq = 'abcdefgh'[f] + r; const p = states[cursor].find(x => x.square === keySq); say(keySq + (p ? `, ${SIDE[p.color]} ${NAME[p.type]}` : ', empty')); }
  else if ((e.key === 'Enter' || e.key === ' ') && keySq) onSquare(keySq); else if (e.key === 'Escape') selected = null; else return;
  e.preventDefault(); e.stopPropagation(); if (myTurn()) paintMarks(.2);
});
$('board').addEventListener('blur', () => { if (keySq) { keySq = null; paintMarks(.2); } });
document.addEventListener('keydown', e => {
  if (e.metaKey || e.ctrlKey || e.altKey || e.target.closest('input, .scroller')) return;
  if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') { e.preventDefault(); stop(); go(cursor + (e.key === 'ArrowRight' ? 1 : -1)); }
  else if (e.key === ' ' && mode === 'film' && config && !e.target.closest('button, a')) { e.preventDefault(); $('playPause').click(); }
});

// links in the article that put a position on the board
for (const b of document.querySelectorAll('[data-go]')) b.addEventListener('click', () => {
  stop(); if (mode !== 'film') { setMode('film'); setLine(OPERA); relay(); cursor = 0; stage.setPieces(states[0]); }
  $('stage').scrollIntoView({ behavior: reduced.matches ? 'auto' : 'smooth' }); go(Number(b.dataset.go)); $('playPause').focus({ preventScroll: true });
});

// the film waits while neither the board, the score nor the table is on screen
ScrollTrigger.create({ trigger: '#stage', endTrigger: '#inside', start: 'top bottom', end: 'bottom top', onToggle: s => { visible = s.isActive; schedule(); } });
// the contents list follows the reader
for (const link of document.querySelectorAll('.toc a')) ScrollTrigger.create({ trigger: link.hash, start: 'top 40%', end: 'bottom 40%', onToggle: s => { link.classList.toggle('here', s.isActive); if (s.isActive) link.setAttribute('aria-current', 'true'); else link.removeAttribute('aria-current'); } });
document.addEventListener('visibilitychange', () => { if (!document.hidden) schedule(); });

buildNames(); buildRows(); setLine(OPERA); relay(); stage.setPieces(states[0]); fitBoard(); paintPlayhead(0); paintTape(); refresh(); paintMarks(0); stage.intro();
$('playPause').disabled = true; $('playPause').textContent = 'Loading model';
window.chessgpt = { get state() { return { mode, cursor, playing, line, over: over(), mine: myTurn(), focus: focus(), cached: cache.size, a: analysis(focus()) }; }, stage };
