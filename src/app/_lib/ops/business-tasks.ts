import { collectDashboard } from "./dashboard";
import { homeActions, type HomeAction } from "./home-actions";

/**
 * Each business's open tasks from the work queue, in Home's order (overdue
 * first), keyed by slug (issue #170). The Businesses list and the business
 * record read it, so a business's next action there and its row on Home
 * agree. An unreadable queue is no tasks, never a guess: the caller falls
 * back to the stage.
 */
export async function businessTasksBySlug(now: Date): Promise<Map<string, HomeAction[]>> {
  const out = new Map<string, HomeAction[]>();
  try {
    const view = await collectDashboard();
    for (const action of homeActions(view.needsAttention, now, view.businessNames).rows) {
      if (!action.slug) continue;
      out.set(action.slug, [...(out.get(action.slug) ?? []), action]);
    }
  } catch {
    // Nothing to add: the next action falls back to the stage.
  }
  return out;
}
