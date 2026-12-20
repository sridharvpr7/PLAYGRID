import type { ReactNode } from "react";

export interface KpiCardProps {
  label: string;
  value: string | number;
  subLabel?: string;
  icon?: ReactNode;
  testId?: string;
}

export function KpiCard({ label, value, subLabel, icon, testId }: KpiCardProps) {
  return (
    <article className="card kpi-card" data-testid={testId}>
      <div className="kpi-header">
        <span className="card-label">{label}</span>
        {icon}
      </div>
      <div className="card-value">{value}</div>
      {subLabel ? <div className="card-sub">{subLabel}</div> : null}
    </article>
  );
}
