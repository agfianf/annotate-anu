import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { TagCreationInline } from '../src/components/explore/sidebar/unified/TagCreationInline';
import { CategoryCreationInline } from '../src/components/explore/sidebar/unified/CategoryCreationInline';
import { CategoryConfigPanel } from '../src/components/explore/sidebar/unified/CategoryConfigPanel';
import { BatchTagCreation } from '../src/components/explore/sidebar/unified/BatchTagCreation';
import { SidebarConfirmDialog } from '../src/components/explore/sidebar/unified/SidebarConfirmDialog';
import type { TagCategory } from '../src/lib/data-management-client';
import '../src/index.css';

const calls: unknown[] = [];
Object.assign(window, { workflowCalls: calls });
const category = { id: 'weather', name: 'internal', display_name: 'Weather', color: '#112233', tags: [] } as unknown as TagCategory;
export function Harness() {
  const [mode, setMode] = useState('tag');
  const [fail, setFail] = useState(true);
  const [dialog, setDialog] = useState(false);
  const save = async (...args: unknown[]) => {
    calls.push(args);
    await new Promise(resolve => setTimeout(resolve, 100));
    if (fail) throw new Error('Fixture: permission denied');
  };
  return <>
    <nav>{['tag', 'category', 'config', 'batch'].map(name => <button key={name} onClick={() => setMode(name)}>{name}</button>)}<button id="allow-save" onClick={() => setFail(false)}>Allow save</button></nav>
    <main style={{ width: 288, backdropFilter: 'blur(8px)', overflow: 'hidden' }}>
      {mode === 'tag' && <TagCreationInline onCreate={save} onCancel={() => {}} />}
      {mode === 'category' && <CategoryCreationInline onCreate={save} onCancel={() => {}} />}
      {mode === 'config' && <CategoryConfigPanel categoryId="weather" projectId="1" category={category} onUpdate={save} onClose={() => {}} onCreateTags={async () => []} />}
      {mode === 'batch' && <BatchTagCreation categoryColor="#112233" onCancel={() => {}} onSubmit={async tags => { calls.push(tags); return tags.filter(tag => tag.name === 'failed'); }} />}
      <button id="open-dialog" onClick={() => setDialog(true)}>Open confirmation</button>
      {dialog && <SidebarConfirmDialog title="Delete fixture" pending={false} onClose={() => setDialog(false)}><button onClick={() => setDialog(false)}>Cancel</button><button>Delete</button></SidebarConfirmDialog>}
    </main>
  </>;
}
createRoot(document.getElementById('root')!).render(<Harness />);
