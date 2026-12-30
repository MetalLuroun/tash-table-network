# Table session networking

Selected original JavaScript modules from a board-game table project, published separately from the private development repository. Contains synchronized turn clocks, camera gesture batching, server-side seat projection and revisioned room orchestration. This is a source excerpt, not a playable adaptation. The game engine and its catalog are intentionally absent. The `globalThis.TK` integration API expects a separately supplied engine and storage adapter; the test uses an isolated synthetic fixture.

Run `node --test tests` on a recent Node.js release, or `node --test tests/smoke.test.cjs`.

No original game's cards, rulebook text, artwork, music, generated datasets, session records or deployment configuration are included. No affiliation with any game publisher is implied.
