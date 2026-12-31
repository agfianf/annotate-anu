/** Writes a README: as formatted text or as markdown, with the finished page next to it. */

import {
  AdmonitionDirectiveDescriptor,
  BlockTypeSelect,
  BoldItalicUnderlineToggles,
  codeBlockPlugin,
  codeMirrorPlugin,
  CodeToggle,
  CreateLink,
  diffSourcePlugin,
  directivesPlugin,
  headingsPlugin,
  imagePlugin,
  InsertAdmonition,
  InsertCodeBlock,
  InsertImage,
  InsertTable,
  InsertThematicBreak,
  linkDialogPlugin,
  linkPlugin,
  listsPlugin,
  ListsToggle,
  markdownShortcutPlugin,
  MDXEditor,
  quotePlugin,
  Separator,
  StrikeThroughSupSubToggles,
  tablePlugin,
  thematicBreakPlugin,
  toolbarPlugin,
  UndoRedo,
} from '@mdxeditor/editor';
import '@mdxeditor/editor/style.css';
import { forwardRef, useDeferredValue, useImperativeHandle, useState, type MouseEvent } from 'react';
import { PanelStrip } from '@/components/ui/Panel';
import { tabClass } from '@/components/ui/tab-class';
import { useTheme } from '@/hooks/useTheme';
import { cn } from '@/lib/utils';
import ReadmeView from './ReadmeView';
import './readme.css';

type EditorMode = 'richtext' | 'raw';

interface ProjectReadmeEditorProps {
  markdown: string;
  onChange?: (markdown: string) => void;
}

export interface ProjectReadmeEditorHandle {
  getMarkdown: () => string;
}

const PLACEHOLDER = 'What should people know before they start?';

const plugins = [
  headingsPlugin({ allowedHeadingLevels: [1, 2, 3, 4, 5, 6] }),
  listsPlugin(),
  quotePlugin(),
  thematicBreakPlugin(),
  linkPlugin(),
  linkDialogPlugin(),
  tablePlugin(),
  imagePlugin({
    imageUploadHandler: async () => {
      // For now, just return a placeholder - can be extended later
      return 'https://via.placeholder.com/400x300';
    },
    imageAutocompleteSuggestions: ['https://via.placeholder.com/400x300', 'https://via.placeholder.com/800x600'],
  }),
  codeBlockPlugin({ defaultCodeBlockLanguage: 'python' }),
  codeMirrorPlugin({
    codeBlockLanguages: {
      python: 'Python',
      javascript: 'JavaScript',
      typescript: 'TypeScript',
      css: 'CSS',
      html: 'HTML',
      json: 'JSON',
      yaml: 'YAML',
      bash: 'Bash',
      sql: 'SQL',
      markdown: 'Markdown',
    },
  }),
  directivesPlugin({ directiveDescriptors: [AdmonitionDirectiveDescriptor] }),
  diffSourcePlugin({ viewMode: 'rich-text' }),
  markdownShortcutPlugin(),
  toolbarPlugin({
    toolbarContents: () => (
      <>
        <UndoRedo />
        <Separator />
        <BlockTypeSelect />
        <Separator />
        <BoldItalicUnderlineToggles />
        <StrikeThroughSupSubToggles />
        <CodeToggle />
        <Separator />
        <ListsToggle />
        <Separator />
        <CreateLink />
        <InsertImage />
        <Separator />
        <InsertTable />
        <InsertThematicBreak />
        <Separator />
        <InsertCodeBlock />
        <InsertAdmonition />
      </>
    ),
  }),
];

const MODES: { mode: EditorMode; label: string }[] = [
  { mode: 'richtext', label: 'Text' },
  { mode: 'raw', label: 'Markdown' },
];

/** A link to a section scrolls there and leaves the address alone, because a new address counts as leaving the page with unsaved text. */
function goToSection(event: MouseEvent<HTMLElement>) {
  const href = (event.target as Element).closest('a')?.getAttribute('href');
  if (!href?.startsWith('#') || event.ctrlKey || event.metaKey || event.shiftKey) return;
  event.preventDefault();
  let id = href.slice(1);
  try {
    id = decodeURIComponent(id);
  } catch {
    // A lone % in the link: look for it as written
  }
  if (id) event.currentTarget.querySelector(`#${CSS.escape(id)}`)?.scrollIntoView();
}

const ProjectReadmeEditor = forwardRef<ProjectReadmeEditorHandle, ProjectReadmeEditorProps>(({ markdown, onChange }, ref) => {
  const [mode, setMode] = useState<EditorMode>('richtext');
  /** On a narrow window the preview takes the place of the text. */
  const [isPreview, setIsPreview] = useState(false);
  const [content, setContent] = useState(markdown);
  // Typing stays quick in a long README.
  const shown = useDeferredValue(content);
  const editorTheme = useTheme().theme === 'dark' ? 'dark-theme' : undefined;

  useImperativeHandle(ref, () => ({ getMarkdown: () => content }));

  const choose = (next: EditorMode) => () => {
    setMode(next);
    setIsPreview(false);
  };

  const strip = 'sticky top-0 z-20 lg:top-[69px]';
  return (
    <div className="readme-editor grid flex-1 grid-cols-1 lg:grid-cols-2">
      <div className="flex min-w-0 flex-col lg:border-r lg:border-rule">
        <PanelStrip className={strip}>
          <div role="group" aria-label="How to write" className="flex h-full gap-5">
            {MODES.map(({ mode: id, label }) => (
              <button key={id} type="button" aria-pressed={mode === id && !isPreview} onClick={choose(id)} className={cn(tabClass(mode === id), isPreview && 'max-lg:border-transparent max-lg:text-gray-600')}>
                {label}
              </button>
            ))}
            <button type="button" aria-pressed={isPreview} onClick={() => setIsPreview(true)} className={cn(tabClass(isPreview), 'lg:hidden')}>
              Preview
            </button>
          </div>
        </PanelStrip>
        <div className={cn('readme flex flex-1 flex-col', isPreview && 'max-lg:hidden')}>
          {mode === 'richtext' ? (
            <MDXEditor
              className={editorTheme}
              markdown={content}
              onChange={(value, isInitialNormalisation) => {
                setContent(value);
                if (!isInitialNormalisation) onChange?.(value);
              }}
              placeholder={PLACEHOLDER}
              contentEditableClassName="prose box-content min-h-[400px] !p-4 focus:outline-none sm:!p-6"
              plugins={plugins}
            />
          ) : (
            <textarea
              value={content}
              onChange={(event) => {
                setContent(event.target.value);
                onChange?.(event.target.value);
              }}
              placeholder={PLACEHOLDER}
              aria-label="README as markdown"
              className="type-figure block min-h-[400px] w-full flex-1 resize-none bg-white p-4 !leading-5 text-gray-900 [font-variant-ligatures:none] outline-none [field-sizing:content] focus-visible:-outline-offset-2 sm:p-6"
              spellCheck={false}
            />
          )}
        </div>
      </div>
      <section aria-labelledby="readme-preview" className={cn('min-w-0', !isPreview && 'max-lg:hidden')}>
        <PanelStrip className={cn(strip, 'max-lg:hidden')}>
          <h2 id="readme-preview" className="type-column text-gray-600">
            Preview
          </h2>
        </PanelStrip>
        <div className="readme-preview p-4 sm:p-6" onClick={goToSection}>
          <ReadmeView markdown={shown} />
        </div>
      </section>
    </div>
  );
});

ProjectReadmeEditor.displayName = 'ProjectReadmeEditor';

export default ProjectReadmeEditor;
