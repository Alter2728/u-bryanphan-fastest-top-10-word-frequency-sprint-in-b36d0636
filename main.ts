// Fastest Top-10 Word Frequency Sprint in Node.
//
// One pass over the raw bytes: word boundaries are found by scanning for
// bytes >= 'a' (the input is lowercase a-z words separated by whitespace),
// and each word is identified by its first eight bytes packed into two
// 32-bit integers plus its length. For words up to eight letters that
// triple is exact, so the common case never allocates a string and never
// re-compares bytes; longer words additionally compare their tail bytes
// against the first occurrence kept in the table. Counts live in a custom
// open-addressing hash table over typed arrays (linear probing, sized from
// the input length, doubled if the distinct count ever pushes the load
// past 0.7). The top 10 is then selected in one pass over the occupied
// slots, comparing counts first and word bytes only on ties, so only the
// ten winning words are ever decoded to strings.
import { readFileSync, writeFileSync, readdirSync, mkdirSync } from 'node:fs';

function solve(buf: Buffer): string {
  const n = buf.length;
  let cap = 1024;
  while (cap < n / 32) cap <<= 1;
  let mask = cap - 1;
  let counts = new Int32Array(cap);
  let lens = new Int32Array(cap);
  let offs = new Int32Array(cap);
  let c1s = new Int32Array(cap);
  let c2s = new Int32Array(cap);
  let occ = new Int32Array(cap);
  let nOcc = 0;

  let i = 0;
  while (i < n) {
    while (i < n && buf[i] < 97) i++;
    if (i >= n) break;
    const start = i;
    while (i < n && buf[i] >= 97) i++;
    const len = i - start;

    // Pack the first eight bytes into two integers.
    let c1: number;
    let c2 = 0;
    if (len >= 8) {
      c1 = (buf[start] << 24) | (buf[start + 1] << 16) | (buf[start + 2] << 8) | buf[start + 3];
      c2 = (buf[start + 4] << 24) | (buf[start + 5] << 16) | (buf[start + 6] << 8) | buf[start + 7];
    } else if (len >= 5) {
      c1 = (buf[start] << 24) | (buf[start + 1] << 16) | (buf[start + 2] << 8) | buf[start + 3];
      for (let j = 4; j < len; j++) c2 = (c2 << 8) | buf[start + j];
    } else {
      c1 = 0;
      for (let j = 0; j < len; j++) c1 = (c1 << 8) | buf[start + j];
    }

    let h = Math.imul(c1 ^ c2 ^ len, 2654435761);
    h ^= h >>> 15;
    let idx = h & mask;
    for (;;) {
      const cnt = counts[idx];
      if (cnt === 0) {
        counts[idx] = 1;
        lens[idx] = len;
        offs[idx] = start;
        c1s[idx] = c1;
        c2s[idx] = c2;
        occ[nOcc++] = idx;
        // Distinct words are normally far below the table size (it is
        // sized at one slot per 32 input bytes); this only fires on
        // inputs made of very many distinct short words.
        if (nOcc * 10 > cap * 7) {
          // Grow: rehash every occupied slot into a table twice the size.
          const oCounts = counts, oLens = lens, oOffs = offs, oC1 = c1s, oC2 = c2s, oOcc = occ;
          cap <<= 1;
          mask = cap - 1;
          counts = new Int32Array(cap);
          lens = new Int32Array(cap);
          offs = new Int32Array(cap);
          c1s = new Int32Array(cap);
          c2s = new Int32Array(cap);
          occ = new Int32Array(cap);
          for (let j = 0; j < nOcc; j++) {
            const oi = oOcc[j];
            let hh = Math.imul(oC1[oi] ^ oC2[oi] ^ oLens[oi], 2654435761);
            hh ^= hh >>> 15;
            let ni = hh & mask;
            while (counts[ni] !== 0) ni = (ni + 1) & mask;
            counts[ni] = oCounts[oi];
            lens[ni] = oLens[oi];
            offs[ni] = oOffs[oi];
            c1s[ni] = oC1[oi];
            c2s[ni] = oC2[oi];
            occ[j] = ni;
          }
        }
        break;
      }
      if (c1s[idx] === c1 && c2s[idx] === c2 && lens[idx] === len) {
        if (len <= 8) {
          counts[idx] = cnt + 1;
          break;
        }
        const o = offs[idx];
        let eq = true;
        for (let j = 8; j < len; j++) {
          if (buf[o + j] !== buf[start + j]) { eq = false; break; }
        }
        if (eq) {
          counts[idx] = cnt + 1;
          break;
        }
      }
      idx = (idx + 1) & mask;
    }
  }

  // Select the top 10 occupied slots: count descending, word ascending.
  const top: number[] = [];
  for (let j = 0; j < nOcc; j++) {
    const idx = occ[j];
    const c = counts[idx];
    if (top.length === 10) {
      const last = top[9];
      const lc = counts[last];
      if (c < lc) continue;
      if (c === lc && !lexLess(buf, offs, lens, idx, last)) continue;
    }
    let k = top.length < 10 ? top.length : 9;
    while (k > 0) {
      const p = top[k - 1];
      const pc = counts[p];
      if (pc > c) break;
      if (pc === c && lexLess(buf, offs, lens, p, idx)) break;
      top[k] = p;
      k--;
    }
    top[k] = idx;
    if (top.length > 10) top.length = 10;
  }

  let out = '';
  for (const idx of top) {
    out += buf.toString('latin1', offs[idx], offs[idx] + lens[idx]) + ' ' + counts[idx] + '\n';
  }
  return out;
}

// Is the word in slot a lexicographically smaller than the word in slot b?
function lexLess(buf: Buffer, offs: Int32Array, lens: Int32Array, a: number, b: number): boolean {
  const oa = offs[a];
  const ob = offs[b];
  const la = lens[a];
  const lb = lens[b];
  const m = la < lb ? la : lb;
  for (let j = 0; j < m; j++) {
    const d = buf[oa + j] - buf[ob + j];
    if (d !== 0) return d < 0;
  }
  return la < lb;
}

const inDir = process.env.MAKEFUN_INPUT_DIR || '/input';
const outDir = process.env.MAKEFUN_OUTPUT_DIR || '/output';
let files: string[] | null = null;
try {
  files = readdirSync(inDir);
} catch {
  files = null;
}
if (files && files.length > 0) {
  const name = files.find((f) => f.endsWith('.in')) || files[0];
  const id = name.endsWith('.in') ? name.slice(0, -3) : name;
  const answer = solve(readFileSync(inDir + '/' + name));
  try {
    writeFileSync(outDir + '/' + id + '.out', answer);
  } catch {
    mkdirSync(outDir, { recursive: true });
    writeFileSync(outDir + '/' + id + '.out', answer);
  }
} else {
  // No mounted input (the brief's sample check): read stdin, write stdout.
  process.stdout.write(solve(readFileSync(0)));
}
