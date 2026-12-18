function tableCells(line: string): string[] {
  // A quoted code span or an escaped pipe is cell content, not a divider.
  const plain = line.trim().replace(/\\[\\|]|`[^`]*`/gu, "x");
  if (!plain.includes("|")) return [];
  return plain.replace(/^\||\|$/gu, "").split("|").map(cell => cell.trim());
}

function isBoundedRow(line: string, cells: readonly string[]): boolean {
  return cells.length >= 2 && (line.trimStart().startsWith("|") || /(?<!\\)\|\s*$/u.test(line));
}

/** Omit whole rows before splitting prose into evidence, including unbordered Markdown tables. */
export function chatTableLines(lines: readonly string[]): Set<number> {
  const excluded = new Set<number>();
  let inTable = false;
  let previousColumns = 0;
  for (const [i, line] of lines.entries()) {
    const cells = tableCells(line);
    const separator = cells.length >= 2 && cells.length === previousColumns &&
      cells.every(cell => /^:?-+:?$/u.test(cell));
    if (separator) {
      excluded.add(i - 1);
      inTable = true;
    } else if (cells.length < 2) {
      inTable = false;
    }
    if (inTable || isBoundedRow(line, cells)) excluded.add(i);
    previousColumns = cells.length;
  }
  return excluded;
}

export function isArchivedChatTable(text: string): boolean {
  const cells = tableCells(text);
  if (isBoundedRow(text, cells)) return true;
  // Unbordered decision/success/failure rows may survive without their original column headings.
  const report = /\b(?:worked|passed|succeeded|failed|didn['’]t work|did not work)\b/iu;
  return cells.length >= 3 && cells.filter(cell => report.test(cell)).length >= 2;
}
