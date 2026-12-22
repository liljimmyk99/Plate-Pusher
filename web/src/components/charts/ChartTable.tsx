/**
 * A chart's text alternative (web/AGENTS.md "Charts"): the same numbers as a table that screen
 * readers read in place of the drawing.
 *
 * The visually-hidden class sits on a wrapper, not the table: Firefox draws a table's caption
 * outside the table's own box, so `sr-only` on the table left the caption showing on top of the
 * chart.
 *
 * @param props - The caption, the headers and the rows, already formatted.
 * @returns The visually hidden table.
 */
export function ChartTable({
  caption,
  rowHeader,
  columns,
  rows,
}: {
  caption: string;
  rowHeader: string;
  columns: string[];
  rows: { label: string; cells: string[] }[];
}) {
  return (
    <div className="sr-only">
      <table>
        <caption>{caption}</caption>
        <thead>
          <tr>
            <th scope="col">{rowHeader}</th>
            {columns.map((c) => (
              <th key={c} scope="col">
                {c}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={`${r.label}-${i}`}>
              <th scope="row">{r.label}</th>
              {r.cells.map((c, j) => (
                <td key={j}>{c}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
