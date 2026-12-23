"use client";

import { PageHeader } from "@/components/layout/page-header";
import { BackupRestoreClient } from "@/components/settings/backup-restore-client";
import { CloudKeepAliveClient } from "@/components/settings/cloud-keepalive-client";
import { CompanySettings } from "@/components/settings/company-settings";
import { ConnectionSettings } from "@/components/settings/connection-settings";
import { DesktopConnectionSettings } from "@/components/settings/desktop-connection-settings";
import { DeviceFolderBackupClient } from "@/components/settings/device-folder-backup-client";
import { KrossbookingSettings } from "@/components/settings/krossbooking-settings";
import {
  SettingsPart,
  SettingsSection,
} from "@/components/settings/settings-section";
import { SyncClient } from "@/components/sync/sync-client";

const sections = [
  {
    id: "company",
    title: "Company",
    help: "Your name and WhatsApp number, used in reports and messages.",
    content: <CompanySettings />,
  },
  {
    id: "krossbooking",
    title: "Krossbooking",
    help: "Brings the places and check-ins of today and tomorrow from Krossbooking's cleaning list.",
    content: <KrossbookingSettings />,
  },
  {
    id: "connection",
    title: "App connection",
    help: "Which Supabase project this device uses. Change it only when you move to another project.",
    content: (
      <>
        <ConnectionSettings />
        <DesktopConnectionSettings />
      </>
    ),
  },
  {
    id: "sync",
    title: "Cloud sync",
    help: "Keeps your phone and laptop on the same schedule.",
    content: (
      <>
        <SettingsPart title="Sync">
          <SyncClient />
        </SettingsPart>
        <CloudKeepAliveClient />
      </>
    ),
  },
  {
    id: "backups",
    title: "Backups and recovery",
    help: "Copies of everything, and how to get them back.",
    content: (
      <>
        <BackupRestoreClient />
        <DeviceFolderBackupClient />
      </>
    ),
  },
];

export function SettingsClient() {
  return (
    <div className="space-y-6">
      <PageHeader
        title="Settings"
        description="Company details, Krossbooking, connection, sync and backups."
      />
      <div className="lg:grid lg:grid-cols-[13rem_minmax(0,48rem)] lg:items-start lg:gap-8">
        <nav
          aria-label="Settings sections"
          className="mb-6 rounded-xl border bg-white p-2 shadow-sm lg:sticky lg:top-6 lg:mb-0"
        >
          <ul>
            {sections.map((s) => (
              <li key={s.id}>
                <a
                  href={`#${s.id}`}
                  className="flex min-h-11 items-center rounded-lg px-3 text-sm font-medium text-slate-800 hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  {s.title}
                </a>
              </li>
            ))}
          </ul>
        </nav>
        <div className="space-y-6">
          {sections.map((s) => (
            <SettingsSection key={s.id} id={s.id} title={s.title} help={s.help}>
              {s.content}
            </SettingsSection>
          ))}
        </div>
      </div>
    </div>
  );
}
