import * as XLSX from 'xlsx';

function describeCell(cell: XLSX.CellObject | undefined): string {
  if (!cell) return '·';
  const value = JSON.stringify(cell.v);
  const format = cell.z !== undefined && cell.z !== 'General' ? ` (${cell.z})` : '';
  const formula = cell.f !== undefined ? ` =${cell.f}` : '';
  const { fgColor } = (cell.s ?? {}) as { fgColor?: unknown };
  const fill = fgColor !== undefined ? ` fill ${JSON.stringify(fgColor)}` : '';
  return `${value}${format}${formula}${fill}`;
}

/**
 * An XLSX file as text, one line per row, so a snapshot diff shows the rows that changed. Text
 * cells are quoted and numbers aren't, so a number turning into text shows up. `·` is a missing
 * cell. Bold, font colours and frozen panes are left out: SheetJS doesn't read them.
 */
export function describeWorkbook(file: Buffer): string {
  // Column widths are only read with `cellStyles`.
  const workbook = XLSX.read(file, { type: 'buffer', cellNF: true, cellStyles: true });
  return workbook.SheetNames.map((name) => {
    const sheet = workbook.Sheets[name]!;
    const { '!ref': ref, '!cols': cols = [] } = sheet;
    const range = XLSX.utils.decode_range(ref ?? 'A1');
    const lines = [`## ${name} (${ref})`, `widths: ${cols.map((col) => col.wch).join(', ')}`];
    if (sheet['!merges']) lines.push(`merges: ${JSON.stringify(sheet['!merges'])}`);
    if (sheet['!autofilter']) lines.push(`autofilter: ${sheet['!autofilter'].ref}`);
    for (let r = range.s.r; r <= range.e.r; r++) {
      const cells: string[] = [];
      for (let c = range.s.c; c <= range.e.c; c++) {
        cells.push(describeCell(sheet[XLSX.utils.encode_cell({ r, c })] as XLSX.CellObject | undefined));
      }
      lines.push(`${r + 1}: ${cells.join(' | ')}`);
    }
    return lines.join('\n');
  }).join('\n\n');
}
