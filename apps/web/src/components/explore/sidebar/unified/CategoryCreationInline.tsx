import { NameColorForm } from './NameColorForm';

interface CategoryCreationInlineProps {
  onCreate: (name: string, color: string) => void | Promise<unknown>;
  onCancel: () => void;
}

export function CategoryCreationInline({ onCreate, onCancel }: CategoryCreationInlineProps) {
  return (
    <div className="border-y border-rule bg-band p-3">
      <NameColorForm label="Name of the group..." submitText="Create Category" initialColor="#F97316" onSubmit={onCreate} onCancel={onCancel} />
    </div>
  );
}
