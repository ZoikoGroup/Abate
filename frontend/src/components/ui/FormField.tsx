// frontend/src/components/ui/FormField.tsx
import React from "react";

export interface FormFieldProps {
  htmlFor: string;
  label: string;
  required?: boolean;
  hint?: string;
  error?: string | null;
  children?: React.ReactNode;
  className?: string;
}

export function FormField({
  htmlFor,
  label,
  required = false,
  hint,
  error,
  children,
  className
}: FormFieldProps) {
  const hintId = hint ? `${htmlFor}-hint` : undefined;
  const errorId = error ? `${htmlFor}-error` : undefined;
  const describedBy = error ? errorId : hintId;

  const enhancedChild = React.isValidElement(children)
    ? React.cloneElement(children as React.ReactElement<Record<string, unknown>>, {
        ...(describedBy && !(children.props as Record<string, unknown>)["aria-describedby"]
          ? { "aria-describedby": describedBy }
          : {}),
        ...(error ? { "aria-invalid": true } : {})
      })
    : children;

  return (
    <div className={`ds-field${className ? ` ${className}` : ""}`}>
      <label htmlFor={htmlFor} className="ds-field-label">
        {label}
        {required && (
          <span className="ds-field-required" aria-hidden="true">
            *
          </span>
        )}
      </label>
      {enhancedChild}
      {hint && !error && (
        <span id={hintId} className="ds-field-hint">
          {hint}
        </span>
      )}
      {error && (
        <span id={errorId} className="ds-field-error" role="alert">
          {error}
        </span>
      )}
    </div>
  );
}
