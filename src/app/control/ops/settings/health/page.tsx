import { requireOperator } from "@/app/_lib/ops/require-operator";
import { selectDataBackend } from "@/app/_lib/data-backend";
import { serviceHealthFromEnv } from "@/app/_lib/ops/service-health";
import { currentOpsSourceLabels } from "@/app/_lib/ops/source";
import { SourceText } from "@/app/_lib/ops/source-text";
import { DASHBOARD_CSS, ServiceHealth } from "@/app/control/ops/_components/dashboard-sections";
import { Diagnostics } from "@/app/control/ops/_components/home-sections";
import { PageHead } from "@/app/control/ops/_components/page-head";

/**
 * /ops/settings/health (issue #169): the service health panel from issue
 * #168, on its own page under Settings, with the technical details under
 * Diagnostics. Home shows the same panel; this is where an operator comes
 * to read it on purpose. Reads the environment and the code flags only;
 * nothing here writes, sends, or names a secret's value.
 */
export default async function OpsHealthPage() {
  await requireOperator();
  const health = serviceHealthFromEnv();
  const source = currentOpsSourceLabels();
  const backend = selectDataBackend();

  return (
    <main>
      <style>{DASHBOARD_CSS}</style>
      <PageHead
        current="/ops/settings/health"
        title="Service health"
        purpose="Whether alerts, transactional email and every visitor form deliver, and what to do when one does not."
      />
      <ServiceHealth view={health} />
      <Diagnostics summary="Technical details">
        <h3>Data backend</h3>
        <p className="ops-note">
          DATA_BACKEND is <span className="ops-mono">{backend}</span>. {source.overviewBadge}. <SourceText line={source.overviewCounts} />
        </p>
        <h3>Where each row reads from</h3>
        <p className="ops-note">
          Operator alert delivery reads OPS_ALERT_TO and CRON_SECRET; transactional email reads the NORTHLIGHT_SMTP settings; the
          forms row reads the code flags in src/app/control/_components/launch-flags.ts and src/app/_lib/intake/flag.ts. Values are
          never shown here, only whether each is set.
        </p>
      </Diagnostics>
    </main>
  );
}
