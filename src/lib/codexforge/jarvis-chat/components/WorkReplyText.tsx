import { Fragment, type CSSProperties } from "react";
import styles from "./JarvisWorkConversation.module.css";

const fencedCode = /(```[\s\S]*?(?:```|$))/g;
const inlineMarkup = /(`[^`\n]+`|\*\*[^*\n]+\*\*)/g;
const listLine = /^([ \t]*)([-+*•]|\d{1,5}[.)])[ \t]+(\S.*)$/u;
const fenceStart = /^ {0,3}(\x60{3,}|~{3,})/u;
const fenceEnd = /^ {0,3}(\x60{3,}|~{3,})[ \t]*(?:\r?\n)?$/u;
const tableDelimiter = /^:?-{3,}:?$/u;
const rowToken = /\\[\\|\x60]|(?<!\x60)(\x60+)(?!\x60).*?(?<!\x60)\1(?!\x60)|\|/gu;

type TextPart = { text: string; fenced: boolean };
type TableBlock = {
  kind: "table";
  headers: string[];
  alignments: ("left" | "center" | "right" | undefined)[];
  rows: string[][];
};
type ReplyBlock = { kind: "text"; parts: TextPart[] } | TableBlock;

function inlineText(part: string) {
  return part.startsWith("`") ? part.slice(1, -1) : part.slice(2, -2);
}

export function plainWorkText(text: string) {
  return text.split(fencedCode).map((block, index) =>
    index % 2 ? block : block.replace(inlineMarkup, inlineText)
  ).join("");
}

function cellLineBreaks(text: string) {
  return text.split(/(<br[ \t]*\/?>)/iu).map((part, index) => index % 2 ? <br key={index} /> : part);
}

function inlineContent(text: string, tableCell = false) {
  return text.split(inlineMarkup).map((part, index) => {
    if (index % 2 === 0) return tableCell ? cellLineBreaks(part) : part;
    return part.startsWith("`")
      ? <code key={index}>{inlineText(part)}</code>
      : <strong key={index}>{tableCell ? cellLineBreaks(inlineText(part)) : inlineText(part)}</strong>;
  });
}

function proseContent(text: string) {
  return text.split(/(\r?\n)/u).map((line, index) => {
    const item = listLine.exec(line);
    if (!item) return inlineContent(line);
    const indent = item[1].replace(/\t/gu, "    ").length;
    return <span key={index} className={styles.replyItem}
      style={{ "--item-indent": `${indent}ch`, "--marker-width": `${item[2].length + .6}ch` } as CSSProperties}>
      <span className={styles.replyMarker}>{item[2]} </span><span>{inlineContent(item[3])}</span>
    </span>;
  });
}

function tableCells(line: string | undefined): string[] | null {
  if (!line?.includes("|") || /^(?: {4}|\t)/u.test(line)) return null;
  const row = line.trim();
  const cells: string[] = [];
  let offset = 0;
  let cell = "";
  for (const { 0: token, index } of row.matchAll(rowToken)) {
    cell += row.slice(offset, index);
    offset = index + token.length;
    if (token === "|") cells.push(cell.trim());
    cell = token === "|" ? "" : cell + token.replace(/\\\|/gu, "|");
  }
  if (cells.length === 0) return null;
  cells.push((cell + row.slice(offset)).trim());
  if (row.startsWith("|")) cells.shift();
  if (offset === row.length && cells.at(-1) === "") cells.pop();
  return cells.length ? cells : null;
}

function readTable(lines: string[], start: number): { block: TableBlock; end: number } | null {
  if (!lines[start + 1]?.includes("-")) return null;
  const headers = tableCells(lines[start]);
  const delimiters = tableCells(lines[start + 1]);
  if (!headers?.some(Boolean) || delimiters?.length !== headers.length ||
    !delimiters.every((cell) => tableDelimiter.test(cell))) return null;
  const alignments = delimiters.map((cell) => cell.startsWith(":")
    ? cell.endsWith(":") ? "center" : "left"
    : cell.endsWith(":") ? "right" : undefined);
  const rows: string[][] = [];
  let end = start + 2;
  for (; end < lines.length; end += 1) {
    if (fenceStart.test(lines[end]) || listLine.test(lines[end])) break;
    const row = tableCells(lines[end]);
    if (!row || row.length !== headers.length) break;
    rows.push(row);
  }
  return { block: { kind: "table", headers, alignments, rows }, end };
}

function replyBlocks(text: string): ReplyBlock[] {
  const lines = text.match(/[^\n]*\n|[^\n]+$/gu) ?? [];
  const blocks: ReplyBlock[] = [];
  let parts: TextPart[] = [];
  let start = 0;
  function appendText(end: number, fenced = false) {
    if (end > start) parts.push({ text: lines.slice(start, end).join(""), fenced });
    start = end;
  }
  function flushText() {
    if (parts.some((part) => part.text.trim())) blocks.push({ kind: "text", parts });
    parts = [];
  }
  let index = 0;
  while (index < lines.length) {
    const fence = fenceStart.exec(lines[index])?.[1];
    if (fence) {
      appendText(index);
      while (++index < lines.length) {
        const close = fenceEnd.exec(lines[index])?.[1];
        if (close?.[0] === fence[0] && close.length >= fence.length) {
          index += 1;
          break;
        }
      }
      appendText(index, true);
      continue;
    }
    const table = readTable(lines, index);
    if (table) {
      appendText(index);
      flushText();
      blocks.push(table.block);
      index = start = table.end;
    } else {
      index += 1;
    }
  }
  appendText(lines.length);
  flushText();
  return blocks;
}

function NativeReplyTable({ block, comparison }: { block: TableBlock; comparison: boolean }) {
  const headers = comparison ? [block.headers[0], ...block.rows.map((row) => row[0])] : block.headers;
  const rows = comparison
    ? block.headers.slice(1).map((header, column) => [header, ...block.rows.map((row) => row[column + 1])])
    : block.rows;
  return (
    <table className={comparison ? `${styles.replyTable} ${styles.comparisonTable}` : styles.replyTable}>
      <thead>
        <tr>{headers.map((cell, column) => (
          <th key={column} scope="col" style={{ textAlign: comparison ? undefined : block.alignments[column] }}>
            {inlineContent(cell, true)}
          </th>
        ))}</tr>
      </thead>
      <tbody>{rows.map((row, rowIndex) => (
        <tr key={rowIndex}>{row.map((cell, column) => comparison && column === 0 ? (
          <th key={column} scope="row">{inlineContent(cell, true)}</th>
        ) : (
          <td key={column} style={{ textAlign: comparison ? undefined : block.alignments[column] }}>
            {inlineContent(cell, true)}
          </td>
        ))}</tr>
      ))}</tbody>
    </table>
  );
}

function isComparison(block: TableBlock) {
  if (block.headers.length <= 3 || block.rows.length < 2 || block.rows.length > 3) return false;
  const optionNames = block.rows.map(([name]) => plainWorkText(name).replace(/\s+/gu, " ").trim().toLowerCase());
  return optionNames.every(Boolean) && new Set(optionNames).size === optionNames.length;
}

export function comparisonsInReply(text: string) {
  if (!text.includes("|")) return [];
  return replyBlocks(text).filter((block): block is TableBlock => block.kind === "table")
    .flatMap((table, index) => isComparison(table) ? [{ table, number: index + 1 }] : []);
}

export function ReplyComparisonTable({ table }: { table: TableBlock }) {
  return (
    <div className={styles.replyTableFrame}>
      <NativeReplyTable block={table} comparison />
    </div>
  );
}

function ReplyTable({ block, label }: { block: TableBlock; label: string }) {
  const hasCards = block.headers.length > 2 && block.rows.length > 0;
  const comparison = isComparison(block);
  const desktopCards = hasCards && block.headers.length > 3 && !comparison;
  return (
    <>
      {!desktopCards && (
        <div
          className={hasCards ? `${styles.replyTableFrame} ${styles.wideReplyTable}` : styles.replyTableFrame}
          role="region"
          aria-label={label}
        >
          <NativeReplyTable block={block} comparison={comparison} />
        </div>
      )}
      {hasCards && (
        <ul className={desktopCards ? `${styles.replyCards} ${styles.wideReplyCards}` : styles.replyCards}
          role="list" aria-label={label}>
          {block.rows.map((row, rowIndex) => (
            <li key={rowIndex} className={styles.replyCard}>
              <dl>
                {row.map((cell, column) => (
                  <div key={column} className={styles.replyCardField}>
                    <dt>{inlineContent(block.headers[column], true)}</dt>
                    <dd>{inlineContent(cell, true)}</dd>
                  </div>
                ))}
              </dl>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

export function WorkReplyText({ text }: { text: string }) {
  let tableNumber = 0;
  return (
    <div className={styles.replyText}>
      {replyBlocks(text).map((block, index) => {
        if (block.kind === "text") return <p key={index}>{block.parts.map((part, partIndex) => (
          <Fragment key={partIndex}>{part.fenced ? part.text : proseContent(part.text)}</Fragment>
        ))}</p>;

        return <ReplyTable key={index} block={block} label={`Reply table ${++tableNumber}`} />;
      })}
    </div>
  );
}
