# Backstitch

**A small programming language you can run backward.** Every stage is written from scratch in plain JavaScript: the lexer, the parser, the compiler and the virtual machine. It comes with an in-browser playground whose debugger steps through a program in both directions.

[![Backstitch trailer: a drawing un-draws itself, then the debugger steps backward through a crash to find the bug](docs/trailer-preview.webp)](https://suryasreenivasan.github.io/#trailer-backstitch)

[▶ Watch the trailer with sound](https://suryasreenivasan.github.io/#trailer-backstitch)

**Try it:** https://suryasreenivasan.github.io/backstitch/ · **Learn it:** [one-page language guide](https://suryasreenivasan.github.io/backstitch/guide.html)

```
fn branch(length, depth) {
  if depth == 0 { return }
  stitch(length)               # sew a line
  turn(-28)
  branch(length * 0.76, depth - 1)
  turn(53)
  branch(length * 0.76, depth - 1)
  turn(-25)
  hop(-length)                 # go back without sewing
}

branch(70, 7)
```

## What's in it

![A fractal tree being drawn while the debugger shows bytecode, stack and call frames, then un-drawn as the timeline is dragged backward](docs/demo.gif)

- **The language:** numbers, text, true/false, lists, `if`, `while`, `for`, recursion, closures, and drawing with a needle and thread.
- **A debugger that goes both ways:** drag the thread and watch the source line, bytecode, stack, call frames, variables, output and drawing all move together.
- **A syntax tree view:** point at any node to see the code it came from.
- **Errors that try to help:** the line, a pointer to the exact spot, and a suggestion.
- **Share links:** the program is stored in the link itself, after the `#`, which browsers never send to a server.

```
Line 5: I don't know what `totl` is

5 | print(totl)
  |       ^^^^

Try: did you mean `total`?
```

## How it works

If you've taken AP Computer Science A, you know that Java turns your code into something the computer can run. This project does that job in four stages, one file each. Here is what happens to `print(2 + 3 * 4)`:

| Stage | What it does | What comes out |
|---|---|---|
| 1. [Lexer](js/lexer.js) | Splits the text into words and symbols, called tokens | `print` `(` `2` `+` `3` `*` `4` `)` |
| 2. [Parser](js/parser.js) | Works out what belongs to what, and builds a tree | `+` at the top, with `2` on one side and `3 * 4` on the other |
| 3. [Compiler](js/compiler.js) | Walks the tree and writes tiny instructions, called bytecode | `CONST 2`, `CONST 3`, `CONST 4`, `MULTIPLY`, `ADD` |
| 4. [Virtual machine](js/vm.js) | Runs the instructions one at a time | `14` |

**The parser** has one method per level of precedence. The method for `+` asks the method for `*` for each of its two sides, so `3 * 4` is always grouped first. Brackets work because the innermost method calls the outermost one again: it's recursion.

**The virtual machine** is a pretend computer built around a stack, which works like an `ArrayList` where you only add and remove at the end. `CONST 3` pushes a 3. `ADD` pops two values and pushes their sum. Calling a function adds a *frame*, which remembers where to come back to and where that call's variables start. That's why each recursive call has its own `n`.

**Going backward** is the unusual part. You can't un-add two numbers: once you have 7, there's no telling whether it was 3 + 4 or 5 + 2. So before the machine changes anything, it writes a note saying how to undo it, such as "put the value 4 back on the stack" or "the variable `x` used to be 9". Stepping back reads the notes in reverse order. Random numbers can be rewound too, because the generator's state is saved the same way.

**Closures** need one more trick. A function's variables normally disappear when it returns. If an inner function still uses one, the compiler moves that variable into a small object (a "box") which lives on for as long as something refers to it.

**Endless loops** can't freeze the page. Programs run in slices of about 14 milliseconds with a break between each, and stop after 20 million steps.

![The Fibonacci example in light mode, paused in the middle of a recursive call with four frames on the stack](docs/debugger-light.png)

## Run it yourself

There is nothing to install or build. Download the folder and open `index.html`.

## Tests

```
python dev/run_tests.py
```

This needs Python 3 and Edge or Chrome, and nothing else. The 117 tests cover:

- each of the four stages, all eight example programs, and every snippet in the guide
- 43 mistakes, checking the message, the exact spot it points to, and that there is a suggestion
- stepping back: the machine's whole state is recorded on the way forward and compared on the way back, over more than 20,000 states
- 4,000 random expressions, with the right answers worked out separately by Python

## Files

```
index.html, guide.html   the playground and the language guide
js/lexer.js              stage 1: text to tokens
js/parser.js             stage 2: tokens to a syntax tree
js/compiler.js           stage 3: tree to bytecode
js/vm.js                 stage 4: runs bytecode, forward and backward
js/builtins.js           print, len, stitch, turn and the rest
js/start.js              shows the program at once, and says so if the page fails to load
js/errors.js             error messages and "did you mean?"
js/debugger.js, editor.js, cloth.js, app.js   the page itself
dev/                     tests
```

Made by Surya Sreenivasan with help from Claude. [MIT License](LICENSE).
