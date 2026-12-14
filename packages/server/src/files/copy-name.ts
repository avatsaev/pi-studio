import { extname } from "node:path";

/**
 * VS Code duplicate naming: `base` if free, else `stem copy.ext`, `stem copy 2.ext`, … A folder or
 * a dotfile (`.env`) has no extension split: `src copy`, `.env copy`.
 */
export function copyName(
  base: string,
  isDirectory: boolean,
  taken: (name: string) => boolean,
): string {
  if (!taken(base)) return base;
  const ext = isDirectory ? "" : extname(base);
  const stem = ext ? base.slice(0, -ext.length) : base;
  for (let n = 1; ; n++) {
    const candidate = `${stem} copy${n === 1 ? "" : ` ${n}`}${ext}`;
    if (!taken(candidate)) return candidate;
  }
}
