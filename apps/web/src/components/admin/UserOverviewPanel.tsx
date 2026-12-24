/** One person's work: how much is assigned, how much is done, and what they touched last. */

import { Modal } from '@/components/ui/Modal';
import { Button } from '@/components/ui/button';
import { Trash2 } from '@/components/ui/icons';
import { EmptyState, ErrorState } from '@/components/ui/PageState';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { useUserActivity } from '@/hooks/useUserActivity';
import type { User } from '@/lib/api-client';
import { formatDate, formatRelativeTime } from '@/lib/format';
import { USER_ROLES } from '@/lib/roles';

interface UserOverviewPanelProps {
  user: User;
  isSelf: boolean;
  onClose: () => void;
  onDelete: (user: User) => void;
}

export default function UserOverviewPanel({ user, isSelf, onClose, onDelete }: UserOverviewPanelProps) {
  const { data: activity, error, isFetching, refetch } = useUserActivity(user.id);
  const role = USER_ROLES.find(({ id }) => id === user.role)?.label ?? user.role;
  const facts = activity && [
    ['Tasks', activity.assignedTasks],
    ['Jobs', activity.assignedJobs],
    ['Jobs done', activity.completedJobs],
    ['Done', `${activity.completionRate}%`],
  ];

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
            <Button
              variant="ghost"
              className="mr-auto text-red-600 hover:bg-red-50 hover:text-red-700"
              onClick={() => onDelete(user)}
            >
              <Trash2 />
              Delete user
            </Button>
          )}
          <Button variant="outline" onClick={onClose}>
            Close
          </Button>
        </>
      }
    >
      {activity && facts ? (
        <>
          <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {facts.map(([label, value]) => (
              <div key={label} className="flex flex-col-reverse rounded-lg bg-gray-50 px-3 py-2.5">
                <dt className="text-xs text-gray-600">{label}</dt>
                <dd className="text-xl font-semibold tabular-nums text-gray-900">{value}</dd>
              </div>
            ))}
          </dl>
          <h3 className="mb-1 mt-5 text-sm font-semibold text-gray-900">Latest work</h3>
          {activity.recentItems.length === 0 ? (
            <EmptyState title="Nothing assigned yet" className="py-6" />
          ) : (
            <ul className="divide-y divide-gray-100">
              {activity.recentItems.slice(0, 10).map((item) => (
                <li key={`${item.type}-${item.id}`} className="flex items-center gap-3 py-2 text-sm">
                  <span className="min-w-0 flex-1 truncate text-gray-900">{item.name}</span>
                  <StatusBadge status={item.status} />
                  <span className="w-16 text-right text-xs text-gray-600">{formatRelativeTime(item.updatedAt)}</span>
                </li>
              ))}
            </ul>
          )}
        </>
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
