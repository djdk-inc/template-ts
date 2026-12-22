const WORD_SET = String.raw`\p{L}\p{N}_`;
const BOUNDARY = `(?:(?<=[${WORD_SET}])(?![${WORD_SET}])|(?<![${WORD_SET}])(?=[${WORD_SET}]))`;
const KEPT_ESCAPES = new Set("^$\\.*+?()[]{}|/nrtupP");

function escaped(char: string, inClass: boolean): string {
  if (char === "w") return inClass ? WORD_SET : `[${WORD_SET}]`;
  if (char === "W") return `[^${WORD_SET}]`;
  if (char === "d") return String.raw`\p{Nd}`;
  if (char === "D") return String.raw`\P{Nd}`;
  if (char === "b") return BOUNDARY;
  if (char === "s" || char === "S" || KEPT_ESCAPES.has(char) || (inClass && char === "-")) return `\\${char}`;
  return char;
}

export function translate(source: string): string {
  const prepared = source.replaceAll(String.raw`[^\W\d_]`, String.raw`\p{L}`).replaceAll(String.raw`[^\W_]`, String.raw`[\p{L}\p{N}]`);
  let out = "";
  let inClass = false;
  for (let at = 0; at < prepared.length; at += 1) {
    const char = prepared[at] as string;
    if (char === "\\") {
      at += 1;
      out += escaped(prepared[at] as string, inClass);
      continue;
    }
    if (char === "[") inClass = true;
    else if (char === "]") inClass = false;
    out += char;
  }
  return out;
}

export function rx(source: string, flags = ""): RegExp {
  const insensitive = source.startsWith("(?i)");
  return new RegExp(translate(insensitive ? source.slice(4) : source), `${flags}${insensitive && !flags.includes("i") ? "i" : ""}u`);
}

export function anyCase(source: string): string {
  const written = source.replace(/\\u([0-9a-fA-F]{4})/g, (_, code: string) => String.fromCharCode(parseInt(code, 16)));
  return written.replace(/\\.|\p{L}/gu, (part) =>
    part.length === 1 && part.toLowerCase() !== part.toUpperCase() ? `[${part.toLowerCase()}${part.toUpperCase()}]` : part
  );
}

export function literal(text: string): string {
  return text.replace(/[\\^$.*+?()[\]{}|/]/g, "\\$&");
}
