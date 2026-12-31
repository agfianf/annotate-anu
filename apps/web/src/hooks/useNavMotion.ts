/**
 * Moves the main menu when it opens or folds.
 *
 * The page takes its new layout at once, so it is laid out only one time. The parts then slide from where they were to where they are,
 * which the browser can do without drawing the page again. Each part starts where it is on the screen, so a second click half way turns it around without a jump.
 */

import { useLayoutEffect, useRef } from 'react'

/** The curve of a drawer: off at once, and a soft end. */
const SLIDE: KeyframeAnimationOptions = { duration: 260, easing: 'cubic-bezier(0.32, 0.72, 0, 1)' }
const FADE: KeyframeAnimationOptions = { duration: 160, delay: 50, easing: 'cubic-bezier(0.23, 1, 0.32, 1)', fill: 'backwards' }

const part = (aside: HTMLElement, name: string) => aside.querySelector<HTMLElement>(`[data-nav="${name}"]`)
const icons = (aside: HTMLElement) => [...aside.querySelectorAll<HTMLElement>('nav a')].map((link) => ({ link, top: link.querySelector('svg')?.getBoundingClientRect().top ?? 0 }))
const edgeOf = (aside: HTMLElement) => part(aside, 'ground')?.getBoundingClientRect().right ?? 0

interface Before {
  edge: number
  icons: Map<HTMLElement, number>
  logo: string
}

export function useNavMotion(isOpen: boolean) {
  const aside = useRef<HTMLElement>(null)
  const before = useRef<Before>(null)
  const running = useRef<Animation[]>([])

  /** Call it right before the menu opens or folds. Without it the menu changes at once, as it should for a key. */
  const prepare = () => {
    const element = aside.current
    if (!element) return
    const logo = part(element, 'logo')
    before.current = { edge: edgeOf(element), icons: new Map(icons(element).map(({ link, top }) => [link, top])), logo: logo ? getComputedStyle(logo).opacity : '1' }
  }

  useLayoutEffect(() => {
    const element = aside.current
    const from = before.current
    before.current = null
    for (const animation of running.current) animation.cancel()
    running.current = []
    if (!element || !from) return
    const run = (target: Element | null | undefined, frames: Keyframe[], options: KeyframeAnimationOptions) => {
      if (target) running.current.push(target.animate(frames, options))
    }

    for (const label of element.querySelectorAll('[data-nav="label"]')) run(label, [{ opacity: 0 }, { opacity: 1 }], FADE)
    run(part(element, 'logo'), [{ opacity: from.logo }, { opacity: 1 }], { ...FADE, delay: 0 })
    // Folded, the button lies on the crystal and is not to flash there
    run(part(element, 'toggle'), [{ opacity: 0 }, { opacity: isOpen ? 1 : 0 }], FADE)
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return

    const moved = from.edge - edgeOf(element)
    const slide = [{ transform: `translateX(${moved}px)` }, { transform: 'none' }]
    run(part(element, 'ground'), slide, SLIDE)
    // What is fixed to the window inside a moving element would move with it, such as the bar for the chosen images in Explore
    const page = element.nextElementSibling
    if (!page?.querySelector('.fixed')) run(page, slide, SLIDE)
    // The names and the pale blue row come out from under the edge
    if (moved < 0) run(part(element, 'content'), [{ clipPath: `inset(0 ${-moved}px 0 0)` }, { clipPath: 'inset(0)' }], SLIDE)
    for (const { link, top } of icons(element)) {
      const start = from.icons.get(link)
      if (start !== undefined && start !== top) run(link, [{ transform: `translateY(${start - top}px)` }, { transform: 'none' }], SLIDE)
    }
  }, [isOpen])

  return { aside, prepare }
}
