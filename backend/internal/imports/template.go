package imports

import (
	"bytes"

	"github.com/xuri/excelize/v2"
)

// Columns are the import columns in file order. The CSV export writes the
// same columns, so an exported file imports back in.
var Columns = []string{"Date", "Routine", "Name", "Amount", "Weight", "Notes"}

// templateRows are the example rows (generic, not anyone's workout).
var templateRows = [][]string{
	{"2025-03-14", "Pull", "Barbell Row", "3x10", "95", ""},
	{"2025-03-14", "Pull", "Bicep Curl + Hammer Curl", "3x12 ; 3x10", "30 ; 25", ""},
}

// Template returns the downloadable import template: an .xlsx with the six
// columns and two example rows.
func Template() ([]byte, error) {
	f := excelize.NewFile()
	defer f.Close()
	const sheet = "Sheet1"
	bold, err := f.NewStyle(&excelize.Style{Font: &excelize.Font{Bold: true}})
	if err != nil {
		return nil, err
	}
	for i, c := range Columns {
		cell, _ := excelize.CoordinatesToCellName(i+1, 1)
		if err := f.SetCellStr(sheet, cell, c); err != nil {
			return nil, err
		}
		_ = f.SetCellStyle(sheet, cell, cell, bold)
	}
	for r, row := range templateRows {
		for c, v := range row {
			cell, _ := excelize.CoordinatesToCellName(c+1, r+2)
			if err := f.SetCellStr(sheet, cell, v); err != nil {
				return nil, err
			}
		}
	}
	for _, w := range []struct {
		col   string
		width float64
	}{{"A", 12}, {"B", 14}, {"C", 30}, {"D", 14}, {"E", 14}, {"F", 30}} {
		_ = f.SetColWidth(sheet, w.col, w.col, w.width)
	}
	var buf bytes.Buffer
	if err := f.Write(&buf); err != nil {
		return nil, err
	}
	return buf.Bytes(), nil
}
