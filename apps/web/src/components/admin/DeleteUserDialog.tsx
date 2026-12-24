/** Deletes an account. When projects would go with it, that needs the person's name typed out, and turning the account off is offered instead. */

import { useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/button';
import { Modal } from '@/components/ui/Modal';
import { TextField } from '@/components/ui/TextField';
import { adminApi, type User } from '@/lib/api-client';
import { describeError } from '@/lib/api-error';
import { plural } from '@/lib/format';

interface DeleteUserDialogProps {
  user: User;
  onClose: () => void;
  onDeleted: () => void;
  onDeactivate: () => void;
}

/**
 * What goes along with the account, or null when the deletion failed for another reason. The API refuses with 409 and "This user owns 2 project(s): Cars, Birds. Deleting the user would …"; other wording is shown as it is.
 */
function readOwnedProjects(error: unknown): { title: string; names?: string; button: string } | null {
  const response = (error as { response?: { status?: number; data?: { message?: string } } }).response;
  if (response?.status !== 409) return null;
  const [, count, names] = response.data?.message?.match(/owns (\d+) project\(s\): (.*)\. Deleting the user/s) ?? [];
  if (!count) return { title: response.data?.message ?? 'This person owns projects', button: 'Delete user and projects' };
  return { title: `owns ${plural(Number(count), 'project')}`, names, button: `Delete user and ${plural(Number(count), 'project')}` };
}

export function DeleteUserDialog({ user, onClose, onDeleted, onDeactivate }: DeleteUserDialogProps) {
  const [owned, setOwned] = useState<ReturnType<typeof readOwnedProjects>>(null);
  const [typedName, setTypedName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const name = user.full_name || user.username;
  const isConfirmed = !owned || typedName.trim().toLowerCase() === user.username.toLowerCase();

  const remove = async (event: FormEvent) => {
    event.preventDefault();
    if (!isConfirmed || isDeleting) return;
    setIsDeleting(true);
    setError(null);
    try {
      await adminApi.deleteUser(user.id, owned !== null);
      onDeleted();
    } catch (err) {
      const projects = readOwnedProjects(err);
      if (projects) setOwned(projects);
      else setError(describeError(err));
      setIsDeleting(false);
    }
  };

  return (
    <Modal
      isOpen
      onClose={onClose}
      title={`Delete ${name}?`}
      maxWidth="lg"
      blocking={isDeleting}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={isDeleting}>
            Cancel
          </Button>
          {user.is_active && (
            <Button variant="outline" onClick={onDeactivate} disabled={isDeleting}>
              Turn off sign-in
            </Button>
          )}
          <Button type="submit" form="delete-user" variant="destructive" disabled={!isConfirmed} isLoading={isDeleting}>
            {owned?.button ?? 'Delete user'}
          </Button>
        </>
      }
    >
      <form id="delete-user" onSubmit={remove} className="space-y-4 leading-relaxed text-gray-700">
        {owned ? (
          <>
            <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2.5 text-red-900">
              <p className="font-semibold">
                {owned.names ? `${name} ${owned.title}` : owned.title}
              </p>
              {owned.names && <p className="max-h-32 overflow-y-auto break-words">{owned.names}</p>}
            </div>
            <p>
              Deleting the account deletes the projects for everybody, with all tasks, jobs and annotations. This cannot be undone.
              {user.is_active && ' Turning off sign-in keeps everything.'}
            </p>
            <TextField
              label={`Type ${user.username} to confirm`}
              value={typedName}
              onChange={(event) => setTypedName(event.target.value)}
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              autoFocus
            />
          </>
        ) : (
          <p>
            The account is removed for good and cannot sign in again.
            {user.is_active && ' To keep it for later, turn off sign-in instead.'}
          </p>
        )}
        {error && (
          <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
            {error}
          </p>
        )}
      </form>
    </Modal>
  );
}
