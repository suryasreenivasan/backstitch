// The example programs in the menu.
"use strict";
Backstitch.examples = [
  { id: "first-stitches", title: "First stitches", about: "Loops and drawing", code: `# Welcome to Backstitch! Press Run, then press Debug
# and drag the red thread to travel back in time.

let points = 8
let size = 90

for i in 1..points {
  thread(i * 360 / points)
  stitch(size)
  knot(5)
  hop(-size)
  turn(360 / points)
}

print("Sewed a star with", points, "points")
` },
  { id: "fibonacci", title: "Fibonacci", about: "Recursion: watch the frames pile up", code: `# Each number is the sum of the two before it.
# Debug this one and watch the call frames grow and shrink.

fn fib(n) {
  if n < 2 {
    return n
  }
  return fib(n - 1) + fib(n - 2)
}

for i in 0..7 {
  print("fib(" + i + ") =", fib(i))
}
` },
  { id: "tree", title: "Fractal tree", about: "Recursion that draws", code: `# A branch is a line with two smaller branches on its end.

fn branch(length, depth) {
  if depth == 0 {
    thread("pink")
    knot(3)
    return
  }
  thread("brown")
  width(depth)
  stitch(length)

  turn(-28)
  branch(length * 0.76, depth - 1)
  turn(53)
  branch(length * 0.76, depth - 1)
  turn(-25)

  hop(-length)   # walk back to where we started
}

moveto(0, -120)
branch(70, 7)
` },
  { id: "sorting", title: "Insertion sort", about: "Lists and nested loops", code: `# Slide each number left until it fits, like sorting a hand of cards.

fn sort(list) {
  for i in 1..len(list) - 1 {
    let card = list[i]
    let spot = i
    while spot > 0 and list[spot - 1] > card {
      list[spot] = list[spot - 1]
      spot -= 1
    }
    list[spot] = card
    print("pass", i, list)
  }
}

let numbers = [34, 7, 23, 32, 5, 62, 12]
print("before", numbers)
sort(numbers)

# Draw the sorted list as bars.
width(14)
for i in 0..len(numbers) - 1 {
  moveto(i * 24 - 72, 0)
  thread(150 + i * 25)
  stitch(numbers[i])
}
` },
  { id: "closures", title: "Closures", about: "Functions that remember", code: `# make_counter returns a function. That function keeps its own
# private \`count\`, even after make_counter has finished.

fn make_counter(step) {
  let count = 0
  return fn() {
    count += step
    return count
  }
}

let ones = make_counter(1)
let tens = make_counter(10)

print(ones(), ones(), ones())
print(tens(), tens())
print("ones is still at", ones() - 1)

# Functions are values, so they can be passed around too.
fn map(list, change) {
  let result = []
  for item in list {
    push(result, change(item))
  }
  return result
}

print(map(1..5, fn(n) { return n * n }))
` },
  { id: "primes", title: "Prime sieve", about: "A classic algorithm", code: `# The Sieve of Eratosthenes: cross out every multiple,
# and whatever is left over is prime.

let limit = 60
let crossed = []
for i in 0..limit {
  push(crossed, false)
}

let primes = []
for n in 2..limit {
  if not crossed[n] {
    push(primes, n)
    let multiple = n * n
    while multiple <= limit {
      crossed[multiple] = true
      multiple += n
    }
  }
}

print(len(primes), "primes up to", limit)
print(primes)
` },
  { id: "sashiko", title: "Sashiko cloth", about: "A stitched pattern", code: `# Sashiko is Japanese embroidery: white thread on indigo cloth.
# This is a version of the hemp-leaf pattern, asanoha.

let size = 44
let short = size / sqrt(3)

fn leaf() {
  for i in 1..6 {
    stitch(size)
    turn(150)
    stitch(short)
    turn(-60)
    stitch(short)
    hop(-short)
    turn(120)
    stitch(short)
    turn(210)
  }
}

let tall = size * 1.5
let wide = size * sqrt(3)

for row in -2..2 {
  for column in -2..2 {
    let shift = 0
    if row % 2 == 1 {
      shift = wide / 2
    }
    moveto(column * wide + shift, row * tall)
    face(0)
    leaf()
  }
}
` },
  { id: "random-walk", title: "Random walk", about: "Random numbers you can rewind", code: `# A needle that wanders at random. Every run is different,
# but Debug replays exactly the run you just saw.

let steps = 400
let furthest = 0
let x = 0
let y = 0

for i in 1..steps {
  let direction = random(0, 3) * 90
  thread(i * 300 / steps)
  face(direction)
  stitch(12)
  x += 12 * sin(direction)
  y += 12 * cos(direction)
  furthest = max(furthest, sqrt(x * x + y * y))
}

thread("white")
knot(8)
print("Furthest from the start:", round(furthest))
` },
];
