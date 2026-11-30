import { describe, expect, it } from "vitest";
import { diffLines } from "./diff";

describe("diffLines", () => {
  it("marks removed and added lines", () => {
    expect(diffLines(["a", "b", "c"], ["a", "c", "d"])).toEqual([
      { kind: "same", text: "a" },
      { kind: "removed", text: "b" },
      { kind: "same", text: "c" },
      { kind: "added", text: "d" },
    ]);
  });

  it("handles empty sides", () => {
    expect(diffLines([], ["a"])).toEqual([{ kind: "added", text: "a" }]);
    expect(diffLines(["a"], [])).toEqual([{ kind: "removed", text: "a" }]);
    expect(diffLines([], [])).toEqual([]);
  });

  it("shows a changed line as removed then added", () => {
    expect(diffLines(["営業時間は9時から"], ["営業時間は10時から"])).toEqual([
      { kind: "removed", text: "営業時間は9時から" },
      { kind: "added", text: "営業時間は10時から" },
    ]);
  });
});
