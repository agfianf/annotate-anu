/**
 * Create ripple effect coordinates
 */
export function createRippleEffect(
  event: React.MouseEvent,
  element: HTMLElement
): { x: number; y: number; size: number } {
  const rect = element.getBoundingClientRect();
  const x = event.clientX - rect.left;
  const y = event.clientY - rect.top;
  const size = Math.max(rect.width, rect.height) * 2;

  return { x, y, size };
}
