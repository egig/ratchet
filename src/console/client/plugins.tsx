import { createContext, useContext, type ComponentType, type ReactNode } from 'react';

type IconComponent = ComponentType<{ className?: string }>;

/** A right-side panel a plugin mounts in one of the console's panel slots. Only the first plugin
 * (in `plugins` order) that fills a slot is used; the slot's toggle button is hidden when no
 * plugin fills it. */
export interface ConsolePanel<P = object> {
  /** toggle button tooltip / aria-label, e.g. 'Toggle chat' */
  label: string;
  icon?: IconComponent;
  component: ComponentType<P>;
}

/** A link a plugin adds to the console's account menu (bottom of the sidebar). */
export interface ConsoleAccountLink {
  /** console-relative path, e.g. '/' or '/workspace' */
  to: string;
  label: string;
  icon?: IconComponent;
}

/**
 * What a plugin's console module (`RatchetPlugin.console`) default-exports. Bundled into the
 * console through the `ratchet:plugins` virtual module, so it runs in the browser — import React,
 * `react-router`, `@tanstack/react-query` and `@egig/ratchet/console/client`, never server code.
 */
export interface ConsolePlugin {
  name: string;
  /** pages inside the console shell (`Layout`), matched before the generic `:model/*` route — so a
   * path equal to a model name (e.g. `workflows`) replaces that model's generic list screen */
  routes?: Array<{ path: string; element: ReactNode }>;
  /** full-screen pages outside the console shell (no sidebar), still behind sign-in — e.g. the
   * workspace plugin's `workspace/:workspaceId/*` */
  screens?: Array<{ path: string; element: ReactNode }>;
  /** what the console root (`/`) renders, instead of core's redirect to the first sidebar model.
   * The first plugin (in `plugins` order) that sets it wins. */
  index?: ComponentType;
  /** right-side panel of the console shell */
  shellPanel?: ConsolePanel;
  /** panels for slots other plugins define, keyed by slot name — e.g. the workspace plugin's
   * screen reads `useConsolePanel('workspace')`. Props are the slot owner's contract. */
  panels?: Record<string, ConsolePanel<any>>;
  /** extra entries in the account menu, above "Edit profile" */
  accountLinks?: ConsoleAccountLink[];
}

const ConsolePluginsContext = createContext<readonly ConsolePlugin[]>([]);

export function ConsolePluginsProvider({ plugins, children }: { plugins: readonly ConsolePlugin[]; children: ReactNode }) {
  return <ConsolePluginsContext.Provider value={plugins}>{children}</ConsolePluginsContext.Provider>;
}

export function useConsolePlugins(): readonly ConsolePlugin[] {
  return useContext(ConsolePluginsContext);
}

/** The panel filling `slot`, or `undefined` when no plugin fills it. `'shellPanel'` is the console
 * shell's own slot; any other name is looked up in plugins' `panels`. */
export function useConsolePanel<P = object>(slot: string): ConsolePanel<P> | undefined {
  const plugins = useConsolePlugins();
  if (slot === 'shellPanel') return plugins.find((p) => p.shellPanel)?.shellPanel as ConsolePanel<P> | undefined;
  return plugins.find((p) => p.panels?.[slot])?.panels?.[slot] as ConsolePanel<P> | undefined;
}
