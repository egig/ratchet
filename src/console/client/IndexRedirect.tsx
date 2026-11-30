import { Navigate } from 'react-router';
import { useModels } from './models.js';
import { useConsolePlugins } from './plugins.js';

/** The console root itself has no dashboard. A plugin can claim it (`ConsolePlugin.index` — the
 * workspace plugin lands each user on their own workspace); otherwise it redirects to the first
 * model in the sidebar, or Settings when the app exposes no model at all. */
export function IndexRedirect() {
  const PluginIndex = useConsolePlugins().find((p) => p.index)?.index;
  const { models, loading } = useModels();

  if (PluginIndex) return <PluginIndex />;
  if (loading) return <p className="text-sm text-gray-500">Loading…</p>;

  const first = models[0];
  return <Navigate to={first ? `/${first.name}` : '/settings'} replace />;
}
