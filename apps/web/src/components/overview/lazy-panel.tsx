/** A panel whose code loads on its own. */

import { use, type ComponentType } from 'react';
import type { PanelProps } from './panel';

type Body = ComponentType<PanelProps>;
/** React draws a promise with these at once, without a placeholder in between. */
type Loading = Promise<Body> & { status?: 'pending' | 'fulfilled' | 'rejected'; value?: Body; reason?: unknown };

interface LazyPanel {
  (props: PanelProps): React.ReactNode;
  /** Ahead of the first drawing. */
  preload: () => Promise<unknown>;
  /** Before another try. */
  forget: () => void;
}

/** Unlike `lazy` of React it can be loaded ahead, and tried again after a failure. */
export function lazyPanel(load: () => Promise<{ default: Body }>): LazyPanel {
  let loading: Loading | undefined;
  const start = (): Promise<Body> => {
    if (loading) return loading;
    const promise: Loading = load().then((module) => module.default);
    promise.status = 'pending';
    promise.then(
      (value) => Object.assign(promise, { status: 'fulfilled', value }),
      (reason: unknown) => Object.assign(promise, { status: 'rejected', reason })
    );
    return (loading = promise);
  };
  const Panel = (props: PanelProps) => {
    const Loaded = use(start());
    return <Loaded {...props} />;
  };
  return Object.assign(Panel, {
    preload: start,
    forget: () => {
      if (loading?.status === 'rejected') loading = undefined;
    },
  });
}
