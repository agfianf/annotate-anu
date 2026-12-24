/**
 * Project README Editor Component
 * Rich markdown editor using MDX Editor for project documentation
 * Supports three modes: Rich Text (default), Raw Markdown, Preview
 */

import './readme.css';
import '@fontsource-variable/plus-jakarta-sans'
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
    type MDXEditorMethods,
    quotePlugin,
    Separator,
    StrikeThroughSupSubToggles,
    tablePlugin,
    thematicBreakPlugin,
    toolbarPlugin,
    UndoRedo
} from '@mdxeditor/editor';
import '@mdxeditor/editor/style.css';
import { Code2, Eye, Type } from '@/components/ui/icons';
import { useTheme } from '@/hooks/useTheme';
import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';

export type EditorMode = 'richtext' | 'raw' | 'preview';

interface ProjectReadmeEditorProps {
  markdown: string;
  onChange?: (markdown: string) => void;
  isEditing?: boolean;
  placeholder?: string;
}

export interface ProjectReadmeEditorHandle {
  getMarkdown: () => string;
}

/**
 * Rich markdown editor for project README content with mode toggle
 */
const ProjectReadmeEditor = forwardRef<ProjectReadmeEditorHandle, ProjectReadmeEditorProps>(
  ({ markdown, onChange, isEditing = false, placeholder = 'Start writing project documentation...' }, ref) => {
    const [mode, setMode] = useState<EditorMode>('richtext');
    const [rawContent, setRawContent] = useState(markdown);
    const mdxEditorRef = useRef<MDXEditorMethods>(null);
    const editorTheme = useTheme().theme === 'dark' ? 'dark-theme' : undefined;

    // Sync rawContent when markdown prop changes
    useEffect(() => {
      setRawContent(markdown);
    }, [markdown]);

    // Expose getMarkdown method to parent
    useImperativeHandle(ref, () => ({
      getMarkdown: () => {
        if (mode === 'raw') {
          return rawContent;
        }
        return mdxEditorRef.current?.getMarkdown() || rawContent;
      },
    }));

    // Handle mode change - sync content between modes
    const handleModeChange = (newMode: EditorMode) => {
      if (mode === 'richtext' && mdxEditorRef.current) {
        // Save content from rich text before switching
        const currentContent = mdxEditorRef.current.getMarkdown();
        setRawContent(currentContent);
        onChange?.(currentContent);
      } else if (mode === 'raw') {
        // Sync raw content to onChange before switching
        onChange?.(rawContent);
      }
      setMode(newMode);
    };

    // Handle raw content change
    const handleRawChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
      setRawContent(e.target.value);
      onChange?.(e.target.value);
    };

    const modeButtons = [
      { mode: 'richtext' as EditorMode, icon: Type, label: 'Rich Text' },
      { mode: 'raw' as EditorMode, icon: Code2, label: 'Raw' },
      { mode: 'preview' as EditorMode, icon: Eye, label: 'Preview' },
    ];

    // All plugins for the editor
    const allPlugins = [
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
        imageAutocompleteSuggestions: [
          'https://via.placeholder.com/400x300',
          'https://via.placeholder.com/800x600',
        ],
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
      directivesPlugin({
        directiveDescriptors: [AdmonitionDirectiveDescriptor],
      }),
      diffSourcePlugin({ viewMode: 'rich-text' }),
      markdownShortcutPlugin(),
    ];

    // Toolbar for editing mode
    const editingPlugins = [
      ...allPlugins,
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

    return (
      <div className="readme-editor-wrapper">
        {/* Mode Toggle - Only show when editing */}
        {isEditing && (
          <div className="mode-toggle-bar">
            <div className="mode-toggle-group">
              {modeButtons.map(({ mode: m, icon: Icon, label }) => (
                <button
                  key={m}
                  onClick={() => handleModeChange(m)}
                  className={`mode-toggle-btn ${mode === m ? 'active' : ''}`}
                  title={label}
                >
                  <Icon className="w-4 h-4" />
                  <span>{label}</span>
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Rich Text Mode */}
        {mode === 'richtext' && isEditing && (
          <MDXEditor
            ref={mdxEditorRef}
            className={editorTheme}
            markdown={rawContent}
            onChange={(value, isInitialNormalisation) => {
              setRawContent(value);
              if (!isInitialNormalisation) onChange?.(value);
            }}
            placeholder={placeholder}
            contentEditableClassName="prose max-w-none min-h-[400px] p-4 focus:outline-none"
            plugins={editingPlugins}
          />
        )}

        {/* Raw Markdown Mode */}
        {mode === 'raw' && isEditing && (
          <textarea
            value={rawContent}
            onChange={handleRawChange}
            placeholder={placeholder}
            aria-label="README as markdown"
            className="raw-editor"
            spellCheck={false}
          />
        )}

        {/* Preview Mode (also used for non-editing view) */}
        {(mode === 'preview' || !isEditing) && (
          <MDXEditor
            className={editorTheme}
            markdown={rawContent}
            readOnly={true}
            contentEditableClassName="prose max-w-none min-h-[300px] p-4"
            plugins={allPlugins}
          />
        )}
      </div>
    );
  }
);

ProjectReadmeEditor.displayName = 'ProjectReadmeEditor';

export default ProjectReadmeEditor;
