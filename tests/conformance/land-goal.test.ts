import { expect, test } from "bun:test";
import { type Landing, State, stateOf } from "../../goals/land";

const landed: Landing = { trunk: "t", tip: "a", local: null, pushed: null, worktrees: [], dirty: [], gated: true, onTrunk: true };

test("each landing fact maps to its own exit state", () => {
  const cases: [Partial<Landing>, State][] = [
    [{}, State.Landed],
    [{ trunk: null }, State.NoTrunk],
    [{ tip: null }, State.NoBranch],
    [{ dirty: ["w"] }, State.Uncommitted],
    [{ onTrunk: false, gated: false }, State.GateRed],
    [{ onTrunk: false, pushed: "old" }, State.NotPushed],
    [{ onTrunk: false, pushed: "a" }, State.NotLanded],
    [{ gated: false }, State.Ungated],
    [{ local: "a" }, State.LeftBehind]
  ];
  expect(cases.map(([facts]) => stateOf({ ...landed, ...facts }))).toEqual(cases.map(([, state]) => state));
});
