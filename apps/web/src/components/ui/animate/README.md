# Animation components

Import from `@/components/ui/animate`. Every one respects the system's "reduce motion" setting. The page `/animations` shows them all.

| Component | What it does | Used by |
| --- | --- | --- |
| `FadeIn` | Fades content in, optionally from a direction | landing page and others |
| `CountingNumber` | Counts up to a number | statistics |
| `GradientText`, `TiltCard` | Gradient headline, card that tilts under the pointer | landing page |
| `MagneticButton`, `RippleEffect` | Button that follows the pointer, ripple on click | `DecoratedButton` |
| `ImageZoom`, `ParticleEffect`, `PulseGlow`, `ShakeError`, `SkeletonLoader`, `SuccessCheckmark` | Zoom on hover, confetti, glow, shake, placeholder, checkmark | only the demo page so far |

Shared colours, durations and springs are in `src/lib/motion-config.ts`. For a plain loading placeholder use the CSS class `skeleton`, as the pages do. Work pages stay calm: motion only where it explains a change, nothing that keeps moving by itself.
