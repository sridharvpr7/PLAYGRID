import type { ReactNode } from "react";

export interface FormSectionProps {
  title: string;
  description?: string;
  children: ReactNode;
}

export function FormSection({ title, description, children }: FormSectionProps) {
  return (
    <section className="form-section">
      <div className="form-section-head">
        <h4 className="form-section-title">{title}</h4>
        {description ? <p className="form-section-desc">{description}</p> : null}
      </div>
      <div className="form-section-body">{children}</div>
    </section>
  );
}

export interface FormFieldProps {
  label: string;
  htmlFor: string;
  required?: boolean;
  error?: string;
  hint?: string;
  valid?: boolean;
  className?: string;
  children: ReactNode;
}

export function FormField({
  label,
  htmlFor,
  required = false,
  error,
  hint,
  valid = false,
  className = "",
  children
}: FormFieldProps) {
  return (
    <div
      className={`field ${error ? "has-error" : valid ? "has-success" : ""} ${className}`.trim()}
    >
      <label htmlFor={htmlFor}>
        <span>{label}</span>
        {required ? (
          <span className="req-star" aria-hidden="true">
            {" "}
            *
          </span>
        ) : null}
      </label>
      {children}
      {error ? (
        <span className="field-error" role="alert">
          {error}
        </span>
      ) : hint ? (
        <span className="field-hint">{hint}</span>
      ) : null}
    </div>
  );
}
