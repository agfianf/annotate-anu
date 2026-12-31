/**
 * Shows a README. Reading one needs a parser and some elements, not the 270 KB editor.
 *
 * The parsed document becomes React elements, so nothing in the text is ever run or inserted as
 * HTML: unknown tags stay visible as text, and links are limited to safe protocols.
 */

import type { Heading as HeadingNode, Nodes, PhrasingContent } from 'mdast';
import { directiveFromMarkdown } from 'mdast-util-directive';
import { fromMarkdown } from 'mdast-util-from-markdown';
import { gfmStrikethroughFromMarkdown } from 'mdast-util-gfm-strikethrough';
import { gfmTableFromMarkdown } from 'mdast-util-gfm-table';
import { gfmTaskListItemFromMarkdown } from 'mdast-util-gfm-task-list-item';
import { directive } from 'micromark-extension-directive';
import { gfmStrikethrough } from 'micromark-extension-gfm-strikethrough';
import { gfmTable } from 'micromark-extension-gfm-table';
import { gfmTaskListItem } from 'micromark-extension-gfm-task-list-item';
import { Fragment, useMemo, type ReactNode } from 'react';
import { cn } from '@/lib/utils';
import './readme.css';

const safeUrl = (url: string): string | undefined =>
  /^(https?:|mailto:|[/#.?]|[^:]*$)/i.test(url.trim()) ? url : undefined;

/** Inline tags that the editor writes for formatting which markdown has no syntax for. */
const INLINE_TAGS = ['u', 'sub', 'sup', 'kbd', 'mark', 'b', 'i', 'strong', 'em'] as const;

function Html({ value }: { value: string }) {
  const image = /^<img\s/i.test(value.trim())
    ? new DOMParser().parseFromString(value, 'text/html').querySelector('img')
    : null;
  const src = image && safeUrl(image.getAttribute('src') ?? '');
  if (image && src) {
    return (
      <img
        src={src}
        alt={image.alt}
        width={image.getAttribute('width') ?? undefined}
        height={image.getAttribute('height') ?? undefined}
        loading="lazy"
      />
    );
  }
  if (/^<br\s*\/?>$/i.test(value.trim())) return <br />;
  if (/^<!--[\s\S]*-->$/.test(value.trim())) return null;
  return <>{value}</>;
}

const textOf = (node: Nodes): string => ('value' in node && node.type !== 'html' ? node.value : 'children' in node ? node.children.map(textOf).join('') : '');

/** Gives each heading the address that other markdown tools give it, so that links such as `#labels` lead there. */
function addressHeadings(nodes: Nodes[]): { id: string; text: string; depth: number }[] {
  const used = new Map<string, number>();
  return nodes
    .filter((node): node is HeadingNode => node.type === 'heading')
    .map((node) => {
      const text = textOf(node).trim();
      const slug = text.toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, '').replace(/\s/g, '-');
      const count = used.get(slug) ?? 0;
      used.set(slug, count + 1);
      const id = count ? `${slug}-${count}` : slug;
      node.data = { ...node.data, id } as HeadingNode['data'];
      return { id, text, depth: node.depth };
    });
}

function renderAll(nodes: Nodes[]): ReactNode {
  const output: ReactNode[] = [];
  for (let index = 0; index < nodes.length; index++) {
    const node = nodes[index];
    const tag = node.type === 'html' ? INLINE_TAGS.find((name) => node.value.toLowerCase() === `<${name}>`) : undefined;
    const end = tag
      ? nodes.findIndex((other, at) => at > index && other.type === 'html' && other.value.toLowerCase() === `</${tag}>`)
      : -1;
    if (tag && end > 0) {
      const Tag = tag;
      output.push(<Tag key={index}>{renderAll(nodes.slice(index + 1, end))}</Tag>);
      index = end;
    } else {
      output.push(<Fragment key={index}>{render(node)}</Fragment>);
    }
  }
  return output;
}

function render(node: Nodes): ReactNode {
  switch (node.type) {
    case 'text':
      return node.value;
    case 'paragraph':
      return <p>{renderAll(node.children)}</p>;
    case 'heading': {
      const Heading = `h${node.depth}` as 'h1';
      return <Heading id={(node.data as { id?: string } | undefined)?.id || undefined}>{renderAll(node.children)}</Heading>;
    }
    case 'strong':
      return <strong>{renderAll(node.children)}</strong>;
    case 'emphasis':
      return <em>{renderAll(node.children)}</em>;
    case 'delete':
      return <del>{renderAll(node.children)}</del>;
    case 'inlineCode':
      return <code>{node.value}</code>;
    case 'code':
      return (
        <pre tabIndex={0}>
          <code>{node.value}</code>
        </pre>
      );
    case 'break':
      return <br />;
    case 'thematicBreak':
      return <hr />;
    case 'blockquote':
      return <blockquote>{renderAll(node.children)}</blockquote>;
    case 'list':
      return node.ordered ? (
        <ol start={node.start ?? undefined}>{renderAll(node.children)}</ol>
      ) : (
        <ul>{renderAll(node.children)}</ul>
      );
    case 'listItem': {
      const [first, ...rest] = node.children;
      const isTight = !node.spread && first?.type === 'paragraph';
      return (
        <li>
          {typeof node.checked === 'boolean' && (
            <input type="checkbox" checked={node.checked} readOnly disabled className="mr-2" />
          )}
          {isTight ? renderAll([...(first.children as PhrasingContent[]), ...rest]) : renderAll(node.children)}
        </li>
      );
    }
    case 'link': {
      const href = safeUrl(node.url);
      const isExternal = /^https?:/i.test(node.url);
      return (
        <a href={href} title={node.title ?? undefined} {...(isExternal && { target: '_blank', rel: 'noreferrer' })}>
          {renderAll(node.children)}
        </a>
      );
    }
    case 'image': {
      const src = safeUrl(node.url);
      return src ? <img src={src} alt={node.alt ?? ''} title={node.title ?? undefined} loading="lazy" /> : null;
    }
    case 'table': {
      const [head, ...body] = node.children;
      return (
        <div className="readme-table" tabIndex={0} role="group" aria-label="Table">
          <table>
            <thead>
              <tr>
                {head?.children.map((cell, index) => (
                  <th key={index} scope="col" style={{ textAlign: node.align?.[index] ?? undefined }}>
                    {renderAll(cell.children)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {body.map((row, rowIndex) => (
                <tr key={rowIndex}>
                  {row.children.map((cell, index) => (
                    <td key={index} style={{ textAlign: node.align?.[index] ?? undefined }}>
                      {renderAll(cell.children)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    }
    case 'containerDirective':
    case 'leafDirective':
      return (
        <div className={`admonition ${node.name}`} role="note">
          {renderAll(node.children)}
        </div>
      );
    // "at 10:30" parses as a directive named "30"; show what was written.
    case 'textDirective':
      return `:${node.name}`;
    case 'html':
      return <Html value={node.value} />;
    default:
      return 'children' in node ? renderAll(node.children as Nodes[]) : null;
  }
}

/** So many sections make a list of them useful. */
const ENOUGH_PARTS = 3;

interface ReadmeViewProps {
  markdown: string;
  /** As the page itself: with the list of its sections on the right where there is room, and this button above them. */
  isPage?: boolean;
  action?: ReactNode;
}

export default function ReadmeView({ markdown, isPage, action }: ReadmeViewProps) {
  const { content, parts } = useMemo(() => {
    const root = fromMarkdown(markdown, {
      extensions: [gfmTable(), gfmStrikethrough(), gfmTaskListItem(), directive()],
      mdastExtensions: [
        gfmTableFromMarkdown(),
        gfmStrikethroughFromMarkdown(),
        gfmTaskListItemFromMarkdown(),
        directiveFromMarkdown(),
      ],
    });
    const headings = addressHeadings(root.children);
    return { content: render(root), parts: headings.filter(({ id, depth }) => id && (depth === 2 || depth === 3)) };
  }, [markdown]);
  const text = (
    <div className="readme min-w-0">
      <div className="prose">{content}</div>
    </div>
  );
  if (!isPage) return text;

  const hasParts = parts.length >= ENOUGH_PARTS;
  return (
    <div className="xl:flex xl:items-start xl:justify-between xl:gap-16">
      {(action || hasParts) && (
        <div className="max-xl:float-right max-xl:ml-4 xl:sticky xl:top-[93px] xl:order-last xl:w-60 xl:shrink-0">
          {action && <div className="flex justify-end">{action}</div>}
          {hasParts && (
            <nav aria-label="Sections of the README" className="mt-4 max-h-[calc(100dvh-180px)] overflow-y-auto border-l border-rule max-xl:hidden">
              <ul>
                {parts.map(({ id, text: name, depth }) => (
                  <li key={id}>
                    <a href={`#${encodeURIComponent(id)}`} title={name} className={cn('block truncate py-1 text-sm text-gray-600 transition-colors hover:text-gray-900 focus-visible:-outline-offset-2', depth === 3 ? 'pl-8' : 'pl-4')}>
                      {name}
                    </a>
                  </li>
                ))}
              </ul>
            </nav>
          )}
        </div>
      )}
      {text}
    </div>
  );
}
