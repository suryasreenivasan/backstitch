// STAGE 1: the lexer. Turns a string of characters into a list of tokens (words and symbols).
//   "let x = 5"  ->  [let] [x] [=] [5]
"use strict";
(function () {
  const { StitchError } = Backstitch;

  const KEYWORDS = new Set(["let", "fn", "return", "if", "else", "while", "for", "in", "break",
    "continue", "and", "or", "not", "true", "false", "nothing"]);

  // Longest first, so "<=" is never read as "<" then "=".
  const SYMBOLS = ["..", "==", "!=", "<=", ">=", "+=", "-=", "*=", "/=",
    "+", "-", "*", "/", "%", "^", "<", ">", "=", "(", ")", "[", "]", "{", "}", ","];

  // Habits from other languages, and what to write here instead.
  const FOREIGN = {
    "&&": ["`&&` isn't used here", "write `and`"],
    "||": ["`||` isn't used here", "write `or`"],
    "!": ["`!` isn't used here", "write `not`, as in `not done`"],
    "//": ["`//` doesn't start a comment here", "start comments with `#`"],
    ";": ["Lines don't end with `;` here", "just delete it"],
    ":": ["`:` isn't used here", "blocks go inside `{ }`"],
    ".": ["`.` isn't used here", "call functions like `len(list)`, not `list.len()`"],
  };

  const ESCAPES = { n: "\n", t: "\t", "\\": "\\", '"': '"', "'": "'" };
  const isDigit = (c) => c >= "0" && c <= "9";
  const isLetter = (c) => /[A-Za-z_]/.test(c || "");

  // options.tolerant is for syntax highlighting: keep comments, and never throw on bad input.
  Backstitch.lex = function (source, options) {
    const tolerant = !!(options && options.tolerant);
    const tokens = [];
    const brackets = [];   // open brackets; a newline inside ( ) or [ ] doesn't end a line
    let pos = 0, line = 1, lineStart = 0;

    const spanFrom = (start) => ({ line, col: start - lineStart + 1, start, end: pos });
    function add(type, value, start) {
      tokens.push({ type, value, span: spanFrom(start) });
    }
    function bad(message, start, hint) {
      if (tolerant) return add("bad", source.slice(start, pos), start);
      throw new StitchError("reading", message, spanFrom(start), hint);
    }

    while (pos < source.length) {
      const c = source[pos], start = pos;

      if (c === "\n") {
        const open = brackets[brackets.length - 1];
        pos++;
        if (!tolerant && (open === undefined || open === "{")) add("newline", "\n", start);
        line++; lineStart = pos;
      } else if (c === " " || c === "\t" || c === "\r") {
        pos++;
      } else if (c === "#") {
        while (pos < source.length && source[pos] !== "\n") pos++;
        if (tolerant) add("comment", source.slice(start, pos), start);
      } else if (isDigit(c)) {
        while (isDigit(source[pos])) pos++;
        // A dot only belongs to the number when a digit follows, so 1..10 stays a range.
        if (source[pos] === "." && isDigit(source[pos + 1])) {
          pos++;
          while (isDigit(source[pos])) pos++;
        }
        if (isLetter(source[pos])) {
          while (isLetter(source[pos]) || isDigit(source[pos])) pos++;
          bad(`\`${source.slice(start, pos)}\` isn't a number or a name`, start,
            "names can't start with a digit, and multiplying needs a `*`");
        } else {
          add("number", Number(source.slice(start, pos)), start);
        }
      } else if (isLetter(c)) {
        while (isLetter(source[pos]) || isDigit(source[pos])) pos++;
        const word = source.slice(start, pos);
        add(KEYWORDS.has(word) ? "keyword" : "name", word, start);
      } else if (c === '"' || c === "'") {
        readString(c, start);
      } else {
        const symbol = SYMBOLS.find((s) => source.startsWith(s, pos));
        const foreign = Object.keys(FOREIGN).find((s) => source.startsWith(s, pos));
        if (foreign && !(symbol && symbol.length >= foreign.length)) {
          pos += foreign.length;
          bad(FOREIGN[foreign][0], start, FOREIGN[foreign][1]);
        } else if (symbol) {
          pos += symbol.length;
          if ("([{".includes(symbol)) brackets.push(symbol);
          if (")]}".includes(symbol)) brackets.pop();
          add("symbol", symbol, start);
        } else {
          pos += String.fromCodePoint(source.codePointAt(pos)).length;
          bad(`I don't know the character \`${source.slice(start, pos)}\``, start,
            "“ ” ‘ ’".includes(c) ? "use straight quotes: \"like this\"" : "delete it, or put it inside quotes");
        }
      }
    }
    if (!tolerant) add("end", "", pos);
    return tokens;

    function readString(quote, start) {
      let text = "";
      pos++;
      while (pos < source.length && source[pos] !== quote && source[pos] !== "\n") {
        if (source[pos] === "\\") {
          const code = source[pos + 1];
          if (!(code in ESCAPES)) {
            const from = pos;
            pos = Math.min(source.length, pos + (code === "\n" || code === undefined ? 1 : 2));
            if (tolerant) continue;
            bad(`\`${source.slice(from, pos)}\` isn't a special character I know`, from,
              "use `\\n` for a new line, or `\\\\` for a real backslash");
          }
          text += ESCAPES[code];
          pos += 2;
        } else {
          text += source[pos++];
        }
      }
      if (source[pos] !== quote) {
        if (tolerant) return add("string", text, start);
        bad("This text never ends", start, `add a closing \`${quote}\` on the same line`);
      }
      pos++;
      add("string", text, start);
    }
  };

  Backstitch.KEYWORDS = KEYWORDS;
})();
