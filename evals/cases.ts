export interface EvalCase {
  id: string;
  input: string;
  expected: string;
}

export const cases: EvalCase[] = [
  { id: "name-001", input: "projectName", expected: "template" }
];
