/** One person's work: how much is assigned, how much is done, and what they touched last. */

import { Modal } from '@/components/ui/Modal';
import { Button } from '@/components/ui/button';
import { EmptyState, ErrorState } from '@/components/ui/PageState';
import { PanelStrip } from '@/components/ui/Panel';
import { ProgressLine } from '@/components/ui/ProgressBar';
import { StatusDot } from '@/components/ui/StatusDot';
import { useUserActivity } from '@/hooks/useUserActivity';
import type { User } from '@/lib/api-client';
import { formatDate, formatRelativeTime } from '@/lib/format';
import { USER_ROLES } from '@/lib/roles';

const Strip = ({ children }: { children: string }) => (
  <PanelStrip className="px-6">
    <h3 className="type-column text-gray-600">{children}</h3>
  </PanelStrip>
);

interface UserOverviewPanelProps {
  user: User;
  isSelf: boolean;
  onClose: () => void;
  onDelete: (user: User) => void;
}

export default function UserOverviewPanel({ user, isSelf, onClose, onDelete }: UserOverviewPanelProps) {
  const { data: activity, error, isFetching, refetch } = useUserActivity(user.id);
  const role = USER_ROLES.find(({ id }) => id === user.role)?.label ?? user.role;
  return (
    <Modal
      isOpen
      onClose={onClose}
      title={user.full_name || user.username}
      description={`${user.email}. ${role}, joined ${formatDate(user.created_at)}.`}
      maxWidth="xl"
      footer={
        <>
          {!isSelf && (
            <Button variant="ghost-danger" className="mr-auto" onClick={() => onDelete(user)}>
              Delete user
            </Button>
          )}
          <Button variant="outline" onClick={onClose}>
            Close
          </Button>
        </>
      }
    >
      {activity && activity.recentItems.length === 0 ? (
        <EmptyState title="Nothing assigned yet" className="py-6" />
      ) : activity ? (
        // To the edges of the dialog, so that its lines meet them
        <div className="-m-6">
          <Strip>Assigned</Strip>
          <dl className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-10 border-b border-rule px-6 py-4">
            <div>
              <dt className="mb-1 text-xs text-gray-600">Jobs done</dt>
              <dd>
                <ProgressLine done={activity.completedJobs} total={activity.assignedJobs} />
              </dd>
            </div>
            <div>
              <dt className="mb-1 text-xs text-gray-600">Tasks</dt>
              <dd className="type-figure text-gray-900">{activity.assignedTasks.toLocaleString()}</dd>
            </div>
          </dl>
          <Strip>Latest work</Strip>
          <ul className="divide-y divide-rule">
            {activity.recentItems.slice(0, 10).map((item) => (
              <li key={`${item.type}-${item.id}`} className="flex items-center gap-4 px-6 py-2.5">
                <span className="type-name min-w-0 flex-1 truncate text-gray-900" title={item.name}>
                  {item.name}
                </span>
                <StatusDot status={item.status} className="w-28" />
                <span className="type-figure w-24 whitespace-nowrap text-right text-gray-600 max-sm:hidden">{formatRelativeTime(item.updatedAt)}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : error ? (
        <ErrorState title="Could not load this person's work" error={error} onRetry={() => void refetch()} isRetrying={isFetching} className="py-6" />
      ) : (
        <div role="status" aria-label="Loading" className="space-y-3">
          <div className="skeleton h-16" />
          <div className="skeleton h-40" />
        </div>
      )}
    </Modal>
  );
}
