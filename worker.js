// Runs the model off the main thread, so the board keeps moving while a position is analysed.
// In:  { type: 'analyse', key, moves }     moves: the SAN moves played so far
// Out: { type: 'progress', f } | { type: 'ready', config, moves } | { type: 'analysis', key, a } | { type: 'error', message }
import { Chess } from './vendor/chess.js';
import { loadModel, nextLogitsFull } from './gpt.js';
import { gameFeatures } from './features.js';

let model = null;

// softmax over the legal moves the model has a token for, best first
function rank(logits, legal) {
  const known = legal.filter(mv => model.stoi.has(mv));
  if (!known.length) return legal.map(move => ({ move, p: 1 / legal.length }));
  const v = known.map(mv => logits[model.stoi.get(mv)]), max = Math.max(...v);
  const e = v.map(x => Math.exp(x - max)), sum = e.reduce((a, b) => a + b, 0);
  return known.map((move, i) => ({ move, p: e[i] / sum })).sort((a, b) => b.p - a.p);
}

function analyse(moves) {
  const game = new Chess();
  for (const mv of moves) game.move(mv);
  const legal = game.moves();
  if (!legal.length) return null;
  const ids = [model.START, ...moves.map(mv => model.stoi.get(mv) ?? model.UNK)];
  const full = nextLogitsFull(model, ids, model.version === 2 ? gameFeatures(game) : null);
  const ranked = rank(full.logits, legal), best = ranked[0].move;
  const coords = {};
  for (const m of game.moves({ verbose: true })) coords[m.san] = [m.from, m.to];
  return {
    ranked, coords, best, bestP: ranked[0].p,
    lens: full.lens.map(lg => {
      const r = rank(lg, legal);
      return { top: r[0].move, p: r[0].p, pBest: r.find(x => x.move === best).p };
    }),
    heads: full.attnHeads, mean: full.attnLast, blocks: full.blocks, emb: full.emb,
    T: full.T, offset: ids.length - full.T, // offset > 0 once a game outgrows the context window
  };
}

self.onmessage = ({ data }) => {
  try { self.postMessage({ type: 'analysis', key: data.key, a: analyse(data.moves) }); }
  catch (err) { self.postMessage({ type: 'error', message: String(err.message || err) }); }
};

try {
  model = await loadModel('./model', f => self.postMessage({ type: 'progress', f }));
  const { n_layer, n_head, n_embd, vocab_size, block_size, version } = model;
  self.postMessage({ type: 'ready', config: { n_layer, n_head, n_embd, vocab_size, block_size, version, START: model.START }, moves: model.moves });
} catch (err) {
  self.postMessage({ type: 'error', message: String(err.message || err) });
}
