import { QuickAssign } from "@/components/calendar/quick-assign";
import { PageHeader } from "@/components/layout/page-header";

export default function CalendarPage() {
  return (
    <div className="space-y-4">
      <PageHeader
        title="Schedule"
        description="Choose the date, then tick the cleaners for each place."
      />
      <QuickAssign jobs={[]} properties={[]} employees={[]} />
    </div>
  );
}
