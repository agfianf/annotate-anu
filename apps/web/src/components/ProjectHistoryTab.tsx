import { ExportHistoryPanel } from './export/ExportHistoryPanel';

/** The exports made from this project. */
export default function ProjectHistoryTab({ projectId }: { projectId: string }) {
  return (
    <section className="surface" aria-labelledby="exports-heading">
      <h2 id="exports-heading" className="border-b border-gray-100 px-5 py-4 text-lg font-semibold text-gray-900">
        Exports
      </h2>
      <ExportHistoryPanel projectId={projectId} />
    </section>
  );
}
