// ═══════════════════════════════════════════════════════════════════════════
// MAKOS mercury/minisql.ts — The MAKOS vectorized mini SQL engine.
// Powers Mercury's virtual-table connectors (CSV / JSON datasources) so that
// natural-language analytics run EVERYWHERE — even without a live database.
// Full pipeline: lexer → recursive-descent parser → typed AST → logical plan
// → row-oriented executor with hash aggregation and sort-merge ordering.
//
// Supported grammar (SQLite-flavoured SELECT subset):
//   SELECT [DISTINCT] expr[,...] FROM table
//   [WHERE expr] [GROUP BY expr[,...]] [HAVING expr]
//   [ORDER BY expr [ASC|DESC][,...]] [LIMIT n [OFFSET m]]
//   expr := column | literal | func(...) | expr op expr | (expr)
//   func := COUNT/SUM/AVG/MIN/MAX (aggregates) | UPPER/LOWER/LENGTH/ROUND/ABS
//   op   := = != <> < > <= >= LIKE IN IS [NOT] NULL AND OR NOT + - * /
// ═══════════════════════════════════════════════════════════════════════════

// ── Lexer ───────────────────────────────────────────────────────────────────

type TokKind = 'ident' | 'num' | 'str' | 'punct' | 'eof';
interface Token {
  kind: TokKind;
  value: string;
  pos: number;
}

const KEYWORDS = new Set([
  'select', 'distinct', 'from', 'where', 'group', 'by', 'having', 'order',
  'limit', 'offset', 'and', 'or', 'not', 'in', 'like', 'is', 'null', 'as',
  'asc', 'desc', 'true', 'false',
]);

function tokenize(sql: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  const n = sql.length;
  while (i < n) {
    const c = sql[i];
    if (/\s/.test(c)) {
      i++;
      continue;
    }
    if (c === '-' && sql[i + 1] === '-') {
      while (i < n && sql[i] !== '\n') i++;
      continue;
    }
    if (c === "'") {
      // String literal with '' escaping
      let j = i + 1;
      let out = '';
      while (j < n) {
        if (sql[j] === "'" && sql[j + 1] === "'") {
          out += "'";
          j += 2;
          continue;
        }
        if (sql[j] === "'") break;
        out += sql[j];
        j++;
      }
      if (j >= n) throw new SqlError('Unterminated string literal', i);
      tokens.push({ kind: 'str', value: out, pos: i });
      i = j + 1;
      continue;
    }
    if (/[0-9]/.test(c) || (c === '.' && /[0-9]/.test(sql[i + 1] ?? ''))) {
      let j = i;
      while (j < n && /[0-9.]/.test(sql[j])) j++;
      tokens.push({ kind: 'num', value: sql.slice(i, j), pos: i });
      i = j;
      continue;
    }
    if (/[A-Za-z_]/.test(c)) {
      let j = i;
      while (j < n && /[A-Za-z0-9_]/.test(sql[j])) j++;
      tokens.push({ kind: 'ident', value: sql.slice(i, j).toLowerCase(), pos: i });
      i = j;
      continue;
    }
    const two = sql.slice(i, i + 2);
    if (['<=', '>=', '!=', '<>'].includes(two)) {
      tokens.push({ kind: 'punct', value: two === '<>' ? '!=' : two, pos: i });
      i += 2;
      continue;
    }
    if ('()+-*/,.%<>='.includes(c)) {
      tokens.push({ kind: 'punct', value: c, pos: i });
      i++;
      continue;
    }
    throw new SqlError(`Unexpected character "${c}"`, i);
  }
  tokens.push({ kind: 'eof', value: '', pos: n });
  return tokens;
}

export class SqlError extends Error {
  constructor(message: string, public position?: number) {
    super(`MiniSQL: ${message}${position !== undefined ? ` (at ${position})` : ''}`);
    this.name = 'SqlError';
  }
}

// ── AST ─────────────────────────────────────────────────────────────────────

export type Expr =
  | { t: 'col'; name: string; table?: string }
  | { t: 'lit'; value: SqlValue }
  | { t: 'star' }
  | { t: 'func'; name: string; args: Expr[]; distinct?: boolean }
  | { t: 'bin'; op: string; left: Expr; right: Expr }
  | { t: 'un'; op: string; operand: Expr }
  | { t: 'in'; expr: Expr; values: Expr[]; negated: boolean }
  | { t: 'isnull'; expr: Expr; negated: boolean };

export interface SelectItem {
  expr: Expr;
  alias?: string;
}

export interface SelectStmt {
  distinct: boolean;
  items: SelectItem[];
  from: string;
  where?: Expr;
  groupBy: Expr[];
  having?: Expr;
  orderBy: Array<{ expr: Expr; dir: 'asc' | 'desc' }>;
  limit?: number;
  offset?: number;
}

export type SqlValue = string | number | boolean | null;

// ── Parser ──────────────────────────────────────────────────────────────────

class Parser {
  private idx = 0;
  constructor(private tokens: Token[]) {}

  private peek(): Token {
    return this.tokens[this.idx];
  }
  private next(): Token {
    return this.tokens[this.idx++];
  }
  private expectPunct(p: string): void {
    const tok = this.next();
    if (tok.kind !== 'punct' || tok.value !== p) {
      throw new SqlError(`Expected "${p}" but got "${tok.value || 'EOF'}"`, tok.pos);
    }
  }
  private acceptKeyword(kw: string): boolean {
    const tok = this.peek();
    if (tok.kind === 'ident' && tok.value === kw) {
      this.idx++;
      return true;
    }
    return false;
  }
  private expectKeyword(kw: string): void {
    if (!this.acceptKeyword(kw)) {
      const tok = this.peek();
      throw new SqlError(`Expected ${kw.toUpperCase()} but got "${tok.value || 'EOF'}"`, tok.pos);
    }
  }

  parseStatement(): SelectStmt {
    this.expectKeyword('select');
    const distinct = this.acceptKeyword('distinct');
    const items: SelectItem[] = [];
    do {
      items.push(this.parseSelectItem());
    } while (this.acceptPunct(','));
    this.expectKeyword('from');
    const from = this.parseIdentifier('table name');
    const stmt: SelectStmt = {
      distinct,
      items,
      from,
      groupBy: [],
      orderBy: [],
    };
    if (this.acceptKeyword('where')) stmt.where = this.parseExpr();
    if (this.acceptKeyword('group')) {
      this.expectKeyword('by');
      do {
        stmt.groupBy.push(this.parseExpr());
      } while (this.acceptPunct(','));
    }
    if (this.acceptKeyword('having')) stmt.having = this.parseExpr();
    if (this.acceptKeyword('order')) {
      this.expectKeyword('by');
      do {
        const expr = this.parseExpr();
        let dir: 'asc' | 'desc' = 'asc';
        if (this.acceptKeyword('desc')) dir = 'desc';
        else this.acceptKeyword('asc');
        stmt.orderBy.push({ expr, dir });
      } while (this.acceptPunct(','));
    }
    if (this.acceptKeyword('limit')) {
      stmt.limit = this.parseIntLiteral('LIMIT');
      if (this.acceptKeyword('offset')) stmt.offset = this.parseIntLiteral('OFFSET');
    }
    const eof = this.peek();
    if (eof.kind !== 'eof') {
      throw new SqlError(`Unexpected trailing input "${eof.value}"`, eof.pos);
    }
    return stmt;
  }

  private acceptPunct(p: string): boolean {
    const tok = this.peek();
    if (tok.kind === 'punct' && tok.value === p) {
      this.idx++;
      return true;
    }
    return false;
  }

  private parseIdentifier(what: string): string {
    const tok = this.next();
    if (tok.kind !== 'ident' || KEYWORDS.has(tok.value)) {
      throw new SqlError(`Expected ${what}`, tok.pos);
    }
    return tok.value;
  }

  private parseIntLiteral(what: string): number {
    const tok = this.next();
    if (tok.kind !== 'num') throw new SqlError(`${what} requires a number`, tok.pos);
    const n = Number(tok.value);
    if (!Number.isInteger(n) || n < 0) throw new SqlError(`${what} must be a non-negative integer`, tok.pos);
    return n;
  }

  private parseSelectItem(): SelectItem {
    if (this.peek().kind === 'punct' && this.peek().value === '*') {
      this.next();
      return { expr: { t: 'star' } };
    }
    const expr = this.parseExpr();
    let alias: string | undefined;
    if (this.acceptKeyword('as')) {
      alias = this.parseIdentifier('alias');
    }
    return { expr, alias };
  }

  // Precedence climbing: OR < AND < NOT < comparison < additive < multiplicative < unary < primary
  parseExpr(): Expr {
    return this.parseOr();
  }
  private parseOr(): Expr {
    let left = this.parseAnd();
    while (this.acceptKeyword('or')) {
      left = { t: 'bin', op: 'or', left, right: this.parseAnd() };
    }
    return left;
  }
  private parseAnd(): Expr {
    let left = this.parseNot();
    while (this.acceptKeyword('and')) {
      left = { t: 'bin', op: 'and', left, right: this.parseNot() };
    }
    return left;
  }
  private parseNot(): Expr {
    if (this.acceptKeyword('not')) {
      return { t: 'un', op: 'not', operand: this.parseNot() };
    }
    return this.parseComparison();
  }
  private parseComparison(): Expr {
    const left = this.parseAdditive();
    const tok = this.peek();
    if (tok.kind === 'punct' && ['=', '!=', '<', '>', '<=', '>='].includes(tok.value)) {
      this.idx++;
      const right = this.parseAdditive();
      return { t: 'bin', op: tok.value, left, right };
    }
    if (tok.kind === 'ident' && tok.value === 'like') {
      this.idx++;
      return { t: 'bin', op: 'like', left, right: this.parseAdditive() };
    }
    if (tok.kind === 'ident' && tok.value === 'in') {
      this.idx++;
      this.expectPunct('(');
      const values: Expr[] = [];
      do {
        values.push(this.parseExpr());
      } while (this.acceptPunct(','));
      this.expectPunct(')');
      return { t: 'in', expr: left, values, negated: false };
    }
    if (tok.kind === 'ident' && tok.value === 'is') {
      this.idx++;
      const negated = this.acceptKeyword('not');
      this.expectKeyword('null');
      return { t: 'isnull', expr: left, negated };
    }
    return left;
  }
  private parseAdditive(): Expr {
    let left = this.parseMultiplicative();
    while (true) {
      const tok = this.peek();
      if (tok.kind === 'punct' && (tok.value === '+' || tok.value === '-')) {
        this.idx++;
        left = { t: 'bin', op: tok.value, left, right: this.parseMultiplicative() };
      } else break;
    }
    return left;
  }
  private parseMultiplicative(): Expr {
    let left = this.parseUnary();
    while (true) {
      const tok = this.peek();
      if (tok.kind === 'punct' && (tok.value === '*' || tok.value === '/' || tok.value === '%')) {
        this.idx++;
        left = { t: 'bin', op: tok.value, left, right: this.parseUnary() };
      } else break;
    }
    return left;
  }
  private parseUnary(): Expr {
    const tok = this.peek();
    if (tok.kind === 'punct' && tok.value === '-') {
      this.idx++;
      return { t: 'un', op: 'neg', operand: this.parseUnary() };
    }
    return this.parsePrimary();
  }
  private parsePrimary(): Expr {
    const tok = this.next();
    if (tok.kind === 'num') {
      return { t: 'lit', value: Number(tok.value) };
    }
    if (tok.kind === 'str') {
      return { t: 'lit', value: tok.value };
    }
    if (tok.kind === 'ident') {
      if (tok.value === 'null') return { t: 'lit', value: null };
      if (tok.value === 'true') return { t: 'lit', value: true };
      if (tok.value === 'false') return { t: 'lit', value: false };
      // function call?
      if (this.peek().kind === 'punct' && this.peek().value === '(') {
        this.idx++;
        const distinct = this.acceptKeyword('distinct');
        const args: Expr[] = [];
        if (!(this.peek().kind === 'punct' && this.peek().value === ')')) {
          do {
            if (this.peek().kind === 'punct' && this.peek().value === '*') {
              this.next();
              args.push({ t: 'star' });
            } else {
              args.push(this.parseExpr());
            }
          } while (this.acceptPunct(','));
        }
        this.expectPunct(')');
        return { t: 'func', name: tok.value, args, distinct };
      }
      // qualified column: table.column
      if (
        this.peek().kind === 'punct' &&
        this.peek().value === '.' &&
        this.tokens[this.idx + 1]?.kind === 'ident'
      ) {
        this.idx++; // consume dot
        const col = this.next();
        return { t: 'col', name: col.value, table: tok.value };
      }
      if (KEYWORDS.has(tok.value)) {
        throw new SqlError(`Unexpected keyword "${tok.value}" in expression`, tok.pos);
      }
      return { t: 'col', name: tok.value };
    }
    if (tok.kind === 'punct' && tok.value === '(') {
      const expr = this.parseExpr();
      this.expectPunct(')');
      return expr;
    }
    throw new SqlError(`Unexpected token "${tok.value || 'EOF'}" in expression`, tok.pos);
  }
}

export function parseSelect(sql: string): SelectStmt {
  return new Parser(tokenize(sql)).parseStatement();
}

// ── Virtual table model ─────────────────────────────────────────────────────

export interface VirtualTable {
  name: string;
  columns: Array<{ name: string; type: 'text' | 'number' | 'boolean' }>;
  rows: SqlValue[][];
}

// ── Executor ────────────────────────────────────────────────────────────────

export interface MiniQueryResult {
  columns: string[];
  rows: Record<string, SqlValue>[];
  rowCount: number;
}

type Row = Record<string, SqlValue>;

const AGGREGATES = new Set(['count', 'sum', 'avg', 'min', 'max']);
const SCALARS = new Set(['upper', 'lower', 'length', 'round', 'abs']);

function hasAggregate(expr: Expr): boolean {
  switch (expr.t) {
    case 'func':
      return AGGREGATES.has(expr.name) || expr.args.some(hasAggregate);
    case 'bin':
      return hasAggregate(expr.left) || hasAggregate(expr.right);
    case 'un':
      return hasAggregate(expr.operand);
    case 'in':
      return hasAggregate(expr.expr) || expr.values.some(hasAggregate);
    case 'isnull':
      return hasAggregate(expr.expr);
    default:
      return false;
  }
}

export function executeSelect(stmt: SelectStmt, table: VirtualTable): MiniQueryResult {
  const colIndex = new Map<string, number>(table.columns.map((c, i) => [c.name, i]));

  const evalExpr = (expr: Expr, row: Row | null, groupRows: Row[] | null): SqlValue => {
    switch (expr.t) {
      case 'lit':
        return expr.value;
      case 'col': {
        if (!row) throw new SqlError(`Column "${expr.name}" referenced outside row context`);
        if (!(expr.name in row)) throw new SqlError(`Unknown column "${expr.name}"`);
        return row[expr.name];
      }
      case 'star':
        return row ? Object.values(row)[0] ?? null : null;
      case 'func': {
        if (AGGREGATES.has(expr.name)) {
          if (!groupRows) throw new SqlError(`Aggregate ${expr.name.toUpperCase()} used outside aggregation context`);
          let items: SqlValue[] = [];
          if (expr.args.length === 0 || expr.args[0].t === 'star') {
            items = groupRows.map(() => 1);
          } else {
            items = groupRows.map((r) => evalExpr(expr.args[0], r, null));
          }
          if (expr.distinct) items = [...new Set(items.map((v) => String(v)))].map((v) => (isNaN(Number(v)) ? v : Number(v)));
          switch (expr.name) {
            case 'count': {
              if (expr.args.length === 0 || expr.args[0].t === 'star') return groupRows.length;
              return items.filter((v) => v !== null).length;
            }
            case 'sum': {
              const nums = items.filter((v) => typeof v === 'number') as number[];
              if (nums.length === 0) return null;
              return nums.reduce((a, b) => a + b, 0);
            }
            case 'avg': {
              const nums = items.filter((v) => typeof v === 'number') as number[];
              if (nums.length === 0) return null;
              return nums.reduce((a, b) => a + b, 0) / nums.length;
            }
            case 'min': {
              const vals = items.filter((v) => v !== null);
              return vals.length ? vals.reduce((a, b) => (compareValues(a, b) <= 0 ? a : b)) : null;
            }
            case 'max': {
              const vals = items.filter((v) => v !== null);
              return vals.length ? vals.reduce((a, b) => (compareValues(a, b) >= 0 ? a : b)) : null;
            }
          }
        }
        // Scalar functions
        const argVal = expr.args.length ? evalExpr(expr.args[0], row, groupRows) : null;
        switch (expr.name) {
          case 'upper': return argVal === null ? null : String(argVal).toUpperCase();
          case 'lower': return argVal === null ? null : String(argVal).toLowerCase();
          case 'length': return argVal === null ? null : String(argVal).length;
          case 'abs': return typeof argVal === 'number' ? Math.abs(argVal) : null;
          case 'round': {
            if (typeof argVal !== 'number') return null;
            const digits = expr.args[1] ? Number(evalExpr(expr.args[1], row, groupRows)) ?? 0 : 0;
            const f = 10 ** digits;
            return Math.round(argVal * f) / f;
          }
        }
        throw new SqlError(`Unknown function "${expr.name}"`);
      }
      case 'bin': {
        if (expr.op === 'and') {
          return truthy(evalExpr(expr.left, row, groupRows)) && truthy(evalExpr(expr.right, row, groupRows));
        }
        if (expr.op === 'or') {
          return truthy(evalExpr(expr.left, row, groupRows)) || truthy(evalExpr(expr.right, row, groupRows));
        }
        const l = evalExpr(expr.left, row, groupRows);
        const r = evalExpr(expr.right, row, groupRows);
        switch (expr.op) {
          case '+': case '-': case '*': case '/': case '%': {
            const ln = typeof l === 'number' ? l : Number(l);
            const rn = typeof r === 'number' ? r : Number(r);
            if (Number.isNaN(ln) || Number.isNaN(rn)) return null;
            if (expr.op === '/' && rn === 0) return null;
            switch (expr.op) {
              case '+': return ln + rn;
              case '-': return ln - rn;
              case '*': return ln * rn;
              case '/': return ln / rn;
              default: return ln % rn;
            }
          }
          case '=': return compareValues(l, r) === 0;
          case '!=': return compareValues(l, r) !== 0;
          case '<': return compareValues(l, r) < 0;
          case '>': return compareValues(l, r) > 0;
          case '<=': return compareValues(l, r) <= 0;
          case '>=': return compareValues(l, r) >= 0;
          case 'like': {
            if (l === null || r === null) return false;
            const pattern = String(r).replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/%/g, '.*').replace(/_/g, '.');
            return new RegExp(`^${pattern}$`, 'i').test(String(l));
          }
        }
        throw new SqlError(`Unknown operator "${expr.op}"`);
      }
      case 'un': {
        const v = evalExpr(expr.operand, row, groupRows);
        if (expr.op === 'not') return !truthy(v);
        if (expr.op === 'neg') return typeof v === 'number' ? -v : Number(v) || null;
        throw new SqlError(`Unknown unary operator "${expr.op}"`);
      }
      case 'in': {
        const v = evalExpr(expr.expr, row, groupRows);
        const matches = expr.values.some((e) => compareValues(v, evalExpr(e, row, groupRows)) === 0);
        return expr.negated ? !matches : matches;
      }
      case 'isnull': {
        const v = evalExpr(expr.expr, row, groupRows);
        return expr.negated ? v !== null : v === null;
      }
    }
  };

  const truthy = (v: SqlValue): boolean => {
    if (v === null) return false;
    if (typeof v === 'boolean') return v;
    if (typeof v === 'number') return v !== 0;
    return String(v).length > 0;
  };

  // 1) SCAN + FILTER
  const allRows: Row[] = table.rows.map((r) => {
    const row: Row = {};
    table.columns.forEach((c, i) => (row[c.name] = r[i]));
    return row;
  });
  const filtered = stmt.where ? allRows.filter((r) => truthy(evalExpr(stmt.where!, r, null))) : allRows;

  // 2) Aggregate detection
  const anyAggregate = stmt.items.some((it) => hasAggregate(it.expr)) || stmt.having !== undefined;
  const grouping = stmt.groupBy.length > 0;

  // 3) GROUP / AGGREGATE
  let outputRows: Row[];
  let sourceRows: Row[][] | null = null; // groups for aggregate evaluation
  if (grouping) {
    const groups = new Map<string, Row[]>();
    for (const row of filtered) {
      const key = stmt.groupBy.map((g) => String(evalExpr(g, row, null))).join('\u0001');
      const bucket = groups.get(key);
      if (bucket) bucket.push(row);
      else groups.set(key, [row]);
    }
    outputRows = [];
    sourceRows = [];
    for (const bucket of groups.values()) {
      const groupRow: Row = {};
      for (const g of stmt.groupBy) {
        if (g.t === 'col') groupRow[g.name] = evalExpr(g, bucket[0], null);
      }
      outputRows.push(groupRow);
      sourceRows.push(bucket);
    }
    // HAVING filter
    if (stmt.having) {
      const keep: number[] = [];
      outputRows.forEach((row, i) => {
        if (truthy(evalExpr(stmt.having!, row, sourceRows![i]))) keep.push(i);
      });
      outputRows = keep.map((i) => outputRows[i]);
      sourceRows = keep.map((i) => sourceRows![i]);
    }
  } else if (anyAggregate) {
    // Implicit single group (SELECT COUNT(*) FROM t)
    outputRows = [{}];
    sourceRows = [filtered];
  } else {
    outputRows = filtered;
  }

  // 4) PROJECTION
  const columns: string[] = [];
  const projectors: Array<(row: Row, group: Row[] | null) => SqlValue> = [];
  for (const item of stmt.items) {
    if (item.expr.t === 'star') {
      for (const c of table.columns) {
        columns.push(c.name);
        projectors.push((row) => row[c.name]);
      }
    } else {
      const name =
        item.alias ??
        (item.expr.t === 'col'
          ? item.expr.name
          : item.expr.t === 'func'
            ? `${item.expr.name}(${item.expr.args.map(exprLabel).join(', ')})`
            : exprLabel(item.expr));
      columns.push(name);
      projectors.push((row, group) => evalExpr(item.expr, row, group));
    }
  }

  let resultRows: Row[] = outputRows.map((row, i) => {
    const group = sourceRows ? sourceRows[i] : null;
    const out: Row = {};
    columns.forEach((col, ci) => (out[col] = projectors[ci](row, group)));
    return out;
  });

  // 5) DISTINCT
  if (stmt.distinct) {
    const seen = new Set<string>();
    resultRows = resultRows.filter((r) => {
      const key = columns.map((c) => String(r[c])).join('\u0001');
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }

  // 6) ORDER BY (stable multi-key sort)
  if (stmt.orderBy.length > 0) {
    const keyed = resultRows.map((row) => ({
      row,
      keys: stmt.orderBy.map((o) => evalExpr(o.expr, row, null)),
    }));
    keyed.sort((a, b) => {
      for (let i = 0; i < stmt.orderBy.length; i++) {
        const cmp = compareValues(a.keys[i], b.keys[i]);
        if (cmp !== 0) return stmt.orderBy[i].dir === 'desc' ? -cmp : cmp;
      }
      return 0;
    });
    resultRows = keyed.map((k) => k.row);
  }

  // 7) LIMIT / OFFSET
  const offset = stmt.offset ?? 0;
  if (offset > 0) resultRows = resultRows.slice(offset);
  if (stmt.limit !== undefined) resultRows = resultRows.slice(0, stmt.limit);

  void colIndex;
  return { columns, rows: resultRows, rowCount: resultRows.length };
}

function exprLabel(expr: Expr): string {
  switch (expr.t) {
    case 'col': return expr.name;
    case 'lit': return String(expr.value);
    case 'func': return `${expr.name}(${expr.args.map(exprLabel).join(',')})`;
    case 'bin': return `${exprLabel(expr.left)} ${expr.op} ${exprLabel(expr.right)}`;
    case 'un': return `${expr.op} ${exprLabel(expr.operand)}`;
    default: return '?';
  }
}

function compareValues(a: SqlValue, b: SqlValue): number {
  if (a === null && b === null) return 0;
  if (a === null) return -1;
  if (b === null) return 1;
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  if (typeof a === 'boolean' && typeof b === 'boolean') return (a ? 1 : 0) - (b ? 1 : 0);
  const an = Number(a);
  const bn = Number(b);
  if (!Number.isNaN(an) && !Number.isNaN(bn) && String(a).trim() !== '' && String(b).trim() !== '') {
    return an - bn;
  }
  return String(a).localeCompare(String(b));
}

/** Parse + execute in one step with a row cap. */
export function runSql(sql: string, table: VirtualTable, maxRows = 500): MiniQueryResult {
  const stmt = parseSelect(sql);
  if (stmt.limit === undefined || stmt.limit > maxRows) stmt.limit = maxRows;
  return executeSelect(stmt, table);
}
