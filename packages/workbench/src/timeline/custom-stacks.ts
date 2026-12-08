/**
 * Stacks of custom message rows (swe/features/custom-message-rows.md, C4), pure so they are tested
 * without a DOM.
 *
 * A run of two or more consecutive custom rows of the same `customType` becomes one `custom-stack`
 * composed item; any other composed item between two custom rows ends the run. Stacking is display
 * only: the members stay separate rows in the store.
 *
 * The stack's open state is a set of **member row ids** owned by the timeline: a stack is open when
 * any member is marked, so the state survives a virtualised stack that unmounts and mounts again,
 * and a member that joins later (or an older page that adds members at the start) changes nothing.
 */

import { formatMetaTime } from "./format-meta-time.js";
import type { CustomRow } from "./row-model.js";

/** Display-only grouping of `members.length >= 2` consecutive same-type custom rows. */
export interface CustomStackItem {
  kind: "custom-stack";
  members: CustomRow[];
}

/** The longest one-line message: one paragraph this long reads as a line. */
const ONE_LINE_MAX = 200;
/** The shortest header worth showing once instead of in every entry. */
const HEADER_MIN = 8;
const SEPARATORS = ":-—·|,";

function customRowOf(item: { kind: string }): CustomRow | undefined {
  if (item.kind !== "row" || !("row" in item)) return undefined;
  const row = item.row;
  return typeof row === "object" && row !== null && "kind" in row && row.kind === "custom"
    ? (row as CustomRow)
    : undefined;
}

/**
 * Group runs of same-`customType` custom rows. Call it on the composed list after
 * `placeTimedItems` and before folds and virtualisation. Items that are not part of a run keep their
 * identity (a lone custom row stays its original `row` item).
 */
export function stackCustomRows<T extends { kind: string }>(
  composed: readonly T[],
): (T | CustomStackItem)[] {
  const runs: { first: T; members: CustomRow[] }[] = [];
  let prevType: string | undefined;
  for (const item of composed) {
    const custom = customRowOf(item);
    const prev = runs[runs.length - 1];
    if (custom && prev && prevType === custom.customType) {
      prev.members.push(custom);
    } else {
      runs.push({ first: item, members: custom ? [custom] : [] });
    }
    prevType = custom?.customType;
  }
  return runs.map((run) =>
    run.members.length < 2 ? run.first : { kind: "custom-stack", members: run.members },
  );
}

/** The composed key of a stack: its first member's row id. */
export function customStackKey(stack: CustomStackItem): string {
  return stack.members[0]?.id ?? "";
}

/** Members an opened stack renders at first, and what "Show 50 more" adds (DOM bound for long streams). */
export const STACK_PAGE = 50;

/** Index of the first member rendered when the last `shown` of `count` members are. */
export function stackWindowStart(count: number, shown: number): number {
  return Math.max(0, count - shown);
}

/** Whether a member's minute label is also a neighbour's: its log time then shows seconds. */
export function sharesMinute(
  members: readonly Pick<CustomRow, "timestamp">[],
  index: number,
): boolean {
  const label = formatMetaTime(members[index]?.timestamp);
  if (label === undefined) return false;
  return (
    formatMetaTime(members[index - 1]?.timestamp) === label ||
    formatMetaTime(members[index + 1]?.timestamp) === label
  );
}

/**
 * Whether `row` is one line: one paragraph of at most 200 characters, no newline, no images. A
 * `prose` view of such a row renders inline on the row's line.
 */
export function isOneLineText(row: Pick<CustomRow, "text" | "images">): boolean {
  return (
    row.text !== "" &&
    row.text.length <= ONE_LINE_MAX &&
    !/[\r\n]/.test(row.text) &&
    (row.images === undefined || row.images.length === 0)
  );
}

/** The text shared by every member of a stack, shown once, and what is left of each member. */
export interface SharedPrefix {
  /** The shared text with trailing whitespace and separators removed. */
  header: string;
  /** One per member, in order: its text after the prefix, never empty. */
  remainders: string[];
}

function isSeparatorOrSpace(char: string): boolean {
  return SEPARATORS.includes(char) || /\s/.test(char);
}

function trimStartSeparators(text: string): string {
  let start = 0;
  while (start < text.length && isSeparatorOrSpace(text[start] as string)) start++;
  return text.slice(start);
}

function trimEndSeparators(text: string): string {
  let end = text.length;
  while (end > 0 && isSeparatorOrSpace(text[end - 1] as string)) end--;
  return text.slice(0, end);
}

/** Even counts of the inline markup characters and no `[` left without its `]`. */
function hasBalancedMarkup(text: string): boolean {
  const counts: Record<string, number> = { "`": 0, "*": 0, _: 0, "~": 0 };
  let open = 0;
  for (const char of text) {
    if (char in counts) counts[char] = (counts[char] as number) + 1;
    else if (char === "[") open++;
    else if (char === "]" && open > 0) open--;
  }
  return open === 0 && Object.values(counts).every((n) => n % 2 === 0);
}

/**
 * The shared prefix of a stack's members, or `undefined` when there is none (every member then shows
 * its whole text).
 *
 * It applies only when every member is one-line prose (`isProse` says whether a text is prose, not
 * markup; the caller owns that so this module does not depend on the markup parser). Let `L` be the
 * longest common prefix of the texts and `P` the part of `L` before its last whitespace. The header
 * is `P` without trailing whitespace and separators (`: - — · | ,`); a remainder is the member's text
 * after `P` without leading whitespace and separators. The prefix applies when the header is at
 * least 8 characters, every remainder is non-empty and `P` has balanced inline markup.
 */
export function sharedPrefix(
  members: readonly Pick<CustomRow, "text" | "images">[],
  isProse: (text: string) => boolean,
): SharedPrefix | undefined {
  const first = members[0];
  if (members.length < 2 || !first) return undefined;
  if (!members.every((member) => isOneLineText(member) && isProse(member.text))) return undefined;

  let common = first.text.length;
  for (const member of members) {
    let i = 0;
    const limit = Math.min(common, member.text.length);
    while (i < limit && member.text[i] === first.text[i]) i++;
    common = i;
  }
  const shared = first.text.slice(0, common);
  const cut = shared.search(/\s\S*$/);
  if (cut < 0) return undefined;
  const prefix = shared.slice(0, cut);

  const header = trimEndSeparators(prefix);
  if (header.length < HEADER_MIN || !hasBalancedMarkup(prefix)) return undefined;
  const remainders = members.map((member) => trimStartSeparators(member.text.slice(prefix.length)));
  if (remainders.some((remainder) => remainder === "")) return undefined;
  return { header, remainders };
}

/** Whether the stack is open: any of its members is marked. */
export function isStackOpen(open: ReadonlySet<string>, members: readonly CustomRow[]): boolean {
  return members.some((member) => open.has(member.id));
}

/** Opening marks every current member. Returns `open` itself when nothing changes. */
export function openStack(
  open: ReadonlySet<string>,
  members: readonly CustomRow[],
): ReadonlySet<string> {
  if (members.every((member) => open.has(member.id))) return open;
  const next = new Set(open);
  for (const member of members) next.add(member.id);
  return next;
}

/** Closing clears every current member. Returns `open` itself when nothing changes. */
export function closeStack(
  open: ReadonlySet<string>,
  members: readonly CustomRow[],
): ReadonlySet<string> {
  if (!isStackOpen(open, members)) return open;
  const next = new Set(open);
  for (const member of members) next.delete(member.id);
  return next;
}
