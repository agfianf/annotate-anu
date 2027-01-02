/** How the README begins. The rest of it opens at the side. */

import ReadmeView from '@/components/ReadmeView';
import { isMaintainer, type PanelProps } from '../panel';

export default function ReadmePanel({ project }: PanelProps) {
  const readme = project.readme?.trim();
  if (!readme) {
    return <p className="p-4 text-sm text-gray-600 sm:px-6 sm:py-5">{isMaintainer(project.user_role) ? 'There is no README yet. In the tab README you can tell annotators what to mark and how.' : 'Nobody has written a README for this project yet.'}</p>;
  }
  return (
    // A long one fades out at the lower edge. A short one only has its padding there.
    <div className="max-h-[300px] overflow-hidden p-4 pb-9 [mask-image:linear-gradient(to_bottom,black_calc(100%-36px),transparent)] sm:px-6 sm:pt-5">
      <ReadmeView markdown={readme} />
    </div>
  );
}
