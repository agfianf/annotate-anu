# Color theme and logo

The app is white and ink, with blue where something is selected, linked or in focus. The blue is the glass of the crystal logo. All of it is defined in one place, `apps/web/src/index.css`.

## Change the theme

| What | Where in `index.css` | Used as |
| --- | --- | --- |
| Blue for selection, links, focus and hovers | `--color-brand-50` to `--color-brand-950` | `text-brand-600`, `bg-brand-50`, `var(--color-brand-500)` |
| Green for good: approved, saved, healthy, done | `--color-success-50` to `--color-success-800` | `text-success-700`, `bg-success-100` |
| Main buttons and marks of place | `--primary`, `--primary-hover` | `bg-primary hover:bg-primary-hover` |
| Text and wordmark | `--foreground` | `text-foreground` |
| The page behind the white cards | `--canvas` | `bg-canvas` |
| Edges of cards and fields | `--border`, `--input` | `.surface`, `.field`, `border-border` |

The focus ring and the hover of quiet buttons follow the brand scale.

Tailwind 4 reads its tokens from CSS. There is no `tailwind.config.js`.

Then update the two places that cannot read CSS variables:

- `ANIMATION_COLORS` in `apps/web/src/lib/motion-config.ts`, because animations compute with these colors.
- `<meta name="theme-color">` in `apps/web/index.html`, which should equal `--canvas`.

`bun run test` runs `src/lib/theme.test.ts`. It fails when a pair of text and ground drops below WCAG AA (4.5 to 1), when the focus ring is too pale, or when `ANIMATION_COLORS` no longer matches.

## Pick the right color

- Never write `emerald-*` or a hex value in a component. Take `brand` for state, `success` for a good result, `primary` for the one main action.
- Do not use `success` as decoration. Green means that something is good, and nothing else.
- Label and tag colors are data. They live in `apps/web/src/lib/colors.ts` and do not change with the theme. So do the colors of charts that tell groups apart, such as the red, green and blue channels of an image.

## The logo

Use `apps/web/src/components/crystal/CrystalLogo.tsx`, never an `<img>`:

```tsx
<CrystalLogo size={40} />                 // a still, for headers
<CrystalLogo size={28} ground="black" />  // on a dark page
<CrystalLogo size={216} live />           // the 3D version
<CrystalLogo size={36} live />            // the same, small: put it in a link or a button
```

The live version turns by itself, about once in ten seconds, and its edges glint as they catch the light. It leans towards the pointer, lets a band of light pass on hover, and spins when it is pressed or dragged. While somebody types it faces the front and waits, and after two minutes without a pointer it rests. It loads three.js only when it is shown. A page gets two live logos; any other one stays a still. One of 64 px or less has no press of its own: it spins when the link or button around it is clicked, looks at a pointer from further away, and is drawn thirty times a second. It is also a still with reduced motion. A slow device gets a cheaper version of the 3D one that looks almost the same, and a browser without WebGL gets a video of one turn. Pass `turning={false}` to pause it, `hidden` while something covers it, and a new `shineOn` value to send a band of light through it.

The stills, the video, the favicons, the share image and the pictures in the README are drawn from the same 3D model. After a change in `src/components/crystal/`, draw them again from `apps/web`:

```bash
node scripts/logo/render.mjs
```
