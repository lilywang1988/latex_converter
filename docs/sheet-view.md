# Sheet view

[← Back to the README](../README.md)

The Sheet view lets you edit a table like a spreadsheet while the extension rewrites the code for you.

- [Open it](#open-it)
- [Edit cells](#edit-cells)
- [Rows, columns and formatting](#rows-columns-and-formatting)
- [Lines](#lines)
- [Colors](#colors)
- [Import a spreadsheet](#import-a-spreadsheet)
- [Copy or download the data](#copy-or-download-the-data)
- [Appendix: the LaTeX it writes](#appendix-the-latex-it-writes)

## Open it

On the Table tab, switch the output to **Sheet**. If the result has several tables, each gets its own tab.

The button is dimmed when the result isn't made up only of tables, for example a formula or a table with notes around it. Opening the Sheet view never changes your code; only an edit does.

## Edit cells

| To do this | Do this |
|---|---|
| Edit a cell | Click it and type, or press Enter, F2 or double-click |
| Save and move on | Enter or Tab |
| Cancel an edit | Esc |
| Clear a cell | Delete |
| Move around | Arrow keys |
| Select several cells | Shift + arrow keys, or drag |
| Undo / redo | ⌘/Ctrl+Z, ⌘/Ctrl+Y, or **↶ / ↷** |

Inside a cell, write math as `$\leq 305$`, bold as `**text**` and italic as `*text*`. For a literal `$` or `*`, write `\$` or `\*`.

Edits in the sheet and AI follow-ups can be mixed freely.

## Rows, columns and formatting

The toolbar inserts, deletes and moves rows and columns, turns the header row on or off, aligns text, sets bold (⌘/Ctrl+B) and italic (⌘/Ctrl+I), and edits the caption.

Merged cells are shown and kept, but can't be edited here yet. Use a follow-up for those.

## Lines

1. Click an edge between two cells to select it. Click more edges to add or remove them, drag along edges to select several, or double-click for the whole row or column line.
2. Choose **None**, **─ Line** or **═ Double** in the *Lines* bar. Delete also removes lines.
3. Press Esc or click a cell to finish.

To work on whole cells instead, select them and use **▦ All**, **□ Outline** or **┼ Inside** to pick their edges. With no edge selected, the line buttons apply to every edge of the selected cells.

## Colors

Three toolbar buttons set colors: **A▾** for text, **▧▾** for fill and **─▾** for lines. Each opens a small palette. **More…** adds further colors and a field for any `#rrggbb` value. **✕ Black** or **✕ No fill** goes back to the default.

Coloring an edge that has no line draws a line there.

Markdown can't show lines or colors. They are remembered and come back when you switch to LaTeX or HTML.

## Import a spreadsheet

No AI or API key is needed. On the Table tab, either:

- drop or browse for an `.xlsx`, `.csv` or `.tsv` file, or
- copy cells in Excel, Numbers or Google Sheets and paste them.

Save `.xls` and `.ods` files as `.xlsx` or `.csv` first. From Google Sheets, copy the cells or use *File → Download*.

**What is imported**

- Every table on every visible worksheet. A table is a block of filled cells, at least 2 × 2, with empty rows and columns around it.
- Text, bold, italic, colors, alignment and merged cells. Pasted cells also keep their borders.
- The first row becomes the header, and number columns are right-aligned.

**What is left out**

- Titles directly above a table and notes under it ("Source: …", "Note: …")
- Stray cells and single rows
- Borders in `.xlsx` files. Tables without lines get one above, one under the header and one at the bottom.

## Copy or download the data

- **Copy cells** copies the table so it pastes straight into Excel or Google Sheets. ⌘/Ctrl+C copies only the selected cells.
- **Download .csv** saves the table as a file.
- **Copy** still copies the code.

## Appendix: the LaTeX it writes

| In the sheet | In LaTeX |
|---|---|
| Line across the table | `\hline`, or `\toprule` / `\midrule` / `\bottomrule` in booktabs tables |
| Line across some columns | `\cline` or `\cmidrule`; double: `\hhline` |
| Vertical line in every row | In the column spec, such as `{l\|c\|c}` |
| Vertical line in some rows | `\multicolumn{1}{…\|}` |
| Text and fill color | `\textcolor` and `\cellcolor` |
| Horizontal line color | `\arrayrulecolor` |
| Vertical line color | `!{\color{…}\vrule}` in the column spec |

Packages the table needs, such as `xcolor` with the `table` option or `array`, are listed in the comment at the top of the code.
