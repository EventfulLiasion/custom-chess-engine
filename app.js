const PIECES = {
  wK: "♔", wQ: "♕", wR: "♖", wB: "♗", wN: "♘", wP: "♙",
  bK: "♚", bQ: "♛", bR: "♜", bB: "♝", bN: "♞", bP: "♟"
};
const VALUE = { p: 100, n: 320, b: 330, r: 500, q: 900, k: 0 };
const MATE = 100000;
const FILES = "abcdefgh";
const START = "rnbqkbnrpppppppp................................PPPPPPPPRNBQKBNR";
const PIECE_ORDER = "PNBRQKpnbrqk";
const TT_EXACT = 0, TT_LOWER = 1, TT_UPPER = 2;
const MAX_TT_SIZE = 60000;
const OPENING_BOOK = {
  "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq -": ["e2e4", "d2d4", "g1f3", "c2c4"],
  "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq e3": ["e7e5", "c7c5", "e7e6", "c7c6"],
  "rnbqkbnr/pppppppp/8/8/3P4/8/PPP1PPPP/RNBQKBNR b KQkq d3": ["g8f6", "d7d5", "e7e6"],
  "rnbqkbnr/pppppppp/8/8/2P5/8/PP1PPPPP/RNBQKBNR b KQkq c3": ["e7e5", "g8f6", "c7c5"],
  "rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq e6": ["g1f3", "f1c4", "b1c3"],
  "rnbqkb1r/pppppppp/5n2/8/3P4/8/PPP1PPPP/RNBQKBNR w KQkq -": ["c2c4", "g1f3", "b1c3"],
  "rnbqkbnr/pp1ppppp/8/2p5/4P3/8/PPPP1PPP/RNBQKBNR w KQkq c6": ["g1f3", "b1c3", "c2c3"],
  "rnbqkbnr/pppp1ppp/4p3/8/4P3/8/PPPP1PPP/RNBQKBNR w KQkq -": ["d2d4", "g1f3", "b1c3"]
};
const ZOBRIST = initZobrist();
const TRANSPOSITION_TABLE = new Map();

const boardEl = document.getElementById("board");
const setupEl = document.getElementById("setup");
const gameEl = document.getElementById("game");
const statusEl = document.getElementById("status");
const evalEl = document.getElementById("evalText");
const coachEl = document.getElementById("coachText");
const engineEl = document.getElementById("engineText");
const accuracyEl = document.getElementById("accuracyText");
const accuracyGraphEl = document.getElementById("accuracyGraph");
const movesEl = document.getElementById("moves");
const whiteClockEl = document.getElementById("whiteClock");
const blackClockEl = document.getElementById("blackClock");
const modalEl = document.getElementById("resultModal");
const resultTitleEl = document.getElementById("resultTitle");
const resultBodyEl = document.getElementById("resultBody");

let state, selected = null, legalForSelected = [], history = [], gameOver = false;
let human = "w", flipped = false, strength = 3, clockLimit = 15 * 60;
let clocks = { w: clockLimit, b: clockLimit }, timer = null, thinking = false, lastMove = null;
let lastSearchStats = null;

function updatePieceScale() {
  const width = boardEl.getBoundingClientRect?.().width || 520;
  const size = Math.max(24, Math.min(64, Math.floor(width / 11.8)));
  boardEl.style?.setProperty?.("--piece-size", size + "px");
}

function freshState() {
  return {
    board: [...START].map(c => c === "." ? null : c),
    turn: "w", castling: { wK: true, wQ: true, bK: true, bQ: true },
    ep: null, half: 0, full: 1
  };
}

function colorOf(p) { return !p ? null : (p === p.toUpperCase() ? "w" : "b"); }
function typeOf(p) { return p.toLowerCase(); }
function opp(c) { return c === "w" ? "b" : "w"; }
function row(i) { return Math.floor(i / 8); }
function col(i) { return i % 8; }
function inside(r, c) { return r >= 0 && r < 8 && c >= 0 && c < 8; }
function idx(r, c) { return r * 8 + c; }
function algebra(i) { return FILES[col(i)] + (8 - row(i)); }
function pieceGlyph(p) { return PIECES[colorOf(p) + typeOf(p).toUpperCase()]; }
function clone(s) {
  return {
    board: s.board.slice(),
    turn: s.turn,
    castling: { ...s.castling },
    ep: s.ep,
    half: s.half,
    full: s.full
  };
}

function nowMs() {
  return typeof performance !== "undefined" && performance.now ? performance.now() : Date.now();
}

function rand32(seed) {
  seed ^= seed << 13;
  seed ^= seed >>> 17;
  seed ^= seed << 5;
  return seed >>> 0;
}

function initZobrist() {
  let seed = 0x9e3779b9;
  const piece = Array.from({ length: 64 }, () => Array(12).fill(0));
  for (let sq = 0; sq < 64; sq++) {
    for (let p = 0; p < 12; p++) {
      seed = rand32(seed);
      piece[sq][p] = seed;
    }
  }
  const castling = Array(4).fill(0).map(() => (seed = rand32(seed)));
  const epFile = Array(8).fill(0).map(() => (seed = rand32(seed)));
  const side = rand32(seed);
  return { piece, castling, epFile, side };
}

function pieceIndex(p) {
  return PIECE_ORDER.indexOf(p);
}

function hashState(s) {
  let h = 0;
  for (let sq = 0; sq < 64; sq++) {
    const p = s.board[sq];
    if (p) h = (h ^ ZOBRIST.piece[sq][pieceIndex(p)]) >>> 0;
  }
  if (s.turn === "b") h = (h ^ ZOBRIST.side) >>> 0;
  if (s.castling.wK) h = (h ^ ZOBRIST.castling[0]) >>> 0;
  if (s.castling.wQ) h = (h ^ ZOBRIST.castling[1]) >>> 0;
  if (s.castling.bK) h = (h ^ ZOBRIST.castling[2]) >>> 0;
  if (s.castling.bQ) h = (h ^ ZOBRIST.castling[3]) >>> 0;
  if (s.ep !== null) h = (h ^ ZOBRIST.epFile[col(s.ep)]) >>> 0;
  return h >>> 0;
}

function castlingText(s) {
  const text = `${s.castling.wK ? "K" : ""}${s.castling.wQ ? "Q" : ""}${s.castling.bK ? "k" : ""}${s.castling.bQ ? "q" : ""}`;
  return text || "-";
}

function fenKey(s) {
  const ranks = [];
  for (let r = 0; r < 8; r++) {
    let line = "", empty = 0;
    for (let c = 0; c < 8; c++) {
      const p = s.board[idx(r, c)];
      if (!p) empty++;
      else {
        if (empty) line += empty;
        empty = 0;
        line += p;
      }
    }
    if (empty) line += empty;
    ranks.push(line);
  }
  return `${ranks.join("/")} ${s.turn} ${castlingText(s)} ${s.ep === null ? "-" : algebra(s.ep)}`;
}

function fullFen(s) {
  return `${fenKey(s)} ${s.half} ${s.full}`;
}

function stateFromFen(fen) {
  const [placement, turn = "w", castling = "-", ep = "-", half = "0", full = "1"] = fen.trim().split(/\s+/);
  const board = [];
  for (const rank of placement.split("/")) {
    for (const ch of rank) {
      if (/\d/.test(ch)) for (let i = 0; i < Number(ch); i++) board.push(null);
      else board.push(ch);
    }
  }
  if (board.length !== 64) throw new Error("Invalid FEN board");
  return {
    board,
    turn,
    castling: {
      wK: castling.includes("K"), wQ: castling.includes("Q"),
      bK: castling.includes("k"), bQ: castling.includes("q")
    },
    ep: ep === "-" ? null : squareFromAlgebra(ep),
    half: Number(half) || 0,
    full: Number(full) || 1
  };
}

function squareFromAlgebra(text) {
  const file = FILES.indexOf(text[0]);
  const rank = 8 - Number(text[1]);
  return file < 0 || rank < 0 || rank > 7 ? null : idx(rank, file);
}

function moveKey(m) {
  return m ? `${m.from}-${m.to}-${m.promo || ""}` : "";
}

function isAttacked(s, sq, by) {
  const r = row(sq), c = col(sq);
  const pawnDir = by === "w" ? -1 : 1;
  for (const dc of [-1, 1]) {
    const pr = r - pawnDir, pc = c + dc;
    if (inside(pr, pc)) {
      const p = s.board[idx(pr, pc)];
      if (p && colorOf(p) === by && typeOf(p) === "p") return true;
    }
  }
  for (const [dr, dc] of [[-2,-1],[-2,1],[-1,-2],[-1,2],[1,-2],[1,2],[2,-1],[2,1]]) {
    const nr = r + dr, nc = c + dc;
    if (inside(nr, nc)) {
      const p = s.board[idx(nr, nc)];
      if (p && colorOf(p) === by && typeOf(p) === "n") return true;
    }
  }
  for (const [dr, dc, kinds] of [[-1,-1,"bq"],[-1,1,"bq"],[1,-1,"bq"],[1,1,"bq"],[-1,0,"rq"],[1,0,"rq"],[0,-1,"rq"],[0,1,"rq"]]) {
    let nr = r + dr, nc = c + dc;
    while (inside(nr, nc)) {
      const p = s.board[idx(nr, nc)];
      if (p) {
        if (colorOf(p) === by && kinds.includes(typeOf(p))) return true;
        break;
      }
      nr += dr; nc += dc;
    }
  }
  for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) {
    if (!dr && !dc) continue;
    const nr = r + dr, nc = c + dc;
    if (inside(nr, nc)) {
      const p = s.board[idx(nr, nc)];
      if (p && colorOf(p) === by && typeOf(p) === "k") return true;
    }
  }
  return false;
}

function kingSquare(s, color) {
  const target = color === "w" ? "K" : "k";
  return s.board.findIndex(p => p === target);
}

function inCheck(s, color) {
  return isAttacked(s, kingSquare(s, color), opp(color));
}

function pushMove(moves, s, from, to, promo = null, extra = {}) {
  moves.push({ from, to, piece: s.board[from], captured: s.board[to], promo, ...extra });
}

function pseudoMoves(s) {
  const moves = [];
  for (let from = 0; from < 64; from++) {
    const p = s.board[from];
    if (!p || colorOf(p) !== s.turn) continue;
    const r = row(from), c = col(from), color = s.turn, kind = typeOf(p);
    if (kind === "p") {
      const dir = color === "w" ? -1 : 1;
      const startRank = color === "w" ? 6 : 1;
      const promoRank = color === "w" ? 0 : 7;
      const oneR = r + dir;
      if (inside(oneR, c) && !s.board[idx(oneR, c)]) {
        const to = idx(oneR, c);
        if (oneR === promoRank) ["q","r","b","n"].forEach(pr => pushMove(moves, s, from, to, pr));
        else pushMove(moves, s, from, to);
        const twoR = r + dir * 2;
        if (r === startRank && !s.board[idx(twoR, c)]) pushMove(moves, s, from, idx(twoR, c), null, { double: true });
      }
      for (const dc of [-1, 1]) {
        const nr = r + dir, nc = c + dc;
        if (!inside(nr, nc)) continue;
        const to = idx(nr, nc), target = s.board[to];
        if (target && colorOf(target) !== color) {
          if (nr === promoRank) ["q","r","b","n"].forEach(pr => pushMove(moves, s, from, to, pr));
          else pushMove(moves, s, from, to);
        }
        if (s.ep === to) pushMove(moves, s, from, to, null, { ep: true, captured: color === "w" ? "p" : "P" });
      }
    }
    if (kind === "n") {
      for (const [dr, dc] of [[-2,-1],[-2,1],[-1,-2],[-1,2],[1,-2],[1,2],[2,-1],[2,1]]) {
        const nr = r + dr, nc = c + dc;
        if (!inside(nr, nc)) continue;
        const to = idx(nr, nc), target = s.board[to];
        if (!target || colorOf(target) !== color) pushMove(moves, s, from, to);
      }
    }
    if (kind === "b" || kind === "r" || kind === "q") {
      const dirs = [];
      if (kind !== "b") dirs.push([-1,0],[1,0],[0,-1],[0,1]);
      if (kind !== "r") dirs.push([-1,-1],[-1,1],[1,-1],[1,1]);
      for (const [dr, dc] of dirs) {
        let nr = r + dr, nc = c + dc;
        while (inside(nr, nc)) {
          const to = idx(nr, nc), target = s.board[to];
          if (!target) pushMove(moves, s, from, to);
          else {
            if (colorOf(target) !== color) pushMove(moves, s, from, to);
            break;
          }
          nr += dr; nc += dc;
        }
      }
    }
    if (kind === "k") {
      for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) {
        if (!dr && !dc) continue;
        const nr = r + dr, nc = c + dc;
        if (!inside(nr, nc)) continue;
        const to = idx(nr, nc), target = s.board[to];
        if (!target || colorOf(target) !== color) pushMove(moves, s, from, to);
      }
      if (!inCheck(s, color)) {
        const rank = color === "w" ? 7 : 0;
        if (s.castling[color + "K"] && !s.board[idx(rank,5)] && !s.board[idx(rank,6)] &&
            !isAttacked(s, idx(rank,5), opp(color)) && !isAttacked(s, idx(rank,6), opp(color))) {
          pushMove(moves, s, from, idx(rank,6), null, { castle: "K" });
        }
        if (s.castling[color + "Q"] && !s.board[idx(rank,3)] && !s.board[idx(rank,2)] && !s.board[idx(rank,1)] &&
            !isAttacked(s, idx(rank,3), opp(color)) && !isAttacked(s, idx(rank,2), opp(color))) {
          pushMove(moves, s, from, idx(rank,2), null, { castle: "Q" });
        }
      }
    }
  }
  return moves;
}

function makeMove(s, m) {
  const ns = clone(s), color = s.turn, enemy = opp(color);
  const piece = ns.board[m.from], kind = typeOf(piece);
  ns.board[m.from] = null;
  if (m.ep) ns.board[idx(row(m.from), col(m.to))] = null;
  ns.board[m.to] = m.promo ? (color === "w" ? m.promo.toUpperCase() : m.promo) : piece;
  if (m.castle) {
    const rank = color === "w" ? 7 : 0;
    if (m.castle === "K") {
      ns.board[idx(rank,5)] = ns.board[idx(rank,7)];
      ns.board[idx(rank,7)] = null;
    } else {
      ns.board[idx(rank,3)] = ns.board[idx(rank,0)];
      ns.board[idx(rank,0)] = null;
    }
  }
  if (kind === "k") {
    ns.castling[color + "K"] = false;
    ns.castling[color + "Q"] = false;
  }
  if (kind === "r") {
    if (m.from === idx(color === "w" ? 7 : 0, 0)) ns.castling[color + "Q"] = false;
    if (m.from === idx(color === "w" ? 7 : 0, 7)) ns.castling[color + "K"] = false;
  }
  if (m.to === idx(enemy === "w" ? 7 : 0, 0)) ns.castling[enemy + "Q"] = false;
  if (m.to === idx(enemy === "w" ? 7 : 0, 7)) ns.castling[enemy + "K"] = false;
  ns.ep = m.double ? idx((row(m.from) + row(m.to)) / 2, col(m.from)) : null;
  ns.half = kind === "p" || m.captured ? 0 : ns.half + 1;
  if (color === "b") ns.full++;
  ns.turn = enemy;
  return ns;
}

function legalMoves(s) {
  return pseudoMoves(s).filter(m => !inCheck(makeMove(s, m), s.turn));
}

function pst(kind, sq, color, endgame = false) {
  const r = color === "w" ? 7 - row(sq) : row(sq);
  const c = Math.abs(3.5 - col(sq));
  if (kind === "p") return r * 9 - c * 3;
  if (kind === "n") return 26 - (Math.abs(3.5 - row(sq)) + c) * 8;
  if (kind === "b") return 18 - c * 4 + r * 2;
  if (kind === "r") return r * 3 - c;
  if (kind === "q") return 8 - c * 2;
  if (kind === "k") return endgame ? 26 - (Math.abs(3.5 - row(sq)) + c) * 7 : (r < 5 ? -Math.abs(3.5 - col(sq)) * 6 : -r * 8);
  return 0;
}

function nonPawnMaterial(s) {
  let total = 0, queens = 0;
  for (let i = 0; i < 64; i++) {
    const p = s.board[i];
    if (!p) continue;
    const kind = typeOf(p);
    if (kind !== "p" && kind !== "k") total += VALUE[kind];
    if (kind === "q") queens++;
  }
  return { total, queens };
}

function isEndgame(s) {
  const material = nonPawnMaterial(s);
  return material.total <= 2200 || (material.queens === 0 && material.total <= 3600);
}

function pawnStructureScore(s, pawnFiles, color) {
  const enemy = opp(color);
  let score = 0;
  for (let sq = 0; sq < 64; sq++) {
    const p = s.board[sq];
    if (!p || colorOf(p) !== color || typeOf(p) !== "p") continue;
    const f = col(sq);
    const advance = color === "w" ? 6 - row(sq) : row(sq) - 1;
    if (pawnFiles[color][f] > 1) score -= 10;
    if ((f === 0 || pawnFiles[color][f - 1] === 0) && (f === 7 || pawnFiles[color][f + 1] === 0)) score -= 12;
    let passed = true;
    for (let ef = Math.max(0, f - 1); ef <= Math.min(7, f + 1); ef++) {
      for (let r = 0; r < 8; r++) {
        const enemyPawn = s.board[idx(r, ef)];
        if (!enemyPawn || colorOf(enemyPawn) !== enemy || typeOf(enemyPawn) !== "p") continue;
        if ((color === "w" && r < row(sq)) || (color === "b" && r > row(sq))) passed = false;
      }
    }
    if (passed) score += 18 + Math.max(0, advance) * 8;
  }
  return score;
}

function mobilityScore(s, color) {
  let total = 0;
  for (let sq = 0; sq < 64; sq++) {
    const p = s.board[sq];
    if (!p || colorOf(p) !== color) continue;
    const kind = typeOf(p), r = row(sq), c = col(sq);
    if (kind === "n") {
      for (const [dr, dc] of [[-2,-1],[-2,1],[-1,-2],[-1,2],[1,-2],[1,2],[2,-1],[2,1]]) {
        const nr = r + dr, nc = c + dc;
        if (inside(nr, nc) && colorOf(s.board[idx(nr, nc)]) !== color) total++;
      }
    }
    if (kind === "b" || kind === "r" || kind === "q") {
      const dirs = [];
      if (kind !== "b") dirs.push([-1,0],[1,0],[0,-1],[0,1]);
      if (kind !== "r") dirs.push([-1,-1],[-1,1],[1,-1],[1,1]);
      for (const [dr, dc] of dirs) {
        let nr = r + dr, nc = c + dc;
        while (inside(nr, nc)) {
          const target = s.board[idx(nr, nc)];
          if (!target) total++;
          else {
            if (colorOf(target) !== color) total++;
            break;
          }
          nr += dr; nc += dc;
        }
      }
    }
  }
  return total;
}

function centerControlScore(s, color) {
  const center = [idx(3, 3), idx(3, 4), idx(4, 3), idx(4, 4)];
  const extended = [
    idx(2, 2), idx(2, 3), idx(2, 4), idx(2, 5),
    idx(3, 2), idx(3, 5), idx(4, 2), idx(4, 5),
    idx(5, 2), idx(5, 3), idx(5, 4), idx(5, 5)
  ];
  let score = 0;
  for (const sq of center) {
    if (isAttacked(s, sq, color)) score += 7;
    const p = s.board[sq];
    if (p && colorOf(p) === color) score += 10;
  }
  for (const sq of extended) {
    if (isAttacked(s, sq, color)) score += 2;
  }
  return score;
}

function rookFileScore(s, color, pawnFiles) {
  let score = 0;
  for (let sq = 0; sq < 64; sq++) {
    const p = s.board[sq];
    if (!p || colorOf(p) !== color || typeOf(p) !== "r") continue;
    const file = col(sq);
    if (pawnFiles[color][file] === 0) score += pawnFiles[opp(color)][file] === 0 ? 16 : 10;
  }
  return score;
}

function kingSafetyScore(s, color, endgame) {
  const ksq = kingSquare(s, color);
  if (ksq < 0) return 0;
  const r = row(ksq), f = col(ksq);
  if (endgame) return 22 - (Math.abs(3.5 - r) + Math.abs(3.5 - f)) * 5;
  let score = (f <= 1 || f >= 6) ? 18 : -16;
  const shieldRank = color === "w" ? r - 1 : r + 1;
  if (inside(shieldRank, f)) {
    for (let sf = Math.max(0, f - 1); sf <= Math.min(7, f + 1); sf++) {
      const p = s.board[idx(shieldRank, sf)];
      if (p && colorOf(p) === color && typeOf(p) === "p") score += 8;
    }
  }
  return score;
}

function evaluate(s) {
  let score = 0;
  const endgame = isEndgame(s);
  const pawnFiles = { w: Array(8).fill(0), b: Array(8).fill(0) };
  const bishops = { w: 0, b: 0 };
  for (let i = 0; i < 64; i++) {
    const p = s.board[i];
    if (!p) continue;
    const color = colorOf(p), kind = typeOf(p);
    if (kind === "p") pawnFiles[color][col(i)]++;
    if (kind === "b") bishops[color]++;
    const val = VALUE[kind] + pst(kind, i, color, endgame);
    score += color === "w" ? val : -val;
  }
  score += bishops.w >= 2 ? 28 : 0;
  score -= bishops.b >= 2 ? 28 : 0;
  score += pawnStructureScore(s, pawnFiles, "w") - pawnStructureScore(s, pawnFiles, "b");
  score += (mobilityScore(s, "w") - mobilityScore(s, "b")) * 2;
  score += centerControlScore(s, "w") - centerControlScore(s, "b");
  score += rookFileScore(s, "w", pawnFiles) - rookFileScore(s, "b", pawnFiles);
  score += kingSafetyScore(s, "w", endgame) - kingSafetyScore(s, "b", endgame);
  return score;
}

function isQuietMove(m) {
  return !m.captured && !m.promo && !m.ep;
}

function givesCheck(s, m) {
  const next = makeMove(s, m);
  return inCheck(next, next.turn);
}

function captureScore(s, m) {
  if (!m.captured && !m.ep) return 0;
  const victim = VALUE[typeOf(m.captured || (s.turn === "w" ? "p" : "P"))];
  const attacker = VALUE[typeOf(m.piece)];
  const recaptureRisk = isAttacked(makeMove(s, m), m.to, opp(s.turn)) ? Math.floor(attacker / 3) : 0;
  return victim * 12 - attacker * 2 - recaptureRisk;
}

function createSearchContext(maxDepth, timeMs = 0) {
  if (TRANSPOSITION_TABLE.size > MAX_TT_SIZE) TRANSPOSITION_TABLE.clear();
  return {
    tt: TRANSPOSITION_TABLE,
    killers: Array.from({ length: maxDepth + 16 }, () => ["", ""]),
    history: Object.create(null),
    deadline: timeMs ? nowMs() + timeMs : Infinity,
    stopped: false,
    stats: { depth: 0, nodes: 0, qnodes: 0, ttHits: 0, cutoffs: 0, tableSize: TRANSPOSITION_TABLE.size, elapsedMs: 0 }
  };
}

function outOfTime(ctx) {
  if (ctx.stopped) return true;
  if (ctx.stats.nodes % 256 === 0 && nowMs() > ctx.deadline) {
    ctx.stopped = true;
    return true;
  }
  return false;
}

function recordKiller(ctx, ply, key) {
  if (!ctx.killers[ply]) ctx.killers[ply] = ["", ""];
  if (ctx.killers[ply][0] !== key) {
    ctx.killers[ply][1] = ctx.killers[ply][0];
    ctx.killers[ply][0] = key;
  }
}

function recordHistory(ctx, m, depth) {
  const key = `${m.piece}${m.from}-${m.to}`;
  ctx.history[key] = (ctx.history[key] || 0) + depth * depth;
}

function moveScore(m, s = null, ctx = null, ply = 0, hashKey = "") {
  const key = moveKey(m);
  let score = 0;
  if (hashKey && key === hashKey) score += 1000000;
  if (m.captured || m.ep) score += 100000 + (s ? captureScore(s, m) : VALUE[typeOf(m.captured)] * 10 - VALUE[typeOf(m.piece)]);
  if (m.promo) score += 85000 + VALUE[m.promo];
  if (m.castle) score += 2500;
  if (s && ply <= 1 && isQuietMove(m) && givesCheck(s, m)) score += 1800;
  if (ctx && isQuietMove(m)) {
    const killers = ctx.killers[ply] || [];
    if (killers[0] === key) score += 70000;
    else if (killers[1] === key) score += 60000;
    score += ctx.history[`${m.piece}${m.from}-${m.to}`] || 0;
  }
  return score;
}

function orderedMoves(s, ctx = null, ply = 0, hashKey = "", candidates = null) {
  const moves = candidates ? candidates.slice() : legalMoves(s);
  return moves.sort((a, b) => moveScore(b, s, ctx, ply, hashKey) - moveScore(a, s, ctx, ply, hashKey));
}

function terminalScore(s, ply) {
  if (inCheck(s, s.turn)) return -MATE + ply;
  return 0;
}

function quiescence(s, alpha, beta, ply, ctx) {
  ctx.stats.qnodes++;
  if (outOfTime(ctx)) return (s.turn === "w" ? 1 : -1) * evaluate(s);
  if (ply > 6) return (s.turn === "w" ? 1 : -1) * evaluate(s);
  const checked = inCheck(s, s.turn);
  if (!checked) {
    const standPat = (s.turn === "w" ? 1 : -1) * evaluate(s);
    if (standPat >= beta) return beta;
    if (standPat > alpha) alpha = standPat;
  }
  const candidates = legalMoves(s).filter(m => checked || m.captured || m.promo || m.ep);
  if (candidates.length === 0) return checked ? terminalScore(s, ply) : alpha;
  const moves = orderedMoves(s, ctx, ply, "", candidates);
  for (const m of moves) {
    const score = -quiescence(makeMove(s, m), -beta, -alpha, ply + 1, ctx);
    if (score >= beta) return beta;
    if (score > alpha) alpha = score;
  }
  return alpha;
}

function negamaxSearch(s, depth, alpha, beta, ply, ctx) {
  ctx.stats.nodes++;
  if (outOfTime(ctx)) return (s.turn === "w" ? 1 : -1) * evaluate(s);
  if (depth <= 0) return quiescence(s, alpha, beta, ply, ctx);
  const alphaStart = alpha;
  const hash = hashState(s);
  const entry = ctx.tt.get(hash);
  if (entry && entry.depth >= depth) {
    ctx.stats.ttHits++;
    if (entry.flag === TT_EXACT) return entry.value;
    if (entry.flag === TT_LOWER) alpha = Math.max(alpha, entry.value);
    if (entry.flag === TT_UPPER) beta = Math.min(beta, entry.value);
    if (alpha >= beta) return entry.value;
  }
  const moves = orderedMoves(s, ctx, ply, entry?.bestKey || "");
  if (moves.length === 0) return terminalScore(s, ply);
  let best = -Infinity, bestKey = "";
  for (const m of moves) {
    const score = -negamaxSearch(makeMove(s, m), depth - 1, -beta, -alpha, ply + 1, ctx);
    if (score > best) {
      best = score;
      bestKey = moveKey(m);
    }
    if (score > alpha) alpha = score;
    if (alpha >= beta) {
      ctx.stats.cutoffs++;
      if (isQuietMove(m)) {
        recordKiller(ctx, ply, moveKey(m));
        recordHistory(ctx, m, depth);
      }
      break;
    }
  }
  let flag = TT_EXACT;
  if (best <= alphaStart) flag = TT_UPPER;
  else if (best >= beta) flag = TT_LOWER;
  ctx.tt.set(hash, { depth, value: best, flag, bestKey });
  return best;
}

function negamax(s, depth, alpha, beta, ply) {
  const ctx = createSearchContext(Math.max(1, depth));
  return negamaxSearch(s, depth, alpha, beta, ply || 0, ctx);
}

function moveFromLan(s, lan) {
  const from = squareFromAlgebra(lan.slice(0, 2));
  const to = squareFromAlgebra(lan.slice(2, 4));
  const promo = lan[4] || null;
  return legalMoves(s).find(m => m.from === from && m.to === to && (!promo || m.promo === promo)) || null;
}

function bookMove(s) {
  const lines = OPENING_BOOK[fenKey(s)];
  if (!lines) return null;
  const legal = lines.map(lan => moveFromLan(s, lan)).filter(Boolean);
  if (!legal.length) return null;
  return legal[hashState(s) % legal.length];
}

function bestMove(s, depth, options = {}) {
  const start = nowMs();
  const maxDepth = Math.max(1, depth);
  const ctx = createSearchContext(maxDepth, options.timeMs || 0);
  const book = options.useBook !== false ? bookMove(s) : null;
  if (book) {
    const score = -negamaxSearch(makeMove(s, book), Math.min(2, maxDepth) - 1, -Infinity, Infinity, 1, ctx);
    ctx.stats.elapsedMs = Math.round(nowMs() - start);
    ctx.stats.depth = 0;
    ctx.stats.tableSize = ctx.tt.size;
    lastSearchStats = { ...ctx.stats, book: true };
    return { move: book, score, moves: legalMoves(s), stats: lastSearchStats, book: true };
  }
  let rootMoves = orderedMoves(s, ctx, 0);
  let best = rootMoves[0] || null, bestScore = -Infinity;
  for (let currentDepth = 1; currentDepth <= maxDepth; currentDepth++) {
    if (ctx.stopped) break;
    ctx.stats.depth = currentDepth;
    let depthBest = null, depthBestScore = -Infinity;
    rootMoves = orderedMoves(s, ctx, 0, best ? moveKey(best) : "", rootMoves);
    for (const m of rootMoves) {
      const score = -negamaxSearch(makeMove(s, m), currentDepth - 1, -Infinity, Infinity, 1, ctx);
      if (ctx.stopped) break;
      m.score = score;
      if (score > depthBestScore) {
        depthBestScore = score;
        depthBest = m;
      }
    }
    if (depthBest && !ctx.stopped) {
      best = depthBest;
      bestScore = depthBestScore;
      rootMoves.sort((a, b) => (b.score ?? -Infinity) - (a.score ?? -Infinity));
    }
  }
  ctx.stats.elapsedMs = Math.round(nowMs() - start);
  ctx.stats.tableSize = ctx.tt.size;
  lastSearchStats = { ...ctx.stats, book: false };
  return { move: best, score: bestScore, moves: rootMoves, stats: lastSearchStats, book: false };
}

function notation(s, m) {
  const piece = typeOf(m.piece);
  if (m.castle) return m.castle === "K" ? "O-O" : "O-O-O";
  const name = piece === "p" ? "" : piece.toUpperCase();
  const capture = m.captured ? "x" : "";
  const from = piece === "p" && capture ? FILES[col(m.from)] : "";
  const promo = m.promo ? "=" + m.promo.toUpperCase() : "";
  const next = makeMove(s, m);
  const suffix = inCheck(next, next.turn) ? (legalMoves(next).length ? "+" : "#") : "";
  return name + from + capture + algebra(m.to) + promo + suffix;
}

function sameMove(a, b) {
  return a && b && a.from === b.from && a.to === b.to && a.promo === b.promo;
}

function renderBoard() {
  boardEl.innerHTML = "";
  updatePieceScale();
  const targets = new Set(legalForSelected.map(m => m.to));
  const captureTargets = new Set(legalForSelected.filter(m => m.captured).map(m => m.to));
  const order = [];
  for (let i = 0; i < 64; i++) order.push(flipped ? 63 - i : i);
  for (const sq of order) {
    const b = document.createElement("button");
    b.className = "square " + ((row(sq) + col(sq)) % 2 ? "dark" : "light");
    if (selected === sq) b.classList.add("selected");
    if (lastMove && (lastMove.from === sq || lastMove.to === sq)) b.classList.add("last");
    if (targets.has(sq)) b.classList.add("target");
    if (captureTargets.has(sq)) b.classList.add("capture");
    b.dataset.sq = sq;
    if (state.board[sq]) {
      const piece = document.createElement("span");
      piece.className = "piece " + (colorOf(state.board[sq]) === "w" ? "white" : "black");
      piece.textContent = pieceGlyph(state.board[sq]);
      b.appendChild(piece);
    }
    if ((flipped ? row(sq) === 0 : row(sq) === 7) && (flipped ? col(sq) === 7 : col(sq) === 0)) {
      const coord = document.createElement("span");
      coord.className = "coord";
      coord.textContent = algebra(sq);
      b.appendChild(coord);
    }
    b.addEventListener("click", onSquare);
    boardEl.appendChild(b);
  }
}

function formatTime(sec) {
  if (clockLimit === 0) return "∞";
  sec = Math.max(0, Math.ceil(sec));
  return String(Math.floor(sec / 60)).padStart(2, "0") + ":" + String(sec % 60).padStart(2, "0");
}

function renderClocks() {
  whiteClockEl.textContent = formatTime(clocks.w);
  blackClockEl.textContent = formatTime(clocks.b);
}

function formatEngineStats(stats = lastSearchStats) {
  if (!stats) return "Book ready";
  if (stats.book) return `Book | ${stats.nodes + stats.qnodes} nodes | TT ${stats.ttHits}`;
  const nps = stats.elapsedMs ? Math.round(((stats.nodes + stats.qnodes) * 1000) / stats.elapsedMs) : 0;
  return `D${stats.depth} | ${stats.nodes + stats.qnodes} nodes | ${nps}/s | TT ${stats.ttHits}`;
}

function accuracyFromLoss(loss) {
  return Math.max(0, Math.min(100, 100 - Math.pow(Math.max(0, loss), 0.72) / 2.15));
}

function renderAnalysis() {
  const humanMoves = history.filter(h => h.color === human && h.feedback);
  if (!humanMoves.length) {
    accuracyEl.textContent = "Accuracy --";
    accuracyGraphEl.innerHTML = "";
    return;
  }
  const average = humanMoves.reduce((sum, h) => sum + h.feedback.accuracy, 0) / humanMoves.length;
  const avgLoss = humanMoves.reduce((sum, h) => sum + h.feedback.loss, 0) / humanMoves.length;
  accuracyEl.textContent = `Accuracy ${average.toFixed(1)} | Avg loss ${(avgLoss / 100).toFixed(2)}`;
  accuracyGraphEl.innerHTML = "";
  for (const h of humanMoves.slice(-18)) {
    const bar = document.createElement("span");
    bar.className = "accuracy-bar " + h.feedback.severity;
    bar.style.height = `${Math.max(8, h.feedback.accuracy)}%`;
    bar.title = `${h.san}: ${h.feedback.tag}, ${h.feedback.accuracy.toFixed(1)} accuracy`;
    accuracyGraphEl.appendChild(bar);
  }
}

function updateStatus() {
  const lm = legalMoves(state);
  if (lm.length === 0) {
    if (inCheck(state, state.turn)) finish(opp(state.turn), "Checkmate");
    else finish(null, "Stalemate");
    return;
  }
  statusEl.textContent = thinking ? "Engine thinking" : (state.turn === human ? "Your move" : "Engine turn");
  const ev = evaluate(state) / 100;
  evalEl.textContent = (ev > 0 ? "+" : "") + ev.toFixed(2);
  engineEl.textContent = formatEngineStats();
}

function renderHistory() {
  movesEl.innerHTML = "";
  for (let i = 0; i < history.length; i += 2) {
    const li = document.createElement("li");
    const w = document.createElement("span");
    w.textContent = history[i]?.san || "";
    if (history[i]?.feedback) w.title = `${history[i].feedback.tag}: ${(history[i].feedback.loss / 100).toFixed(2)} pawn loss`;
    li.appendChild(w);
    if (history[i + 1]) {
      const b = document.createElement("span");
      b.textContent = history[i + 1].san;
      if (history[i + 1].feedback) b.title = `${history[i + 1].feedback.tag}: ${(history[i + 1].feedback.loss / 100).toFixed(2)} pawn loss`;
      li.appendChild(b);
    }
    movesEl.appendChild(li);
  }
  movesEl.scrollTop = movesEl.scrollHeight;
}

function renderAll() {
  renderBoard();
  renderClocks();
  renderHistory();
  renderAnalysis();
  updateStatus();
}

function playSound(m, ended) {
  const sound = ended ? "mateSound" : (m.captured ? "captureSound" : "moveSound");
  const el = document.getElementById(sound);
  el.currentTime = 0;
  el.play().catch(() => {});
}

function classify(before, played, depth) {
  const analysis = bestMove(before, depth);
  const best = analysis.move;
  const playedScore = -negamax(makeMove(before, played), depth - 1, -Infinity, Infinity, 1);
  const loss = Math.max(0, analysis.score - playedScore);
  const tacticalGain = (played.captured ? VALUE[typeOf(played.captured)] : 0) + (played.promo ? VALUE[played.promo] : 0);
  const accuracy = accuracyFromLoss(loss);
  let tag = "Good move";
  let severity = "good";
  if (sameMove(best, played)) tag = "Best move";
  else if (loss <= 25 && tacticalGain >= 500) tag = "Brilliant move";
  else if (loss > 250) { tag = "Blunder"; severity = "bad"; }
  else if (loss > 140) { tag = "Mistake"; severity = "warn"; }
  else if (loss > 70) { tag = "Inaccuracy"; severity = "soft"; }
  return { tag, best, loss, accuracy, severity, score: analysis.score, playedScore };
}

function moveText(m) {
  return `${algebra(m.from)}-${algebra(m.to)}${m.promo ? "=" + m.promo.toUpperCase() : ""}`;
}

function applyGameMove(m, source) {
  const before = clone(state);
  const san = notation(state, m);
  const feedback = source === "human" ? classify(before, m, Math.min(3, strength)) : null;
  state = makeMove(state, m);
  lastMove = m;
  history.push({ san, color: before.turn, feedback });
  selected = null;
  legalForSelected = [];
  const ended = legalMoves(state).length === 0;
  playSound(m, ended);
  if (feedback) {
    const best = feedback.best ? notation(before, feedback.best) : "none";
    coachEl.textContent = `${feedback.tag}. Engine preferred ${best}; loss about ${(feedback.loss / 100).toFixed(2)} pawns.`;
  } else if (source === "engine") {
    coachEl.textContent = `Engine played ${san}.`;
  }
  renderAll();
  if (!gameOver && state.turn !== human) window.setTimeout(engineTurn, 80);
}

function onSquare(e) {
  if (gameOver || thinking || state.turn !== human) return;
  const sq = Number(e.currentTarget.dataset.sq);
  const p = state.board[sq];
  if (selected === null) {
    if (p && colorOf(p) === human) {
      selected = sq;
      legalForSelected = legalMoves(state).filter(m => m.from === sq);
    }
    renderBoard();
    return;
  }
  const chosen = legalForSelected.find(m => m.to === sq);
  if (chosen) {
    if (chosen.promo) {
      const pick = prompt("Promote to Q, R, B, or N", "Q");
      chosen.promo = (pick || "Q").trim().toLowerCase()[0];
      if (!"qrbn".includes(chosen.promo)) chosen.promo = "q";
    }
    applyGameMove(chosen, "human");
    return;
  }
  selected = null;
  legalForSelected = [];
  if (p && colorOf(p) === human) {
    selected = sq;
    legalForSelected = legalMoves(state).filter(m => m.from === sq);
  }
  renderBoard();
}

function engineTurn() {
  if (gameOver || state.turn === human) return;
  thinking = true;
  renderAll();
  window.setTimeout(() => {
    const depth = strength + 1;
    const found = bestMove(state, depth, { timeMs: 300 + strength * 260 }).move;
    thinking = false;
    if (found) applyGameMove(found, "engine");
  }, 40);
}

function startTimer() {
  clearInterval(timer);
  let last = performance.now();
  timer = setInterval(() => {
    if (gameOver || clockLimit === 0) return;
    const now = performance.now();
    const dt = (now - last) / 1000;
    last = now;
    clocks[state.turn] -= dt;
    renderClocks();
    if (clocks[state.turn] <= 0) finish(opp(state.turn), "Time");
  }, 250);
}

function finish(winner, reason) {
  if (gameOver) return;
  gameOver = true;
  clearInterval(timer);
  const text = winner ? (winner === human ? "You won" : "Engine won") : "Draw";
  statusEl.textContent = text;
  resultTitleEl.textContent = text;
  resultBodyEl.textContent = `${reason}. ${winner ? (winner === "w" ? "White" : "Black") + " wins." : "No winner."}`;
  modalEl.classList.remove("hidden");
  document.getElementById("mateSound").play().catch(() => {});
}

function newGame() {
  modalEl.classList.add("hidden");
  gameEl.classList.add("hidden");
  setupEl.classList.remove("hidden");
  clearInterval(timer);
}

function startGame() {
  state = freshState();
  history = [];
  selected = null;
  legalForSelected = [];
  lastMove = null;
  gameOver = false;
  thinking = false;
  clocks = { w: clockLimit, b: clockLimit };
  flipped = human === "b";
  document.getElementById("whiteName").textContent = human === "w" ? "You" : "Engine";
  document.getElementById("blackName").textContent = human === "b" ? "You" : "Engine";
  coachEl.textContent = "Game started. Ask for a hint whenever you want.";
  setupEl.classList.add("hidden");
  gameEl.classList.remove("hidden");
  renderAll();
  startTimer();
  if (state.turn !== human) engineTurn();
}

document.getElementById("sidePicker").addEventListener("click", e => {
  if (!e.target.dataset.side) return;
  human = e.target.dataset.side;
  [...e.currentTarget.children].forEach(b => b.classList.toggle("active", b === e.target));
});

document.getElementById("timePicker").addEventListener("click", e => {
  if (!e.target.dataset.minutes) return;
  clockLimit = Number(e.target.dataset.minutes) * 60;
  [...e.currentTarget.children].forEach(b => b.classList.toggle("active", b === e.target));
});

document.getElementById("strength").addEventListener("input", e => strength = Number(e.target.value));
document.getElementById("startBtn").addEventListener("click", startGame);
document.getElementById("newBtn").addEventListener("click", newGame);
document.getElementById("modalNew").addEventListener("click", newGame);
document.getElementById("flipBtn").addEventListener("click", () => { flipped = !flipped; renderBoard(); });
document.getElementById("resignBtn").addEventListener("click", () => finish(opp(human), "Resignation"));
document.getElementById("hintBtn").addEventListener("click", () => {
  if (gameOver || thinking || state.turn !== human) return;
  const found = bestMove(state, Math.min(3, strength)).move;
  coachEl.textContent = found ? `Hint: ${notation(state, found)} (${moveText(found)}).` : "No legal moves.";
});

function runEngineBenchmark(depth = 4) {
  const suite = [
    ["Start", "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1"],
    ["Italian", "r1bqk1nr/pppp1ppp/2n5/2b1p3/2B1P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 4 4"],
    ["Tactics", "r2q1rk1/ppp2ppp/2n2n2/3bp3/3P4/2PBPN2/PP3PPP/RNBQ1RK1 w - - 0 8"],
    ["Endgame", "8/8/4k3/8/8/4K3/5P2/8 w - - 0 1"]
  ];
  return suite.map(([name, fen]) => {
    const position = stateFromFen(fen);
    const result = bestMove(position, depth, { useBook: false });
    return {
      name,
      depth,
      bestMove: result.move ? moveText(result.move) : "none",
      score: result.score,
      nodes: result.stats.nodes,
      qnodes: result.stats.qnodes,
      ttHits: result.stats.ttHits,
      cutoffs: result.stats.cutoffs,
      elapsedMs: result.stats.elapsedMs,
      nps: result.stats.elapsedMs ? Math.round(((result.stats.nodes + result.stats.qnodes) * 1000) / result.stats.elapsedMs) : 0
    };
  });
}

window.CheckmateLab = {
  bestMove,
  evaluate,
  fullFen: () => fullFen(state),
  importFen: fen => {
    state = stateFromFen(fen);
    history = [];
    selected = null;
    legalForSelected = [];
    lastMove = null;
    gameOver = false;
    renderAll();
  },
  benchmark: runEngineBenchmark
};

if (typeof ResizeObserver !== "undefined") {
  new ResizeObserver(updatePieceScale).observe(boardEl);
}
window.addEventListener?.("resize", updatePieceScale);

if (typeof location !== "undefined" && new URLSearchParams(location.search).get("autostart") === "1") {
  startGame();
}
