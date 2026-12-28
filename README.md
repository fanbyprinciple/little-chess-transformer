<div align="center">

# Little Chess Transformer

**A 7.7-million-parameter GPT that plays chess in your browser, with every layer on show.**

[**Live demo**](https://fanbyprinciple.github.io/little-chess-transformer/) ·
[Train your own](#train-your-own) ·
[How it works](#how-it-works) ·
[Results](#results) ·
[Dataset](https://www.kaggle.com/datasets/fanbyprinciple/tiny-lichess)

[![Live demo](https://img.shields.io/badge/demo-live-2b4bc4)](https://fanbyprinciple.github.io/little-chess-transformer/)
[![Open in Colab](https://colab.research.google.com/assets/colab-badge.svg)](https://colab.research.google.com/github/fanbyprinciple/little-chess-transformer/blob/main/Chess_GPT_v2.ipynb)
[![Kaggle dataset](https://img.shields.io/badge/Kaggle-tiny--lichess-20beff)](https://www.kaggle.com/datasets/fanbyprinciple/tiny-lichess)

<a href="https://fanbyprinciple.github.io/little-chess-transformer/"><img src="assets/demo.gif" width="900" alt="The page playing the end of Morphy's Opera Game on a 3D board. Below it, a grid shows what each of the model's six blocks would play at every move."></a>

</div>

<!-- explain-full:start -->
## What it does

This is a small language model that learned chess by reading games, the way a chatbot learns from
text. One move is one word. Nobody taught it the rules: it read about 800,000 games between strong
Lichess players and learned to guess the next move.

The web page plays a famous game on a 3D board and shows what the model is thinking at each move.
You can pause it, step through it, or take over and play against it. Nothing is sent to a server.

- **See a choice form.** Every column is a move and every row is one of the six blocks. Blue means the
  block already prefers the final choice; red means it would play something else.
- **See where it looks.** Open a block to see its eight attention heads, drawn on the board too.
- **Read the story.** The article under the board explains the model and what we found inside it.
- **No ML library.** The forward pass is [261 lines of plain JavaScript](gpt.js).

## How it works

```mermaid
flowchart LR
  subgraph Training["Training (Colab or a local GPU)"]
    lichess["Lichess Elite Database"] --> nb["Chess_GPT_v2.ipynb"]
  end
  nb -->|"model.json + model.bin"| worker
  subgraph Browser["The page (static files)"]
    app["app.js: game, score, table"] -->|"moves so far"| worker["worker.js"]
    worker --> feat["features.js: board to 66 numbers"]
    feat --> gpt["gpt.js: 6 blocks, 8 heads"]
    gpt -->|"move probabilities, attention, per-block guesses"| app
    rules["chess.js: legal moves"] --> app
    app --> stage["stage.js: 3D board (three.js + GSAP)"]
  end
```

- **Tokens.** Each move in standard notation (`e4`, `Nf3`, `O-O`, `Qxf7#`) is one token. The vocabulary
  is 10,433 tokens, and a game is `<s> e4 e5 Nf3 ...`.
- **Model.** A decoder-only transformer: 6 blocks, 8 heads, 256 dimensions, 160 moves of context.
  Before every move it is also given the board: the piece on each square, the side to move and the
  castling rights.
- **Playing.** The model gives every move a probability. The page keeps the legal ones and picks from
  those. That filter is the only chess rule in the system.

## How to run

Browsers will not load the model from a `file://` address, so serve the folder:

```bash
git clone https://github.com/fanbyprinciple/little-chess-transformer.git
cd little-chess-transformer
python3 -m http.server 8000
```

Open http://localhost:8000/. There is no build step and nothing to install.
<!-- explain-full:end -->

![The page at move 11 of the Opera Game](assets/screenshot.png)

## Results

The model on the page, trained for 40,000 steps on an RTX 3090:

| | |
| --- | --- |
| Parameters | 7,727,041 |
| Validation loss | 1.853 |
| First choice is the move actually played (held-out games, no legality filter) | 45.6% |

Things we found out along the way:

- **Showing it the board helps.** In small like-for-like models, the unfiltered first choice was legal 76% of
  the time with the board and 53% without. Other training changes were made at the same time.
- **Attention matters less than expected.** Zeroing all attention raises the loss by 0.26. Zeroing only the
  first MLP raises it by 1.44.
- **One finding did not survive.** A linear probe finds attacked squares in the model's vectors with 86.6% accuracy,
  which looked like the model computing attacks. The same probe on the raw board input gets 85.6%.
- **Reinforcement learning did not help.** Two GRPO runs and two distillation runs against Stockfish gave no
  gain.

It predicts what strong players usually do and does not calculate ahead, so expect good openings and
tactical blunders later. Methods, caveats and corrections are in [CHANGES.md](CHANGES.md).

## Train your own

1. Open [`Chess_GPT_v2.ipynb` in Google Colab](https://colab.research.google.com/github/fanbyprinciple/little-chess-transformer/blob/main/Chess_GPT_v2.ipynb)
   (or [v1](https://colab.research.google.com/github/fanbyprinciple/little-chess-transformer/blob/main/Chess_GPT.ipynb)).
2. `Runtime → Change runtime type → T4 GPU`, then `Runtime → Run all`. Allow access to Google
   Drive when asked: training progress is saved there every 500 steps, so if the session
   disconnects you reconnect, `Run all` again, and it carries on from the last save.
3. The last cell writes `model.json` and `model.bin`, copies them to `MyDrive/chess_gpt/` and
   offers them as downloads.
4. Replace the two files in `model/` with them, commit, and push to `main` and `gh-pages`
   (`git push origin main main:gh-pages`). The page is served from `gh-pages` and works out by
   itself whether the model is v1 or v2.

To change how much data is used, edit `MONTHS` in the data cell. To change the size of the model,
edit the hyperparameters at the top of the training cell.

## What is in here

| File | What it is |
| --- | --- |
| `Chess_GPT_v2.ipynb` | The notebook to train with: download, board features, train, predict, play, export. Made for Google Colab. |
| `Chess_GPT.ipynb` | v1: the lecture notebook retargeted to chess, with all the step-by-step cells. |
| `index.html`, `style.css` | The page: 3D board, the score of what every block would play at every move, and the table for the current step. `insight.html` only redirects here. |
| `app.js` | Page logic: the self-playing game, stepping, playing against the model, and every readout. |
| `stage.js` | The 3D board (three.js, animated with GSAP), and a flat fallback for browsers without WebGL. Add `?flat` to the address to see the fallback. |
| `worker.js` | Runs the model in a background thread and returns the internals of one position. |
| `gpt.js` | The model's forward pass in plain JavaScript (no ML library). Runs v1 and v2 models. |
| `features.js` | The board description a v2 model is given, computed in the browser. |
| `model/model.json` | Hyperparameters, the move vocabulary, and an index of the weights. |
| `model/model.bin` | The weights as 16-bit floats. |
| `CHANGES.md` | Every change made to the original notebook, why, and what was measured. |
| `vendor/chess.js` | [chess.js](https://github.com/jhlywa/chess.js) 1.4.0 (BSD-2-Clause), for the rules of chess. |
| `vendor/three.js` | A minified subset of [three.js](https://threejs.org) 0.188.0 (MIT), holding only what `stage.js` imports. |
| `vendor/gsap.min.js`, `CustomEase`, `ScrollTrigger` | [GSAP](https://gsap.com) 3.15.1, under its [standard no-charge license](https://gsap.com/standard-license). |
| `assets/fonts/` | Familjen Grotesk (SIL Open Font License), self-hosted. |
| `Chess_GPT_Insight.ipynb` | Attention maps, logit lens and linear probes. |
| `Chess_GPT_RL.ipynb` | The reinforcement learning and distillation experiments. |
| `kaggle_dataset/`, `scripts/` | The [tiny-lichess](https://www.kaggle.com/datasets/fanbyprinciple/tiny-lichess) dataset and the scripts that refresh it every quarter. |

## Credits

- [Andrej Karpathy](https://www.youtube.com/watch?v=kCc8FmEb1nY), whose *Let's build GPT* lecture and notebook this
  started from.
- The [Lichess Elite Database](https://database.nikonoel.fr/), built from the
  [Lichess open database](https://database.lichess.org/) (CC0).
- [chess.js](https://github.com/jhlywa/chess.js), [three.js](https://threejs.org) and [GSAP](https://gsap.com).
