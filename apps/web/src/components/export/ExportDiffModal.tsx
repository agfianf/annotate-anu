/** What is different between two exports. */

import type { ReactNode } from 'react';
import { Modal } from '@/components/ui/Modal';
import { SoftTag } from '@/components/ui/SoftTag';
import { computeExportDiff, describeChanges, inSplitOrder } from '@/lib/export-diff';
import { getExportModeLabel, getOutputFormatLabel } from '@/lib/export-client';
import { formatDate } from '@/lib/format';
import type { Export } from '@/types/export';
import type { NumericDiff } from '@/types/export-diff';

interface ExportDiffModalProps {
  onClose: () => void;
  /** The older and the newer export, or null while the dialog is closed. */
  exports: [older: Export, newer: Export] | null;
}

interface Item {
  id: string;
  name: string;
  color: string;
  category_name?: string;
}

const MATCH = { AND: 'All of the tags', OR: 'Any of the tags' };
const nameOf = (item: Export) => item.name || `Export ${item.version_number || 1}`;

export function ExportDiffModal({ onClose, exports }: ExportDiffModalProps) {
  return (
    <Modal isOpen={exports !== null} onClose={onClose} title="Compare exports" maxWidth="2xl">
      {exports && <Differences older={exports[0]} newer={exports[1]} />}
    </Modal>
  );
}

function Differences({ older, newer }: { older: Export; newer: Export }) {
  const diff = computeExportDiff(older, newer);
  const splits = inSplitOrder(diff.summary.splitCounts);
  const isSameKind = older.export_mode === newer.export_mode && older.output_format === newer.output_format;

  const finding = describeChanges(older, newer);

  return (
    <div className="space-y-6 text-sm">
      <p className="type-finding text-gray-900">{finding.charAt(0).toUpperCase() + finding.slice(1)}</p>
      <table className="w-full table-fixed">
        <thead>
          <tr className="align-top">
            <td className="w-24 sm:w-40" />
            {[older, newer].map((item) => (
              <th key={item.id} scope="col" className="pb-3 pr-3 text-left font-normal text-gray-600">
                <span className="type-name block truncate text-gray-900">{nameOf(item)}</span>
                <span className="type-figure">{formatDate(item.created_at)}</span>
                {!isSameKind && (
                  <span className="block text-xs">
                    {getExportModeLabel(item.export_mode)} as {getOutputFormatLabel(item.output_format)}
                  </span>
                )}
              </th>
            ))}
            <th scope="col" className="type-column w-20 pb-3 text-right font-normal text-gray-600 sm:w-24">
              Change
            </th>
          </tr>
        </thead>
        <tbody>
          <NumberRow name="Images" diff={diff.summary.imageCount} />
          <NumberRow name="Annotations" diff={diff.summary.annotationCount} />
          {splits.map(([split, counts]) => (
            <NumberRow key={split} name={split === 'none' ? 'No split' : split} diff={counts} />
          ))}
          {diff.filter.includeMatchMode.changed && <Row name="Images with" values={[MATCH[diff.filter.includeMatchMode.before], MATCH[diff.filter.includeMatchMode.after]]} />}
          {diff.filter.excludeMatchMode.changed && <Row name="Images without" values={[MATCH[diff.filter.excludeMatchMode.before], MATCH[diff.filter.excludeMatchMode.after]]} />}
        </tbody>
      </table>
      <Lists title="Tags" diff={diff.tags} />
      <Lists title="Excluded tags" diff={diff.excludedTags} />
      <Lists title="Labels" diff={diff.labels} />
    </div>
  );
}

function Row({ name, values, change }: { name: string; values: ReactNode[]; change?: ReactNode }) {
  return (
    <tr className="border-t border-rule">
      <th scope="row" className="py-2 text-left font-normal text-gray-600 first-letter:uppercase">
        {name}
      </th>
      {values.map((value, index) => (
        <td key={index} className={`py-2 pr-3 text-gray-900 ${change === undefined ? '' : 'type-figure'}`}>
          {value}
        </td>
      ))}
      <td className="type-figure py-2 text-right text-gray-900">{change}</td>
    </tr>
  );
}

const NumberRow = ({ name, diff }: { name: string; diff: NumericDiff }) => (
  <Row name={name} values={[diff.before.toLocaleString(), diff.after.toLocaleString()]} change={diff.delta !== 0 && `${diff.delta > 0 ? '+' : '−'}${Math.abs(diff.delta).toLocaleString()}`} />
);

function Lists({ title, diff }: { title: string; diff: { added: Item[]; removed: Item[]; unchanged: Item[] } }) {
  const groups = [
    { name: 'Added', items: diff.added },
    { name: 'Removed', items: diff.removed },
    { name: 'In both', items: diff.unchanged },
  ].filter(({ items }) => items.length > 0);
  if (groups.length === 0) return null;

  return (
    <section className="-mx-6 border-t border-rule px-6 pt-4">
      <h3 className="type-column mb-3 text-gray-600">{title}</h3>
      <dl className="grid grid-cols-[5rem_1fr] gap-y-2">
        {groups.map(({ name, items }) => (
          <div key={name} className="contents">
            <dt className="py-0.5 text-gray-600">{name}</dt>
            <dd className="flex flex-wrap gap-1.5">
              {items.map((item) => (
                <SoftTag key={item.id} name={item.category_name ? `${item.category_name}: ${item.name}` : item.name} color={item.color} className={name === 'Removed' ? 'line-through' : undefined} />
              ))}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
