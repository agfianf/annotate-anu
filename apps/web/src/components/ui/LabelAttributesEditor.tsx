/**
 * The attributes of a label: what people fill in for each annotation that has it. A new one is an optional text field.
 * Others, such as a choice or a number, are made through the API; here they can be renamed and removed.
 */

import { useRef, useState, type KeyboardEvent } from 'react';
import { Check, Edit2, Plus, Trash2 } from '@/components/ui/icons';
import type { LabelAttributeDefinition } from '../../lib/api-client';
import { Button } from './button';
import { ListGroup } from './ListGroup';

interface LabelAttributesEditorProps {
  attributes: LabelAttributeDefinition[];
  onChange: (attributes: LabelAttributeDefinition[]) => void;
  /** What an attribute takes, below its name. */
  describe: (attribute: LabelAttributeDefinition) => string;
  disabled?: boolean;
}

const generateId = () => `attr_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`;

export default function LabelAttributesEditor({ attributes, onChange, describe, disabled = false }: LabelAttributesEditorProps) {
  /** The attribute whose name is being typed, and the name it had before. */
  const [editing, setEditing] = useState<{ id: string; before: string } | null>(null);
  /** Ends with the first key or blur that ends the typing: a field that goes away can lose the focus once more. */
  const isTyping = useRef(false);
  const list = useRef<HTMLUListElement>(null);
  const addButton = useRef<HTMLButtonElement>(null);

  const start = (id: string, before: string) => {
    isTyping.current = true;
    setEditing({ id, before });
  };

  const add = () => {
    const id = generateId();
    onChange([...attributes.filter(({ name }) => name.trim()), { id, name: '', type: 'text', required: false }]);
    start(id, '');
  };

  const rename = (id: string, name: string) => onChange(attributes.map((attribute) => (attribute.id === id ? { ...attribute, name } : attribute)));

  /** Without a name it goes back to the one it had, and a new one goes away. */
  const stop = (id: string, name: string) => {
    if (!isTyping.current) return;
    isTyping.current = false;
    setEditing(null);
    const kept = name.trim() || (editing?.before ?? '');
    onChange(kept ? attributes.map((attribute) => (attribute.id === id ? { ...attribute, name: kept } : attribute)) : attributes.filter((attribute) => attribute.id !== id));
  };

  /** Back to the row, once it shows its buttons again. */
  const focusRow = (id: string) =>
    requestAnimationFrame(() => (list.current?.querySelector<HTMLElement>(`[data-attribute="${CSS.escape(id)}"]`) ?? addButton.current)?.focus({ preventScroll: true }));

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>, { id }: LabelAttributeDefinition) => {
    if (event.key !== 'Enter' && event.key !== 'Escape') return;
    // Neither sends the form nor closes the panel around it.
    event.preventDefault();
    event.stopPropagation();
    stop(id, event.key === 'Enter' ? event.currentTarget.value : (editing?.before ?? ''));
    focusRow(id);
  };

  return (
    <ListGroup
      title="Attributes"
      count={attributes.length}
      note={
        !disabled && (
          <Button ref={addButton} type="button" variant="outline" size="sm" className="-mr-1 h-6 gap-1.5 rounded-md px-2.5 text-[13px]" onClick={add}>
            <Plus />
            Add
            <span className="sr-only">an attribute</span>
          </Button>
        )
      }
    >
      {attributes.length === 0 ? (
        <p className="border-b border-gray-200 px-[18px] py-3 text-xs text-gray-600">
          {disabled ? 'None.' : 'Attributes are extra fields that people can fill in for each annotation, such as “colour” or “plate”.'}
        </p>
      ) : (
        <ul ref={list}>
          {attributes.map((attribute) => {
            const { id, name } = attribute;
            const detail = describe(attribute);
            return (
              <li key={id} className="flex min-h-[54px] items-center border-b border-gray-200 py-1.5 pl-[18px] pr-2.5">
                {editing?.id === id ? (
                  <>
                    <input
                      autoFocus
                      className="field h-9 min-w-0 flex-1 !py-0 text-sm"
                      aria-label="Name of the attribute"
                      placeholder="Name, such as “plate”"
                      maxLength={255}
                      value={name}
                      onChange={(event) => rename(id, event.target.value)}
                      onBlur={(event) => stop(id, event.target.value)}
                      onKeyDown={(event) => onKeyDown(event, attribute)}
                    />
                    <Button type="button" variant="ghost" size="icon" className="ml-1 size-8 shrink-0" aria-label="Keep the name" title="Keep the name (Enter)" onMouseDown={(event) => event.preventDefault()} onClick={() => { stop(id, name); focusRow(id); }}>
                      <Check />
                    </Button>
                  </>
                ) : (
                  <>
                    <div className="min-w-0 flex-1 pr-2">
                      <p title={name} className="truncate text-sm font-medium text-gray-900">
                        {name}
                      </p>
                      <p title={detail} className="line-clamp-2 text-xs text-gray-600 wrap-anywhere">
                        {detail}
                      </p>
                    </div>
                    {!disabled && (
                      <>
                        <Button type="button" data-attribute={id} variant="ghost" size="icon" className="size-8 shrink-0" aria-label={`Rename ${name}`} title="Rename" onClick={() => start(id, name)}>
                          <Edit2 />
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          className="size-8 shrink-0 hover:bg-red-50 hover:text-red-700"
                          aria-label={`Remove ${name}`}
                          title="Remove"
                          onClick={() => {
                            onChange(attributes.filter((other) => other.id !== id));
                            addButton.current?.focus({ preventScroll: true });
                          }}
                        >
                          <Trash2 />
                        </Button>
                      </>
                    )}
                  </>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </ListGroup>
  );
}
