import { Fragment } from 'react'
import { Modal } from '@/components/ui/Modal'

const COMMAND = /mac|iphone|ipad/i.test(navigator.userAgent) ? '⌘' : 'Ctrl'

/** What lib/shortcuts.ts and canvas/useCanvasKeys.ts do. Several ways to do the same are separated by a slash. */
const GROUPS: Array<{ title: string; keys: Array<[keys: string, action: string]> }> = [
  { title: 'Tools', keys: [
    ['V', 'Select'], ['R / N', 'Rectangle'], ['P', 'Polygon'], ['G', 'Magic Select'], ['1 – 9', 'Label for new shapes, or for the selected ones'],
  ] },
  { title: 'Images', keys: [['F', 'Next image'], ['D', 'Previous image'], ['← / →', 'In a set: the image before or after, until you click a shape'], ['Shift + F', 'Next image without annotations'], ['Shift + A', 'Next image with open suggestions']] },
  { title: 'Drawing', keys: [
    ['Click', 'Add a polygon point, or set the corners of a box'], ['Drag', 'Draw a box in one go'], ['Double-click / Enter', 'Finish the polygon'],
    ['Backspace', 'Remove the last polygon point'], ['Escape', 'Give up the shape'], ['Enter', 'With the rectangle tool: add a box in the middle'],
  ] },
  { title: 'Magic Select', keys: [
    ['Click', 'Outline the object there'], ['Alt + Click', 'Leave this part out of the last object'], ['Shift + Click', 'Add this part to the last object'],
  ] },
  { title: 'Selected annotations', keys: [
    ['Shift + Click', 'Add to the selection, or take out'], ['Escape', 'Clear the selection'], ['Arrow keys', 'Move by 1 pixel, with Shift by 10'], ['Alt + Arrow keys', 'Resize boxes'],
    ['Command + C', 'Copy all that are selected'], ['Command + V', 'Paste at the pointer, or at the same place on another image'], ['Command + D', 'Duplicate'], ['Delete / Backspace', 'Delete'], ['Right-click', 'Change the label or attributes'],
  ] },
  { title: 'Suggestions of a model', keys: [['A', 'Accept, and go to the next one'], ['X', 'Reject, and go to the next one'], ['1 – 9', 'Accept with this label'], ['A / X', 'Without shapes to decide about: accept or reject the class of the image']] },
  { title: 'Points of a selected polygon', keys: [['Click / Drag', 'On an edge: add a point there'], ['Command + Drag', 'Choose the points in the frame'], ['Command + Click', 'Choose a point or take it out; beside the outline, add one'], ['Command + Shift + Drag', 'Take the points in the frame out'], ['Drag / Arrow keys', 'Move all chosen points'], ['Delete / Backspace', 'Remove all chosen points'], ['Double-click', 'Remove a point']] },
  { title: 'History', keys: [['Command + Z', 'Undo'], ['Command + Shift + Z / Command + Y', 'Redo']] },
  { title: 'View', keys: [
    ['Wheel', 'Zoom at the pointer'], ['+', 'Zoom in'], ['-', 'Zoom out'], ['0', 'Fit the image to the screen'], ['Space + Drag', 'Move the image; the middle mouse button does it too'],
    ['Z', 'Zoom to the selected annotations; a double-click in the list does it too'], ['H', 'Highlight mode: darken everything outside the annotations'],
    ['O', 'Show shapes that overlap or touch'], ['[ / ]', 'Overlapping pair before or after this one'],
    ['Command + B', 'Show or hide the annotations'], ['?', 'This help'],
  ] },
]

const Keys = ({ keys }: { keys: string }) => (
  <dt className="shrink-0 flex items-center gap-1 text-xs text-gray-600">
    {keys.split(' / ').map((way, i) => (
      <Fragment key={way}>
        {i > 0 && 'or'}
        {way.split(' + ').map((key, i) => (
          <Fragment key={key}>
            {i > 0 && '+'}
            <kbd className="px-2 py-1 font-sans font-semibold text-gray-800 bg-white border border-(--control-line) rounded-xs min-w-7 text-center whitespace-nowrap">{key === 'Command' ? COMMAND : key}</kbd>
          </Fragment>
        ))}
      </Fragment>
    ))}
  </dt>
)

export const ShortcutsHelp = ({ isOpen, onClose }: { isOpen: boolean; onClose: () => void }) => (
  <Modal isOpen={isOpen} onClose={onClose} title="Keyboard Shortcuts" maxWidth="4xl">
    <div className="md:columns-2 gap-8">
      {GROUPS.map(({ title, keys }) => (
        <section key={title} className="mb-5 break-inside-avoid">
          <h3 className="type-column mb-1 border-b border-rule pb-2 text-gray-600">{title}</h3>
          <dl>
            {keys.map(([keys, action]) => (
              <div key={keys + action} className="flex flex-row-reverse items-center justify-between gap-4 py-1.5 border-b border-rule last:border-0">
                <Keys keys={keys} />
                <dd className="text-sm text-gray-800">{action}</dd>
              </div>
            ))}
          </dl>
        </section>
      ))}
    </div>
  </Modal>
)
