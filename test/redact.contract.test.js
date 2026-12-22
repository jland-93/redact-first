import test from "node:test";
import assert from "node:assert/strict";
import { TYPES, ruleDetect, mergeItems, mask, unmask } from "../src/redact.js";

const RUNS = 40000;
const TOKEN_SHAPED = /\[[A-Z_]+_\d+\]/;

const WORDS = [
  "Hi", "Dear", "Priya", "Sharma", "Ana", "Lee", "Min", "Ana Lee", "the", "call", "at", "office", "keep", "this",
  "password", "is", "Hunter2!x9", "SECRET", "PERSON", "EMAIL", "ID", "_1", "12", "a@b.co", "Project", "Falcon",
  "4111 1111 1111 1111", "MRN", "4471-20833", "ABC-12345", "12345 Main Street", "$1,200", "born", "1987-03-12",
  "010-1234-5678", "[", "]",
];

function seeded(seed) {
  let state = seed >>> 0;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const below = (n) => Math.floor(next() * n);
  return { below, pick: (list) => list[below(list.length)] };
}

function generate(seed) {
  const random = seeded(seed);
  const words = Array.from({ length: 1 + random.below(9) }, () => random.pick(WORDS));
  const text = words.join(random.pick([" ", " ", ", ", ""]));
  const fromModel = Array.from({ length: random.below(4) }, () => {
    const start = random.below(text.length);
    return { text: text.slice(start, start + 1 + random.below(14)), type: random.pick([...TYPES, "OTHER"]) };
  });
  const items = mergeItems(text, ruleDetect(text), fromModel);
  for (const item of items) item.on = random.below(5) > 0;
  return { text, items };
}

function isInsideAValue(text, values, index) {
  return values.some((value) => {
    for (let start = Math.max(0, index - value.length + 1); start <= index; start += 1) {
      if (text.startsWith(value, start)) return true;
    }
    return false;
  });
}

function withoutTokens(masked, map) {
  let rest = masked;
  for (const { token } of map) rest = rest.split(token).join("");
  return rest;
}

test("M1 to M3: nothing of a chosen value is sent, tokens are unambiguous, and the text comes back", () => {
  let checked = 0;
  for (let seed = 1; seed <= RUNS; seed += 1) {
    const { text, items } = generate(seed);
    const values = items.filter((item) => item.on).map((item) => item.text);
    if (values.length === 0) continue;
    checked += 1;
    const at = `seed ${seed}: ${JSON.stringify(text)} ${JSON.stringify(values)}`;
    const { masked, map } = mask(text, items);

    const kept = [...text].filter((_, index) => !isInsideAValue(text, values, index)).join("");
    assert.equal(withoutTokens(masked, map), kept, `M1, ${at}`);

    const tokens = map.map((entry) => entry.token);
    assert.equal(new Set(tokens).size, tokens.length, `M2, ${at}`);
    assert.equal(new Set(map.map((entry) => entry.value)).size, map.length, `M2, ${at}`);
    for (const token of tokens) assert.ok(!text.includes(token), `M2, ${at}`);

    if (!TOKEN_SHAPED.test(text)) assert.equal(unmask(masked, map), text, `M3, ${at}`);
  }
  assert.ok(checked > RUNS / 2, `only ${checked} texts had a value to hide`);
});

test("M4: an answer gets each token's value once, and unknown tokens become blanks", () => {
  const map = [
    { token: "[PERSON_1]", value: "[SECRET_1]", type: "PERSON" },
    { token: "[SECRET_1]", value: "Hunter2!x9", type: "SECRET" },
  ];
  assert.equal(unmask("[PERSON_1] has [SECRET_1] and [EMAIL_7]", map), "[SECRET_1] has Hunter2!x9 and ___");
});

test("examples that used to break", () => {
  const cases = [
    ["Keep this SECRET: the password is Hunter2!x9.", { text: "SECRET", type: "CONFIDENTIAL" }, "Keep this [CONFIDENTIAL_1]: the password is [SECRET_1]."],
    ["Invoice ABC-12345 Main Street office.", { text: "12345 Main Street", type: "ADDRESS" }, "Invoice [ID_NUMBER_1] office."],
  ];
  for (const [text, fromModel, expected] of cases) {
    const { masked, map } = mask(text, mergeItems(text, ruleDetect(text), [fromModel]));
    assert.equal(masked, expected);
    assert.equal(unmask(masked, map), text);
  }
});
