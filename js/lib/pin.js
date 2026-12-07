/**
 * Entregas — the two short secrets, and what each is turned into.
 *
 *   **A person's PIN** is the same number they type in the kitchen. A delivery
 *   phone may not read the kitchen's list of users — that list has everybody's
 *   number on it — so each person who delivers is published under a scramble
 *   of their PIN instead (`courierCode`). The phone scrambles what was typed
 *   and asks for that one document: it finds out whose number it is only by
 *   being told the number.
 *
 *   **A phone's activation code** is what the office reads off the panel to
 *   turn a phone into a delivery phone. It stands for a sign-in (`phoneLogin`):
 *   eight characters are easier to type on a phone than an address and a
 *   password, and say nothing to somebody who sees them later.
 *
 * Pure: no database, no page.
 */

/* --- SHA-256 ------------------------------------------------------------------
   Written out rather than asked of the browser: `crypto.subtle` only exists on
   a page served over https, and is asynchronous, and this has to give the same
   answer on a phone, on the office computer and in a test. */

const K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

const rotr = (x, n) => (x >>> n) | (x << (32 - n));

/** The SHA-256 of a piece of text, as 64 hexadecimal characters. */
export function sha256(text) {
  const bytes = new TextEncoder().encode(String(text));
  const bits = bytes.length * 8;
  // The message, a 1 bit, zeros, and its length in the last eight bytes.
  const padded = new Uint8Array(((bytes.length + 9 + 63) >> 6) << 6);
  padded.set(bytes);
  padded[bytes.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(padded.length - 8, Math.floor(bits / 0x100000000));
  view.setUint32(padded.length - 4, bits >>> 0);

  const hash = new Uint32Array([
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
  ]);
  const w = new Uint32Array(64);
  for (let at = 0; at < padded.length; at += 64) {
    for (let i = 0; i < 16; i += 1) w[i] = view.getUint32(at + i * 4);
    for (let i = 16; i < 64; i += 1) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let [a, b, c, d, e, f, g, h] = hash;
    for (let i = 0; i < 64; i += 1) {
      const s1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const t1 = (h + s1 + ch + K[i] + w[i]) >>> 0;
      const s0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (s0 + maj) >>> 0;
      h = g; g = f; f = e; e = (d + t1) >>> 0;
      d = c; c = b; b = a; a = (t1 + t2) >>> 0;
    }
    hash[0] += a; hash[1] += b; hash[2] += c; hash[3] += d;
    hash[4] += e; hash[5] += f; hash[6] += g; hash[7] += h;
  }
  return [...hash].map((word) => word.toString(16).padStart(8, '0')).join('');
}

/* --- A person's PIN --------------------------------------------------------- */

/** Only the digits of what was typed. */
export const pinDigits = (pin) => String(pin ?? '').replace(/\D/g, '');

/**
 * The name a courier is published under: a scramble of their PIN.
 *
 * Salted with something of this app's own, so the scramble of "1234" here is
 * not the one every table on the internet already knows.
 */
export const courierCode = (pin) => {
  const digits = pinDigits(pin);
  return digits ? sha256(`aguila-entregas:${digits}`) : '';
};

/* --- A phone's activation code ------------------------------------------------ */

/** No 0/O, 1/I/L, or U/V: it is read off one screen and typed into another. */
const ALPHABET = 'ABCDEFGHJKMNPQRSTWXYZ23456789';
export const CODE_LENGTH = 8;

/** A fresh code. `random` is for tests; a browser's own source otherwise. */
export function newPhoneCode(random) {
  const pick = random || (() => {
    const box = new Uint32Array(1);
    crypto.getRandomValues(box);
    return box[0] / 0x100000000;
  });
  let out = '';
  for (let i = 0; i < CODE_LENGTH; i += 1) out += ALPHABET[Math.floor(pick() * ALPHABET.length)];
  return out;
}

/** What was typed, as a code: capitals, and nothing that is not in the alphabet. */
export const cleanPhoneCode = (typed) => String(typed ?? '').toUpperCase()
  .replace(/O/g, '').replace(/[^A-Z0-9]/g, '')
  .split('').filter((letter) => ALPHABET.includes(letter)).join('')
  .slice(0, CODE_LENGTH);

/** "K7M2-X9QD": in two halves, the way it is read aloud. */
export const showPhoneCode = (code) => {
  const clean = cleanPhoneCode(code);
  return clean.length > 4 ? `${clean.slice(0, 4)}-${clean.slice(4)}` : clean;
};

export const isPhoneCode = (typed) => cleanPhoneCode(typed).length === CODE_LENGTH;

/**
 * The sign-in a code stands for.
 *
 * The address is nobody's mailbox — nothing is ever sent to it — it is only
 * the name this phone carries in Authentication and on the delivery list.
 * Twenty-nine letters to the eighth is five hundred thousand million codes:
 * not something to find by trying.
 */
export function phoneLogin(code) {
  const clean = cleanPhoneCode(code);
  if (clean.length !== CODE_LENGTH) return null;
  return {
    email: `entregas.${clean.toLowerCase()}@aguilacocina.app`,
    password: `EA-${clean}-${sha256(`aguila-telefono:${clean}`).slice(0, 12)}`,
  };
}
