"use client";

import { useEffect, useState } from "react";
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
import { PhoneLinkSettings } from "@/components/settings/phone-link-settings";
import { SyncClient } from "@/components/sync/sync-client";
import {
  OPEN_SECTION_EVENT,
  openSettingsSection,
  readLastSection,
} from "@/lib/settings-section";

const sections = [
  {
    id: "company",
    title: "Company",
    help: "Your name and WhatsApp numbers, used in reports and messages.",
    content: <CompanySettings />,
  },
  {
    id: "krossbooking",
    title: "Krossbooking",
    help: "Every account brings its cleanings of today and tomorrow. The app syncs them every time you open it.",
    content: <KrossbookingSettings />,
  },
  {
    id: "phone-link",
    title: "Phone link for employees",
    help: "Employees open this link on their phone to see the places they clean.",
    content: <PhoneLinkSettings />,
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
  const [openId, setOpenId] = useState(sections[0].id);

  useEffect(() => {
    const show = (id: string | null) => {
      if (sections.some((s) => s.id === id)) setOpenId(id ?? "");
    };
    show(window.location.hash.slice(1) || readLastSection());
    const onOpen = (e: Event) => {
      if (e instanceof CustomEvent) show(String(e.detail));
    };
    window.addEventListener(OPEN_SECTION_EVENT, onOpen);
    return () => window.removeEventListener(OPEN_SECTION_EVENT, onOpen);
  }, []);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Settings"
        description="Company details, Krossbooking, phone link, connection, sync and backups."
      />
      <div className="lg:grid lg:grid-cols-[14rem_minmax(0,48rem)] lg:items-start lg:gap-8">
        <nav
          aria-label="Settings sections"
          className="mb-6 rounded-xl border bg-white p-2 shadow-sm lg:sticky lg:top-6 lg:mb-0"
        >
          <ul className="space-y-1">
            {sections.map((s) => (
              <li key={s.id}>
                <button
                  type="button"
                  aria-current={s.id === openId}
                  onClick={() => openSettingsSection(s.id)}
                  className="flex min-h-11 w-full items-center rounded-lg px-3 text-left text-sm font-medium text-slate-800 hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 aria-[current=true]:bg-primary aria-[current=true]:font-semibold aria-[current=true]:text-primary-foreground"
                >
                  {s.title}
                </button>
              </li>
            ))}
          </ul>
        </nav>
        {/* The other sections stay in the page, so nothing typed in them is lost. */}
        <div>
          {sections.map((s) => (
            <div key={s.id} hidden={s.id !== openId}>
              <SettingsSection id={s.id} title={s.title} help={s.help}>
                {s.content}
              </SettingsSection>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
