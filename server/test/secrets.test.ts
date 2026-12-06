import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";

const ROOT = resolve(import.meta.dirname, "../..");
const SKIP = new Set(["node_modules", ".git", "dist", "data"]);

function* files(dir: string): Generator<string> {
  for (const name of readdirSync(dir)) {
    if (SKIP.has(name)) continue;
    const p = join(dir, name);
    const s = statSync(p);
    if (s.isDirectory()) yield* files(p);
    else if (s.size < 5_000_000) yield p;
  }
}

describe("secret leak check", () => {
  it("no Google API key (AIza...) or the live GEMINI_API_KEY value anywhere in the repo tree", () => {
    const key = process.env.GEMINI_API_KEY;
    const hits: string[] = [];
    for (const f of files(ROOT)) {
      const text = readFileSync(f, "latin1");
      if (/AIza[0-9A-Za-z_-]{35}/.test(text) || (key && key.length > 10 && text.includes(key))) hits.push(f);
    }
    expect(hits).toEqual([]);
  });
});
