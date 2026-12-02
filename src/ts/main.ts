export function projectName(): string {
  return "template";
}

export function main(): void {
  console.log(projectName());
}

if (import.meta.main) {
  main();
}
