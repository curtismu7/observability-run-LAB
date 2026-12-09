# Diagram walkthrough controls (D7)

Optional `Step N of M` controls for a diagram: **Simulate**, Pause/Resume/Replay, **Prev**, **Next**, **Speed** (0.5x, 1x, 2x), and **Reset**. The toolbar has roving focus: arrows and Home/End move between controls; Enter and Space activate them; the speed select retains its native Up/Down behaviour. Only a bar with `live` announces its counter.

This package is independent of Motion, React Flow and `diagram-kit/animation/`. `stepper.js` is a pure reducer. `useRunStepper(hops, verdictId, onReset)` owns one timer and plans runnable hops; `StepperBar` is presentational. Reset stops the walk, calls the owner's `onReset` exactly once, and returns the hook's selected position to the start. The owner uses that callback to cancel a running draw and put dragged boxes back.

## Vendor

Copy every `.js`, `.jsx` and `.css` file here into `web/src/diagram-kit/controls/` unchanged, along with this README and `controls.sha256`. Include `diagram-controls.css` once. Re-pin with the command in `controls.sha256` after any change, then re-vendor; never edit a lab's copy. Run the three Vite test files wherever the files are vendored.

```jsx
import StepperBar from "./diagram-kit/controls/StepperBar.jsx";
import { useRunStepper } from "./diagram-kit/controls/useRunStepper.js";
import "./diagram-kit/controls/diagram-controls.css";

const stepper = useRunStepper(hops, verdictId, () => {
  animation.cancel();
  resetStoredPositions();
});
return <StepperBar stepper={stepper} live />;
```

The caller decides which hops are drawn and where its boxes go. The optional `extra` content is outside the roving tab order. An empty run disables every supplied control. Reset remains labelled simply **Reset** in this shared package; its description includes restoring positions and cancelling a running draw.
