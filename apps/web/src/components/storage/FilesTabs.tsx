import { Link } from '@tanstack/react-router'
import { tabClass } from '@/components/ui/tab-class'

/** Where images come from: the folders of this server, and buckets elsewhere. */
export function FilesTabs({ active }: { active: 'folders' | 'buckets' }) {
  return (
    <nav aria-label="Files" className="flex h-full gap-5 max-lg:h-9">
      <Link to="/dashboard/files" aria-current={active === 'folders' ? 'page' : undefined} className={tabClass(active === 'folders')}>
        On this server
      </Link>
      <Link to="/dashboard/storage" aria-current={active === 'buckets' ? 'page' : undefined} className={tabClass(active === 'buckets')}>
        Buckets
      </Link>
    </nav>
  )
}
