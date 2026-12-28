import { createLink } from '@tanstack/react-router'
import type { ComponentProps } from 'react'
import { ArrowLeft } from './icons'

/** The arrow before the title of a page, to where the page belongs. The arrow itself stands on the left edge of the page. */
export const BackLink = createLink(({ label, ...link }: ComponentProps<'a'> & { label: string }) => (
  <a {...link} aria-label={label} title={label} className="-ml-2 rounded-lg p-1.5 text-gray-600 transition-colors hover:bg-tint/5 hover:text-gray-900">
    <ArrowLeft className="size-[18px]" />
  </a>
))
