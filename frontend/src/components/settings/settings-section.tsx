import { cn } from "@/lib/utils";

/** One Settings group: a card with a short heading and one sentence of help. */
export function SettingsSection({
  id,
  title,
  help,
  children,
}: {
  id: string;
  title: string;
  help: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section
      id={id}
      aria-labelledby={`${id}-title`}
      className="scroll-mt-20 rounded-xl border bg-white p-4 shadow-sm sm:p-6 lg:scroll-mt-6"
    >
      <h2 id={`${id}-title`} className="text-xl font-bold text-slate-900">
        {title}
      </h2>
      <p className="mt-1 text-sm text-slate-600">{help}</p>
      <div className="mt-5 space-y-6">{children}</div>
    </section>
  );
}

/** A part of a section, separated by a line. */
export function SettingsPart({
  title,
  help,
  children,
  className,
}: {
  title: string;
  help?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "space-y-3 border-t pt-5 first:border-t-0 first:pt-0",
        className
      )}
    >
      <div>
        <h3 className="font-semibold text-slate-900">{title}</h3>
        {help ? (
          <div className="mt-1 text-sm text-slate-600">{help}</div>
        ) : null}
      </div>
      {children}
    </div>
  );
}

/** Label, input, help text and inline error in the same order on every form. */
export function SettingsField({
  id,
  label,
  help,
  error,
  children,
}: {
  id: string;
  label: string;
  help?: React.ReactNode;
  error?: string | null;
  children: React.ReactNode;
}) {
  return (
    <div className="space-y-1.5">
      <label
        htmlFor={id}
        className="text-sm font-medium leading-none text-slate-900"
      >
        {label}
      </label>
      {children}
      {error ? (
        <p id={`${id}-help`} role="alert" className="text-sm text-red-700">
          {error}
        </p>
      ) : help ? (
        <p id={`${id}-help`} className="text-sm text-slate-600">
          {help}
        </p>
      ) : null}
    </div>
  );
}
