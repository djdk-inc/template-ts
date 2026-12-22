export interface EvalCase {
  id: string;
  input: string;
  expected: string;
}

export const cases: EvalCase[] = [
  { id: "name-001", input: "projectName", expected: "template" },
  { id: "traces-001", input: "traces", expected: "PASS=1 FAIL=0" }
];
