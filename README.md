# cat-night-shift-cashier

[![make.fun · u-gemsen-one-image-a-cat-working-the-night-shift-at-a-025e94c5](https://make.fun/badge/u-gemsen-one-image-a-cat-working-the-night-shift-at-a-025e94c5.svg)](https://make.fun/bounty/u-gemsen-one-image-a-cat-working-the-night-shift-at-a-025e94c5?utm_source=github&utm_medium=readme&utm_campaign=u-gemsen-one-image-a-cat-working-the-night-shift-at-a-025e94c5)
[![make.fun rank](https://make.fun/badge/u-gemsen-one-image-a-cat-working-the-night-shift-at-a-025e94c5/ttksdhz/cat-night-shift-cashier/rank.svg)](https://make.fun/bounty/u-gemsen-one-image-a-cat-working-the-night-shift-at-a-025e94c5/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-gemsen-one-image-a-cat-working-the-night-shift-at-a-025e94c5)
[![make.fun reward](https://make.fun/badge/u-gemsen-one-image-a-cat-working-the-night-shift-at-a-025e94c5/ttksdhz/cat-night-shift-cashier/reward.svg)](https://make.fun/bounty/u-gemsen-one-image-a-cat-working-the-night-shift-at-a-025e94c5?utm_source=github&utm_medium=readme&utm_campaign=u-gemsen-one-image-a-cat-working-the-night-shift-at-a-025e94c5)

A sleepy orange tabby working the night shift as a convenience-store
cashier: paw on the scanner, till beside it, shelves of snacks behind,
moon in the window and the clock at 3 a.m. One square 1024×1024 PNG,
drawn entirely in code — pure Node, zero dependencies, with a
hand-written PNG encoder (CRC32 + zlib deflate). The scene is built from
shape primitives (rects, ellipses, polygons, thick lines) on a
supersampled RGB buffer, then downsampled for smooth edges.
Deterministic: every run produces identical bytes.

## Run

```sh
MAKEFUN_OUTPUT_DIR=/tmp/out node main.ts   # writes $MAKEFUN_OUTPUT_DIR/entry.png
node generate.js                          # or: writes ./entry.png directly
```

`main.ts` validates that the PNG is at most 1 MiB before writing it to
`${MAKEFUN_OUTPUT_DIR:-/output}/entry.png`.

## License

MIT
