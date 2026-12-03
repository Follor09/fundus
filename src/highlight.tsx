import type { ReactNode } from "react";

export function highlightName(name: string, query: string): ReactNode {
  const terms = query
    .split(/\s+/)
    .map((term) => term.replaceAll('"', "").toLowerCase())
    .filter(
      (term) =>
        term &&
        !term.includes("*") &&
        !term.includes("?") &&
        !term.includes("/") &&
        !term.includes("\\") &&
        !term.startsWith("ext:") &&
        !term.startsWith("type:") &&
        !term.startsWith("typ:") &&
        !term.startsWith("path:"),
    );
  if (terms.length === 0) return name;
  const lower = name.toLowerCase();
  const ranges: Array<[number, number]> = [];
  for (const term of terms) {
    let from = 0;
    while (from < lower.length) {
      const at = lower.indexOf(term, from);
      if (at < 0) break;
      ranges.push([at, at + term.length]);
      from = at + Math.max(term.length, 1);
    }
  }
  if (ranges.length === 0) return name;
  ranges.sort((a, b) => a[0] - b[0]);
  const merged: Array<[number, number]> = [];
  for (const range of ranges) {
    const last = merged.at(-1);
    if (last && range[0] <= last[1]) last[1] = Math.max(last[1], range[1]);
    else merged.push([range[0], range[1]]);
  }
  const nodes: ReactNode[] = [];
  let cursor = 0;
  merged.forEach(([start, end], index) => {
    if (cursor < start) nodes.push(name.slice(cursor, start));
    nodes.push(<mark key={index}>{name.slice(start, end)}</mark>);
    cursor = end;
  });
  if (cursor < name.length) nodes.push(name.slice(cursor));
  return nodes;
}
