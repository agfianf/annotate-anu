/**
 * Motion configuration for animation system
 * Centralized animation settings with emerald theme colors
 */

/**
 * Theme colors for animations (Emerald theme)
 */
export const ANIMATION_COLORS = {
  primary: '#10b981', // Emerald green
  secondary: '#9ABA12', // Chartreuse
  accent: '#37520B', // Forest green
  error: '#EF4444', // Soft red
  success: 'rgba(16, 185, 129, 0.3)', // Emerald with opacity
} as const;

/**
 * Standard animation timing configurations
 */
export const ANIMATION_TIMINGS = {
  micro: 0.15, // 150ms - button clicks, hovers
  quick: 0.2, // 200ms - quick transitions
  standard: 0.25, // 250ms - modals, dropdowns
  moderate: 0.35, // 350ms - component transitions
  slow: 0.5, // 500ms - page transitions
  celebration: 1.2, // 1200ms - success states, particles
} as const;

/**
 * Spring physics presets for natural motion
 */
export const SPRING_CONFIGS = {
  // Gentle spring for smooth entries
  gentle: {
    type: 'spring' as const,
    stiffness: 300,
    damping: 25,
  },

  // Responsive spring for interactive elements
  responsive: {
    type: 'spring' as const,
    stiffness: 400,
    damping: 20,
  },

  // Bouncy spring for playful effects
  bouncy: {
    type: 'spring' as const,
    stiffness: 500,
    damping: 15,
  },

  // Stiff spring for quick snappy animations
  snappy: {
    type: 'spring' as const,
    stiffness: 500,
    damping: 30,
  },
} as const;

/**
 * Easing function presets
 * These are cubic bezier curves for smooth animations
 */
export const EASINGS = {
  easeIn: [0.4, 0, 1, 1] as [number, number, number, number],
  easeOut: [0, 0, 0.2, 1] as [number, number, number, number],
  easeInOut: [0.4, 0, 0.2, 1] as [number, number, number, number],
  smooth: [0.25, 0.1, 0.25, 1] as [number, number, number, number],
} as const;
