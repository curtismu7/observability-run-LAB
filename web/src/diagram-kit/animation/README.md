# diagram-kit/animation: a packet travelling along the run's arrows

Promote this folder byte for byte beside the top-level diagram-kit files. It animates only SVG attributes and the small packet; it never invents hops, labels or an outcome.

## Vendor and wire it

1. Copy `arrowPlayer.js`, `ArrowAnimation.jsx`, their tests and this README.
2. Install **exactly `motion@14.14.0`** alongside React 18 and `@xyflow/react` 12. No other animation library is used. The package's MIT-licensed transitive dependencies are `framer-motion`, `motion-dom`, `motion-utils` and `tslib` (versions are in the adopting workspace's lockfile; `npm audit --omit=dev` is the advisory check).
3. Render `ArrowAnimation` inside `ReactFlow` with the actual run's `steps`, the zero-based current `step`, the current `tone` (or a `colorFor(i)` that colours each arrow and its packet itself: Flow passes the sender's lane stroke, deny or warn), a `runKey`, the edge selector and a collision-safe box selector. Supply `playing`, `stepMs`, `replaySignal`, `cancelKey` and `hidePacket` as appropriate.
4. The caller owns hop reveal. A hold must stop that reveal and stop the player. Reduced motion draws the end state immediately. `cancel()` removes all inline arrow styles and hides the packet.

`createArrowPlayer` contains all DOM work; the React component decides when to play. Edge selectors default to the promoted demo's `e0...` ids, so pass the real diagram's selector explicitly.

## Re-pin and verify

```
(cd shared/diagram-kit/animation && shasum -a 256 arrowPlayer.js arrowPlayer.test.js ArrowAnimation.jsx ArrowAnimation.test.js > animation.sha256)
node --test test/diagram-kit.test.mjs
```

Run the two Vitest suites in the harness. Prove edge geometry, cancellation and reduced motion in a real browser: jsdom does not measure SVG arrows.
