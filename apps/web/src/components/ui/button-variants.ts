import { cva } from "class-variance-authority";

/** The classes of Button, for links and other elements that should look like one. */
export const buttonVariants = cva(
  "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-(--kept-lg,2px) text-sm font-(--button-weight,600) ring-offset-background transition-[color,background-color,border-color,transform] duration-150 active:scale-[0.98] motion-reduce:active:scale-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        default: "bg-primary text-primary-foreground hover:bg-primary-hover",
        destructive:
          "bg-red-600 text-white hover:bg-red-700",
        outline:
          "border border-(--control-line) bg-white text-gray-800 hover:border-brand-300 hover:bg-accent hover:text-accent-foreground",
        /** The way into a thing in a list. It looks the same in every list. */
        open: "border border-brand-600 bg-white text-brand-700 hover:bg-brand-50",
        secondary:
          "bg-secondary text-secondary-foreground hover:bg-secondary/80",
        ghost: "text-gray-700 hover:bg-tint/5 hover:text-gray-900",
        "ghost-danger": "text-gray-700 hover:bg-red-50 hover:text-red-700",
        link: "text-brand-600 underline-offset-4 hover:underline",
        glass: "glass text-gray-900 hover:glass-strong",
      },
      size: {
        default: "h-(--button-height,2.25rem) px-4 py-2",
        sm: "h-9 px-3",
        lg: "h-11 px-6 text-base",
        icon: "h-9 w-9",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  }
)
