/*
 * Turns what the Kendo grid asks for (filter, sort, search text) into ArcGIS
 * REST query parts: a where clause in standardized SQL and orderByFields.
 *
 * Pure module: no Dojo, jimu or esri code, so it can be tested in Node.
 *
 * Field names are never taken from the grid as they are. The grid works with
 * safe keys (f0, f1, ...) and every key is looked up in the field list the
 * widget built from the layer, so nothing the user types can reach the SQL as
 * a field name. Values are written as literals: strings quoted with '' doubled,
 * numbers checked to be finite, dates as timestamp '...' in UTC.
 */
define([], function () {

  var DAY_MS = 24 * 60 * 60 * 1000;

  function pad(n, len) {
    var s = String(n);
    while (s.length < (len || 2)) { s = '0' + s; }
    return s;
  }

  /** 'it''s' style literal. */
  function quoteString(value) {
    return '\'' + String(value).replace(/'/g, '\'\'') + '\'';
  }

  /** timestamp 'YYYY-MM-DD HH:MM:SS' in UTC (feature services store dates in UTC). */
  function timestampLiteral(date) {
    var d = date instanceof Date ? date : new Date(date);
    if (isNaN(d.getTime())) { return null; }
    return 'timestamp \'' + d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate()) + ' ' +
      pad(d.getUTCHours()) + ':' + pad(d.getUTCMinutes()) + ':' + pad(d.getUTCSeconds()) + '\'';
  }

  /** Local midnight of the day a date falls on (the Kendo date picker gives local dates). */
  function startOfLocalDay(date) {
    var d = date instanceof Date ? date : new Date(date);
    if (isNaN(d.getTime())) { return null; }
    return new Date(d.getFullYear(), d.getMonth(), d.getDate());
  }

  function nextLocalDay(day) {
    // Adding 24 h is wrong across a daylight saving change, so build the date again.
    return new Date(day.getFullYear(), day.getMonth(), day.getDate() + 1);
  }

  function toNumber(value) {
    if (typeof value === 'number') { return isFinite(value) ? value : null; }
    if (typeof value === 'boolean') { return value ? 1 : 0; }
    if (value === null || value === undefined) { return null; }
    var s = String(value).replace(/,/g, '').trim();
    if (!/^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(s)) { return null; }
    var n = Number(s);
    return isFinite(n) ? n : null;
  }

  /** Literal for one value of a field, or null when the value doesn't fit the field type. */
  function literalFor(field, value) {
    if (field.kendoType === 'number') {
      var n = toNumber(value);
      return n === null ? null : String(n);
    }
    if (field.kendoType === 'date') {
      return timestampLiteral(value);
    }
    if (field.kendoType === 'boolean') {
      return value === true || value === 'true' || value === 1 || value === '1' ? '1' : '0';
    }
    if (value === null || value === undefined) { return null; }
    return quoteString(value);
  }

  function upperLike(name, pattern) {
    return 'UPPER(' + name + ') LIKE ' + quoteString(pattern.toUpperCase());
  }

  function dateCondition(name, operator, value) {
    var day = startOfLocalDay(value);
    if (!day) { return null; }
    var from = timestampLiteral(day);
    var to = timestampLiteral(nextLocalDay(day));
    // A date picker value means a whole day, so "equal to May 1" matches any time on May 1.
    switch (operator) {
      case 'eq': return '(' + name + ' >= ' + from + ' AND ' + name + ' < ' + to + ')';
      case 'neq': return '(' + name + ' < ' + from + ' OR ' + name + ' >= ' + to + ' OR ' + name + ' IS NULL)';
      case 'lt': return name + ' < ' + from;
      case 'lte': return name + ' < ' + to;
      case 'gt': return name + ' >= ' + to;
      case 'gte': return name + ' >= ' + from;
      default: return null;
    }
  }

  var COMPARE = { eq: '=', neq: '<>', lt: '<', lte: '<=', gt: '>', gte: '>=' };

  /**
   * One Kendo filter condition { field, operator, value, ignoreCase } as SQL, or null
   * when it can't be expressed (unknown field, value of the wrong type).
   */
  function conditionToSql(cond, fieldsByKey) {
    var field = fieldsByKey[cond.field];
    if (!field) { return null; }
    var name = field.name;
    var op = String(cond.operator || 'eq').toLowerCase();
    var value = cond.value;

    if (op === 'isnull') { return name + ' IS NULL'; }
    if (op === 'isnotnull') { return name + ' IS NOT NULL'; }
    if (op === 'isnullorempty') { op = 'isempty'; }
    if (op === 'isnotnullorempty') { op = 'isnotempty'; }
    if (op === 'isempty') { return field.kendoType === 'string' ? '(' + name + ' IS NULL OR ' + name + ' = \'\')' : name + ' IS NULL'; }
    if (op === 'isnotempty') { return field.kendoType === 'string' ? '(' + name + ' IS NOT NULL AND ' + name + ' <> \'\')' : name + ' IS NOT NULL'; }

    if (field.kendoType === 'date' && !field.hasDomain) {
      return dateCondition(name, op, value);
    }

    if (field.kendoType === 'string' && !field.hasDomain) {
      if (value === null || value === undefined) { return null; }
      var text = String(value);
      var ignoreCase = cond.ignoreCase !== false;
      switch (op) {
        case 'contains': return upperLike(name, '%' + text + '%');
        case 'doesnotcontain': return '(' + name + ' IS NULL OR NOT ' + upperLike(name, '%' + text + '%') + ')';
        case 'startswith': return upperLike(name, text + '%');
        case 'endswith': return upperLike(name, '%' + text);
        case 'doesnotstartwith': return '(' + name + ' IS NULL OR NOT ' + upperLike(name, text + '%') + ')';
        case 'doesnotendwith': return '(' + name + ' IS NULL OR NOT ' + upperLike(name, '%' + text) + ')';
        case 'eq':
          return ignoreCase ? 'UPPER(' + name + ') = ' + quoteString(text.toUpperCase()) : name + ' = ' + quoteString(text);
        case 'neq':
          return '(' + name + ' IS NULL OR ' + (ignoreCase ? 'UPPER(' + name + ') <> ' + quoteString(text.toUpperCase()) : name + ' <> ' + quoteString(text)) + ')';
        default:
          if (COMPARE[op]) { return name + ' ' + COMPARE[op] + ' ' + quoteString(text); }
          return null;
      }
    }

    // Numbers, booleans, and coded-value domains (the grid filters those by their code).
    if (!COMPARE[op]) { return null; }
    var lit = field.hasDomain && field.kendoType === 'string' ? quoteString(value) : literalFor(field, value);
    if (lit === null) { return null; }
    if (op === 'neq') { return '(' + name + ' <> ' + lit + ' OR ' + name + ' IS NULL)'; }
    return name + ' ' + COMPARE[op] + ' ' + lit;
  }

  /**
   * A Kendo filter expression ({ logic, filters: [...] }, possibly nested, or a single
   * condition) as a where clause. Conditions that can't be expressed are left out and
   * counted in result.skipped, so the widget can say so.
   */
  function filterToWhere(filter, fieldsByKey) {
    var skipped = 0;
    function walk(f) {
      if (!f) { return ''; }
      if (f.filters && f.filters.length !== undefined) {
        var logic = String(f.logic || 'and').toLowerCase() === 'or' ? ' OR ' : ' AND ';
        var parts = [];
        for (var i = 0; i < f.filters.length; i++) {
          var p = walk(f.filters[i]);
          if (p) { parts.push(p); }
        }
        if (!parts.length) { return ''; }
        return parts.length === 1 ? parts[0] : '(' + parts.join(logic) + ')';
      }
      if (f.field === undefined) { return ''; }
      var sql = conditionToSql(f, fieldsByKey);
      if (!sql) { skipped++; return ''; }
      return sql;
    }
    var where = walk(filter);
    return { where: where, skipped: skipped };
  }

  /**
   * Kendo sort descriptors [{ field, dir }] as orderByFields. The object ID field is
   * added last so paging is stable when the sorted values repeat.
   */
  function sortToOrderBy(sort, fieldsByKey, objectIdField) {
    var out = [];
    var seen = {};
    var list = sort ? (sort.length !== undefined ? sort : [sort]) : [];
    for (var i = 0; i < list.length; i++) {
      var s = list[i];
      var field = s && fieldsByKey[s.field];
      if (!field || seen[field.name] || !s.dir) { continue; }
      seen[field.name] = true;
      out.push(field.name + (String(s.dir).toLowerCase() === 'desc' ? ' DESC' : ' ASC'));
    }
    if (objectIdField && !seen[objectIdField]) { out.push(objectIdField + ' ASC'); }
    return out;
  }

  /**
   * Free-text search over the search fields: text fields by "contains" (any case),
   * number fields by equality when the text is a number.
   */
  function searchToWhere(text, searchFields) {
    var t = String(text === null || text === undefined ? '' : text).trim();
    if (!t || !searchFields || !searchFields.length) { return ''; }
    var n = toNumber(t);
    var parts = [];
    for (var i = 0; i < searchFields.length; i++) {
      var f = searchFields[i];
      if (f.kendoType === 'string') {
        parts.push(upperLike(f.name, '%' + t + '%'));
      } else if (f.kendoType === 'number' && n !== null) {
        parts.push(f.name + ' = ' + n);
      }
    }
    if (!parts.length) { return '1=0'; }
    return parts.length === 1 ? parts[0] : '(' + parts.join(' OR ') + ')';
  }

  /** Joins where clauses with AND, skipping empty ones. '1=1' when nothing is left. */
  function combineWhere(parts) {
    var list = [];
    for (var i = 0; i < parts.length; i++) {
      var p = parts[i] && String(parts[i]).trim();
      if (p && p !== '1=1') { list.push(p); }
    }
    if (!list.length) { return '1=1'; }
    if (list.length === 1) { return list[0]; }
    return '(' + list.join(') AND (') + ')';
  }

  return {
    DAY_MS: DAY_MS,
    quoteString: quoteString,
    timestampLiteral: timestampLiteral,
    toNumber: toNumber,
    literalFor: literalFor,
    conditionToSql: conditionToSql,
    filterToWhere: filterToWhere,
    sortToOrderBy: sortToOrderBy,
    searchToWhere: searchToWhere,
    combineWhere: combineWhere
  };
});
