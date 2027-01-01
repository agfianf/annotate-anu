import { NameColorForm } from './NameColorForm';

interface TagCreationInlineProps {
  onCreate: (name: string, color: string) => void | Promise<unknown>;
  onCancel: () => void;
  defaultColor?: string;
  /** The group the tag goes into, if it goes into one. */
  categoryId?: string | null;
}

export function TagCreationInline({ onCreate, onCancel, defaultColor = '#F97316', categoryId }: TagCreationInlineProps) {
  return (
    <div className="border-y border-rule bg-band p-3">
      <NameColorForm label={categoryId ? 'Tag name...' : 'Uncategorized tag name...'} submitText="Create Tag" initialColor={defaultColor} onSubmit={onCreate} onCancel={onCancel} />
    </div>
  );
}
