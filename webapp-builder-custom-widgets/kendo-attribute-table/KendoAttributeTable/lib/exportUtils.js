/*
 * CSV text and Excel sheet data for the export buttons.
 *
 * Pure module: no Dojo, jimu, esri or Kendo code. The widget hands the sheet
 * data to kendo.ooxml.Workbook and the CSV text to a Blob.
 */
define([], function () {

  function pad(n) { return n < 10 ? '0' + n : String(n); }

  /** yyyy-MM-dd HH:mm:ss in local time (what the grid shows). */
  function formatDate(d) {
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + ' ' +
      pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds());
  }

  function domainName(field, value) {
    var list = field.domainValues || [];
    for (var i = 0; i < list.length; i++) {
      // Codes can come back as numbers or strings; compare loosely on purpose.
      if (String(list[i].value) === String(value)) { return list[i].text; }
    }
    return value;
  }

  /** The value as the grid shows it: domain names, dates as text, null as empty. */
  function displayValue(row, field, opts) {
    var v = row[field.key];
    if (v === null || v === undefined) { return ''; }
    if (field.hasDomain && !(opts && opts.showDomainNames === false)) { return domainName(field, v); }
    if (v instanceof Date) { return isNaN(v.getTime()) ? '' : formatDate(v); }
    return v;
  }

  /**
   * Spreadsheet programs run cell text that starts with = + - @ (or tab / CR) as a
   * formula. Text values that start that way get a leading apostrophe. Real numbers
   * are left alone, so -12.5 stays a number.
   */
  function guardFormula(value) {
    if (typeof value !== 'string') { return value; }
    return /^[=+\-@\t\r]/.test(value) ? '\'' + value : value;
  }

  function csvCell(value) {
    var s = value === null || value === undefined ? '' : String(value);
    if (/[",\r\n]/.test(s) || /^\s|\s$/.test(s)) {
      return '"' + s.replace(/"/g, '""') + '"';
    }
    return s;
  }

  /**
   * CSV for the rows and fields given (the grid's visible columns, in grid order).
   * Starts with a UTF-8 byte order mark so Excel reads accented names correctly.
   */
  function toCsv(rows, fields, opts) {
    var lines = [];
    var header = [];
    var i, j;
    for (j = 0; j < fields.length; j++) { header.push(csvCell(guardFormula(fields[j].alias))); }
    lines.push(header.join(','));
    for (i = 0; i < rows.length; i++) {
      var cells = [];
      for (j = 0; j < fields.length; j++) {
        cells.push(csvCell(guardFormula(displayValue(rows[i], fields[j], opts))));
      }
      lines.push(cells.join(','));
    }
    return '\ufeff' + lines.join('\r\n') + '\r\n';
  }

  /**
   * Sheet data in the shape kendo.ooxml.Workbook takes: { sheets: [{ columns, rows,
   * title, freezePane, filter }] }. Dates stay dates (with a number format) and
   * numbers stay numbers, so Excel can sort and sum them.
   */
  function toWorkbookOptions(rows, fields, opts) {
    var o = opts || {};
    var columns = [];
    var headerCells = [];
    var i, j;
    for (j = 0; j < fields.length; j++) {
      columns.push({ autoWidth: true });
      headerCells.push({ value: String(fields[j].alias), bold: true, background: '#e8eef5' });
    }
    var sheetRows = [{ cells: headerCells, type: 'header' }];
    for (i = 0; i < rows.length; i++) {
      var cells = [];
      for (j = 0; j < fields.length; j++) {
        var f = fields[j];
        var raw = rows[i][f.key];
        var cell = {};
        if (raw === null || raw === undefined) {
          cell.value = null;
        } else if (f.hasDomain && o.showDomainNames !== false) {
          cell.value = guardFormula(String(domainName(f, raw)));
        } else if (raw instanceof Date) {
          cell.value = isNaN(raw.getTime()) ? null : raw;
          cell.format = o.excelDateFormat || 'yyyy-mm-dd hh:mm';
        } else if (typeof raw === 'number') {
          cell.value = raw;
        } else {
          cell.value = guardFormula(String(raw));
        }
        cells.push(cell);
      }
      sheetRows.push({ cells: cells, type: 'data' });
    }
    var title = String(o.sheetTitle || 'Sheet1').replace(/[\\\/\?\*\[\]:]/g, ' ').slice(0, 31) || 'Sheet1';
    return {
      sheets: [{
        title: title,
        columns: columns,
        rows: sheetRows,
        freezePane: { rowSplit: 1 },
        filter: fields.length ? { from: 0, to: fields.length - 1 } : undefined
      }]
    };
  }

  /** "Gas Pipelines" + now + "csv" -> "Gas_Pipelines_2026-12-26_1405.csv" */
  function exportFileName(label, ext, now) {
    var d = now || new Date();
    var base = String(label || 'table').replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '_').slice(0, 60) || 'table';
    return base + '_' + d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + '_' +
      pad(d.getHours()) + pad(d.getMinutes()) + '.' + ext;
  }

  return {
    formatDate: formatDate,
    displayValue: displayValue,
    guardFormula: guardFormula,
    csvCell: csvCell,
    toCsv: toCsv,
    toWorkbookOptions: toWorkbookOptions,
    exportFileName: exportFileName
  };
});
