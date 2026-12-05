# Pet the Damn Cat

A small, absurd, audio-first browser game. You operate an assistive robotic arm and try to pet a
cat who very much does not want to be petted on demand. It is fully playable without vision:
everything important is a sound, and every menu, readout and tutorial step is plain accessible text.
Use headphones.

## Play

Open `pet-the-damn-cat.html` in a browser (Chrome, Edge or Firefox). No install, no server.
Press **Play with the cat** (free play), or start with arm training and cat practice from the menu.
The menu has a sound glossary: buttons that play every sound in the game so you can learn them first.

## Controls

| Action | Keyboard | Gamepad (untested backup) |
| --- | --- | --- |
| Swing left / right | A / D | Left stick X |
| Extend / retract | W / S | Left stick Y |
| Raise / lower hand | R / F | Left / right trigger |
| Sweep wrist (stroking) | Left / Right arrow | Right stick X |
| Tilt palm | Up / Down arrow | Right stick Y |
| Straighten wrist (hold) | C | Right stick press |
| Move fast (hold; default is gentle) | Shift | Left bumper |
| Ping: where is the cat | Space | A |
| Where am I (position readout) | P | Y |
| Move the cat (practice) | N | Back |
| Pause / mute | Escape / M | Start |

One rule for every locating sound: a **rising chirp means "more"** (right, farther out, higher),
a falling chirp means less, and a steady note means lined up.

## Develop

```bash
npm install
npm run dev          # http://127.0.0.1:5173
npm test             # simulation unit tests (Node 24, no browser)
npm run typecheck
npm run bundle       # one self-contained HTML file in release/
```

Headless browser checks (need `npx playwright install chromium` and the dev server running):
`npm run smoke`, `npm run audio-check`, `npm run cat-check`.

The simulation (`src/sim`) is deterministic and fixed-step, and knows nothing about audio or the DOM.
Audio (`src/audio`) is Web Audio only, with the listener on the robot's hand.

## Status

Early and playable. Sound design and cat behavior are being tuned by ear, so feedback on how things
sound and how the chase feels is the most useful thing you can send.

## License

MIT. See [LICENSE](LICENSE).
