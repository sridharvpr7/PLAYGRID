import { describe, expect, it } from "vitest";

const domainModules = import.meta.glob<string>("../../src/domain/*.ts", {
  query: "?raw",
  import: "default",
  eager: true
});

describe("domain isolation", () => {
  it("contains zero React, DOM, browser storage, or Tauri dependencies", () => {
    const entries = Object.entries(domainModules);
    expect(entries.length).toBeGreaterThanOrEqual(7);

    const forbidden = [
      /from\s+['"]react/i,
      /from\s+['"]@tauri-apps/i,
      /\bwindow\b/,
      /\bdocument\b/,
      /\blocalStorage\b/,
      /\bindexedDB\b/
    ];

    for (const [filePath, content] of entries) {
      for (const rx of forbidden) {
        expect(content, `${filePath} matched forbidden pattern ${rx}`).not.toMatch(rx);
      }
    }
  });
});
