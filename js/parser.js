// STAGE 2: the parser. Turns the flat list of tokens into a syntax tree that shows what belongs to what.
//   2 + 3 * 4  ->  Binary(+, 2, Binary(*, 3, 4))
//
// It is a "recursive descent" parser: one small function per grammar rule. For expressions, each function
// handles one level of precedence and calls the next-tighter level for its operands:
//   or < and < not < comparison < range (..) < + - < * / % < minus sign < ^ < calls and [ ] < single values
"use strict";
(function () {
  const { StitchError, closest, KEYWORDS } = Backstitch;

  const OTHER_LANGUAGES = {
    function: "`fn name() { }`", def: "`fn name() { }`", func: "`fn name() { }`",
    var: "`let name = value`", const: "`let name = value`", int: "`let name = value`",
    double: "`let name = value`", String: "`let name = value`", boolean: "`let name = value`",
    elif: "`else if`", elseif: "`else if`", foreach: "`for item in list { }`",
  };
  const COMPARE = ["==", "!=", "<", "<=", ">", ">="];

  Backstitch.parse = function (source) {
    const tokens = Backstitch.lex(source);
    let at = 0;

    // ---- helpers for looking at tokens ----
    const peek = () => tokens[at];
    const next = () => tokens[at++];
    const is = (value) => {
      const t = peek();
      return (t.type === "symbol" || t.type === "keyword") && t.value === value;
    };
    const accept = (value) => (is(value) ? next() : null);
    const skipNewlines = () => { while (peek().type === "newline") at++; };
    const show = (t) => t.type === "end" ? "the end of the program" : t.type === "newline" ? "the end of the line"
      : t.type === "string" ? "some text" : `\`${t.value}\``;
    const fail = (message, span, hint) => { throw new StitchError("grammar", message, span, hint); };
    const join = (a, b) => ({ line: a.line, col: a.col, start: a.start, end: b.end });

    function expect(value, why, hint) {
      if (is(value)) return next();
      fail(`I expected \`${value}\` ${why}, but found ${show(peek())}`, peek().span, hint);
    }
    function expectName(why) {
      const t = peek();
      if (t.type === "name") return next();
      fail(`I expected a name ${why}, but found ${show(t)}`, t.span,
        t.type === "keyword" ? `\`${t.value}\` is a special word here, so pick a different name` : "names use letters, digits and _");
    }

    // ---- statements ----
    function program() {
      const body = [];
      skipNewlines();
      while (peek().type !== "end") {
        if (is("}")) fail("This `}` has no matching `{`", peek().span, "delete it, or add the missing `{`");
        body.push(statement());
        endOfLine();
        skipNewlines();
      }
      return { type: "Program", body, span: { line: 1, col: 1, start: 0, end: source.length }, end: peek().span };
    }

    function endOfLine() {
      const t = peek();
      if (t.type === "newline" || t.type === "end" || is("}")) return;
      const before = tokens[at - 1];
      if (is("=")) fail("I can't store a value in this", before.span, "the left side of `=` must be a name or a list item like `list[0]`");
      if (is("{") && before.type !== "newline") fail("I didn't expect `{` here", t.span, "blocks follow `if`, `else`, `while`, `for` or `fn`");
      if (before.type === "name") {
        fail(`I expected the line to end here, but found ${show(t)}`, t.span, `if \`${before.value}\` is a function, call it with brackets: \`${before.value}(...)\``);
      }
      fail(`I expected the line to end here, but found ${show(t)}`, t.span, "put each step on its own line");
    }

    function block(owner) {
      const open = expect("{", `to start the block of this \`${owner}\``,
        is("=") ? "use `==` to compare; a single `=` stores a value" : `write \`${owner} ... { }\``);
      const body = [];
      skipNewlines();
      while (!is("}")) {
        if (peek().type === "end") fail("This `{` is never closed", open.span, "add a `}` where the block ends");
        body.push(statement());
        endOfLine();
        skipNewlines();
      }
      const close = next();
      return { type: "Block", body, span: join(open.span, close.span), end: close.span };
    }

    function statement() {
      const t = peek();
      if (t.type === "keyword") {
        switch (t.value) {
          case "let": return letStatement();
          case "if": return ifStatement();
          case "while": {
            next();
            const test = expression(), body = block("while");
            return { type: "While", test, body, span: join(t.span, body.span) };
          }
          case "for": {
            next();
            const name = expectName("for the loop variable");
            expect("in", "after the loop variable", "write `for i in 1..10 { }` or `for item in list { }`");
            const iterable = expression(), body = block("for");
            return { type: "For", name: name.value, nameSpan: name.span, iterable, body, span: join(t.span, body.span) };
          }
          case "return": {
            next();
            const empty = peek().type === "newline" || peek().type === "end" || is("}");
            const value = empty ? null : expression();
            return { type: "Return", value, span: value ? join(t.span, value.span) : t.span };
          }
          case "break": next(); return { type: "Break", span: t.span };
          case "continue": next(); return { type: "Continue", span: t.span };
          case "else": fail("This `else` has no `if` before it", t.span, "`else` goes right after the `}` of an `if`");
        }
        if (t.value === "fn" && tokens[at + 1].type === "name") return functionLiteral(true);
      }
      if (t.type === "name") {
        const after = tokens[at + 1];
        if (["name", "number", "string"].includes(after.type) || (after.type === "keyword" && after.value !== "and" && after.value !== "or")) {
          if (Object.hasOwn(OTHER_LANGUAGES, t.value)) fail(`\`${t.value}\` isn't used here`, t.span, `write ${OTHER_LANGUAGES[t.value]}`);
          const word = closest(t.value, KEYWORDS);
          if (word && !Object.hasOwn(Backstitch.builtins, t.value)) fail(`I don't understand \`${t.value}\` here`, t.span, `did you mean \`${word}\`?`);
        }
      }
      return assignmentOrCall();
    }

    function letStatement() {
      const start = next();
      const name = expectName("after `let`");
      expect("=", `after \`let ${name.value}\``, `give it a first value, like \`let ${name.value} = 0\``);
      const value = expression();
      return { type: "Let", name: name.value, nameSpan: name.span, value, span: join(start.span, value.span) };
    }

    function ifStatement() {
      const start = next();
      const test = expression();
      const then = block("if");
      let otherwise = null;
      const mark = at;
      skipNewlines();             // `else` may sit on the line after the }
      if (accept("else")) otherwise = is("if") ? ifStatement() : block("else");
      else at = mark;
      return { type: "If", test, then, otherwise, span: join(start.span, (otherwise || then).span) };
    }

    function assignmentOrCall() {
      const left = expression();
      const op = ["=", "+=", "-=", "*=", "/="].find(is);
      if (op) {
        const symbol = next();
        if (left.type !== "Name" && left.type !== "Index") {
          fail("I can't store a value in this", left.span, "the left side of `=` must be a name or a list item like `list[0]`");
        }
        const value = expression();
        return { type: "Assign", target: left, op, value, opSpan: symbol.span, span: join(left.span, value.span) };
      }
      if (left.type === "Call") return { type: "ExpressionStatement", expression: left, span: left.span };
      if (left.type === "Binary" && left.op === "==") {
        fail("This compares two values but does nothing with the answer", left.span, "use a single `=` to store a value");
      }
      if (peek().type === "newline" || peek().type === "end" || is("}")) {
        fail("This line works out a value but does nothing with it", left.span,
          left.type === "Name" ? `add \`( )\` to call it, or show it with \`print(${left.name})\`` : "show it with `print(...)`, or store it with `let`");
      }
      return { type: "ExpressionStatement", expression: left, span: left.span };   // endOfLine() reports the problem
    }

    // ---- expressions, loosest first ----
    function binaryLevel(ops, tighter, type) {
      let left = tighter();
      for (;;) {
        const op = ops.find(is);
        if (!op) return left;
        next();
        skipNewlines();           // a line may continue after an operator
        const right = tighter();
        left = { type, op, left, right, span: join(left.span, right.span) };
      }
    }
    const expression = () => binaryLevel(["or"], andLevel, "Logic");
    const andLevel = () => binaryLevel(["and"], notLevel, "Logic");

    function notLevel() {
      const t = accept("not");
      if (!t) return comparison();
      const value = notLevel();
      return { type: "Unary", op: "not", value, span: join(t.span, value.span) };
    }

    function comparison() {
      const left = range();
      const op = COMPARE.find(is);
      if (!op) return left;
      next();
      skipNewlines();
      const right = range();
      if (COMPARE.some(is)) {
        fail("Comparisons can't be chained", peek().span, "split it with `and`, like `1 < x and x < 5`");
      }
      return { type: "Binary", op, left, right, span: join(left.span, right.span) };
    }

    function range() {
      const from = sum();
      if (!accept("..")) return from;
      const to = sum();
      return { type: "Range", from, to, span: join(from.span, to.span) };
    }

    const sum = () => binaryLevel(["+", "-"], product, "Binary");
    const product = () => binaryLevel(["*", "/", "%"], unary, "Binary");

    function unary() {
      const t = accept("-");
      if (!t) return power();
      const value = unary();
      return { type: "Unary", op: "-", value, span: join(t.span, value.span) };
    }

    function power() {
      const base = postfix();
      if (!accept("^")) return base;
      const exponent = unary();   // calling back up makes ^ group to the right: 2^3^2 is 2^(3^2)
      return { type: "Binary", op: "^", left: base, right: exponent, span: join(base.span, exponent.span) };
    }

    function postfix() {
      let value = primary();
      for (;;) {
        if (is("(")) {
          const open = next();
          const { items, close } = listUntil(")", open);
          value = { type: "Call", callee: value, args: items, span: join(value.span, close.span) };
        } else if (is("[")) {
          const open = next();
          const index = expression();
          if (!is("]")) fail("This `[` is never closed", open.span, "add a `]` after the item number");
          value = { type: "Index", object: value, index, span: join(value.span, next().span) };
        } else {
          return value;
        }
      }
    }

    function listUntil(closer, open) {
      const items = [];
      while (!is(closer)) {
        if (peek().type === "end") fail(`This \`${open.value}\` is never closed`, open.span, `add a \`${closer}\``);
        items.push(expression());
        if (is(closer)) break;
        if (peek().type === "end") fail(`This \`${open.value}\` is never closed`, open.span, `add a \`${closer}\``);
        if (!accept(",")) fail(`I expected \`,\` or \`${closer}\` here, but found ${show(peek())}`, peek().span, "separate values with commas");
      }
      return { items, close: next() };
    }

    function primary() {
      const t = next();
      const node = (type, extra) => ({ type, ...extra, span: t.span });
      if (t.type === "number") return node("Number", { value: t.value });
      if (t.type === "string") return node("String", { value: t.value });
      if (t.type === "name") return node("Name", { name: t.value });
      if (t.type === "keyword") {
        if (t.value === "true" || t.value === "false") return node("Boolean", { value: t.value === "true" });
        if (t.value === "nothing") return node("Nothing");
        if (t.value === "fn") { at--; return functionLiteral(false); }
      }
      if (t.type === "symbol" && t.value === "(") {
        if (is(")")) fail("There is nothing inside these brackets", join(t.span, peek().span), "put a value inside");
        const inner = expression();
        if (!is(")")) fail("This `(` is never closed", t.span, "add a `)`");
        return { ...inner, span: join(t.span, next().span) };
      }
      if (t.type === "symbol" && t.value === "[") {
        const { items, close } = listUntil("]", t);
        return { type: "List", items, span: join(t.span, close.span) };
      }
      at--;
      const before = tokens[at - 1];
      if (t.value === "+" && before && before.value === "+") {
        fail("`++` isn't used here", join(before.span, t.span), "write `+= 1` to add one");
      }
      if (t.value === "=" && before && before.type === "symbol") fail("I didn't expect `=` here", t.span, "use `==` to compare");
      if (t.type === "newline" || t.type === "end") {
        const where = before ? { ...before.span } : t.span;
        fail("This line stops too early: a value is missing", where, before ? `add a value after \`${before.value}\`` : "");
      }
      fail(`I expected a value here, but found ${show(t)}`, t.span,
        t.type === "keyword" ? `\`${t.value}\` is a special word, so it can't be a value` : "check for a missing value or an extra symbol");
    }

    function functionLiteral(named) {
      const start = next();       // fn
      const name = named ? next() : null;
      expect("(", "to start the list of inputs", "write `fn name(a, b) { }`, with `( )` even when there are no inputs");
      const params = [];
      while (!is(")")) {
        const p = expectName("for an input");
        if (params.includes(p.value)) fail(`Two inputs are both called \`${p.value}\``, p.span, "give each input its own name");
        params.push(p.value);
        if (!accept(",") && !is(")")) fail(`I expected \`,\` or \`)\` here, but found ${show(peek())}`, peek().span, "separate inputs with commas");
      }
      next();
      const body = block("fn");
      return { type: "Function", name: name ? name.value : null, nameSpan: (name || start).span, params, body,
        declaration: named, span: join(start.span, body.span) };
    }

    return program();
  };
})();
